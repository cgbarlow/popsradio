package nz.chrisbarlow.popsradio

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Typeface
import android.graphics.drawable.ClipDrawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.LayerDrawable
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.text.Editable
import android.text.InputFilter
import android.text.InputType
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.TextUtils
import android.text.TextWatcher
import android.text.style.ForegroundColorSpan
import android.text.style.RelativeSizeSpan
import android.text.style.StyleSpan
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.WindowInsets
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.time.LocalDate

/**
 * The phone's radio screen (#429): the same Radio as the R1, on the shared Overline code in
 * src/main, laid out for a touch screen in portrait from 320 dp wide, with large text. It draws
 * the [PhoneRadio], which holds the Channel connection and stays on the Channel when this screen
 * goes, with the screen off or the app in the background ([RadioService], #430).
 *
 * - **Pairing:** with no Channels it shows the pairing screen ([PairingScreen]), and once an
 *   Admin adds it in the Portal it joins the first Channel on its Channel list, by reference.
 * - **Channels:** a swipe left or right moves along the Channel list ([Swipe]); a tap on the
 *   Channel name shows the whole list to pick from, and Leave.
 * - **Talking:** a big HOLD TO TALK button, with every state's word and colour ([RadioState]),
 *   the Members' names and the Radio sounds. The microphone is asked for at the first press.
 *   On a Line up Channel, a tap while someone talks waits in the Line: IN LINE, "Tap to leave",
 *   with its place, "You're next" (#694, #727). Its turn: two chirps, and TALKING with "Your
 *   turn: hold to talk" and the seconds left; with no press, "Missed your turn" for 5 s.
 * - **Transcripts:** newest first, the paused line where the newest sits, and the Private chip.
 * - **A closed Account:** CLOSED, with its line where the newest Transcript sits (#465).
 *
 * A debug build can be pointed at another Channel service, such as `wrangler dev`, and can send
 * a test tone in place of the microphone (CI's emulator has none). Both are remembered:
 *   adb shell am start -n nz.chrisbarlow.popsradio/.MainActivity --es service ws://10.0.2.2:8787
 *   adb shell am start -n nz.chrisbarlow.popsradio/.MainActivity --es mic tone   # or voice
 */
class MainActivity : Activity(), PhoneRadio.Screen {
    private lateinit var radio: PhoneRadio
    /** What the screen shows now, or null before the first state is drawn. */
    private var shown: RadioState? = null

    private lateinit var frame: FrameLayout
    private lateinit var root: LinearLayout
    private lateinit var channelName: TextView // "#kitchen ▾": tap for the Channel list
    private lateinit var whoIsOn: TextView // "2 on: Nana, Pop (you)"
    private lateinit var modeChip: TextView
    private lateinit var modeLine: TextView // "Bob turned Private on", for 5 s
    private lateinit var word: TextView
    private lateinit var talkerLine: TextView // the Talker's name, in LISTENING and WAIT
    private lateinit var lineText: TextView // the Line (#694, #727): "You're next", "Next: Bob, Cat", "Bob is waiting", "Your turn: hold to talk"
    private lateinit var note: TextView
    private lateinit var transcriptScroll: ScrollView
    private lateinit var transcriptRows: LinearLayout
    private lateinit var talk: Button
    /** The talk button's 3 s hold at OPEN, filling from the left (#728). */
    private lateinit var holdFill: ClipDrawable
    // Open mode (#656): the red band, and the PUSH / OPEN switch by the talk button.
    private lateinit var openBand: TextView
    private lateinit var pushSide: TextView
    private lateinit var openSide: TextView
    // Writing a Note (#607): "Write a note", the countdown, and Send, under the Transcripts.
    private lateinit var noteField: EditText
    private lateinit var noteLeft: TextView
    private lateinit var noteSend: Button
    private lateinit var pairing: PairingScreen
    private lateinit var pairingScroll: ScrollView
    // The sign-in beneath the Pairing code, and the signed-in Radio with no Channels (#435).
    private lateinit var signInBox: LinearLayout
    private lateinit var nameField: EditText
    private lateinit var signInButton: Button
    private lateinit var signInNote: TextView
    private lateinit var emptyText: TextView
    private lateinit var emptyNote: TextView
    private lateinit var emptySignOut: Button
    /** The choose last put up, so a redraw doesn't put it up again. */
    private var chooseShown: PhoneRadio.SignInShows.Choose? = null

    private val ticker = Handler(Looper.getMainLooper())
    private var drawnOn: LocalDate? = null
    private var chipShows: Boolean? = null
    private var lineShows: String? = null // the closed or paused line last drawn (#465, #371)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        volumeControlStream = AudioManager.STREAM_MUSIC // the volume keys set what Turns play at
        radio = PhoneRadio.get(this)
        buildUi()
        radio.applyExtras(intent)
        signInCallback(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        radio.applyExtras(intent)
        signInCallback(intent)
    }

    /** Access sending the Custom Tab back to the app with a code (#435). Used once. */
    private fun signInCallback(i: Intent) {
        val uri = i.data ?: return
        if (i.action != Intent.ACTION_VIEW) return
        i.data = null
        radio.oauthCallback(uri.toString())
    }

