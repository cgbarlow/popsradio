package nz.chrisbarlow.popsradio

import org.json.JSONObject

/**
 * The words of [who]'s Turn [spurt], from the service's `transcript` message (#99,
 * docs/protocol.md "Transcripts"). Every Member gets one for every Turn, their own included.
 * [name] is the Talker's name at the time and [at] when the Turn ended, in ms since 1970
 * (#120); both are null from a service that doesn't send them.
 *
 * Or, when [note], a Member's Note (#606, docs/protocol.md "Notes"): typed words, with no
 * [spurt], and [at] when the service got it. It shows as a row among the Transcripts.
 */
data class Transcript(
    val who: Int,
    val spurt: Int?,
    val text: String,
    val name: String? = null,
    val at: Long? = null,
    val note: Boolean = false,
) {
    /** The Talker's name: its own, else the name known for the sender id. */
    fun name(names: Map<Int, String>): String = name ?: names[who] ?: "Someone"

    /** The bold part of the line: "Pop", or "✎ Bob" for a Note, so typed words are never taken for spoken ones. */
    fun byline(names: Map<Int, String>): String = if (note) "$NOTE_MARK ${name(names)}" else name(names)

    /** What the radio screen shows: "Pop: Dinner's at six", or "✎ Bob: On my way". */
    fun line(names: Map<Int, String>): String = "${byline(names)}: ${text.ifEmpty { "(nothing heard)" }}"

    /**
     * Whether it plays the notice tone (docs/client-behaviour.md "Notes"): another Member's
     * Note, arriving while the Radio's [state] is READY. Never while hearing a Turn, talking or
     * waiting for `granted`, and never for the Radio's own ([you]) Note.
     */
    fun chimes(you: Int, state: RadioState?): Boolean = note && who != you && state == RadioState.READY

    companion object {
        /** The pencil mark before a Note's name. */
        const val NOTE_MARK = "✎"

        /** The Transcript in a control message, or null if it isn't a whole `transcript`. */
        fun from(m: JSONObject): Transcript? = if (m.optString("t") == "transcript") entry(m) else null

        /** The Note in a control message, or null if it isn't a whole `note` (docs/protocol.md "note"). */
        fun note(m: JSONObject): Transcript? = if (m.optString("t") == "note") noteEntry(m) else null

        /**
         * The Channel's recent Transcripts and Notes, oldest first, from the `transcripts` message
         * sent straight after `joined` (#120), or null if it isn't a whole one. Broken entries are skipped.
         */
        fun list(m: JSONObject): List<Transcript>? {
            if (m.optString("t") != "transcripts") return null
            val arr = m.optJSONArray("list") ?: return null // not to be read as "none", which would clear the screen
            return (0 until arr.length()).mapNotNull { i ->
                arr.optJSONObject(i)?.let { if (it.optBoolean("note")) noteEntry(it) else entry(it) }
            }
        }

        /** One Transcript, shaped like a `transcript` without its `t`. */
        private fun entry(m: JSONObject): Transcript? {
            if (!m.has("who") || !m.has("spurt") || !m.has("text")) return null
            return Transcript(m.optInt("who"), m.optInt("spurt"), m.optString("text").trim(), name(m), at(m))
        }

        /** One Note, shaped like a `note` without its `t`: no spurt, and words that aren't empty. */
        private fun noteEntry(m: JSONObject): Transcript? {
            if (!m.has("who") || m.has("spurt") || m.isNull("text")) return null
            val text = m.optString("text").trim().ifEmpty { return null }
            return Transcript(m.optInt("who"), null, text, name(m), at(m), note = true)
        }

        // isNull, as optString gives "null" for a JSON null.
        private fun name(m: JSONObject) = if (m.isNull("name")) null else m.optString("name").ifEmpty { null }

        private fun at(m: JSONObject) = m.optLong("at", 0).takeIf { it > 0 } // none, or not a time
    }
}
