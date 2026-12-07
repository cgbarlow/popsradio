package nz.chrisbarlow.popsradio

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.util.Log
import org.json.JSONObject
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/**
 * A Turn on another Channel of the R1's list, from the service's `elsewhere` message (#507,
 * RFC 0009, docs/protocol.md "elsewhere"). The R1 stays on one Channel all day, so the service
 * tells it about the others on the connection it already holds. It needs no lookup: the message
 * carries the Talker's name and the words. Plain Kotlin, read the same way as core/elsewhere.c,
 * so the R1 and the puck say the same thing.
 */
data class Elsewhere(
    /** The other Channel, as the Radio's Channel list has it. */
    val ref: String,
    /** `transcript` (true) or `turn` (false). */
    val transcript: Boolean,
    /** The Turn's id. */
    val turn: String,
    /** The Talker's name, as `talking` has it. */
    val name: String,
    /** `transcript` only: when the Turn ended, in ms since 1970. 0 for a `turn`. */
    val at: Long = 0,
    /** `transcript` only: the words, cut to [WORDS_CHARS] with "…", or null for none. */
    val text: String? = null,
    /** A quiet update: the line changes, with no tone and no brighter screen. */
    val quiet: Boolean = false,
) {
    /**
     * The body, as docs/client-behaviour.md's Notifications table has it for `elsewhere`:
     * "Pat is talking", "Pat: Dinner's ready", or "Pat spoke". A Private Turn never shows words.
     */
    fun body(private: Boolean = false): String = when {
        !transcript -> "$name is talking"
        private || text.isNullOrEmpty() -> "$name spoke"
        else -> "$name: $text"
    }

    companion object {
        const val REF_LEN = 32
        const val TURN_LEN = 16
        /** Words are cut at 200 characters, with "…" (docs/client-behaviour.md, Notifications). */
        const val WORDS_CHARS = 200
        const val ELLIPSIS = "…"
        /** Between the Channel name and the body: "family · Pat is talking". */
        const val SEPARATOR = " · "

        /**
         * Reads an `elsewhere` message, or null if it isn't one or a field it needs is missing or
         * bad, which the R1 ignores. A `turn` needs ref (32 hex), event, turn (16 hex) and name; a
         * `transcript` also needs `at`, and may carry text. quiet is absent or a boolean.
         */
        fun from(m: JSONObject): Elsewhere? {
            if (m.optString("t") != "elsewhere") return null
            val ref = (m.opt("ref") as? String)?.takeIf { isHex(it, REF_LEN) } ?: return null
            val turn = (m.opt("turn") as? String)?.takeIf { isHex(it, TURN_LEN) } ?: return null
            val name = (m.opt("name") as? String)?.takeIf { it.isNotEmpty() }?.let(::oneLine) ?: return null
            val quiet = when (val q = m.opt("quiet")) {
                null -> false
                is Boolean -> q
                else -> return null
            }
            return when (m.opt("event")) {
                "turn" -> Elsewhere(ref, false, turn, name, quiet = quiet)
                "transcript" -> {
                    val at = when (val a = m.opt("at")) { is Int -> a.toLong(); is Long -> a; else -> null }
                        ?.takeIf { it > 0 } ?: return null
                    val text = when (val t = m.opt("text")) {
                        null -> null
                        is String -> cut(oneLine(t))
                        else -> return null
                    }
                    Elsewhere(ref, true, turn, name, at, text, quiet)
                }
                else -> null
            }
        }

        private fun isHex(s: String, len: Int) =
            s.length == len && s.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' }

        /** The first [WORDS_CHARS] characters of [s], with "…" if it goes on. Counts code points, so an emoji is one. */
        fun cut(s: String): String {
            if (s.codePointCount(0, s.length) <= WORDS_CHARS) return s
            return s.substring(0, s.offsetByCodePoints(0, WORDS_CHARS)) + ELLIPSIS
        }

        /** Each control character (C0, DEL and C1) becomes a space, for a one-line screen. */
        fun oneLine(s: String): String = buildString(s.length) {
            for (c in s) append(if (c < ' ' || c in '\u007F'..'\u009F') ' ' else c)
        }
    }
}

/**
 * The one line the R1 shows below its Channel's screen for a Turn elsewhere (#507,
 * docs/client-behaviour.md "Notifications"): "family · Pat is talking", then "family · Pat:
 * Dinner's ready". One line, the newest, whatever the Channel. It goes when the person changes
 * Channel, or after [LINE_MS]. Plain Kotlin, the same rules as core/elsewhere.c (#528). Main thread only.
 */
