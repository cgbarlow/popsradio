package nz.chrisbarlow.popsradio

/**
 * The phone's test settings, set over adb in a debug build only:
 *
 *   adb shell am start -n nz.chrisbarlow.popsradio/.MainActivity --es service ws://10.0.2.2:8787
 *   adb shell am start -n nz.chrisbarlow.popsradio/.MainActivity --es mic tone
 *   adb shell am start -n nz.chrisbarlow.popsradio/.MainActivity --es signin http://10.0.2.2:8799/radio/sign-in
 *
 * `default` puts `service` or `signin` back. A release build ignores the extras and anything a
 * debug build remembered, so whoever starts its activity can't change where it connects, where
 * it signs in, or what its microphone sends. Plain Kotlin, so the rule is tested on the JVM.
 */
object TestExtras {
    /** The remembered settings an intent's [extra]s change: a value, or null to forget it. None unless [debug]. */
    fun edits(debug: Boolean, extra: (String) -> String?): Map<String, String?> {
        if (!debug) return emptyMap()
        val e = mutableMapOf<String, String?>()
        extra("service")?.let { e["service"] = if (it == "default") null else it.trimEnd('/') }
        extra("mic")?.let { e["mic"] = it }
        extra("signin")?.let { e["signin"] = if (it == "default") null else it }
        return e
    }

    data class Settings(val testTone: Boolean, val signInUrl: String, val serviceUrl: String)

    /** What the Radio uses: the [remembered] test settings in a [debug] build, the built-in ones otherwise. */
    fun settings(debug: Boolean, remembered: (String) -> String?, signInUrl: String, serviceUrl: String) = Settings(
        testTone = debug && remembered("mic") == "tone",
        signInUrl = (if (debug) remembered("signin") else null) ?: signInUrl,
        serviceUrl = (if (debug) remembered("service") else null) ?: serviceUrl,
    )
}
