import SwiftUI
import WebKit

/// A letter as a document of its own. Tests put something they can read in its place.
struct LetterPage {
    let document: String
    let mayLoad: Bool
    let onLink: (String) -> Void
    let onHold: (String) -> Void
}

typealias DrawLetter = @MainActor (LetterPage) -> AnyView

private struct LetterPageKey: EnvironmentKey {
    static let defaultValue: DrawLetter = { AnyView(LetterWeb(page: $0)) }
}

extension EnvironmentValues {
    var letterPage: DrawLetter {
        get { self[LetterPageKey.self] }
        set { self[LetterPageKey.self] = newValue }
    }
}

extension RunovaPalette {
    /// The colors a letter without its own is drawn in.
    var paper: Paper {
        Paper(isDark: Self.brightness(background) < 0.5, ink: Self.hex(foreground), link: Self.hex(primary))
    }

    private static func light(_ color: Color) -> [CGFloat] {
        var (red, green, blue, alpha) = (CGFloat(0), CGFloat(0), CGFloat(0), CGFloat(0))
        UIColor(color).getRed(&red, green: &green, blue: &blue, alpha: &alpha)
        return [red, green, blue]
    }

    private static func brightness(_ color: Color) -> CGFloat {
        let light = Self.light(color)
        return light[0] * 0.3 + light[1] * 0.6 + light[2] * 0.1
    }

    private static func hex(_ color: Color) -> String {
        "#" + light(color).map { String(format: "%02x", Int((min(max($0, 0), 1) * 255).rounded())) }.joined()
    }
}

/// The web view of one letter, as high as the letter is.
struct LetterWeb: View {
    let page: LetterPage

    @State private var height: CGFloat = 40
    @Environment(\.core) private var core

    var body: some View {
        LockedPage(page: page, core: core, height: $height).frame(maxWidth: .infinity).frame(height: height)
    }
}

private struct LockedPage: UIViewRepresentable {
    let page: LetterPage
    let core: any MailCoreProtocol
    @Binding var height: CGFloat

    func makeCoordinator() -> Keeper { Keeper(core: core) }

    func makeUIView(context: Context) -> LetterSheet { context.coordinator.make() }

    func updateUIView(_ view: LetterSheet, context: Context) {
        let height = $height
        context.coordinator.onHeight = { if abs(height.wrappedValue - $0) > 0.5 { height.wrappedValue = $0 } }
        context.coordinator.show(page)
    }
}

/// Says when it gets another width, which is when its letter has another height.
private final class LetterSheet: WKWebView {
    var onWidth: () -> Void = {}
    private var width: CGFloat = 0

    override func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.width != width else { return }
        let isFirst = width == 0
        width = bounds.width
        if !isFirst { onWidth() }
    }
}

/// Runs nothing and reaches nothing: no scripts, no cookies, and no address of its own. The pictures in
/// the letter come from the core, and those from the internet only when somebody asked.
@MainActor
private final class Keeper: NSObject, WKNavigationDelegate, WKUIDelegate, WKURLSchemeHandler, UIScrollViewDelegate {
    static let scheme = "runova-mail"

    /// The document has a policy that says the same. This one is here for when that has a hole.
    private static let blocked = """
        [{"trigger":{"url-filter":"^http"},"action":{"type":"block"}},
         {"trigger":{"url-filter":"^ws"},"action":{"type":"block"}},
         {"trigger":{"url-filter":"^ftp"},"action":{"type":"block"}}]
        """

    private let core: any MailCoreProtocol
    private weak var view: LetterSheet?
    private var shown: LetterPage?
    private var watching: NSKeyValueObservation?
    /// Pictures that are still waited for. WebKit does not forgive an answer it no longer wants.
    private var waited: Set<ObjectIdentifier> = []
    /// The one time that the page itself may go somewhere: to its own letter.
    private var isLoading = false
    private var round = 0
    var onHeight: (CGFloat) -> Void = { _ in }

    init(core: any MailCoreProtocol) {
        self.core = core
    }

