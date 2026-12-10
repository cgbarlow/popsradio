import Foundation

// Control messages (docs/protocol.md, "Control Messages"): JSON objects in WebSocket
// text messages, typed by `t`. Unknown fields and unknown types are ignored. A known
// type without the fields it needs is ignored too, and never crashes (as the R1 since
// #384): decoding always returns a value, and `.ignored` says why for the log.

/// A Member on the Channel: its sender id and name, and whether it is open (RFC 0012).
public struct Member: Hashable, Sendable, Codable {
    public var id: UInt16
    public var name: String
    /// Open: its microphone takes Turns by voice (docs/protocol.md, "Open Mode"). Only `joined`
    /// says so; a Member that comes on the Channel is never open yet.
    public var open: Bool

    public init(id: UInt16, name: String, open: Bool = false) {
        self.id = id
        self.name = name
        self.open = open
    }

    private enum CodingKeys: String, CodingKey {
        case id, name, open
    }

    /// Needs `id` and `name`. `open` counts only as `true`: absent, or anything else, is not open.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(id: try c.decode(UInt16.self, forKey: .id), name: try c.decode(String.self, forKey: .name),
                  open: (try? c.decode(Bool.self, forKey: .open)) == true)
    }

    /// `open` is present, and `true`, only for a Member that is open.
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(name, forKey: .name)
        if open { try c.encode(true, forKey: .open) }
    }
}

/// A Channel's Taking turns (RFC 0013; docs/protocol.md, "Taking Turns"): how its Floor is shared
/// when two want it. Only an Owner or Admin changes it, in the Portal; every Radio shows it read only.
public enum TakingTurns: String, Hashable, Sendable {
    /// The default: a pressed button ends an open Turn, and a press during any other Turn gets the busy tone.
    case breakIn = "break-in"
    /// A tap while someone else talks joins the Line.
    case lineUp = "line-up"

    /// `"line-up"` is Line up; any other value, or none, is Break in, as the spec says.
    public init(wire: String?) {
        self = wire == "line-up" ? .lineUp : .breakIn
    }

    /// "Break in" or "Line up", as people read it.
    public var words: String {
        switch self {
        case .breakIn: return "Break in"
        case .lineUp: return "Line up"
        }
    }

    /// The settings' line (docs/client-behaviour.md, "Settings"): "Taking turns: Line up".
    public var settingsLine: String { "Taking turns: \(words)" }

    /// Under it: who changes it, and where.
    public static let settingsNote = "An Owner or Admin can change this in the Portal"

    /// For 5 s after a `turns` changes it, with no sound: "Taking turns is now Line up".
    public var changedLine: String { "Taking turns is now \(words)" }
}

/// `joined`: sent straight after the Radio connects.
public struct Joined: Hashable, Sendable {
    /// The connection's version, or nil if it wasn't an integer.
    public var v: Int?
    /// This Radio's sender id, or nil if it wasn't one. `Subprotocol.check(joined:against:)` fails
    /// a `joined` with the wrong `v` or no `you`, so a bad `joined` is still seen and closed on.
    public var you: UInt16?
    /// The Members on the Channel now, this Radio included. Entries that aren't a Member are skipped.
    public var members: [Member]
    /// Who holds the Floor, or nil for nobody.
    public var talking: UInt16?
    /// Milliseconds until that Turn ends at its limit (RFC 0013; docs/protocol.md, "The
    /// Countdown"), or nil: no Turn, or an older service that doesn't say.
    public var limit: Int?
    /// The Channel's mode: true for Private, false for Transcribe.
    public var isPrivate: Bool
    /// The Channel's Taking turns (RFC 0013): Break in when the service doesn't say.
    public var turns: TakingTurns
    /// The sender ids in the Line, first first, read only on a Line up Channel: empty otherwise.
    public var line: [UInt16]

    public init(v: Int?, you: UInt16?, members: [Member], talking: UInt16?, limit: Int? = nil, isPrivate: Bool,
                turns: TakingTurns = .breakIn, line: [UInt16] = []) {
        self.v = v
        self.you = you
        self.members = members
        self.talking = talking
        self.limit = talking == nil ? nil : limit
        self.isPrivate = isPrivate
        self.turns = turns
        self.line = turns == .lineUp ? line : []
    }
}

