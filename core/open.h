/* The state machine of an open Radio (RFC 0012 and 0014; docs/protocol.md "Open Turns", "Open Mode"
 * and "The Line"; docs/client-behaviour.md "Open mode" and "Taking turns"). Pure: events in, actions out, like ptt.h. No threads, no
 * allocation, no clock of its own: every event carries the time, in milliseconds from any start,
 * and the sums wrap safely. core/README.md, "Open mode", has the table every port follows.
 *
 * While the switch is at OPEN the talk button goes here, not to ptt.h. The caller still feeds
 * ptt.h the Floor events, for its screen. The caller reads its microphone into vad.h only while
 * pr_open_hearing() says so, and tells this machine what vad.h heard. */
#ifndef PR_OPEN_H
#define PR_OPEN_H

#include <stdbool.h>
#include <stdint.h>

#define PR_OPEN_RECEIPT_MS 5000      /* no receipt in this long: stay closed and say so */
#define PR_OPEN_TURN_END_MS 29000    /* send `end` this long after `granted`: an open Turn is 30 s at most */
#define PR_OPEN_RETAKE_MS 2000       /* after its own open Turn, no `floor` for this long */
#define PR_OPEN_AFTER_PLAY_MS 300    /* nothing heard for this long after the speaker goes quiet */
#define PR_OPEN_PLAYED_MAX_MS 8000   /* no PLAYED this long after a Turn ends or the receipt: carry on */
#define PR_OPEN_QUIET_MS 600000      /* 10 minutes with no Turn, anyone's: pause */
#define PR_OPEN_HOLD_MS 3000         /* the talk button held this long pauses, or carries on */
#define PR_OPEN_HINT_MS 3000         /* how long a tap's hint stays up */

/* The words, for a port to show. Your turn's seconds are core/turns.h's pr_turns_window. */
#define PR_OPEN_PAUSED_WORDS "Paused. Hold for 3 seconds to carry on"
#define PR_OPEN_TAP_HINT_WORDS "Just talk. Hold for 3 seconds to pause"
#define PR_OPEN_YOUR_TURN_WORDS "Your turn: go ahead"

typedef enum {
    PR_OPEN_CLOSED,    /* not open: the switch is at PUSH, the link is down, or no receipt came */
    PR_OPEN_WAITING,   /* sent `open` on, showing OPEN, waiting for the receipt */
    PR_OPEN_LISTENING, /* open and hearing: speech asks for the Floor */
    PR_OPEN_ASKING,    /* sent `floor`, capturing into the Pre-roll, waiting for the answer */
    PR_OPEN_TALKING,   /* an open Turn: sending Frames */
    PR_OPEN_MUTED,     /* open but hearing nothing: playing, 300 ms after, or 2 s after its own Turn */
    PR_OPEN_PAUSED,    /* a 3 s hold or 10 quiet minutes paused it: `open` off, shows PAUSED */
    PR_OPEN_YOUR_TURN, /* granted from the Line, its chirps played: speech starts the open Turn */
} pr_open_state;

typedef enum {
    PR_OPEN_EV_SWITCH_ON,      /* the person switched to OPEN (or the on-screen switch) */
    PR_OPEN_EV_SWITCH_OFF,     /* back to PUSH, or the page or app left the screen */
    PR_OPEN_EV_RECEIPT,        /* the service's `open` with this Radio's own `who` and `on` true */
    PR_OPEN_EV_LINK_UP,        /* joined the Channel */
    PR_OPEN_EV_LINK_DOWN,      /* off the Channel */
    PR_OPEN_EV_SPEECH_STARTED, /* vad.h said PR_VAD_STARTED */
    PR_OPEN_EV_SPEECH_ENDED,   /* vad.h said PR_VAD_ENDED */
    PR_OPEN_EV_GRANTED,
    PR_OPEN_EV_DENIED,
    PR_OPEN_EV_OTHER_TALKING,  /* another Member's Turn started: `talking` */
    PR_OPEN_EV_OTHER_END,      /* `end` for another Member's Turn */
    PR_OPEN_EV_END_MINE,       /* `end` for this Radio's own Turn, any reason, `yield` included */
    PR_OPEN_EV_PLAYED,         /* the speaker went quiet: playout drained, roger tail and chimes done */
    PR_OPEN_EV_BUTTON_DOWN,    /* the talk button pressed, while the switch is at OPEN */
    PR_OPEN_EV_BUTTON_UP,      /* and let go: before 3 s it is a tap */
    PR_OPEN_EV_TICK,           /* the clock: call it at least every 100 ms */
    /* The Line, after every `line` and `joined`: core/turns.h's pr_turns_ptt_event, as for ptt.h. */
    PR_OPEN_EV_NEXT_IN_LINE,
    PR_OPEN_EV_IN_LINE,
    PR_OPEN_EV_NOT_IN_LINE,
    PR_OPEN_EV_YOUR_TURN,      /* `granted` with `within`: pr_turns_grant_event gave PR_EV_YOUR_TURN */
    PR_OPEN_EV_WINDOW_PASSED,  /* pr_turns_window gave 0 with the window still open here */
} pr_open_ev;

/* Carry out the actions in ascending bit order; the bits are numbered so that this is the right
 * order (show OPEN before sending `open` on, stop capturing before `end`, `end` before `open` off).
 * There is no squelch chirp and no busy tone: nobody pressed anything for an open Turn. */
