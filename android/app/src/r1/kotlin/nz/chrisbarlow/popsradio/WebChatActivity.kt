package nz.chrisbarlow.popsradio

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Rect
import android.media.MediaRecorder
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.TextUtils
import android.util.Log
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.view.inputmethod.InputMethodManager
import android.webkit.CookieManager
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.LinearLayout
import android.widget.TextView
import java.io.ByteArrayOutputStream
import java.util.concurrent.Executors
import kotlin.math.hypot

/**
 * A web chat on the R1 (#754), full screen: the page, and a line above it that says what the side
 * button is doing. Talking is push to talk from the side button (F9) only: hold it, speak, let go,
 * and the words go to [chat] as a message.
 *
 * The words come from the Channel service's `/transcribe` with no Channel, which only answers with
 * them and sends nothing to any Member (docs/protocol.md "Transcripts"), signed with the Radio key.
 * They count towards the Account's daily transcribed minutes. The radio is off the Channel
 * while this screen is in front, so the side button does one thing at a time.
 *
 * A press that finds the screen asleep only wakes it: hold again to talk.
 */
abstract class WebChatActivity(private val chat: WebChat) : Activity() {
    private lateinit var web: Page
    private lateinit var line: TextView
    /** Holds the focus while the page mustn't: see [Page]. */
    private lateinit var rest: View
    private lateinit var keys: RadioKeys
    private lateinit var link: RadioLink
    private val main = Handler(Looper.getMainLooper())
    private val net = Executors.newSingleThreadExecutor() // one at a time, so messages go in the order spoken

    private var mic: MicSource? = null
    /** The press being recorded, or null while the button is up. */
    private var pcm: ByteArrayOutputStream? = null
    /** The page didn't open, such as the Mac mini's away from home: opening the screen again tries again. */
    private var failed = false
    /** The open chat's or session's name, and the page it was read from. */
    private var shown: String? = null
    private var titled: String? = null
    /** The line is showing the name, not news about a press. */
    private var idle = false
    /** Presses whose words haven't come back yet. */
    private var waiting = 0

    @SuppressLint("SetJavaScriptEnabled") // the chat page needs it, and only it and its sign-in open in here
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        keys = RadioKeys(this)
        val service = AdbSettings.service(BuildConfig.DEBUG, getSharedPreferences("radio", MODE_PRIVATE).getString(AdbSettings.SERVICE, null), BuildConfig.SERVICE_URL)
        link = RadioLink(service, keys, OkHttpLink())
        line = TextView(this).apply {
            textSize = 16f
            gravity = Gravity.CENTER
            ellipsize = TextUtils.TruncateAt.END
            setTextColor(Color.WHITE)
            setPadding(16, 12, 16, 12)
        }
        web = Page(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    if (!request.isForMainFrame || chat.staysInside(request.url.toString())) return false
                    if (request.url.scheme == "https" || request.url.scheme == "http") {
                        try {
                            startActivity(Intent(Intent.ACTION_VIEW, request.url))
                        } catch (_: ActivityNotFoundException) {
                            say("No browser to open that link")
                        }
                    }
                    return true
                }