/// The words of one Turn, or a Note (docs/protocol.md, "Notes"; RFC 0011): a `transcript` or
/// `note` message, or an entry in `transcripts`. A Note is words a Member typed: it has no
/// `spurt`, and in a list it comes with `"note":true`.
public struct Transcript: Hashable, Sendable, Codable {
    /// The Talker's, or the Note's sender's, sender id.
    public var who: UInt16
    /// The Talker's name at the time, or nil if it came without one.
    public var name: String?
    /// The Turn's `spurt`. Nil for a Note, which is not a Turn.
    public var spurt: UInt16?
    public var text: String
    /// When the Turn ended, or when the service got the Note, in milliseconds since 1970 (unique
    /// within a Channel, among Transcripts and Notes together), or nil if it came without one.
    public var at: Int64?
    /// A Note: typed words, shown as "✎ Bob: On my way".
    public var isNote: Bool

    public init(who: UInt16, name: String?, spurt: UInt16?, text: String, at: Int64?, isNote: Bool = false) {
        self.who = who
        self.name = name
        self.spurt = spurt
        self.text = text
        self.at = at
        self.isNote = isNote
    }

    /// A Member's Note.
    public static func note(who: UInt16, name: String?, text: String, at: Int64?) -> Transcript {
        Transcript(who: who, name: name, spurt: nil, text: text, at: at, isNote: true)
    }

    /// The row a Note is shown as: "✎ Bob: On my way" (docs/client-behaviour.md, "Notes"). The
    /// pencil means a typed Note is never taken for spoken words.
    public static func noteLine(name: String, text: String) -> String {
        "\u{270E} \(name): \(text)"
    }

    private enum CodingKeys: String, CodingKey {
        case who, name, spurt, text, at, note
    }

    /// A Transcript needs `who`, `spurt` and `text`, as on the R1; an entry with `"note":true`
    /// needs `who` and `text`. A `name` or `at` that isn't one is none.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let note = (try? c.decode(Bool.self, forKey: .note)) ?? false
        let spurt: UInt16? = try note ? nil : c.decode(UInt16.self, forKey: .spurt)
        self.init(who: try c.decode(UInt16.self, forKey: .who), name: try? c.decode(String.self, forKey: .name),
                  spurt: spurt,
                  text: try c.decode(String.self, forKey: .text),
                  at: try? c.decode(Int64.self, forKey: .at), isNote: note)
    }

    /// As an entry in `transcripts`: a Note with `"note":true` and no `spurt`.
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(who, forKey: .who)
        try c.encodeIfPresent(name, forKey: .name)
        try c.encodeIfPresent(spurt, forKey: .spurt)
        try c.encode(text, forKey: .text)
        try c.encodeIfPresent(at, forKey: .at)
        if isNote { try c.encode(true, forKey: .note) }
    }
}

/// `replay`: how many kept Frames of the Channel's last Turn follow straight after it, sent only
/// to a Radio that joined with `replay=1` (docs/protocol.md, "Hearing a Turn from Its Start").
public struct Replay: Hashable, Sendable {
    /// How many kept Frames follow. 0 when no Turn is kept, and then nothing else is sent.
    public var frames: Int
    /// The Talker's sender id and name, and the Turn's `spurt`, when a Turn is kept.
    public var who: UInt16?
    public var name: String?
    public var spurt: UInt16?
    /// The `end` reason of a Turn that has already ended, or nil for one in progress.
    public var ended: EndReason?

    public init(frames: Int, who: UInt16? = nil, name: String? = nil, spurt: UInt16? = nil, ended: EndReason? = nil) {
        self.frames = frames
        self.who = who
        self.name = name
        self.spurt = spurt
        self.ended = ended
    }
}

/// `elsewhere`: a Turn on another Channel of the Radio's list, told over the connection it
/// already holds (docs/protocol.md, "elsewhere", RFC 0009). For the R1 and the puck.
public struct Elsewhere: Hashable, Sendable {
    /// The other Channel, as the Radio's Channel list gave it.
    public var ref: String
    /// `turn`: a Turn has started. `transcript`: the Turn's words are ready, or there will be none.
    public var event: String
    /// The Turn's id, as in the push payload.
    public var turn: String
    /// The Talker's name, as in `talking`.
    public var name: String
    /// `transcript` only: when the Turn ended, or the Transcript's own `at` when it has one.
    public var at: Int64?
    /// `transcript` only, and only when the Turn has a Transcript: its words. Never on a
    /// Private Channel.
    public var text: String?
    /// Present, and `true`, only on a quiet update.
    public var quiet: Bool?

