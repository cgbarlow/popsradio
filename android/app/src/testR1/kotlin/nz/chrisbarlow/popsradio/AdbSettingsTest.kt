package nz.chrisbarlow.popsradio

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * The R1's test settings (#557): `service`, `mic` and `codec` are taken only from the
 * adb-only entry point, never from an intent any app can send to the exported radio screen.
 */
class AdbSettingsTest {
    private val asked = mapOf("service" to "wss://example.invalid/", "mic" to "tone", "codec" to "1")
    private val builtIn = "wss://pops-api.chrisbarlow.nz"

    @Test fun theLauncherIntentsExtrasAreIgnored() {
        val e = AdbSettings.edits(AdbSettings.Entry.LAUNCHER, debug = true) { asked[it] }
        assertEquals(emptyMap<String, String?>(), e.set)
        assertEquals(listOf("service", "mic", "codec"), e.ignored)
    }

    @Test fun theAdbEntryPointTakesThem() {
        val e = AdbSettings.edits(AdbSettings.Entry.ADB, debug = true) { asked[it] }
        assertEquals(mapOf("service" to "wss://example.invalid", "mic" to "tone", "codec" to "1"), e.set)
        assertTrue(e.ignored.isEmpty() && e.refused.isEmpty())
    }

    @Test fun defaultForgetsTheService() =
        assertEquals(mapOf("service" to null), AdbSettings.edits(AdbSettings.Entry.ADB, debug = true) { if (it == "service") "default" else null }.set)

    @Test fun aReleaseBuildTakesNoServiceButStillTakesMicAndCodec() {
        val e = AdbSettings.edits(AdbSettings.Entry.ADB, debug = false) { asked[it] }
        assertEquals(mapOf("mic" to "tone", "codec" to "1"), e.set)
        assertEquals(listOf("service"), e.refused)
    }

    @Test fun aServiceThatIsntWssIsRefused() {
        for (bad in listOf("ws://192.168.178.141:8803", "http://127.0.0.1:8803", "ws://127.0.0.1.evil.example", "ws://127.0.0.1@evil.example",
            "ws://localhost:8803", "ws://10.0.2.2:8787", "wss://", "not a url", "")) {
            val e = AdbSettings.edits(AdbSettings.Entry.ADB, debug = true) { if (it == "service") bad else null }
            assertEquals(bad, emptyMap<String, String?>(), e.set)
            assertEquals(bad, listOf("service"), e.refused)
        }
    }

    @Test fun wssAndTheAdbReverseRouteAreTaken() {
        for (good in listOf("wss://pops-api.chrisbarlow.nz", "wss://example.invalid", "ws://127.0.0.1:8803", "ws://127.0.0.1"))
            assertTrue(good, AdbSettings.serviceAllowed(good))
    }

    @Test fun anUnknownMicOrCodecIsRefused() {
        val e = AdbSettings.edits(AdbSettings.Entry.ADB, debug = true) { mapOf("mic" to "loud", "codec" to "7")[it] }
        assertEquals(emptyMap<String, String?>(), e.set)
        assertEquals(listOf("mic", "codec"), e.refused)
    }

    @Test fun theServiceInUseIsTheRememberedOneOnlyIfAllowedAndDebug() {
        assertEquals("ws://127.0.0.1:8803", AdbSettings.service(debug = true, remembered = "ws://127.0.0.1:8803", builtIn = builtIn))
        // One remembered before #557, from any app, isn't used.
        assertEquals(builtIn, AdbSettings.service(debug = true, remembered = "ws://192.168.178.141:8803", builtIn = builtIn))
        assertEquals(builtIn, AdbSettings.service(debug = false, remembered = "wss://example.invalid", builtIn = builtIn))
        assertEquals(builtIn, AdbSettings.service(debug = true, remembered = null, builtIn = builtIn))
    }

    /** The adb-only entry point: a receiver only a caller holding DUMP can reach, which `adb shell` holds and apps don't. */
    @Test fun theReceiverIsGuardedByDump() {
        val manifest = File("src/r1/AndroidManifest.xml").readText()
        val receiver = Regex("<receiver[^>]*AdbSettingsReceiver[^>]*>").find(manifest)?.value ?: ""
        assertTrue(receiver, receiver.contains("android:permission=\"android.permission.DUMP\""))
        assertTrue("no intent filter: reached only by its name", receiver.endsWith("/>"))
    }
}
