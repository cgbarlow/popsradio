package nz.chrisbarlow.popsradio

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.media.AudioManager
import android.os.Bundle
import android.view.Gravity
import android.widget.Button
import android.widget.LinearLayout
import android.widget.Toast

/**
 * The R1's home screen: three big buttons, our radio, Ruru's web chat ([RuruActivity])
 * and the Claude app (#754). It replaces Olauncher.
 *
 * Make it the home app:  adb shell cmd role add-role-holder android.app.role.HOME nz.chrisbarlow.popsradio 0
 * Settings and the power menu stay in Quick Settings (swipe down twice).
 */
class HomeActivity : Activity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        applyVolumes()
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.rgb(0x1C, 0x1C, 0x1C))
            setPadding(24, 24, 24, 24)
        }
        root.addView(bigButton("Pop's Radio", Color.rgb(0xE8, 0x6A, 0x1C)) {
            startActivity(Intent(this, MainActivity::class.java))
        }, weighted(3f))
        root.addView(bigButton("Ruru", Color.rgb(0x2F, 0x5D, 0x50)) {
            startActivity(Intent(this, RuruActivity::class.java))
        }, weighted(2f).apply { topMargin = 24 })
        root.addView(bigButton("Claude", Color.rgb(0x44, 0x44, 0x44)) {
            val claude = packageManager.getLaunchIntentForPackage(CLAUDE)
            if (claude != null) startActivity(claude)
            else Toast.makeText(this, "Claude isn't installed", Toast.LENGTH_SHORT).show()
        }, weighted(2f).apply { topMargin = 24 })
        setContentView(root)
    }

    /**
     * The same sound levels on every R1, set each time the home screen starts (so at
     * every boot), with the ringer off vibrate and silent.
     */
    private fun applyVolumes() {
        val audio = getSystemService(AudioManager::class.java)
        try {
            if (audio.ringerMode != AudioManager.RINGER_MODE_NORMAL) audio.ringerMode = AudioManager.RINGER_MODE_NORMAL
        } catch (e: SecurityException) {
            // Changing the ringer while Do Not Disturb is on needs extra permission; leave it.
        }
        for ((stream, level) in VOLUMES) {
            audio.setStreamVolume(stream, level.coerceIn(audio.getStreamMinVolume(stream), audio.getStreamMaxVolume(stream)), 0)
        }
    }

    // Home is the bottom of the stack: Back does nothing here.
    @Deprecated("Activity.onBackPressed is fine on a plain Activity")
    override fun onBackPressed() = Unit

    private fun bigButton(label: String, colour: Int, onTap: () -> Unit) = Button(this).apply {
        text = label
        isAllCaps = false
        textSize = 30f
        typeface = Typeface.DEFAULT_BOLD
        setTextColor(Color.WHITE)
        gravity = Gravity.CENTER
        background = GradientDrawable().apply { setColor(colour); cornerRadius = 36f }
        setOnClickListener { onTap() }
    }

    private fun weighted(weight: Float) =
        LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, weight)

    companion object {
        /** The Claude app for Android. */
        const val CLAUDE = "com.anthropic.claude"

        /** Stream to level. Media 19 of 25 was tested as clear and loud enough on the hack day. */
        val VOLUMES = listOf(
            AudioManager.STREAM_MUSIC to 19,        // of 25: our app
            AudioManager.STREAM_RING to 5,          // of 7: never 0, or Android switches to vibrate
            AudioManager.STREAM_NOTIFICATION to 5,  // of 7
            AudioManager.STREAM_ALARM to 5,         // of 7
            AudioManager.STREAM_VOICE_CALL to 3,    // of 5
            // No STREAM_SYSTEM: on the R1 it is linked to ring, so setting it moves ring too.
        )
    }
}