    func make() -> LetterSheet {
        let settings = WKWebViewConfiguration()
        settings.defaultWebpagePreferences.allowsContentJavaScript = false
        settings.preferences.javaScriptCanOpenWindowsAutomatically = false
        settings.websiteDataStore = .nonPersistent()
        settings.dataDetectorTypes = []
        settings.setURLSchemeHandler(self, forURLScheme: Self.scheme)
        let view = LetterSheet(frame: .zero, configuration: settings)
        view.navigationDelegate = self
        view.uiDelegate = self
        view.isOpaque = false
        view.backgroundColor = .clear
        view.scrollView.backgroundColor = .clear
        view.scrollView.delegate = self
        view.scrollView.isScrollEnabled = false
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.onWidth = { [weak self] in self?.load() }
        watching = view.scrollView.observe(\.contentSize) { [weak self] _, _ in
            MainActor.assumeIsolated { self?.measure() }
        }
        self.view = view
        return view
    }

    func show(_ page: LetterPage) {
        let isSame = shown?.document == page.document && shown?.mayLoad == page.mayLoad
        shown = page
        if !isSame { load() }
    }

    private func load() {
        guard let shown else { return }
        round += 1
        let now = round
        Task {
            let rules = try? await WKContentRuleListStore.default().compileContentRuleList(
                forIdentifier: "letters", encodedContentRuleList: Self.blocked)
            guard now == round, let view else { return }
            let content = view.configuration.userContentController
            content.removeAllContentRuleLists()
            if !shown.mayLoad, let rules { content.add(rules) }
            // A page is never lower than its view, so it starts low.
            onHeight(40)
            isLoading = true
            view.loadHTMLString(shown.document, baseURL: nil)
        }
    }

    private func measure() {
        guard let scroll = view?.scrollView, scroll.zoomScale <= scroll.minimumZoomScale + 0.01 else { return }
        if scroll.contentSize.height > 0 { onHeight(scroll.contentSize.height) }
    }

    // It moves only while it is larger than its place. The conversation scrolls otherwise.
    func scrollViewDidZoom(_ scroll: UIScrollView) {
        scroll.isScrollEnabled = scroll.zoomScale > scroll.minimumZoomScale + 0.01
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigation: WKNavigationAction) async -> WKNavigationActionPolicy {
        if isLoading && navigation.navigationType == .other && navigation.targetFrame?.isMainFrame == true {
            isLoading = false
            return .allow
        }
        if navigation.navigationType == .linkActivated, let url = navigation.request.url,
            ["http", "https", "mailto"].contains(url.scheme?.lowercased())
        {
            shown?.onLink(url.absoluteString)
        }
        return .cancel
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { load() }

    /// A long press on a link shows where it leads. iOS would load the page for a look at it.
    func webView(
        _ webView: WKWebView, contextMenuConfigurationForElement element: WKContextMenuElementInfo
    ) async -> UIContextMenuConfiguration? {
        if let url = element.linkURL { shown?.onHold(url.absoluteString) }
        return nil
    }

    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        let id = ObjectIdentifier(task)
        waited.insert(id)
        Task {
            let picture = await self.picture(task.request.url?.absoluteString ?? "")
            guard waited.remove(id) != nil else { return }
            guard let url = task.request.url, let (data, type) = picture else {
                return task.didFailWithError(URLError(.fileDoesNotExist))
            }
            task.didReceive(
                URLResponse(url: url, mimeType: type, expectedContentLength: data.count, textEncodingName: nil))
            task.didReceive(data)
            task.didFinish()
        }
    }

    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) { waited.remove(ObjectIdentifier(task)) }

    private func picture(_ address: String) async -> (Data, String)? {
        guard let at = FileAt(address),
            let file = try? await core.file(account: at.account, message: at.message, index: at.index),
            file.contentType.hasPrefix("image/")
        else { return nil }
        let path = URL(fileURLWithPath: file.path)
        let data = await Task.detached { try? Data(contentsOf: path) }.value
        return data.map { ($0, file.contentType) }
    }
}
