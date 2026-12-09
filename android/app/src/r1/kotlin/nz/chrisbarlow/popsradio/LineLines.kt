package nz.chrisbarlow.popsradio

/**
 * What the R1 shows for the Line (#696, RFC 0014, docs/client-behaviour.md "Taking turns"), from
 * the shared [TakingTurns], as the phone's PhoneRadio does. Plain Kotlin, so the JVM tests can
 * check it.
 */
object LineLines {
    /**
     * The Line's line, under the Talker's name: "Missed your turn" for 5 s; in LISTENING and WAIT,
     * this Radio's place while it waits ("You're next", "You're 2nd in line"), else "Next: Bob,
     * Cat"; in TALKING, "Your turn: hold to talk" (or at OPEN, [open], "Your turn: go ahead") while
     * [yourTurn]'s window is open, else "Bob is waiting". [name] gives a Member's name.
     */
    fun line(
        state: RadioState?, turns: TakingTurns, inLine: Boolean, yourTurn: Boolean, open: Boolean,
        now: Long, name: (Int) -> String?,
    ): String? = when (state) {
        RadioState.LISTENING, RadioState.WAIT -> turns.missedLine(now) ?: if (inLine) turns.placeLine() else turns.nextLine(name)
        RadioState.TALKING -> turns.missedLine(now) ?: if (yourTurn) turns.yourTurnLine(now, open) else turns.waitingLine(name)
        RadioState.READY -> turns.missedLine(now)
        else -> null
    }

    /** The talk button while in the Line, held or let go, at PUSH or OPEN: IN LINE, and under it "Tap to leave". */
    const val BUTTON = "${TakingTurns.IN_LINE}\n${TakingTurns.TAP_TO_LEAVE}"
}
