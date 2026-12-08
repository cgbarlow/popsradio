package nz.chrisbarlow.popsradio

import org.json.JSONObject

/**
 * The Channel's Taking turns and its Line (#694, RFC 0013, docs/protocol.md "Taking Turns" and
 * "The Line", docs/client-behaviour.md "Taking turns"), shared by the phone and the R1. It reads
 * `turns` and `line` in `joined`, the `turns` and `line` messages, and who holds the Floor from
 * `joined`, `granted`, `talking` and `end`, and makes the lines a Radio shows. The rules are
 * core/turns.c's:
 *
 * - `"line-up"` is Line up; any other value, or none, is Break in.
 * - `line` in `joined` is read only when its `turns` is Line up; `order` in `line` always. An
 *   entry that isn't a sender id is skipped.
 * - A `turns` that changes it shows "Taking turns is now Line up" (or "Break in") for 5 s, with
 *   no sound; a change to Break in empties the Line. `joined` shows no such line.
 * - This Radio's place is where its own `you` is, 1 being next.
 * - `within` in `granted` (RFC 0014, #727) is your turn from the Line, read as `limit` is: a
 *   whole number of milliseconds from 0 to a day; anything else, or none, is a plain grant. Its
 *   window ends at the time `granted` came plus `within`, by the Radio's own clock; `end` closes
 *   it. [window] is the seconds left, rounded up: 5,000 ms shows 5, 1 shows 1, 0 nothing.
 * - "Missed your turn" shows for 5 s from [missed], with no sound; `joined` clears it.
 *
 * What the press does about it is [TurnSender]'s (its IN_LINE and YOUR_TURN states), driven by [ChannelClient].
 * Plain Kotlin, so the JVM tests can check it; the caller gives the time. Main thread only.
 */
class TakingTurns {
    /** The Channel is Line up: a press while another talks waits in the Line. */
    var lineUp = false
        private set

    /** The sender ids in the Line, first first. Empty on a Break in Channel. */
    var line: List<Int> = emptyList()
        private set

    /** Who holds the Floor now, or null. */
    var talker: Int? = null
        private set

    /** This Radio's sender id, from the last `joined`, or null before it. */
    var you: Int? = null
        private set

    private var noticeAt: Long? = null

    /** When this Radio's your-turn window ends, by its own clock, or null: no turn from the Line now. */
    private var windowEnds: Long? = null

    /** When "Missed your turn" went up, or null. */
    private var missedAt: Long? = null

    /** The last `granted` came with `within`: this Radio's turn from the Line, until `end`. */
    val yourTurn get() = windowEnds != null

    /** What a message changed, for the caller to act on. */
    enum class Change {
        /** The Line, or this Radio's place in it: draw again, and tell the press. */
        LINE,
        /** Taking turns changed by `turns`: show [notice] for [NOTICE_MS], silently. */
        NOTICE,
        /** The Floor or the setting changed, read in `joined`: draw again. */
        OTHER,
    }

    /** Reads a control message from the service at [now]. Null for one that changes nothing here. */
    fun read(m: JSONObject, now: Long): Change? = when (m.optString("t")) {
        "joined" -> {
            you = m.opt("you") as? Int
            lineUp = isLineUp(m.opt("turns"))
            talker = Members.talking(m)
            line = if (lineUp) ids(m.optJSONArray("line")) else emptyList()
            noticeAt = null; missedAt = null
            windowEnds = null
            Change.LINE
        }
        "granted" -> {
            talker = you
            missedAt = null // a new Turn of its own
            windowEnds = (m.opt("within") as? Int)?.takeIf { it in 0..TurnCountdown.LIMIT_MAX_MS }?.let { now + it }
            Change.OTHER
        }
        "talking" -> Members.who(m)?.let { talker = it; windowEnds = null; Change.OTHER }
        "end" -> { talker = null; windowEnds = null; Change.OTHER }
        "turns" -> {
            val to = isLineUp(m.opt("mode"))
            if (to == lineUp) null else {
                lineUp = to
                noticeAt = now
                if (!to) line = emptyList()
                Change.NOTICE
            }
        }
        "line" -> m.optJSONArray("order")?.let { line = ids(it); Change.LINE }
        else -> null
    }

    /** Off the Channel: no Turn and no Line. The setting comes again with the next `joined`. */
    fun clear() { talker = null; line = emptyList(); noticeAt = null; windowEnds = null; missedAt = null }

    /** The seconds left at [now] in this Radio's your-turn window, rounded up; 0 when there is none or it has passed. */
    fun window(now: Long): Int {
        val left = windowLeft(now) ?: return 0
        return ((left + 999) / 1_000).toInt()
    }

    /** Milliseconds from [now] until the your-turn window passes; null when there is none or it has. */
    fun windowLeft(now: Long): Long? = windowEnds?.let { it - now }?.takeIf { it > 0 }

