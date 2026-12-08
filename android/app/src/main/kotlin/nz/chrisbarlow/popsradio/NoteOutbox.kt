package nz.chrisbarlow.popsradio

/**
 * The Notes this Radio has written and not yet seen come back (#607, docs/protocol.md "Notes",
 * docs/client-behaviour.md "Notes"). A Note is made one line as the service makes it, and goes
 * only when it is 1 to [MOST] characters. It shows at once as SENDING; the service's `note` with
 * our own sender id and the same words is its receipt, and takes it out ([receipt]), as the
 * Note itself then shows among the Transcripts. With no receipt within [RECEIPT_MS] it is
 * NOT_SENT, and a tap sends it again ([resend]). Past [A_MINUTE] sent in the last minute the
 * service would drop it, so it isn't sent: it is NOT_SENT at once.
 *
 * Plain Kotlin, with the time passed in, so the phone and later the R1 (#608) share it. Main
 * thread only.
 */
class NoteOutbox {
    enum class State { SENDING, NOT_SENT }

    /** A Note written here: [id] is this outbox's own, never sent; [sentAt] when it last went. */
    data class Pending(val id: Int, val text: String, val state: State, val sentAt: Long)

    private val list = ArrayDeque<Pending>() // newest first
    private val sends = ArrayDeque<Long>() // when each Note went, for [A_MINUTE]
    private var nextId = 1

    /** Newest first. */
    val pending: List<Pending> get() = list.toList()

    /**
     * Writes [raw] as a Note: null, and nothing written, if it isn't 1 to [MOST] characters once
     * made one line. SENDING means send its [Pending.text] now; NOT_SENT means don't.
     */
    fun write(raw: String, now: Long): Pending? {
        val text = fold(raw)
        if (!fits(text)) return null
        val p = Pending(nextId++, text, if (mayGo(now)) State.SENDING else State.NOT_SENT, now)
        list.addFirst(p)
        return p
    }

    /** Sends a NOT_SENT Note again: it is SENDING from [now], or null if it isn't NOT_SENT or can't go yet. */
    fun resend(id: Int, now: Long): Pending? {
        val i = list.indexOfFirst { it.id == id && it.state == State.NOT_SENT }
        if (i < 0 || !mayGo(now)) return null
        return list[i].copy(state = State.SENDING, sentAt = now).also { list[i] = it }
    }

    /**
     * A `note` came: if it's our own ([you]) and its words are a Note here, that Note was sent,
     * and goes. The oldest such goes first, SENDING before NOT_SENT; a late receipt still counts.
     */
    fun receipt(n: Transcript, you: Int): Boolean {
        if (!n.note || n.who != you) return false
        val mine = list.withIndex().filter { it.value.text == n.text }
        val hit = mine.lastOrNull { it.value.state == State.SENDING } ?: mine.lastOrNull() ?: return false
        list.removeAt(hit.index)
        return true
    }

    /** Each SENDING Note with no receipt [RECEIPT_MS] after it went is NOT_SENT. Says whether any changed. */
    fun due(now: Long): Boolean {
        var changed = false
        for (i in list.indices) {
            val p = list[i]
            if (p.state == State.SENDING && now - p.sentAt >= RECEIPT_MS) { list[i] = p.copy(state = State.NOT_SENT); changed = true }
        }
        return changed
    }

    /** How long until the next SENDING Note is due, or null if none is sending. */
    fun nextDue(now: Long): Long? =
        list.filter { it.state == State.SENDING }.minOfOrNull { it.sentAt + RECEIPT_MS - now }?.coerceAtLeast(0)

    /** Another Channel, or off it for good: none of these is waited for any more. */
    fun clear() { list.clear() }

    /** Whether one more may go at [now] ([A_MINUTE] in a minute, as the service counts), and counts it if so. */
    private fun mayGo(now: Long): Boolean {
        while (sends.isNotEmpty() && now - sends.first() >= MINUTE_MS) sends.removeFirst()
        if (sends.size >= A_MINUTE) return false
        sends.addLast(now)
        return true
    }

    companion object {
        /** The longest Note, in Unicode code points once made one line. */
        const val MOST = 500
        /** The countdown shows from here down. */
        const val COUNTDOWN_FROM = 50
        /** With no receipt this long after it went, a Note is not sent. */
        const val RECEIPT_MS = 5_000L
        /** The most Notes the service takes from one connection in a minute. */
        const val A_MINUTE = 20
        private const val MINUTE_MS = 60_000L

        /** JavaScript's `\s`, which the service folds on: wider than Java's. */
        private val WHITE = Regex("[\\t\\n\\u000B\\f\\r \\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+")

        /** [raw] made one line as the service makes it: each run of white space one space, both ends trimmed. */
        fun fold(raw: String): String = raw.replace(WHITE, " ").trim(' ')

        /** How many characters are left of [MOST], once [raw] is made one line. Below 0 when it's over. */
        fun left(raw: String): Int = fold(raw).let { MOST - it.codePointCount(0, it.length) }

        /** What the countdown shows: the characters left, once 50 or fewer are, else null. */
        fun countdown(raw: String): String? = left(raw).takeIf { it <= COUNTDOWN_FROM }?.toString()

        /** Whether [raw] may be sent: 1 to [MOST] characters once made one line. */
        fun maySend(raw: String): Boolean = fits(fold(raw))

        private fun fits(text: String) = text.isNotEmpty() && text.codePointCount(0, text.length) <= MOST
    }
}
