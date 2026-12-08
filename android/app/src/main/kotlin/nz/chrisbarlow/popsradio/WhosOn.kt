package nz.chrisbarlow.popsradio

/**
 * Who's on the Channel now (#126), for the strip's "N on" and the panel that a tap on it
 * opens. It keeps the Members from `joined` and `member`, and gives one line each: this
 * R1 marked "(you)", an open Member "OPEN", the Talker "talking". The panel closes after [openMs].
 *
 * It keeps who is open too (RFC 0012, docs/client-behaviour.md "Open mode", #654), from
 * `joined`'s `open` and the service's `open`: READY's [openLine], and the short [openNotice]
 * "Pop opened the Channel" for [noticeMs] when another Member goes open or stops.
 * Plain Kotlin, so the JVM tests can check it; the caller gives the time.
 */
class WhosOn(private val openMs: Long = 5_000, private val noticeMs: Long = NOTICE_MS) {
    // By sender id, so the list holds still. Not join order: the service reuses a leaver's id.
    private val members = sortedMapOf<Int, String>()
    private var you = 0
    var talker: Int? = null
    private var openedAt: Long? = null
    /** The Members open now, by sender id. */
    private val openIds = mutableSetOf<Int>()
    private var notice: String? = null
    private var noticeAt = 0L

    val count get() = members.size

    /** `joined`: everyone on, the Talker, and who is open ([open], from [ChannelClient.joinedOpen]). */
    fun joined(you: Int, members: Map<Int, String>, talking: Int?, open: Set<Int> = emptySet()) {
        this.you = you
        this.members.clear(); this.members.putAll(members)
        talker = talking
        openIds.clear(); openIds.addAll(open.filter { it in members })
    }

    /** `member`: a Member that comes on is never open yet, and one that goes off stops being open. */
    fun member(id: Int, name: String, present: Boolean) {
        if (present) members[id] = name else members.remove(id)
        openIds.remove(id)
    }

    /** Off the Channel: nobody is on, or open, as far as this Radio knows. */
    fun clear() { members.clear(); you = 0; talker = null; openIds.clear(); notice = null }

    fun lines(): List<String> = members.map { (id, name) ->
        name + (if (id == you) " (you)" else "") + (if (id in openIds) OPEN_MARK else "") +
            (if (id == talker) " · talking" else "")
    }

    /** One Member's name, with " · OPEN" while it is open: "Pop · OPEN". Null if it isn't on. */
    fun nameLine(id: Int): String? = members[id]?.let { it + if (id in openIds) OPEN_MARK else "" }

    fun isOpenMember(id: Int) = id in openIds

    /** A Member's name, or null if it isn't on: for the Line's "Next: Bob, Cat" (#694). */
    fun name(id: Int): String? = members[id]

    /**
     * The service's `open`: [who] is open now, or not. Says whether [openNotice] has a new line:
     * only for another Member whose state changed, never this Radio's own.
     */
    fun opened(who: Int, on: Boolean, now: Long): Boolean {
        val name = members[who] ?: return false
        if ((who in openIds) == on) return false
        if (on) openIds += who else openIds -= who
        if (who == you) return false
        notice = if (on) "$name opened the Channel" else "$name closed the Channel"
        noticeAt = now
        return true
    }

    /** READY's line while another Member is open: "Pop is open", "Pop and Bob are open", "Pop and 2 more are open". */
    fun openLine(): String? {
        val others = members.filterKeys { it in openIds && it != you }.values.toList()
        return when (others.size) {
            0 -> null
            1 -> "${others[0]} is open"
            2 -> "${others[0]} and ${others[1]} are open"
            else -> "${others[0]} and ${others.size - 1} more are open"
        }
    }

    /** "Pop opened the Channel" or "Pop closed the Channel", for [noticeMs] after it happened; else null. */
    fun openNotice(now: Long): String? = notice?.takeIf { now - noticeAt < noticeMs }

    fun open(now: Long) { openedAt = now }

    fun close() { openedAt = null }

    fun isOpen(now: Long) = openedAt?.let { now - it < openMs } ?: false

    companion object {
        /** How long "Pop opened the Channel" shows (docs/client-behaviour.md "Open mode"). */
        const val NOTICE_MS = 5_000L
        private const val OPEN_MARK = " · OPEN"
    }
}