    /**
     * "Your turn: hold to talk" while the window is open, or an open Radio's "Your turn: go ahead"
     * ([open], #728); else null.
     */
    fun yourTurnLine(now: Long, open: Boolean = false): String? =
        if (window(now) > 0) (if (open) OpenMode.YOUR_TURN_WORDS else YOUR_TURN) else null

    /** The turn from the Line was missed at [now]: "Missed your turn" goes up for [NOTICE_MS]. */
    fun missed(now: Long) { missedAt = now }

    /** "Missed your turn" for [NOTICE_MS] after [missed]; else null. */
    fun missedLine(now: Long): String? = missedAt?.takeIf { now - it < NOTICE_MS }?.let { MISSED }

    /**
     * Milliseconds from [now] until a line here next changes by itself, to draw again then: the
     * window's figure, or the end of "Missed your turn" or the notice. Null when none will.
     */
    fun nextChange(now: Long): Long? = listOfNotNull(
        windowLeft(now)?.let { (it - 1) % 1_000 + 1 },
        missedAt?.let { it + NOTICE_MS - now }?.takeIf { it > 0 },
        noticeLeft(now),
    ).minOrNull()

    /** Another Member holds the Floor: on a Line up Channel, a press now waits in the Line. */
    val othersFloor get() = talker != null && talker != you

    /** This Radio's place in the Line, 1 being next; 0 when it isn't in it. */
    fun place(): Int = you?.let { line.indexOf(it) + 1 } ?: 0

    /** "You're next", "You're 2nd in line"; null out of the Line. */
    fun placeLine(): String? = placeLine(place())

    /**
     * LISTENING's line while others wait: "Next: Bob, Cat". [name] gives a Member's name, or null
     * for one not on the Channel, who is left out, as this Radio is.
     */
    fun nextLine(name: (Int) -> String?): String? =
        others(name).takeIf { it.isNotEmpty() }?.joinToString(", ", prefix = "Next: ")

    /** The Talker's line while others wait: "Bob is waiting", "Bob and Cat are waiting", "Bob and 2 more are waiting". */
    fun waitingLine(name: (Int) -> String?): String? {
        val o = others(name)
        return when (o.size) {
            0 -> null
            1 -> "${o[0]} is waiting"
            2 -> "${o[0]} and ${o[1]} are waiting"
            else -> "${o[0]} and ${o.size - 1} more are waiting"
        }
    }

    /** "Taking turns is now Line up" (or "Break in") for [NOTICE_MS] after a `turns` changed it; else null. */
    fun notice(now: Long): String? = noticeAt?.takeIf { now - it < NOTICE_MS }
        ?.let { "Taking turns is now ${modeName(lineUp)}" }

    /** Milliseconds from [now] until [notice] goes, to draw again then; null when none shows. */
    fun noticeLeft(now: Long): Long? = noticeAt?.let { it + NOTICE_MS - now }?.takeIf { it > 0 }

    /** The settings' read-only line: "Taking turns: Break in" or "Taking turns: Line up". */
    val settingsLine get() = "Taking turns: ${modeName(lineUp)}"

    private fun others(name: (Int) -> String?) = line.filter { it != you }.mapNotNull(name)

    companion object {
        /** How long "Taking turns is now Line up" shows. */
        const val NOTICE_MS = 5_000L
        /** Under [settingsLine]: who can change it, and where. */
        const val SETTINGS_NOTE = "An Owner or Admin can change this in the Portal"
        /** A PUSH Radio's line while its your-turn window is open (#727). */
        const val YOUR_TURN = "Your turn: hold to talk"
        /** For 5 s after a missed turn from the Line, with no sound (#727). */
        const val MISSED = "Missed your turn"
        /** The talk button's words while in the Line (#727), and the line under them. */
        const val IN_LINE = "IN LINE"
        const val TAP_TO_LEAVE = "Tap to leave"

        fun modeName(lineUp: Boolean) = if (lineUp) "Line up" else "Break in"

        /** The line for [place] in the Line, 1 being next; null for 0. */
        fun placeLine(place: Int): String? = when {
            place <= 0 -> null
            place == 1 -> "You're next"
            else -> "You're ${ordinal(place)} in line"
        }

        /** 2nd, 3rd, 4th, 11th, 21st. */
        fun ordinal(n: Int): String {
            val suffix = if (n % 100 / 10 == 1) "th" else when (n % 10) { 1 -> "st"; 2 -> "nd"; 3 -> "rd"; else -> "th" }
            return "$n$suffix"
        }

        private fun isLineUp(v: Any?) = v == "line-up"

        /** The sender ids in [a], skipping any entry that isn't one (a whole number 0 to 65535). */
        private fun ids(a: org.json.JSONArray?): List<Int> {
            if (a == null) return emptyList()
            return (0 until a.length()).mapNotNull { i -> (a.opt(i) as? Int)?.takeIf { it in 0..0xFFFF } }
        }
    }
}