    public init(ref: String, event: String, turn: String, name: String, at: Int64? = nil,
                text: String? = nil, quiet: Bool? = nil) {
        self.ref = ref
        self.event = event
        self.turn = turn
        self.name = name
        self.at = at
        self.text = text
        self.quiet = quiet
    }
}

/// Why a Turn ended (docs/protocol.md, "Turn-Taking"). A reason this Radio doesn't know
/// still ends the Turn.
public enum EndReason: Hashable, Sendable {
    case end, silence, limit, left
    /// An open Turn gave way to a pressed button (docs/protocol.md, "Open Turns"; RFC 0012).
    case yield
    case other(String)

    public init(rawValue: String) {
        switch rawValue {
        case "end": self = .end
        case "silence": self = .silence
        case "limit": self = .limit
        case "left": self = .left
        case "yield": self = .yield
        default: self = .other(rawValue)
        }
    }

    public var rawValue: String {
        switch self {
        case .end: return "end"
        case .silence: return "silence"
        case .limit: return "limit"
        case .left: return "left"
        case .yield: return "yield"
        case .other(let r): return r
        }
    }
}

/// Why a text message from the service was ignored.
public enum Ignored: Hashable, Sendable, Error {
    /// Not a JSON object.
    case notJSON
    /// No `t`, or a `t` that isn't a string.
    case noType
    /// A `t` this Radio doesn't know: a later version's message.
    case unknownType(String)
    /// A known `t` without the fields it needs.
    case malformed(String)
}

/// A control message from the service.
public enum ServiceMessage: Hashable, Sendable {
    case joined(Joined)
    /// A Member came on the Channel (`present`) or went off it.
    case member(Member, present: Bool)
    /// The Floor is this Radio's, until its Turn ends at its limit in `limit` ms, or nil from an
    /// older service that doesn't say (docs/protocol.md, "The Countdown"). `within`: a Turn from the
    /// Line (RFC 0014), whose first Frame the service must get within that many ms, or nil.
    case granted(limit: Int? = nil, within: Int? = nil)
    /// Someone else, `who`, holds the Floor.
    case denied(who: UInt16)
    /// A Turn has started: `who` is the Talker, until the Turn ends at its limit in `limit` ms,
    /// or nil from an older service that doesn't say.
    case talking(who: UInt16, limit: Int? = nil)
    /// `who`'s Turn has ended.
    case end(who: UInt16, reason: EndReason)
    case transcript(Transcript)
    /// The Channel's last Transcripts and Notes, oldest first. Entries that are neither are skipped.
    case transcripts([Transcript])
    /// A Member's Note, to everyone on the Channel, its sender included (RFC 0011). Always `isNote`.
    case note(Transcript)
    /// The Channel's mode changed: `on` is Private. `who` (`name`) flipped it, if it said.
    /// Only `on` is needed, as on the R1: a mode change is never lost for want of a name.
    case privateMode(on: Bool, who: UInt16?, name: String?)
    /// This Radio's Channel list changed: fetch it again.
    case channels
    /// The Account's Transcripts are paused until `resumes` (ms since 1970), or have resumed early (nil).
    case paused(resumes: Int64?)
    /// The kept Turn's Frames follow, after a join with `replay=1`.
    case replay(Replay)
    /// A Turn on another Channel of the Radio's list, told over this connection (RFC 0009).
    case elsewhere(Elsewhere)
    /// `who` went open (`on`) or stopped being open (RFC 0012). For this Radio's own sender id,
    /// it is the receipt for its own `open`.
    case open(who: UInt16, on: Bool)
    /// The Channel's Taking turns changed (RFC 0013): an Owner or Admin changed it in the Portal.
    case turns(TakingTurns)
    /// The Line now, first first (RFC 0013): empty when it has emptied.
    case line([UInt16])
    case pong
    /// Not a message this Radio acts on.
    case ignored(Ignored)

    /// The message in a WebSocket text message. Never throws: what can't be read is `.ignored`.
    public static func decode(_ text: String) -> ServiceMessage {
        decode(Data(text.utf8))
    }