    override fun onStart() {
        super.onStart()
        radio.attach(this)
        ticker.post(tick)
    }

    override fun onStop() {
        ticker.removeCallbacks(tick)
        ticker.removeCallbacks(endBanner)
        radio.detach(this) // on a Channel, it stays on (#430)
        super.onStop()
    }

    // PhoneRadio.Screen, all on the main thread.

    override fun draw() {
        show(radio.shown ?: RadioState.CONNECTING)
        if (radio.client != null) askForNotifications()
    }

    override fun pairing(on: Boolean) {
        if (on) {
            if (pairingScroll.visibility != View.VISIBLE) { pairing.waiting(); pairingScroll.visibility = View.VISIBLE }
            frame.setBackgroundColor(PAIRING_COLOUR)
        } else {
            pairingScroll.visibility = View.GONE
            shown?.let { frame.setBackgroundColor(it.colour) }
        }
    }

    override fun pairingAnswer(got: RadioLink.Pair): Boolean = when (got) {
        is RadioLink.Pair.Waiting -> pairing.show(got)
        is RadioLink.Pair.Problem -> { pairing.problem(got.why); false }
        else -> false
    }

    override fun transcripts(smooth: Boolean?) {
        showTranscripts()
        when (smooth) {
            true -> transcriptScroll.post { transcriptScroll.smoothScrollTo(0, 0) } // the newest, in view
            false -> transcriptScroll.post { transcriptScroll.scrollTo(0, 0) }
            null -> Unit
        }
    }

    override fun note(text: String?) = setNote(text)

    override fun modeFlipped() {
        showMode()
        ticker.removeCallbacks(endBanner)
        ticker.postDelayed(endBanner, ChannelMode.BANNER_MS)
    }

    private val endBanner = Runnable { showMode() }

    override fun openNoticed() {
        showMode()
        ticker.removeCallbacks(endOpenNotice)
        ticker.postDelayed(endOpenNotice, WhosOn.NOTICE_MS)
    }

    private val endOpenNotice = Runnable { showMode() }

    override fun turnsNoticed() {
        showMode()
        ticker.removeCallbacks(endTurnsNotice)
        ticker.postDelayed(endTurnsNotice, TakingTurns.NOTICE_MS)
    }

    private val endTurnsNotice = Runnable { showMode() }

    override fun left() = finish()

    override fun signIn() {
        val empty = radio.emptyLine
        pairing.visibility = if (empty == null) View.VISIBLE else View.GONE
        signInBox.visibility = if (empty == null) View.VISIBLE else View.GONE
        for (v in listOf(emptyText, emptyNote, emptySignOut)) v.visibility = if (empty != null) View.VISIBLE else View.GONE
        emptyText.text = empty ?: ""
        when (val s = radio.signInShows) {
            is PhoneRadio.SignInShows.Idle -> {
                signInButton.isEnabled = true
                setSignInNote(s.problem)
                chooseShown = null
            }
            PhoneRadio.SignInShows.Working -> {
                signInButton.isEnabled = false
                setSignInNote("Signing in…")
                chooseShown = null // a choose that comes again is put up again
            }
            is PhoneRadio.SignInShows.Choose -> {
                signInButton.isEnabled = false
                setSignInNote("Choose an Account")
                if (chooseShown != s) { chooseShown = s; chooseAccount(s.accounts) }
            }
        }
    }

    private fun setSignInNote(text: String?) {
        signInNote.text = text ?: ""
        signInNote.visibility = if (text != null) View.VISIBLE else View.GONE
    }

    /** The `choose` answer's Account names as a plain list (docs/client-behaviour.md "Signing in"). */
    private fun chooseAccount(accounts: List<RadioLink.Account>) {
        AlertDialog.Builder(this)
            .setTitle("Choose an Account")
            .setItems(accounts.map { it.name }.toTypedArray()) { _, i -> radio.choose(accounts[i]) }
            .setOnCancelListener { radio.dontChoose() }
            .setNegativeButton("Cancel") { _, _ -> radio.dontChoose() }
            .show()
    }

