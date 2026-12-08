package nz.chrisbarlow.popsradio

/**
 * The Channel's Transcripts and Notes the radio screen scrolls back through (#116, #606): newest first, at
 * most [MAX], like talk.html. It belongs to one Channel, and isn't kept across app restarts.
 */
class TranscriptList {
    private val list = ArrayDeque<Transcript>()
    private var belongsTo: String? = null

    /** Newest first. */
    val items: List<Transcript> get() = list.toList()

    /**
     * The radio is on [channel] now: another Channel's Transcripts don't belong on it.
     * Says whether that was a change of Channel, and so cleared the list.
     */
    fun channel(channel: String): Boolean {
        val changed = channel != belongsTo
        if (changed) list.clear()
        belongsTo = channel
        return changed
    }

    /**
     * A new Transcript or Note goes in by its `at` (docs/protocol.md "Notes", "Order"), so the
     * list shown live is the list the join sends: a Note sent while a Turn's Transcript was
     * being made arrives first but sorts after it. One with no `at` goes on top. The oldest
     * falls off past [MAX].
     */
    fun add(t: Transcript) {
        val at = t.at
        val i = if (at == null) 0 else list.indexOfFirst { it.at != null && it.at < at }.let { if (it < 0) list.size else it }
        list.add(i, t)
        while (list.size > MAX) list.removeLast()
    }

    /**
     * The Channel's recent Transcripts, [oldestFirst], as the service sends them on each join
     * (#120). They replace the list, so a rejoin after a drop shows no Transcript twice.
     */
    fun replace(oldestFirst: List<Transcript>) {
        list.clear()
        oldestFirst.forEach(::add)
    }

    companion object {
        const val MAX = 20
    }
}
