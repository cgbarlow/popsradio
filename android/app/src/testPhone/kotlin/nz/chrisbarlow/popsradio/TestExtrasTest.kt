package nz.chrisbarlow.popsradio

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The phone's test settings: honoured in a debug build, ignored in a release build. */
class TestExtrasTest {
    private val signIn = "https://popsradio.chrisbarlow.nz/radio/sign-in"
    private val service = "wss://pops-api.chrisbarlow.nz"
    private val asked = mapOf("service" to "ws://10.0.2.2:8787/", "mic" to "tone", "signin" to "http://10.0.2.2:8799/radio/sign-in")

    @Test fun aDebugBuildTakesTheExtras() =
        assertEquals(mapOf("service" to "ws://10.0.2.2:8787", "mic" to "tone", "signin" to "http://10.0.2.2:8799/radio/sign-in"),
            TestExtras.edits(debug = true) { asked[it] })

    @Test fun defaultForgetsServiceAndSignIn() =
        assertEquals(mapOf("service" to null, "signin" to null), TestExtras.edits(debug = true) { if (it == "mic") null else "default" })

    @Test fun aReleaseBuildTakesNoExtras() {
        val read = mutableListOf<String>()
        assertEquals(emptyMap<String, String?>(), TestExtras.edits(debug = false) { read += it; asked[it] })
        assertTrue(read.isEmpty())
    }

    @Test fun aDebugBuildUsesWhatItRemembers() {
        val s = TestExtras.settings(debug = true, { mapOf("service" to "ws://10.0.2.2:8787", "mic" to "tone", "signin" to "http://x/radio/sign-in")[it] }, signIn, service)
        assertEquals(TestExtras.Settings(testTone = true, signInUrl = "http://x/radio/sign-in", serviceUrl = "ws://10.0.2.2:8787"), s)
    }

    @Test fun aDebugBuildWithNothingRememberedUsesTheBuiltInOnes() =
        assertEquals(TestExtras.Settings(false, signIn, service), TestExtras.settings(debug = true, { null }, signIn, service))

    @Test fun aReleaseBuildIgnoresAnythingRemembered() {
        val s = TestExtras.settings(debug = false, { mapOf("service" to "wss://elsewhere", "mic" to "tone", "signin" to "https://elsewhere/sign-in")[it] }, signIn, service)
        assertEquals(TestExtras.Settings(testTone = false, signInUrl = signIn, serviceUrl = service), s)
        assertFalse(s.testTone)
    }
}
