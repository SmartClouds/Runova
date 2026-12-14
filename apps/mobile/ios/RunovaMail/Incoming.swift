import Foundation

/// What a link from outside the app wants of it.
enum Wanted: Equatable {
    /// Somebody tapped an address in another app.
    case letter(String)
    /// What the browser brought back from a sign-in to Runova.
    case signedIn(String)
    /// The share extension left something.
    case shared

    init?(_ url: URL) {
        switch url.scheme?.lowercased() {
        case "mailto": self = .letter(url.absoluteString)
        case "com.runovahq.mail":
            self = url.absoluteString.lowercased() == SharedInbox.address ? .shared : .signedIn(url.absoluteString)
        default: return nil
        }
    }
}
