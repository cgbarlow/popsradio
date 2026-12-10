package nz.chrisbarlow.popsradio

/**
 * What the R1 shows and plays for another Member that is open (#657, RFC 0012,
 * docs/client-behaviour.md "Open mode"), from the shared [WhosOn] (#654), and the Turn's
 * countdown on its state word and line (#695), from the shared [TurnCountdown] (#693). Plain
 * Kotlin, so the JVM tests can check it.
 */
object OpenLines {
    /**
     * The line under the state word: LISTENING and WAIT name the Talker, "Pop · OPEN" while it
     * is open; READY says who else is open, "Pop is open"; the rest show none. From 10 s left in
     * the Talker's Turn, by [countdown] at [now], the name gets "· 8 s left" (#695).
     */
    fun stateLine(
        state: RadioState, whosOn: WhosOn, talker: Int?, known: Map<Int, String>,
        countdown: TurnCountdown? = null, now: Long = 0,
    ): String? = when {
        state.namesTalker -> talker?.let {
            val name = whosOn.nameLine(it) ?: known[it] ?: "Someone"
            val secs = countdown?.takeIf { c -> !c.mine && c.talker == it }?.seconds(now) ?: 0
            if (secs > 0) TurnCountdown.leftLine(name, secs) else name
        }
        state == RadioState.READY -> whosOn.openLine()
        else -> null
    }

    /**
     * The state word: from 10 s left in this Radio's own Turn, by [countdown] at [now], TALKING
     * has the seconds beside it in the same large figures, "TALKING 8" (#695); else the word. In
     * its turn from the Line before it talks (#696), [window] is the seconds left to start, 5 to 1.
     */
    fun word(state: RadioState, countdown: TurnCountdown?, now: Long, window: Int = 0): String {
        if (state != RadioState.TALKING) return state.word
        val secs = window.takeIf { it > 0 } ?: countdown?.takeIf { it.mine }?.seconds(now) ?: 0
        return if (secs > 0) "${state.word} $secs" else state.word
    }

    /** The note when a Turn ends. `yield` reads as talk.html's: "Pop's open Turn gave way". */
    fun endNote(who: Int, reason: String, you: Int, known: Map<Int, String>): String {
        val name = known[who]
        if (reason == "yield" && who != you) return if (name == null) "The open Turn gave way" else "$name's open Turn gave way"
        return if (who == you) "Your turn ended ($reason)" else "${name ?: "Turn"} ended ($reason)"
    }

    /**
     * The chime for another Member going open or closed: the two-note chime, rising for open and
     * falling for closed, once, and only while READY, so it never goes out in a Turn or over one.
     */
    fun chime(noticed: Boolean, on: Boolean, state: RadioState?): CuePlayer.Cue? = when {
        !noticed || state != RadioState.READY -> null
        on -> CuePlayer.Cue.TRANSCRIBE // rising
        else -> CuePlayer.Cue.PRIVATE // falling
    }

    /**
     * The banner line: Private's, else "Taking turns is now Line up" for its 5 s (#696), else "Pop
     * opened the Channel" for its 5 s, as the phone's.
     */
    fun banner(privateBanner: String?, openNotice: String?, turnsNotice: String? = null): String? =
        privateBanner ?: turnsNotice ?: openNotice
}
