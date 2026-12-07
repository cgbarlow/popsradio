package nz.chrisbarlow.popsradio

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log

/**
 * The adb-only way in for the R1's test settings (#557, [AdbSettings]). The manifest guards it
 * with `android.permission.DUMP`, which `adb shell` holds and apps don't, and gives it no intent
 * filter, so it's reached only by name:
 *
 *   adb shell am broadcast -n nz.chrisbarlow.popsradio/.AdbSettingsReceiver --es mic tone
 *
 * It remembers what it's told, and an open radio screen takes it at once.
 */
class AdbSettingsReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val e = AdbSettings.edits(AdbSettings.Entry.ADB, BuildConfig.DEBUG) { intent.getStringExtra(it) }
        for (k in e.refused) Log.w(TAG, "Refused --es $k ${intent.getStringExtra(k)}: " + when (k) {
            AdbSettings.SERVICE -> if (BuildConfig.DEBUG) "use wss://, ws://127.0.0.1 or default" else "a release build uses the built-in service"
            AdbSettings.MIC -> "use voice, mic or tone"
            else -> "use 0 or 1"
        })
        val prefs = context.getSharedPreferences("radio", Context.MODE_PRIVATE).edit()
        for ((k, v) in e.set) when {
            v == null -> prefs.remove(k)
            k == SendCodec.PREF -> prefs.putInt(k, v.toInt())
            else -> prefs.putString(k, v)
        }
        prefs.commit()
        if (e.set.isNotEmpty()) Log.i(TAG, "Set over adb: " + e.set.entries.joinToString { "${it.key} ${it.value ?: "default"}" })
        changed?.invoke() // on the main thread, as onReceive is
    }

    companion object {
        const val TAG = "PopsRadio"
        /** The open radio screen, told to read the settings again. Set and read on the main thread. */
        var changed: (() -> Unit)? = null
    }
}