    public static func decode(_ data: Data) -> ServiceMessage {
        guard let type = try? JSONDecoder().decode(TypeOnly.self, from: data) else { return .ignored(.notJSON) }
        guard let t = type.t else { return .ignored(.noType) }
        do {
            return try JSONDecoder().decode(ServiceMessage.self, from: data)
        } catch {
            return .ignored(.malformed(t))
        }
    }

    /// The message's `t`, or nil for `.ignored`.
    public var type: String? {
        switch self {
        case .joined: return "joined"
        case .member: return "member"
        case .granted: return "granted"
        case .denied: return "denied"
        case .talking: return "talking"
        case .end: return "end"
        case .transcript: return "transcript"
        case .transcripts: return "transcripts"
        case .note: return "note"
        case .privateMode: return "private"
        case .channels: return "channels"
        case .paused: return "paused"
        case .replay: return "replay"
        case .elsewhere: return "elsewhere"
        case .open: return "open"
        case .turns: return "turns"
        case .line: return "line"
        case .pong: return "pong"
        case .ignored: return nil
        }
    }

    /// The message as JSON, as the service sends it. Throws for `.ignored`.
    public func encoded() throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        return try encoder.encode(self)
    }
}

/// A control message from this Radio.
public enum RadioMessage: Hashable, Sendable {
    /// The talk button went down.
    case floor
    /// A press or tap that may wait in the Line (RFC 0013 and 0014; docs/protocol.md, "The Line"):
    /// `{"t":"floor","line":true}`. Never for what an open Radio's microphone heard.
    case floorLine
    /// The talk button came up, after the last audio Frame has been sent.
    case end
    /// The Member flipped the Channel's mode: `on` is Private, off is Transcribe.
    case privateMode(on: Bool)
    /// Every 30 seconds.
    case ping
    /// A Note the Member typed (RFC 0011; docs/protocol.md, "Notes"), made one line and at most
    /// 500 characters by `NoteSender` before it is sent.
    case note(text: String)
    /// The person switched to OPEN or carried on (`on` true); or back to PUSH, a pause, or the
    /// app leaving the screen (`on` false) (RFC 0012; docs/protocol.md, "Open Mode").
    case open(on: Bool)

    /// The WebSocket text message to send.
    public var text: String {
        switch self {
        case .floor: return #"{"t":"floor"}"#
        case .floorLine: return #"{"t":"floor","line":true}"#
        case .end: return #"{"t":"end"}"#
        case .privateMode(let on): return #"{"t":"private","on":\#(on)}"#
        case .ping: return #"{"t":"ping"}"#
        case .open(let on): return #"{"t":"open","on":\#(on)}"#
        case .note(let text):
            // The words are the Member's: JSONEncoder escapes them, `t` first.
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
            let data = (try? encoder.encode(["t": "note", "text": text])) ?? Data()
            return String(decoding: data, as: UTF8.self)
        }
    }

    /// The Radio message in `text`, or nil if it isn't one: for a fake service in tests.
    public static func decode(_ text: String) -> RadioMessage? {
        try? JSONDecoder().decode(RadioMessage.self, from: Data(text.utf8))
    }
}

// MARK: - Codable

private struct TypeOnly: Decodable {
    let t: String?

    init(from decoder: Decoder) throws {
        // Throws only if the text isn't a JSON object; a `t` that isn't a string is nil.
        let c = try decoder.container(keyedBy: Key.self)
        t = try? c.decodeIfPresent(String.self, forKey: .t)
    }
}

private enum Key: String, CodingKey {
    case t, v, you, members, talking, `private`, id, name, present, who, reason, spurt, text, at, list, on, resumes,
         frames, ended, ref, event, turn, quiet, note, limit, within, turns, line, mode, order
}

/// The longest `limit` that is one: a day, as core/turns.h's PR_TURNS_LIMIT_MAX_MS. Anything
/// else, or none, is no countdown for that Turn, and never makes the message unreadable.
let limitMaxMilliseconds = 86_400_000

/// One array entry, or nil if it isn't a `T`: so one bad entry doesn't lose the rest.
private struct Lossy<T: Decodable>: Decodable {
    let value: T?
    init(from decoder: Decoder) { value = try? T(from: decoder) }
}

