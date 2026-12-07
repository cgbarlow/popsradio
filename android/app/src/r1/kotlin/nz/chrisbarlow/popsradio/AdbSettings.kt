package nz.chrisbarlow.popsradio

import java.net.URI

/**
 * The R1's test settings (#557), set only from adb, through [AdbSettingsReceiver]:
 *
 *   adb shell am broadcast -n nz.chrisbarlow.popsradio/.AdbSettingsReceiver --es service ws://127.0.0.1:8803
 *   adb shell am broadcast -n nz.chrisbarlow.popsradio/.AdbSettingsReceiver --es mic tone    # or voice, mic
 *   adb shell am broadcast -n nz.chrisbarlow.popsradio/.AdbSettingsReceiver --es codec 1     # or 0
 *
 * The receiver needs `android.permission.DUMP`, which `adb shell` holds and apps don't. The
 * radio screen is exported, since it's the launcher's, so the same extras on an intent to it
 * are ignored: no app on the R1 can point it at another Channel service or swap its microphone.
 *
 * `service` is a debug build's only, and must be `wss://`, or `ws://127.0.0.1` (the
 * `adb reverse` route to `wrangler dev`); `default` puts it back. Plain Kotlin, tested on the JVM.
 */
object AdbSettings {
    const val SERVICE = "service"
    const val MIC = "mic"
    val KEYS = listOf(SERVICE, MIC, SendCodec.PREF)
    val MICS = setOf("voice", "mic", "tone")

    /** Where the extras came from: an intent to the exported radio screen, or the adb-only receiver. */
    enum class Entry { LAUNCHER, ADB }

    /**
     * [set]: the remembered settings to change, to a value or null to forget it.
     * [ignored]: extras that came the wrong way. [refused]: extras with a value not taken.
     */
    data class Edits(val set: Map<String, String?>, val ignored: List<String> = emptyList(), val refused: List<String> = emptyList())

    fun edits(entry: Entry, debug: Boolean, extra: (String) -> String?): Edits {
        if (entry != Entry.ADB) return Edits(emptyMap(), ignored = KEYS.filter { extra(it) != null })
        val set = mutableMapOf<String, String?>()
        val refused = mutableListOf<String>()
        extra(SERVICE)?.let {
            when {
                !debug -> refused += SERVICE
                it == "default" -> set[SERVICE] = null
                serviceAllowed(it) -> set[SERVICE] = it.trimEnd('/')
                else -> refused += SERVICE
            }
        }
        extra(MIC)?.let { if (it in MICS) set[MIC] = it else refused += MIC }
        extra(SendCodec.PREF)?.let { s -> SendCodec.parse(s)?.let { set[SendCodec.PREF] = it.toString() } ?: run { refused += SendCodec.PREF } }
        return Edits(set, refused = refused)
    }

    /** `wss://` to any host, or `ws://127.0.0.1`, the `adb reverse` route, as iOS's `ChannelAddress` takes. */
    fun serviceAllowed(url: String): Boolean {
        val u = try { URI(url.trim()) } catch (e: Exception) { return false }
        if (u.rawUserInfo != null || u.host.isNullOrEmpty()) return false
        return when (u.scheme) {
            "wss" -> true
            "ws" -> u.host == "127.0.0.1"
            else -> false
        }
    }

    /** The Channel service to use: a [debug] build's [remembered] one if it's allowed, else the [builtIn] one. */
    fun service(debug: Boolean, remembered: String?, builtIn: String): String =
        remembered?.takeIf { debug && serviceAllowed(it) } ?: builtIn
}
