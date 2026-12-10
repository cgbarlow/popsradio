package nz.chrisbarlow.popsradio

/**
 * What the [RadioService]'s ongoing notification says (#430): the Channel, the Talker or who's
 * on, and its Talk action's label, "End" while this phone is talking or asking to.
 *
 * [closed]: the Account is closed (#465). The service lets go and leaves this behind, saying
 * CLOSED and the line, no longer ongoing and with nothing to press but itself.
 */
data class RadioNotification(val title: String, val text: String, val talk: String, val closed: Boolean = false) {
    companion object {
        /**
         * [open]: the talk button's words while the switch is at OPEN ([OpenSwitch.button], #656),
         * so Talk reads Pause or Carry on; null at PUSH.
         */
        fun of(channel: String, state: RadioState?, talker: String?, on: Int, open: String? = null): RadioNotification {
            val who = talker ?: "Someone"
            val text = when (state) {
                null, RadioState.CONNECTING -> "Connecting…"
                RadioState.NOT_CONNECTED -> "Not connected"
                RadioState.CLOSED -> "CLOSED. ${AccountClosed.LINE}"
                RadioState.READY -> if (open == OpenSwitch.PAUSE) "Open: $on on can hear you" else "$on on"
                RadioState.ASKING -> "Asking for the Floor…"
                RadioState.TALKING -> "You're talking"
                RadioState.WAIT -> "Wait: $who is talking"
                RadioState.LISTENING -> "$who is talking"
            }
            val ending = state == RadioState.ASKING || state == RadioState.TALKING || state == RadioState.WAIT
            return RadioNotification(
                title = if (channel.isEmpty()) "Pop's Radio" else "#$channel",
                text = text,
                talk = when (open) {
                    OpenSwitch.PAUSE -> "Pause"
                    OpenSwitch.CARRY_ON -> "Carry on"
                    else -> if (ending) "End" else "Talk"
                },
                closed = state == RadioState.CLOSED,
            )
        }
    }
}