    /**
     * Access's sign-in in a Custom Tab: the browser's own sheet, with its cookies and password
     * manager, never a WebView. Opened with the Custom Tabs extra itself, so no library is
     * needed; a browser without Custom Tabs opens it as an ordinary page.
     */
    override fun openBrowser(url: String): Boolean = try {
        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).putExtras(Bundle().apply { putBinder(CUSTOM_TAB_SESSION, null) }))
        true
    } catch (e: ActivityNotFoundException) {
        Log.w(TAG, "No browser for the sign-in: ${e.message}")
        false
    }

    // The screen.

    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()
    private fun sp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, v.toFloat(), resources.displayMetrics).toInt()

    @SuppressLint("ClickableViewAccessibility")
    private fun buildUi() {
        val wrap = LinearLayout.LayoutParams.WRAP_CONTENT
        val full = LinearLayout.LayoutParams.MATCH_PARENT
        root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(8), dp(16), dp(16))
        }
        channelName = TextView(this).apply {
            textSize = 22f
            typeface = Typeface.DEFAULT_BOLD
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            minHeight = dp(48) // a thumb-sized target
            gravity = Gravity.CENTER_VERTICAL
            setOnClickListener { pickChannel() }
        }
        // The Private chip (#124), as on the R1: one tap flips it, and it shows what the service sends back.
        modeChip = TextView(this).apply {
            textSize = 14f
            typeface = Typeface.DEFAULT_BOLD
            maxLines = 1
            gravity = Gravity.CENTER
            compoundDrawablePadding = dp(4)
            setPadding(dp(10), dp(6), dp(10), dp(6))
            minHeight = dp(48)
            // The width of the longer label, for both, so the bar doesn't jump on a flip.
            minWidth = (paint.measureText("Private: off") + sp(18) + dp(4) + 2 * dp(10) + 1).toInt()
            setOnClickListener {
                val c = radio.client
                if (c == null || !c.connected) return@setOnClickListener
                c.setPrivate(!c.mode.private)
            }
        }
        // The Channel name and the chip side by side; with large text, the chip goes under the
        // name, so a long name still shows.
        val largeText = resources.configuration.fontScale >= 1.3f
        val top = LinearLayout(this).apply {
            if (largeText) {
                orientation = LinearLayout.VERTICAL
                addView(channelName, LinearLayout.LayoutParams(full, wrap))
                addView(modeChip, LinearLayout.LayoutParams(wrap, wrap))
            } else {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                addView(channelName, LinearLayout.LayoutParams(0, wrap, 1f))
                addView(modeChip, LinearLayout.LayoutParams(wrap, wrap).apply { marginStart = dp(8) })
            }
        }
        whoIsOn = TextView(this).apply {
            textSize = 15f
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
        }
        modeLine = TextView(this).apply {
            textSize = 16f
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
            gravity = Gravity.CENTER
            setPadding(0, dp(4), 0, dp(4))
            visibility = View.GONE
        }
        word = TextView(this).apply {
            maxLines = 1
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            // Shrinks to fit one line: "NOT CONNECTED" on a 320 dp phone, or with large text.
            setAutoSizeTextTypeUniformWithConfiguration(24, 64, 2, TypedValue.COMPLEX_UNIT_SP)
        }
        talkerLine = TextView(this).apply {
            textSize = 28f
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            visibility = View.GONE
        }
        lineText = TextView(this).apply {
            textSize = 20f
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
            gravity = Gravity.CENTER
            visibility = View.GONE
        }
        note = TextView(this).apply {
            textSize = 15f
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
            gravity = Gravity.CENTER
            visibility = View.GONE
        }
        transcriptRows = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        transcriptScroll = ScrollView(this).apply {
            isVerticalScrollBarEnabled = true
            isScrollbarFadingEnabled = false
            addView(transcriptRows, FrameLayout.LayoutParams(full, wrap))
            visibility = View.GONE
        }
        talk = Button(this).apply {
            text = "HOLD TO TALK"
            contentDescription = "Hold to talk"
            maxLines = 2 // IN LINE, and "Tap to leave" under it (#727)
            isAllCaps = false
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(RadioState.WHITE)
            setAutoSizeTextTypeUniformWithConfiguration(16, 32, 1, TypedValue.COMPLEX_UNIT_SP)
            // The button, and over it the 3 s hold at OPEN, filling from the left (#728).
            holdFill = ClipDrawable(GradientDrawable().apply {
                cornerRadius = dp(28).toFloat()
                setColor(HOLD_FILL)
            }, Gravity.START, ClipDrawable.HORIZONTAL).apply { level = 0 }
            background = LayerDrawable(arrayOf(GradientDrawable().apply {
                cornerRadius = dp(28).toFloat()
                setColor(RadioState.TALK_BUTTON)
            }, holdFill))
            stateListAnimator = null
            setOnTouchListener { _, e ->
                when (e.actionMasked) {
                    MotionEvent.ACTION_DOWN -> pressed()
                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> released()
                }
                true
            }
        }
        openBand = TextView(this).apply {
            textSize = 20f
            typeface = Typeface.DEFAULT_BOLD
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            gravity = Gravity.CENTER
            setTextColor(RadioState.WHITE)
            setPadding(dp(12), dp(8), dp(12), dp(8))
            visibility = View.GONE
        }
        root.addView(openBand, LinearLayout.LayoutParams(full, wrap).apply { bottomMargin = dp(4) })
        root.addView(top, LinearLayout.LayoutParams(full, wrap))
        root.addView(whoIsOn, LinearLayout.LayoutParams(full, wrap))
        root.addView(modeLine, LinearLayout.LayoutParams(full, wrap))
        root.addView(word, LinearLayout.LayoutParams(full, sp(84)).apply { topMargin = dp(8) })
        root.addView(talkerLine, LinearLayout.LayoutParams(full, wrap))
        root.addView(lineText, LinearLayout.LayoutParams(full, wrap))
        root.addView(note, LinearLayout.LayoutParams(full, wrap))
        // The Transcripts take whatever height is left; the box holds that space when they're hidden,
        // so the talk button stays at the bottom, under the thumb.
        val transcriptBox = FrameLayout(this).apply {
            addView(transcriptScroll, FrameLayout.LayoutParams(full, full))
        }
        root.addView(transcriptBox, LinearLayout.LayoutParams(full, 0, 1f).apply { topMargin = dp(8) })
        root.addView(buildNoteBox(), LinearLayout.LayoutParams(full, wrap).apply { topMargin = dp(8) })
        root.addView(buildOpenSwitch(), LinearLayout.LayoutParams(full, wrap).apply { topMargin = dp(12) })
        // A big share of the height, on a small screen too.
        val buttonDp = (resources.configuration.screenHeightDp * 0.28f).toInt().coerceIn(120, 220)
        root.addView(talk, LinearLayout.LayoutParams(full, dp(buttonDp)).apply { topMargin = dp(12) })

        pairing = PairingScreen(this, qrPx = dp(220))
        pairingScroll = ScrollView(this).apply {
            isFillViewport = true
            addView(buildPairingBox(), FrameLayout.LayoutParams(full, wrap))
            visibility = View.GONE
        }
        frame = FrameLayout(this).apply {
            addView(root, FrameLayout.LayoutParams(full, full))
            addView(pairingScroll, FrameLayout.LayoutParams(full, full))
        }
        // Edge to edge on every version (Android 15 makes it so anyway): the state's colour goes
        // behind the bars, and the content keeps clear of them.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.setDecorFitsSystemWindows(false)
            @Suppress("DEPRECATION") // ignored from Android 15, where the bars are clear already
            window.statusBarColor = 0
            @Suppress("DEPRECATION")
            window.navigationBarColor = 0
            frame.setOnApplyWindowInsetsListener { v, insets ->
                // The keyboard too, so the Note field (#607) stays above it.
                val i = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
                v.setPadding(i.left, i.top, i.right, i.bottom)
                WindowInsets.CONSUMED
            }
        }
        setContentView(frame)
        show(RadioState.CONNECTING)
    }

    /**
     * Writing a Note (#607, docs/client-behaviour.md "Notes"): a one-line field, "Write a note",
     * and Send. Return sends too. Once 50 or fewer of the 500 characters are left, it counts
     * down. Off the Channel, or with the Account closed, both are greyed and do nothing.
     */
    private fun buildNoteBox(): LinearLayout {
        val wrap = LinearLayout.LayoutParams.WRAP_CONTENT
        noteField = EditText(this).apply {
            hint = "Write a note"
            contentDescription = "Write a note"
            isSingleLine = true
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            imeOptions = EditorInfo.IME_ACTION_SEND
            textSize = 17f
            minHeight = dp(48)
            setOnEditorActionListener { _, action, e ->
                val returnKey = e?.keyCode == KeyEvent.KEYCODE_ENTER && e.action == KeyEvent.ACTION_DOWN
                if (action == EditorInfo.IME_ACTION_SEND || returnKey) { sendNote(); true } else false
            }
            addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
                override fun afterTextChanged(s: Editable?) = showNoteBox()
            })
        }
        noteLeft = TextView(this).apply {
            textSize = 14f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            setPadding(dp(6), 0, dp(6), 0)
            visibility = View.GONE
        }
        noteSend = Button(this).apply {
            text = "Send"
            contentDescription = "Send the note"
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(RadioState.WHITE)
            minHeight = dp(48)
            minWidth = dp(72)
            background = GradientDrawable().apply { cornerRadius = dp(24).toFloat(); setColor(RadioState.TALK_BUTTON) }
            stateListAnimator = null
            setOnClickListener { sendNote() }
        }
        return LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            addView(noteField, LinearLayout.LayoutParams(0, wrap, 1f))
            addView(noteLeft, LinearLayout.LayoutParams(wrap, wrap))
            addView(noteSend, LinearLayout.LayoutParams(wrap, wrap).apply { marginStart = dp(8) })
        }
    }

    private fun sendNote() {
        val text = noteField.text.toString()
        if (!NoteOutbox.maySend(text)) return
        if (radio.sendNote(text)) noteField.setText("")
    }

    /**
     * The PUSH / OPEN switch (#656, docs/client-behaviour.md "Open mode"), by the talk button:
     * two halves, the one it's at filled. It starts at PUSH each time the app starts. OPEN asks
     * for the microphone first, if it hasn't got it.
     */
    private fun buildOpenSwitch(): LinearLayout {
        val wrap = LinearLayout.LayoutParams.WRAP_CONTENT
        fun side(label: String, open: Boolean) = TextView(this).apply {
            text = label
            textSize = 18f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            minHeight = dp(48)
            setOnClickListener { switchTo(open) }
        }
        pushSide = side("PUSH", false).apply { contentDescription = "Push to talk" }
        openSide = side("OPEN", true).apply { contentDescription = "Open: talk hands-free, everyone on the Channel can hear you" }
        return LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            addView(pushSide, LinearLayout.LayoutParams(0, wrap, 1f))
            addView(openSide, LinearLayout.LayoutParams(0, wrap, 1f).apply { marginStart = dp(8) })
        }
    }

    private fun switchTo(open: Boolean) {
        if (open && !radio.mayTalk()) { askForMicrophone(); return }
        radio.switchOpen(open)
    }

    /** The switch, the band and the talk button's words, as open mode is now. */
    private fun showOpen() {
        val o = radio.open
        fun paint(v: TextView, on: Boolean, fill: Int) {
            v.setTextColor(if (on) RadioState.WHITE else ink(0xDD))
            v.background = GradientDrawable().apply {
                cornerRadius = dp(24).toFloat()
                if (on) setColor(fill) else setStroke(dp(2), ink(0x88))
            }
            v.isSelected = on
        }
        paint(pushSide, !o.open, RadioState.TALK_BUTTON)
        paint(openSide, o.open, OPEN_RED)
        val band = o.band()
        openBand.text = band ?: ""
        openBand.visibility = if (band != null) View.VISIBLE else View.GONE
        openBand.background = GradientDrawable().apply {
            cornerRadius = dp(8).toFloat()
            setColor(if (o.showing) OPEN_RED else PAUSED_GREY)
            setStroke(dp(2), RadioState.WHITE) // shows on TALKING's red too
        }
        val words = o.button
        // Waiting in the Line (#694, #727, #728): the button reads IN LINE, with "Tap to leave",
        // held or let go, at PUSH or OPEN.
        val inLine = radio.inLine
        talk.text = if (inLine) inLineWords() else words ?: "HOLD TO TALK"
        talk.contentDescription = when {
            inLine -> "In line. Tap to leave"
            words == null -> "Hold to talk"
            words == OpenSwitch.HOLD_TO_PAUSE -> "Hold for 3 seconds to pause"
            else -> "Hold for 3 seconds to carry on"
        }
        // The 3 s hold, filling (#728): no sound until the pause or the carry on.
        holdFill.level = (o.fill(SystemClock.elapsedRealtime()) * 10_000).toInt()
    }

    /** The talk button in the Line: IN LINE, and under it, smaller, "Tap to leave". */
    private fun inLineWords(): CharSequence = SpannableStringBuilder(TakingTurns.IN_LINE).apply {
        val from = length
        append("\n").append(TakingTurns.TAP_TO_LEAVE)
        setSpan(RelativeSizeSpan(0.5f), from, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
    }

    /** The field, the countdown and Send, as the text and the Channel are now. */
    private fun showNoteBox() {
        val may = radio.mayWrite
        val text = noteField.text.toString()
        noteField.isEnabled = may
        noteField.alpha = if (may) 1f else 0.5f
        noteSend.isEnabled = may && NoteOutbox.maySend(text)
        noteSend.alpha = if (noteSend.isEnabled) 1f else 0.5f
        val left = NoteOutbox.countdown(text)
        noteLeft.text = left ?: ""
        noteLeft.contentDescription = left?.let { "$it characters left" }
        noteLeft.visibility = if (left != null) View.VISIBLE else View.GONE
        noteLeft.setTextColor(ink())
        noteField.setTextColor(ink())
        noteField.setHintTextColor(ink(0xAA))
    }

    /**
     * The pairing screen (#429) with the sign-in beneath it (#435): the Pairing code stays first,
     * then "Or sign in, if an Admin has added you", a name for the Radio (the phone's model to
     * start with, #427) and **Sign in**. Signed in with no Channels, its line and **Sign out**
     * take the code's place.
     */
    private fun buildPairingBox(): LinearLayout {
        val wrap = LinearLayout.LayoutParams.WRAP_CONTENT
        val full = LinearLayout.LayoutParams.MATCH_PARENT
        val white = RadioState.WHITE
        val faint = (white and 0x00FFFFFF) or (0xCC shl 24)
        fun button(label: String, onTap: () -> Unit) = Button(this).apply {
            text = label
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(RadioState.WHITE)
            minHeight = dp(56)
            background = GradientDrawable().apply { cornerRadius = dp(28).toFloat(); setColor(RadioState.TALK_BUTTON) }
            stateListAnimator = null
            setOnClickListener { onTap() }
        }
        emptyText = TextView(this).apply {
            textSize = 22f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(white)
            gravity = Gravity.CENTER
            setPadding(dp(8), dp(48), dp(8), 0)
        }
        emptyNote = TextView(this).apply {
            text = "Pop's Radio looks again every 15 seconds."
            textSize = 15f
            setTextColor(faint)
            gravity = Gravity.CENTER
        }
        emptySignOut = button("Sign out") { confirmSignOut() }
        nameField = EditText(this).apply {
            setText(Build.MODEL)
            hint = "Name for this Radio"
            contentDescription = "Name for this Radio"
            isSingleLine = true
            filters = arrayOf(InputFilter.LengthFilter(32))
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS
            setTextColor(white)
            setHintTextColor(faint)
            minHeight = dp(48)
        }
        signInButton = button("Sign in") {
            nameField.clearFocus()
            radio.signIn(nameField.text.toString())
        }
        signInNote = TextView(this).apply {
            textSize = 15f
            setTextColor(white)
            gravity = Gravity.CENTER
            visibility = View.GONE
        }
        signInBox = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(8), dp(16), dp(24))
            addView(TextView(context).apply {
                text = SignIn.OR_SIGN_IN
                textSize = 16f
                setTextColor(faint)
                gravity = Gravity.CENTER
            }, LinearLayout.LayoutParams(full, wrap))
            addView(TextView(context).apply {
                text = "Name for this Radio"
                textSize = 13f
                setTextColor(faint)
            }, LinearLayout.LayoutParams(full, wrap).apply { topMargin = dp(12) })
            addView(nameField, LinearLayout.LayoutParams(full, wrap))
            addView(signInButton, LinearLayout.LayoutParams(full, wrap).apply { topMargin = dp(8) })
            addView(signInNote, LinearLayout.LayoutParams(full, wrap).apply { topMargin = dp(8) })
        }
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(PAIRING_COLOUR)
            addView(pairing, LinearLayout.LayoutParams(full, wrap))
            addView(emptyText, LinearLayout.LayoutParams(full, wrap))
            addView(emptyNote, LinearLayout.LayoutParams(full, wrap).apply { topMargin = dp(12) })
            addView(emptySignOut, LinearLayout.LayoutParams(full, wrap).apply { setMargins(dp(16), dp(32), dp(16), dp(16)) })
            addView(signInBox, LinearLayout.LayoutParams(full, wrap))
        }
    }

    /** Sign out asks once (docs/client-behaviour.md "Signing in"). */
    private fun confirmSignOut() {
        AlertDialog.Builder(this)
            .setTitle("Sign out?")
            .setMessage(SignIn.SIGN_OUT_ASK)
            .setPositiveButton("Sign out") { _, _ -> radio.signOut() }
            .setNegativeButton("Cancel", null)
            .show()
    }

    // A swipe left or right changes Channel. Watched here, before the views, so it works over the
    // whole screen; a swipe that began on the talk button is never one.

    private val swipe by lazy { Swipe(minPx = dp(80).toFloat()) }
    private var downX = 0f
    private var downY = 0f
    private var mayBeSwipe = false

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        when (ev.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                downX = ev.rawX; downY = ev.rawY
                val r = android.graphics.Rect()
                talk.getGlobalVisibleRect(r)
                mayBeSwipe = !r.contains(ev.rawX.toInt(), ev.rawY.toInt()) && !radio.pairing
            }
            MotionEvent.ACTION_UP -> if (mayBeSwipe) {
                mayBeSwipe = false
                val step = swipe.step(ev.rawX - downX, ev.rawY - downY)
                if (step != null && !radio.buttonDown) {
                    // The views see it end as a cancel, so a swipe across the Channel name isn't a tap.
                    val cancel = MotionEvent.obtain(ev).apply { action = MotionEvent.ACTION_CANCEL }
                    super.dispatchTouchEvent(cancel)
                    cancel.recycle()
                    radio.changeChannel(step, "Swipe")
                    return true
                }
            }
        }
        return super.dispatchTouchEvent(ev)
    }

    /** The whole Channel list, the one it's on ticked, to pick from; and Leave. */
    private fun pickChannel() {
        val channels = radio.channels
        if (channels.isEmpty() || radio.buttonDown) return
        val names = channels.map { (if (it.ref == radio.ref) "✓ " else "    ") + "#${it.name}" }.toTypedArray()
        val signedIn = radio.signedIn
        AlertDialog.Builder(this)
            .apply {
                setCustomTitle(TextView(context).apply {
                    text = SpannableStringBuilder("Channels").apply {
                        setSpan(RelativeSizeSpan(1.3f), 0, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                        setSpan(StyleSpan(Typeface.BOLD), 0, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                        // While signed in, the Radio's settings say who and where (#435).
                        if (signedIn != null) append("\n").append(SignIn.signedInLine(signedIn))
                        // The Channel's Taking turns, read only (#694, docs/client-behaviour.md "Settings").
                        radio.client?.turns?.let { t ->
                            append("\n").append(t.settingsLine)
                            val from = length
                            append("\n").append(TakingTurns.SETTINGS_NOTE)
                            setSpan(RelativeSizeSpan(0.85f), from, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                        }
                    }
                    textSize = 15f
                    setPadding(dp(24), dp(20), dp(24), dp(8))
                })
            }
            .setItems(names) { _, i -> radio.pick(channels[i].ref) }
            .setNeutralButton("Leave") { _, _ -> radio.leave() }
            .apply { if (signedIn != null) setNegativeButton("Sign out") { _, _ -> confirmSignOut() } }
            .show()
    }

    // The talk button.

    private fun pressed() {
        if (radio.buttonDown) return
        // Closed, a press only buzzes and checks again (#465): it needn't ask for the microphone.
        if (!radio.mayTalk() && !radio.isClosed) { askForMicrophone(); return }
        radio.pressed()
    }

    private fun released() = radio.released()

    /**
     * The microphone, asked for at the first press, with why. Once Android won't ask again
     * (refused twice), the only way is the app's settings, so the button there opens them.
     */
    private fun askForMicrophone() {
        val prefs = getSharedPreferences("radio", MODE_PRIVATE)
        val settingsOnly = prefs.getBoolean(ASKED_MIC, false) && !shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO)
        AlertDialog.Builder(this)
            .setTitle("Talking needs the microphone")
            .setMessage("So the others on the Channel can hear you. Pop's Radio listens only while you hold the button, or while it's OPEN on the screen." +
                if (settingsOnly) "\n\nTurn on the microphone for Pop's Radio in its settings." else "")
            .setPositiveButton(if (settingsOnly) "Open settings" else "Continue") { _, _ ->
                if (settingsOnly) {
                    startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
                } else {
                    prefs.edit().putBoolean(ASKED_MIC, true).apply()
                    requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), MIC_REQUEST)
                }
            }
            .setNegativeButton("Not now", null)
            .show()
    }

    /**
     * Android 13's notification permission, asked for once, the first time it's on a Channel:
     * without it the notification that keeps it on the Channel isn't shown (#430).
     */
    private fun askForNotifications() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return
        val prefs = getSharedPreferences("radio", MODE_PRIVATE)
        if (prefs.getBoolean(ASKED_NOTIFY, false)) return
        prefs.edit().putBoolean(ASKED_NOTIFY, true).apply()
        requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), NOTIFY_REQUEST)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        val granted = grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED
        when (requestCode) {
            MIC_REQUEST -> {
                Log.i(TAG, "Microphone ${if (granted) "allowed" else "refused"}")
                if (granted) RadioService.micAllowed(this) // the service may now say it uses the microphone
                radio.dropNote = null
                setNote(if (granted) "Hold the button to talk" else "Talking needs the microphone")
            }
            NOTIFY_REQUEST -> Log.i(TAG, "Notifications ${if (granted) "allowed" else "refused"}")
        }
    }

    // Drawing.

    private fun show(state: RadioState) {
        val changed = state != shown
        val inkChanged = shown?.ink != state.ink
        shown = state
        // The Turn's countdown (#693): from 10 s left, the seconds beside TALKING, as large.
        val left = if (state == RadioState.TALKING) radio.ownCountdown() else null
        word.text = if (left != null) "${state.word} $left" else state.word
        word.contentDescription = if (left != null) "${state.word}, $left seconds left" else null
        if (pairingScroll.visibility != View.VISIBLE) frame.setBackgroundColor(state.colour)
        root.setBackgroundColor(state.colour)
        // LISTENING and WAIT name the Talker; READY says who else is open (#654).
        val who = if (state.namesTalker) radio.talkerLine else if (state == RadioState.READY) radio.whosOn.openLine() else null
        talkerLine.text = who ?: ""
        talkerLine.visibility = if (who != null) View.VISIBLE else View.GONE
        // The Line (#694): this Radio's place, "Next: Bob, Cat", or the Talker's "Bob is waiting".
        val line = radio.lineLine
        lineText.text = line ?: ""
        lineText.visibility = if (line != null) View.VISIBLE else View.GONE
        val channel = radio.channel
        channelName.text = if (channel.isEmpty()) "" else "#$channel ▾"
        channelName.contentDescription = if (channel.isEmpty()) null else "Channel $channel. Tap for your Channels"
        val names = radio.whosOn.lines()
        whoIsOn.text = if (names.isEmpty()) "" else "${names.size} on: ${names.joinToString(", ")}"
        // Why it's off the Channel stays up while it is; any other note goes with the state.
        when {
            state == RadioState.CONNECTING -> setNote(radio.dropNote)
            state == RadioState.NOT_CONNECTED -> setNote("Press again once connected")
            changed -> setNote(null)
        }
        // A Turn keeps the screen on, as the R1 stays bright while busy; so does being open,
        // since leaving the screen closes it (#656).
        if (state in PhoneRadio.BUSY || radio.open.showing) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        if (inkChanged) inkText()
        showMode()
        showNoteBox()
        showOpen()
    }

    /** A line under the state, such as "Nana ended (released)", until the state changes. */
    private fun setNote(text: String?) {
        note.text = text ?: ""
        note.visibility = if (text != null) View.VISIBLE else View.GONE
    }

    private fun ink() = shown?.ink ?: RadioState.WHITE
    private fun ink(alpha: Int) = (ink() and 0x00FFFFFF) or (alpha shl 24)

    private fun inkText() {
        word.setTextColor(ink())
        talkerLine.setTextColor(ink())
        lineText.setTextColor(ink())
        modeLine.setTextColor(ink())
        channelName.setTextColor(ink())
        whoIsOn.setTextColor(ink(0xDD))
        note.setTextColor(ink(0xDD))
        chipShows = null; showMode()
        showTranscripts()
    }

    private fun showMode() {
        val c = radio.client
        val private = c?.mode?.private ?: false
        modeChip.alpha = if (c?.connected == true) 1f else 0.5f
        if (chipShows != private) drawChip(private)
        val now = SystemClock.elapsedRealtime()
        // Private's banner, else "Taking turns is now Line up" (#694), else "Pop opened the Channel", each for 5 s (#654).
        val banner = c?.mode?.banner(now) ?: c?.turns?.notice(now) ?: radio.whosOn.openNotice(now)
        modeLine.text = banner ?: ""
        modeLine.visibility = if (banner != null) View.VISIBLE else View.GONE
    }

    private fun drawChip(private: Boolean) {
        chipShows = private
        val ink = if (private) RadioState.WHITE else ink(0xDD)
        modeChip.text = if (private) "Private: on" else "Private: off"
        modeChip.contentDescription = if (private) "Private is on: tap to transcribe" else "Private is off: tap for Private"
        modeChip.setTextColor(ink)
        val icon = getDrawable(if (private) R.drawable.ic_mode_locked else R.drawable.ic_mode_open)!!.mutate().apply {
            setTint(ink)
            setBounds(0, 0, sp(18), sp(18))
        }
        modeChip.setCompoundDrawables(icon, null, null, null)
        modeChip.background = GradientDrawable().apply {
            cornerRadius = dp(16).toFloat()
            if (private) setColor(RadioState.PRIVATE_CHIP) else setStroke(dp(1), ink)
        }
    }

    /** The list again, the closed or paused line where the newest sits: at most 21 short rows. */
    private fun showTranscripts() {
        transcriptRows.removeAllViews()
        drawnOn = LocalDate.now()
        lineShows = radio.steadyLine()
        lineShows?.let { transcriptRows.addView(steadyRow(it)) }
        val outbox = radio.outbox
        outbox.forEach { transcriptRows.addView(pendingRow(it)) }
        radio.transcripts.items.forEachIndexed { i, t -> transcriptRows.addView(transcriptRow(t, newest = i == 0)) }
        val empty = radio.transcripts.items.isEmpty() && lineShows == null && outbox.isEmpty()
        transcriptScroll.visibility = if (empty) View.GONE else View.VISIBLE
    }

    /**
     * A Note written here and not yet come back (#607): "✎ Pop: On my way  Sending…", greyed.
     * With no receipt after 5 s, "Not sent · tap to send again", and a tap sends it again.
     */
    private fun pendingRow(p: NoteOutbox.Pending) = TextView(this).apply {
        val sending = p.state == NoteOutbox.State.SENDING
        text = SpannableStringBuilder().apply {
            val byline = "${Transcript.NOTE_MARK} ${radio.known[radio.you] ?: "You"}"
            append("$byline: ${p.text}")
            setSpan(StyleSpan(Typeface.BOLD), 0, byline.length + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            append("  ")
            val from = length
            append(if (sending) "Sending…" else "Not sent · tap to send again")
            setSpan(RelativeSizeSpan(0.8f), from, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            setSpan(StyleSpan(Typeface.ITALIC), from, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        textSize = 16f
        setTextColor(ink(if (sending) 0x88 else 0xCC))
        setPadding(0, dp(4), dp(8), dp(6))
        if (!sending) {
            minHeight = dp(48) // a thumb-sized target
            contentDescription = "Not sent: ${p.text}. Tap to send again"
            setOnClickListener { radio.resendNote(p.id) }
        }
    }

    /** The closed or paused line: plain, in the older Transcripts' ink, with no colour of its own. */
    private fun steadyRow(line: String) = TextView(this).apply {
        text = line
        textSize = 16f
        setTypeface(typeface, Typeface.ITALIC)
        setTextColor(ink(0xCC))
        setPadding(0, dp(4), dp(8), 0)
    }

    /**
     * One Transcript as "7:51 **Pop:** Dinner's at six", or a Note as "7:52 **✎ Bob:** On my way"
     * (#606), the time small and faint; the newest larger and brighter. The words are plain text.
     */
    private fun transcriptRow(t: Transcript, newest: Boolean) = TextView(this).apply {
        text = SpannableStringBuilder().apply {
            t.at?.let { at ->
                append(SaidAt.label(at, System.currentTimeMillis()))
                setSpan(RelativeSizeSpan(0.8f), 0, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                setSpan(ForegroundColorSpan(ink(0xAA)), 0, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                append("  ")
            }
            val from = length
            append(t.line(radio.known))
            setSpan(StyleSpan(Typeface.BOLD), from, from + t.byline(radio.known).length + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        textSize = if (newest) 20f else 16f
        setTextColor(if (newest) ink() else ink(0xCC))
        setPadding(0, if (newest) dp(4) else dp(10), dp(8), 0)
    }

    private val tick = object : Runnable {
        override fun run() {
            showMode()
            // Past midnight ("Yesterday 7:51"), or the closed or paused line came or went (#465, #371).
            if (drawnOn != LocalDate.now() || radio.steadyLine() != lineShows) showTranscripts()
            ticker.postDelayed(this, 1_000)
        }
    }

    companion object {
        const val MIC_REQUEST = 1
        const val NOTIFY_REQUEST = 2
        const val ASKED_MIC = "asked_mic"
        const val ASKED_NOTIFY = "asked_notify"
        val PAIRING_COLOUR = 0xFF222222.toInt()
        /** The OPEN band and the switch at OPEN: the red light (RFC 0012). */
        val OPEN_RED = 0xFFD50000.toInt()
        /** The band while paused: the light out. */
        val PAUSED_GREY = 0xFF616161.toInt()
        /** The 3 s hold's fill over the talk button (#728): white, half see-through. */
        val HOLD_FILL = 0x80FFFFFF.toInt()
        /** The Custom Tabs protocol's session extra: present, even null, opens the page as a Custom Tab. */
        const val CUSTOM_TAB_SESSION = "android.support.customtabs.extra.SESSION"
        const val TAG = PhoneRadio.TAG
    }
}
