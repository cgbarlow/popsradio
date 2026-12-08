package nz.chrisbarlow.popsradio

import org.json.JSONObject

/**
 * The Turn's countdown (#693, RFC 0013, docs/protocol.md "The Countdown", docs/client-behaviour.md
 * "The countdown"), shared by the phone and the R1. It reads `limit` in `granted`, `talking` and
 * `joined` (with a `talking` that is a sender id), and `end` clears it. The Turn ends at the time
 * the message came plus `limit`, by the Radio's own clock; the service's deadline is what really
 * ends it, so nothing here ever ends a Turn.
 *
 * The rounding is core/turns.c's: the seconds left rounded up, shown only from 10 down to 1.
 * 10,000 ms left shows 10, 10,001 nothing, 9,001 10, 9,000 9, 1 shows 1 and 0 nothing.
 *
 * Plain Kotlin, so the JVM tests can check it; the caller gives the time, any millisecond clock
 * that doesn't jump (SystemClock.elapsedRealtime()). Main thread only.
 */
class TurnCountdown {
    /** When the Turn ends by this Radio's clock, or null: no Turn, or one that came without a `limit`. */
    private var endsAt: Long? = null

    /** This Radio's sender id, from the last `joined`. */
    private var you: Int? = null

    /** The Talker of the Turn now, or null for none. */
    var talker: Int? = null
        private set

    /** The Turn now is this Radio's own: the big figures beside TALKING, not a listener's line. */
    var mine = false
        private set

    /**
     * Reads a control message from the service at [now]. Picks out `joined`, `granted`, `talking`
     * and `end`, and says whether the countdown changed, so the screen draws again.
     */
    fun read(m: JSONObject, now: Long): Boolean = when (m.optString("t")) {
        "joined" -> {
            you = m.opt("you") as? Int
            val talking = Members.talking(m)
            if (talking == null) clear() else start(m, now, talking == you, talking)
            true
        }
        "granted" -> { start(m, now, true, you); true }
        "talking" -> Members.who(m)?.let { start(m, now, it == you, it); true } ?: false
        "end" -> { clear(); true }
        else -> false
    }

    /** Off the Channel: no Turn, so no countdown. */
    fun clear() { endsAt = null; talker = null; mine = false }

    /** The seconds left at [now], rounded up, from 10 down to 1; 0 when nothing shows. */
    fun seconds(now: Long): Int {
        val left = left(now) ?: return 0
        return if (left <= 0 || left > FROM_S * 1_000L) 0 else ((left + 999) / 1_000).toInt()
    }

    /**
     * Milliseconds from [now] until [seconds] next changes, to draw again then: into 10, down a
     * figure, or to nothing at 0. Null when it won't change again by itself.
     */
    fun nextChange(now: Long): Long? {
        val left = left(now)?.takeIf { it > 0 } ?: return null
        if (left > FROM_S * 1_000L) return left - FROM_S * 1_000L
        return left - (seconds(now) - 1) * 1_000L
    }

    private fun left(now: Long) = endsAt?.let { it - now }

    private fun start(m: JSONObject, now: Long, mine: Boolean, talker: Int?) {
        this.mine = mine
        this.talker = talker
        val limit = (m.opt("limit") as? Int)?.takeIf { it in 0..LIMIT_MAX_MS }
        endsAt = limit?.let { now + it }
    }

    companion object {
        /** The countdown shows from this many seconds left. */
        const val FROM_S = 10
        /** A `limit` over this many milliseconds, a day, is not one: no countdown (as core's). */
        const val LIMIT_MAX_MS = 86_400_000

        /** A listener's line while the countdown shows: "Pop · 8 s left". [name] may be "Pop · OPEN". */
        fun leftLine(name: String, seconds: Int) = "$name · $seconds s left"
    }
}
