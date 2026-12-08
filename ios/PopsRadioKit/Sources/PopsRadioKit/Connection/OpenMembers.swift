import Foundation

/// The words for another Member that is open (RFC 0012; docs/client-behaviour.md, "Open mode"),
/// the same as core/members.c's. `ChannelSession` keeps who is open; this makes the lines:
///
/// - beside a Member's name, wherever the Radio lists who is on: "Pop · OPEN";
/// - READY's line while another Member is open: "Pop is open";
/// - for 5 s after another Member goes open or stops: "Pop opened the Channel" or "Pop closed
///   the Channel".
///
/// The lines are about the other Members: a Radio shows its own openness its own way (#661).
public enum OpenMembers {
    /// How long "Pop opened the Channel" stays up.
    public static let noticeSeconds: TimeInterval = 5

    /// The Member's name as the Radio lists it: "Pop · OPEN" while it is open.
    public static func listed(_ member: Member) -> String {
        member.open ? "\(member.name) \u{00B7} OPEN" : member.name
    }

    /// READY's line while another Member is open, naming them in the list's order: "Pop is
    /// open", "Pop and Bob are open", or "Pop and 2 more are open". Nil when none is.
    public static func readyLine(_ members: [Member], you: UInt16?) -> String? {
        let open = members.filter { $0.open && $0.id != you }
        switch open.count {
        case 0: return nil
        case 1: return "\(open[0].name) is open"
        case 2: return "\(open[0].name) and \(open[1].name) are open"
        default: return "\(open[0].name) and \(open.count - 1) more are open"
        }
    }

    /// The 5 s line after `name` went open (`on`) or stopped.
    public static func notice(name: String, on: Bool) -> String {
        on ? "\(name) opened the Channel" : "\(name) closed the Channel"
    }
}
