package nz.chrisbarlow.popsradio

import org.json.JSONObject

/**
 * The Members off the service's `joined` and `member`, and the sender id in `who` (#384,
 * docs/protocol.md). Plain Kotlin, so the JVM tests can check it. Read with `opt`, never
 * `get`: this runs on the main thread, so a throw would crash the app. A `members` entry that
 * isn't `{"id":integer,"name":string}` is skipped; a message missing what it needs is null.
 */
object Members {
    fun joined(m: JSONObject): Map<Int, String> {
        val arr = m.optJSONArray("members") ?: return emptyMap()
        return (0 until arr.length()).mapNotNull { i -> arr.optJSONObject(i)?.let(::entry) }.toMap()
    }

    /** A Member coming on the Channel or going off it: the service's `member`. */
    data class Change(val id: Int, val name: String, val present: Boolean)

    /** The `member` message, or null if it lacks an integer `id`, a string `name` or a boolean `present`. */
    fun member(m: JSONObject): Change? {
        val (id, name) = entry(m) ?: return null
        val present = m.opt("present") as? Boolean ?: return null
        return Change(id, name, present)
    }

    /** The sender id in `who` (`talking`, `denied`, `end`), or null if it isn't an integer. */
    fun who(m: JSONObject): Int? = m.opt("who") as? Int

    /** `joined`'s Talker: its sender id, or null for nobody, or for anything that isn't an integer. */
    fun talking(m: JSONObject): Int? = m.opt("talking") as? Int

    /**
     * The Members `joined` lists with `"open":true` (RFC 0012, docs/protocol.md "joined"): open
     * now. Anything but the boolean `true`, or an entry that isn't a Member, is not open.
     */
    fun joinedOpen(m: JSONObject): Set<Int> {
        val arr = m.optJSONArray("members") ?: return emptySet()
        return (0 until arr.length()).mapNotNull { i ->
            arr.optJSONObject(i)?.takeIf { it.opt("open") == true }?.let(::entry)?.first
        }.toSet()
    }

    /** A Member going open or stopping being open: the service's `open` (RFC 0012). */
    data class Open(val who: Int, val on: Boolean)

    /** The `open` message, or null if it lacks an integer `who` or a boolean `on`. */
    fun open(m: JSONObject): Open? {
        val who = who(m) ?: return null
        val on = m.opt("on") as? Boolean ?: return null
        return Open(who, on)
    }

    /** A Turn's end: its Talker and why, as the service said it. */
    data class End(val who: Int, val reason: String)

    /**
     * The `end` message, or null without an integer `who`. Its reason is passed on as any
     * string, so `yield` (an open Turn a pressed button beat, RFC 0012) and any later reason
     * reach the Radio as they are; a missing one is "".
     */
    fun end(m: JSONObject): End? {
        val who = who(m) ?: return null
        return End(who, m.opt("reason") as? String ?: "")
    }

    private fun entry(o: JSONObject): Pair<Int, String>? {
        val id = o.opt("id") as? Int ?: return null
        val name = o.opt("name") as? String ?: return null
        return id to name
    }
}
