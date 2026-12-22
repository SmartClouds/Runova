import Foundation

/// A push somebody tapped, with what the server put next to its alert.
struct PushTap: Equatable {
    let category: String
    let notificationId: Int64?
    let itemId: String?
    /// The tag of the account the push came for, when the phone holds more than one (E118).
    let account: String?

    init?(_ info: [AnyHashable: Any]) {
        guard let category = info["category"] as? String else { return nil }
        self.category = category
        notificationId = (info["notificationId"] as? String).flatMap(Int64.init) ?? (info["notificationId"] as? Int64)
        itemId = info["itemId"] as? String
        account = info["account"] as? String
    }
}

/// Holds a tap that started the app until there is an app to open it in.
@MainActor
final class PushTaps {
    private var waiting: PushTap?

    var open: ((PushTap) -> Void)? {
        didSet {
            guard let open, let tap = waiting else { return }
            waiting = nil
            open(tap)
        }
    }

    func tapped(_ tap: PushTap) {
        if let open { open(tap) } else { waiting = tap }
    }
}