extension ServiceMessage: Codable {
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        let t = try c.decode(String.self, forKey: .t)
        func who() throws -> UInt16 { try c.decode(UInt16.self, forKey: .who) }
        /// A whole number of milliseconds from 0 to a day, or nil: never makes the message unreadable.
        func milliseconds(_ key: Key) -> Int? {
            (try? c.decode(Int.self, forKey: key)).flatMap { (0...limitMaxMilliseconds).contains($0) ? $0 : nil }
        }
        func limit() -> Int? { milliseconds(.limit) }
        /// Sender ids, in order: an entry that isn't one is skipped.
        func ids(_ key: Key) throws -> [UInt16] {
            try c.decode([Lossy<UInt16>].self, forKey: key).compactMap(\.value)
        }
        switch t {
        case "joined":
            self = .joined(Joined(
                v: try? c.decode(Int.self, forKey: .v),
                you: try? c.decode(UInt16.self, forKey: .you),
                members: (try? c.decode([Lossy<Member>].self, forKey: .members))?.compactMap(\.value) ?? [],
                talking: try? c.decode(UInt16.self, forKey: .talking),
                limit: limit(),
                isPrivate: (try? c.decode(Bool.self, forKey: .private)) ?? false,
                turns: TakingTurns(wire: try? c.decode(String.self, forKey: .turns)),
                line: (try? ids(.line)) ?? []))
        case "member":
            self = .member(try Member(from: decoder), present: try c.decode(Bool.self, forKey: .present))
        case "granted":
            self = .granted(limit: limit(), within: milliseconds(.within))
        case "denied":
            self = .denied(who: try who())
        case "talking":
            self = .talking(who: try who(), limit: limit())
        case "end":
            // An end that can't say why still ends the Turn.
            let reason = (try? c.decode(String.self, forKey: .reason)) ?? ""
            self = .end(who: try who(), reason: EndReason(rawValue: reason))
        case "transcript":
            self = .transcript(try Transcript(from: decoder))
        case "transcripts":
            self = .transcripts(try c.decode([Lossy<Transcript>].self, forKey: .list).compactMap(\.value))
        case "note":
            // Needs `who` and `text`; a `name` or `at` that isn't one is none, as for `transcript`.
            self = .note(.note(who: try who(), name: try? c.decode(String.self, forKey: .name),
                               text: try c.decode(String.self, forKey: .text),
                               at: try? c.decode(Int64.self, forKey: .at)))
        case "private":
            self = .privateMode(on: try c.decode(Bool.self, forKey: .on), who: try? who(),
                                name: try? c.decode(String.self, forKey: .name))
        case "channels":
            self = .channels
        case "paused":
            let on = try c.decode(Bool.self, forKey: .on)
            self = .paused(resumes: on ? try c.decode(Int64.self, forKey: .resumes) : nil)
        case "replay":
            // Only `frames` is needed: it says how many kept Frames to expect.
            self = .replay(Replay(
                frames: try c.decode(Int.self, forKey: .frames),
                who: try? who(),
                name: try? c.decode(String.self, forKey: .name),
                spurt: try? c.decode(UInt16.self, forKey: .spurt),
                ended: (try? c.decode(String.self, forKey: .ended)).map(EndReason.init(rawValue:))))
        case "elsewhere":
            // A Turn on another Channel: `ref`, `event`, `turn` and `name` are needed, as the
            // spec says; `at`, `text` and `quiet` are for a `transcript` and a quiet update.
            self = .elsewhere(Elsewhere(
                ref: try c.decode(String.self, forKey: .ref),
                event: try c.decode(String.self, forKey: .event),
                turn: try c.decode(String.self, forKey: .turn),
                name: try c.decode(String.self, forKey: .name),
                at: try? c.decode(Int64.self, forKey: .at),
                text: try? c.decode(String.self, forKey: .text),
                quiet: try? c.decode(Bool.self, forKey: .quiet)))
        case "open":
            self = .open(who: try who(), on: try c.decode(Bool.self, forKey: .on))
        case "turns":
            // Any `mode` but "line-up", or none, is Break in.
            self = .turns(TakingTurns(wire: try? c.decode(String.self, forKey: .mode)))
        case "line":
            // Needs `order` as an array.
            self = .line(try ids(.order))
        case "pong":
            self = .pong
        default:
            self = .ignored(.unknownType(t))
        }
    }

    public func encode(to encoder: Encoder) throws {
        guard let t = type else {
            throw EncodingError.invalidValue(self, .init(codingPath: [], debugDescription: "an ignored message isn't sent"))
        }
        var c = encoder.container(keyedBy: Key.self)
        try c.encode(t, forKey: .t)
        switch self {
        case .joined(let j):
            try c.encodeIfPresent(j.v, forKey: .v)
            try c.encodeIfPresent(j.you, forKey: .you)
            try c.encode(j.members, forKey: .members)
            try c.encode(j.talking, forKey: .talking) // null for nobody, as the spec shows
            try c.encodeIfPresent(j.limit, forKey: .limit)
            try c.encode(j.isPrivate, forKey: .private)
            try c.encode(j.turns.rawValue, forKey: .turns)
            if j.turns == .lineUp { try c.encode(j.line, forKey: .line) }
        case .member(let m, let present):
            try m.encode(to: encoder)
            try c.encode(present, forKey: .present)
        case .denied(let who):
            try c.encode(who, forKey: .who)
        case .granted(let limit, let within):
            try c.encodeIfPresent(limit, forKey: .limit)
            try c.encodeIfPresent(within, forKey: .within)
        case .talking(let who, let limit):
            try c.encode(who, forKey: .who)
            try c.encodeIfPresent(limit, forKey: .limit)
        case .end(let who, let reason):
            try c.encode(who, forKey: .who)
            try c.encode(reason.rawValue, forKey: .reason)
        case .transcript(let tr):
            try tr.encode(to: encoder)
        case .transcripts(let list):
            try c.encode(list, forKey: .list)
        case .note(let n):
            // The message has no `note` flag: that is only in a list.
            try c.encode(n.who, forKey: .who)
            try c.encodeIfPresent(n.name, forKey: .name)
            try c.encode(n.text, forKey: .text)
            try c.encodeIfPresent(n.at, forKey: .at)
        case .privateMode(let on, let who, let name):
            try c.encode(on, forKey: .on)
            try c.encodeIfPresent(who, forKey: .who)
            try c.encodeIfPresent(name, forKey: .name)
        case .paused(let resumes):
            try c.encode(resumes != nil, forKey: .on)
            try c.encodeIfPresent(resumes, forKey: .resumes)
        case .replay(let r):
            try c.encode(r.frames, forKey: .frames)
            try c.encodeIfPresent(r.who, forKey: .who)
            try c.encodeIfPresent(r.name, forKey: .name)
            try c.encodeIfPresent(r.spurt, forKey: .spurt)
            try c.encodeIfPresent(r.ended?.rawValue, forKey: .ended)
        case .elsewhere(let e):
            try c.encode(e.ref, forKey: .ref)
            try c.encode(e.event, forKey: .event)
            try c.encode(e.turn, forKey: .turn)
            try c.encode(e.name, forKey: .name)
            try c.encodeIfPresent(e.at, forKey: .at)
            try c.encodeIfPresent(e.text, forKey: .text)
            try c.encodeIfPresent(e.quiet, forKey: .quiet)
        case .open(let who, let on):
            try c.encode(who, forKey: .who)
            try c.encode(on, forKey: .on)
        case .turns(let mode):
            try c.encode(mode.rawValue, forKey: .mode)
        case .line(let order):
            try c.encode(order, forKey: .order)
        case .channels, .pong, .ignored:
            break
        }
    }
}

/// Decoding only, for tests: `text` is how a Radio message is written.
extension RadioMessage: Decodable {
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        switch try c.decode(String.self, forKey: .t) {
        case "floor": self = (try? c.decode(Bool.self, forKey: .line)) == true ? .floorLine : .floor
        case "end": self = .end
        case "private": self = .privateMode(on: try c.decode(Bool.self, forKey: .on))
        case "ping": self = .ping
        case "note": self = .note(text: try c.decode(String.self, forKey: .text))
        case "open": self = .open(on: try c.decode(Bool.self, forKey: .on))
        case let t:
            throw DecodingError.dataCorruptedError(forKey: .t, in: c, debugDescription: "not a Radio message: \(t)")
        }
    }
}