enum {
    PR_OPEN_ACT_SHOW_OPEN       = 1 << 0,  /* the red light steady, or the red OPEN band */
    PR_OPEN_ACT_SEND_OPEN_ON    = 1 << 1,  /* {"t":"open","on":true} */
    PR_OPEN_ACT_SEND_FLOOR      = 1 << 2,
    PR_OPEN_ACT_START_CAPTURE   = 1 << 3,  /* the VAD's Pre-roll Frames from the ring, then live, into the Pre-roll */
    PR_OPEN_ACT_STOP_CAPTURE    = 1 << 4,
    PR_OPEN_ACT_FLUSH_PREROLL   = 1 << 5,  /* send the Pre-roll, then every Frame live while capturing */
    PR_OPEN_ACT_DISCARD_PREROLL = 1 << 6,  /* quietly */
    PR_OPEN_ACT_SEND_END        = 1 << 7,
    PR_OPEN_ACT_SEND_OPEN_OFF   = 1 << 8,  /* {"t":"open","on":false} */
    PR_OPEN_ACT_SHOW_PAUSED     = 1 << 9,  /* the light out, PAUSED, PR_OPEN_PAUSED_WORDS */
    PR_OPEN_ACT_SHOW_CLOSED     = 1 << 10, /* the light out, the band gone */
    PR_OPEN_ACT_NO_RECEIPT      = 1 << 11, /* say it stayed closed: the service didn't answer */
    PR_OPEN_ACT_CHIME_OPEN      = 1 << 12, /* rising chime, or "Channel open to family. Everyone on this channel can hear you" */
    PR_OPEN_ACT_CHIME_CLOSED    = 1 << 13, /* falling chime, or "Channel closed" */
    PR_OPEN_ACT_RESET_VAD       = 1 << 14, /* pr_vad_init: it starts hearing again, fresh */
    PR_OPEN_ACT_NO_LINK         = 1 << 15, /* the button went nowhere: the no-connection buzz */
    PR_OPEN_ACT_FLOOR_LINE      = 1 << 16, /* only with SEND_FLOOR: it is {"t":"floor","line":true} */
    PR_OPEN_ACT_IN_LINE_TONE    = 1 << 17, /* the in-line tone, one soft tick */
    PR_OPEN_ACT_CHIRP_TWICE     = 1 << 18, /* your turn: the squelch chirp twice, 120 ms apart */
    PR_OPEN_ACT_MISSED_TURN     = 1 << 19, /* "Missed your turn" for 5 s, no sound: pr_turns_missed */
    PR_OPEN_ACT_TAP_HINT        = 1 << 20, /* PR_OPEN_TAP_HINT_WORDS for 3 s, no sound */
    PR_OPEN_ACT_PAUSED_HINT     = 1 << 21, /* PR_OPEN_PAUSED_WORDS for 3 s, no sound */
    PR_OPEN_ACT_BUSY            = 1 << 22, /* the tap's `floor` was `denied`: the busy tone and WAIT */
};

typedef struct {
    pr_open_state state;
    bool switch_on;       /* the switch is at OPEN */
    bool link;            /* on the Channel */
    bool other_talking;   /* another Member's Turn is on */
    bool awaiting_played; /* deaf until PLAYED: an announcement, or another's Turn, still playing */
    bool speech_ended;    /* ASKING: the speech ended before the answer; capture has stopped */
    uint32_t receipt_by;  /* WAITING: when to give up */
    uint32_t played_by;   /* when to stop waiting for PLAYED */
    uint32_t deaf_until;  /* hearing nothing before this: 300 ms after playing, 2 s after its Turn */
    uint32_t end_by;      /* TALKING: when to send `end` */
    uint32_t last_turn;   /* the last Turn, anyone's, or going open: for the quiet pause */
    bool held;            /* the talk button is down */
    bool hold_done;       /* and it has paused or carried on: its release is not a tap */
    uint32_t down_at;     /* when it went down */
    bool line_up;         /* a tap may join the Line: pr_open_line_up */
    bool in_line;         /* tapped into the Line: no `floor` for speech */
    bool lined;           /* in_line, and a `line` has had this Radio's id in it */
    bool next;            /* lined, and first: skip the roger, since `granted` follows */
    bool your_turn;       /* granted from the Line, no speech yet: MUTED for the chirps, or YOUR_TURN */
} pr_open;

void pr_open_init(pr_open *o);

/* One event at now_ms. Returns the PR_OPEN_ACT_ bits to carry out. */
unsigned pr_open_event(pr_open *o, pr_open_ev ev, uint32_t now_ms);

/* Whether a tap may join the Line. Turn it on while the Channel is Line up (core/turns.h's
 * pr_turns.line_up), and only on a Radio that shows the 3 s hold, as RFC 0014's rollout asks. It
 * changes no state. Off after pr_open_init. */
void pr_open_line_up(pr_open *o, bool on);

/* How long the talk button has been held, in milliseconds up to PR_OPEN_HOLD_MS, for a screen to
 * fill a ring or bar over the 3 s; 0 when it isn't held, or once the hold has paused or carried on. */
uint32_t pr_open_hold_ms(const pr_open *o, uint32_t now_ms);

/* True while the microphone goes into vad.h: LISTENING, ASKING, TALKING and YOUR_TURN. */
bool pr_open_hearing(const pr_open *o);

/* True while the Radio shows that it is open (the red light): WAITING to TALKING, never PAUSED. */
bool pr_open_showing(const pr_open *o);

#endif
