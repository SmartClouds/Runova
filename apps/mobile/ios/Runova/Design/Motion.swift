import SwiftUI

private struct RunovaMotionKey: EnvironmentKey {
    static let defaultValue = true
}

extension EnvironmentValues {
    /// Off in tests, so a screenshot is always the finished picture.
    var runovaMotion: Bool {
        get { self[RunovaMotionKey.self] }
        set { self[RunovaMotionKey.self] = newValue }
    }
}