class ElsewhereLine {
    /** What to do with one message: draw the line, and whether to alert (the notice tone, a brighter screen). */
    enum class Act { NOTHING, LINE, ALERT }

    private var up = false
    private var channel = "" // the R1's own Channel's ref when it went up
    private var since = 0L
    private var turn = ""
    private var transcript = false
    private var ended = 0L // for a transcript line, when its Turn ended
    private var line = ""

    /** The other Channel's ref, which a tap on the line goes to. */
    var to = ""
        private set

    /** Takes the line down: the person changed Channel. */
    fun clear() { up = false; line = "" }

    /**
     * Puts up the line for [msg], given the Channel's name from the R1's list (null when the ref
     * isn't on it, which shows nothing), whether that Channel is Private, the R1's own Channel's
     * ref, and [now] in ms. A `turn` always goes up: it is happening now. A `transcript` goes up
     * when the line is down, is for the same Turn (it replaces the `turn` line), or is another
     * Turn's words that ended no later; never over another Turn's `turn` line.
     *
     * [Act.ALERT] when the message isn't quiet: a dimmed screen brightens, and the notice tone
     * plays if the R1's own Channel is READY, which the caller knows.
     */
    fun apply(msg: Elsewhere, channelName: String?, private: Boolean, own: String, now: Long): Act {
        if (channelName.isNullOrEmpty()) return Act.NOTHING
        if (msg.transcript && stillUp(own, now) && turn != msg.turn && !(transcript && msg.at >= ended)) return Act.NOTHING
        up = true
        to = msg.ref
        channel = own
        since = now
        turn = msg.turn
        transcript = msg.transcript
        ended = msg.at
        line = Elsewhere.oneLine(channelName) + Elsewhere.SEPARATOR + msg.body(private)
        return if (msg.quiet) Act.LINE else Act.ALERT
    }

    /** The line to show now on the R1's own Channel [own], or null: it goes on a change of Channel or after [LINE_MS]. */
    fun show(own: String, now: Long): String? = if (stillUp(own, now)) line else null

    private fun stillUp(own: String, now: Long): Boolean {
        if (up && own == channel && now - since < LINE_MS) return true
        clear()
        return false
    }

    companion object {
        /** The line goes 10 minutes after it went up. */
        const val LINE_MS = 10 * 60_000L

        /**
         * The notice tone (docs/client-behaviour.md, Notifications): a short soft two-note chime,
         * rising a fourth, the same notes as the puck's (core/sounds.h: 784 then 1047 Hz, 90 ms
         * each, 40 ms apart), at the mode chime's quiet level.
         */
        const val NOTICE_LOW_HZ = 784.0
        const val NOTICE_HIGH_HZ = 1_047.0
        const val NOTICE_NOTE_MS = 90
        const val NOTICE_GAP_MS = 40
        const val NOTICE_LEVEL = Sounds.CHIME_LEVEL

        fun notice(): ShortArray {
            val note = Sounds.RATE * NOTICE_NOTE_MS / 1000
            val gap = Sounds.RATE * NOTICE_GAP_MS / 1000
            val fade = Sounds.RATE * 5 / 1000
            fun tone(hz: Double) = ShortArray(note) { i ->
                val edge = minOf(i, note - 1 - i)
                val gain = if (edge >= fade) 1.0 else 0.5 - 0.5 * cos(PI * edge / fade)
                (NOTICE_LEVEL * gain * sin(2 * PI * hz * i / Sounds.RATE) * Sounds.PEAK).toInt().toShort()
            }
            return tone(NOTICE_LOW_HZ) + ShortArray(gap) + tone(NOTICE_HIGH_HZ)
        }
    }
}

/** Plays [ElsewhereLine.notice] on the media stream, as [CuePlayer] plays the Talker's cues: a ready-made static track. */
class NoticeTone {
    private val bytes = Sounds.toBytes(ElsewhereLine.notice())
    private val track = AudioTrack.Builder()
        .setAudioAttributes(AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build())
        .setAudioFormat(AudioFormat.Builder()
            .setSampleRate(Sounds.RATE)
            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .build())
        .setTransferMode(AudioTrack.MODE_STATIC)
        .setBufferSizeInBytes(bytes.size)
        .build()
        .also { it.write(bytes, 0, bytes.size) }

    fun play() {
        try {
            track.stop()
            track.reloadStaticData() // back to the start
            track.play()
            Log.i(CuePlayer.TAG, "Cue: NOTICE")
        } catch (e: IllegalStateException) {
            Log.e(CuePlayer.TAG, "Can't play the notice tone: $e")
        }
    }

    fun release() = track.release()
}