                override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) { failed = false }

                override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                    if (request.isForMainFrame) { failed = true; Log.w(TAG, "${chat.name} didn't open: ${error.description}") }
                }

                override fun onPageFinished(view: WebView, url: String) = arrived()

                // claude.ai moves from its sign-in to the chat without loading a page.
                override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) = arrived()
            }
        }
        rest = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            isFocusableInTouchMode = true
            defaultFocusHighlightEnabled = false
            addView(line, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
            addView(web, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
        }
        setContentView(rest)
        say("Opening ${chat.name}…")
        web.loadUrl(chat.url)
    }

    override fun onStart() {
        super.onStart()
        if (failed) web.loadUrl(chat.url)
        // Open before the press, as on the radio screen: opening takes about 200 ms on the R1.
        fullScreen()
        main.post(name)
        mic = MicSource(MediaRecorder.AudioSource.VOICE_COMMUNICATION, "VOICE_COMMUNICATION", { FrameHeader.CODEC_PCM }).also { it.open() }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) fullScreen()
    }

    /** No status or navigation bar, as on the radio screen (#111): a swipe from the edge shows them for a moment. */
    private fun fullScreen() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
        window.insetsController?.apply {
            hide(WindowInsets.Type.systemBars())
            systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
    }

    override fun onStop() {
        main.removeCallbacks(name)
        // Left, or the screen went off, mid-press: what was said is dropped, never sent half finished.
        if (pcm != null) { main.removeCallbacks(collect); pcm = null; mic?.discard(); ready() }
        mic?.close()
        mic = null
        keepOn()
        CookieManager.getInstance().flush() // stay signed in across restarts
        super.onStop()
    }

    override fun onDestroy() {
        net.shutdown()
        web.destroy()
        super.onDestroy()
    }

    @Deprecated("Activity.onBackPressed is fine on a plain Activity")
    override fun onBackPressed() {
        if (web.canGoBack()) web.goBack() else finish()
    }

    // Caught here, before the page sees it. F9 is the side button, and only F9 (tools/r1/magisk-module-ptt).
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.keyCode != KeyEvent.KEYCODE_F9) return super.dispatchKeyEvent(event)
        if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) pressed()
        if (event.action == KeyEvent.ACTION_UP) released()
        return true
    }

    private fun pressed() {
        if (pcm != null) return
        val m = mic ?: return
        if (!chat.isChat(web.url)) { say("Sign in first, then hold the side button"); return }
        web.keyboardAway(rest)
        pcm = ByteArrayOutputStream()
        m.start()
        main.postDelayed(collect, COLLECT_MS)
        say("Listening…", RadioState.TALKING.colour)
        keepOn()
    }

    /** Takes the Frames so far: [MicSource] keeps only the last second. Stops by itself at [MAX_BYTES]. */
    private val collect = object : Runnable {
        override fun run() {
            take()
            if ((pcm?.size() ?: return) >= MAX_BYTES) released() else main.postDelayed(this, COLLECT_MS)
        }
    }

    private fun take() { mic?.drain()?.forEach { pcm?.write(it.pcm) } }

    private fun released() {
        if (pcm == null) return
        main.removeCallbacks(collect)
        mic?.stop()
        take()
        val audio = pcm!!.toByteArray()
        pcm = null
        if (audio.size < MIN_BYTES) { ready(); keepOn(); return }
        say("Getting the words…")
        waiting++
        keepOn()
        net.execute {
            val (words, problem) = words(OwnTurnCollector.wav(audio))
            main.post {
                waiting--
                if (isDestroyed) return@post
                keepOn()
                when {
                    problem != null -> say(problem)
                    words.isNullOrEmpty() -> say("Didn't catch that. Try again")
                    else -> send(words)
                }
            }
        }
    }

    /** The words in [wav], or what went wrong. Blocks, so on [net]. */
    private fun words(wav: ByteArray): Pair<String?, String?> {
        // TEMPORARY(hack day): the shared test token, inside the signed query.
        val post = { Transcriber.post(link.wordsUrl(BuildConfig.TEST_TOKEN, wav), wav) }
        return try {
            val words = try {
                post()
            } catch (e: Transcriber.Refused) {
                if (!e.clock) throw e
                link.learnDate(e.date) // RFC 0003 "Clocks": the service's time, and once more
                post()
            }
            words to null
        } catch (e: Transcriber.Refused) {
            Log.w(TAG, "The words were refused: ${e.message}")
            null to WebChat.refused(e.status)
        } catch (e: Exception) {
            Log.w(TAG, "Couldn't get the words: ${e.message}")
            null to "Can't reach the service. Try again"
        }
    }

    private fun send(words: String) {
        // Asked again: the page may have gone to its sign-in since the press.
        if (!chat.isChat(web.url)) { say("Not sent: sign in first"); return }
        web.evaluateJavascript(chat.script(words)) { answer(it, PRESSES) }
    }

    /** What the page said. Typed but not sent: the page's send button may need a moment, so try it [presses] more times. */
    private fun answer(answer: String?, presses: Int) {
        if (isDestroyed) return
        WebChat.opens(answer)?.let { if (chat.staysInside(it)) web.loadUrl(it) else say(chat.nowhere); return }
        when (WebChat.sent(answer)) {
            WebChat.Sent.SENT -> ready()
            WebChat.Sent.TYPED ->
                if (presses == 0) say(WAITING)
                else main.postDelayed({
                    if (isDestroyed || !chat.isChat(web.url)) return@postDelayed
                    web.evaluateJavascript(chat.press) { answer(it, presses - 1) }
                }, PRESS_MS)
            WebChat.Sent.FILLED -> say("Your words are in the box")
            WebChat.Sent.BUSY -> say(WAITING)
            WebChat.Sent.NO_PAGE -> say(chat.nowhere)
        }
    }

    /** On another page: its name and its fit now, not at the next look. */
    private fun arrived() {
        ready()
        if (mic == null) return // stopped: onStart looks
        main.removeCallbacks(name)
        main.post(name)
    }

    private fun ready() {
        if (pcm != null || waiting > 0) return // a press says its own
        say(when {
            failed -> "Can't reach ${chat.name}"
            chat.isChat(web.url) -> shown?.takeIf { titled == web.url } ?: chat.name
            else -> "Sign in to ${chat.name}"
        })
        idle = true
        line.maxLines = 1
        if (!failed && chat.needsNoName(web.url)) line.visibility = View.GONE
    }

    /** Keeps the name on the line right, and the page fitted: the page has it late, and changes it without saying so. */
    private val name = object : Runnable {
        override fun run() {
            val url = web.url
            chat.fit?.let { web.evaluateJavascript(it, null) }
            if (chat.isChat(url)) web.evaluateJavascript(chat.title) {
                if (isDestroyed || url != web.url) return@evaluateJavascript
                shown = WebChat.titled(it)
                titled = url
                if (idle) ready()
            }
            main.postDelayed(this, NAME_MS)
        }
    }

    private fun say(words: String, colour: Int = Color.rgb(0x1C, 0x1C, 0x1C)) {
        // Another press is being recorded: an earlier one's news mustn't cover "Listening".
        if (pcm != null && colour != RadioState.TALKING.colour) return
        idle = false
        line.maxLines = 3
        line.visibility = View.VISIBLE
        line.text = words
        line.setBackgroundColor(colour)
    }

    /** The screen stays on from the press until its words are back. */
    private fun keepOn() {
        if (pcm != null || waiting > 0) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    /**
     * The page, with the keyboard only when a finger taps a text box. The pages keep their box
     * focused, and put the spoken words in it, and can ask for the keyboard themselves. Android
     * shows it only for the view with its focus, so the page gets that focus only from such a tap.
     */
    private class Page(context: Context) : WebView(context) {
        private var typing = false
        private var downX = 0f
        private var downY = 0f
        private var looks = 0
        private val slop = ViewConfiguration.get(context).scaledTouchSlop
        private val ime = context.getSystemService(InputMethodManager::class.java)

        /** Any touch, and the page itself, asks for this. */
        override fun requestFocus(direction: Int, previouslyFocusedRect: Rect?): Boolean =
            typing && super.requestFocus(direction, previouslyFocusedRect)

        @SuppressLint("ClickableViewAccessibility") // only watches: the page still handles the tap
        override fun onTouchEvent(event: MotionEvent): Boolean {
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> { removeCallbacks(look); downX = event.x; downY = event.y }
                MotionEvent.ACTION_UP ->
                    if (!typing && event.eventTime - event.downTime < ViewConfiguration.getLongPressTimeout() &&
                        hypot(event.x - downX, event.y - downY) < slop) {
                        looks = LOOKS
                        postDelayed(look, LOOK_MS)
                    }
            }
            return super.onTouchEvent(event)
        }

        /** After a tap: was it on a text box? The page takes a moment to say, longest for its first touch. */
        private val look = object : Runnable {
            override fun run() {
                if (hitTestResult.type == HitTestResult.EDIT_TEXT_TYPE) {
                    typing = true
                    requestFocus()
                    postDelayed({ if (typing) ime.showSoftInput(this@Page, 0) }, SHOW_MS) // a box already focused doesn't ask again
                } else if (--looks > 0) {
                    postDelayed(this, LOOK_MS)
                }
            }
        }

        /** Until the next tap on a text box. [rest] takes the focus. */
        fun keyboardAway(rest: View) {
            typing = false
            removeCallbacks(look)
            ime.hideSoftInputFromWindow(windowToken, 0)
            rest.requestFocus()
        }

        private companion object {
            const val SHOW_MS = 150L
            const val LOOK_MS = 100L
            const val LOOKS = 5
        }
    }

    companion object {
        const val TAG = "PopsWebChat"
        private const val WAITING = "Not sent yet. Your words are in the box"
        private const val PRESSES = 10
        private const val PRESS_MS = 250L
        private const val COLLECT_MS = 200L
        private const val NAME_MS = 1500L
        private const val BYTES_PER_SECOND = MicSource.RATE * 2
        private const val MAX_BYTES = 60 * BYTES_PER_SECOND // /transcribe takes at most 62 s
        private const val MIN_BYTES = BYTES_PER_SECOND / 4 // a knock of the button, not speech
    }
}

/** Ruru's web chat. */
class RuruActivity : WebChatActivity(WebChat.Ruru)

/** Claude on the web. */
class ClaudeActivity : WebChatActivity(WebChat.Claude)

/** The Mac mini's start page, and the services it links to. */
class MacMiniActivity : WebChatActivity(WebChat.MacMini)
