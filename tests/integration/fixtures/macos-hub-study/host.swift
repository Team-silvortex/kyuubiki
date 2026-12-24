import AppKit
import WebKit

// This test host has no Tauri IPC, persistent browser store, or access to the
// normal runtime. Only the fixed, local UI and an isolated editor may navigate.
final class StudyHost: NSObject, WKURLSchemeHandler, WKScriptMessageHandler, WKNavigationDelegate {
    let assets: URL
    let temp: URL
    let editor: String
    let types = ["js": "text/javascript", "html": "text/html", "json": "application/json",
                 "css": "text/css", "svg": "image/svg+xml", "woff2": "font/woff2",
                 "png": "image/png", "webp": "image/webp", "ico": "image/x-icon"]

    init(_ assets: URL, _ temp: URL, _ editor: String) {
        self.assets = assets.resolvingSymlinksInPath()
        self.temp = temp
        self.editor = editor
    }

    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let target = action.request.url?.absoluteString ?? ""
        let allowed = action.targetFrame?.isMainFrame == true ? target == "tauri://localhost/" :
            (target == "about:blank" || target == editor + "/research/beam" ||
             target == editor + "/research/beam?newProject=manual&study=beam-editor&desktopLanguage=en")
        decisionHandler(allowed ? .allow : .cancel)
    }

    func webView(_ view: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, url.host == "localhost", task.request.httpMethod == "GET"
        else { task.didFailWithError(URLError(.unsupportedURL)); return }
        let key = url.path == "/" ? "index.html" : String(url.path.dropFirst())
        let injected = ["index.html", "hub-study-window.js", "study-visit.js",
                        "test-driver.js", "mock-tauri.js"].contains(key)
        let file = (injected ? temp : assets).appendingPathComponent(key).standardizedFileURL.resolvingSymlinksInPath()
        guard (injected || file.path.hasPrefix(assets.path + "/")),
              let mime = types[file.pathExtension], let bytes = try? Data(contentsOf: file)
        else { task.didFailWithError(URLError(.fileDoesNotExist)); return }
        task.didReceive(URLResponse(url: url, mimeType: mime, expectedContentLength: bytes.count, textEncodingName: "utf-8"))
        task.didReceive(bytes)
        task.didFinish()
    }
    func webView(_ view: WKWebView, stop task: WKURLSchemeTask) {}

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        let origin = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame, origin.protocol == "tauri", origin.host == "localhost",
              let report = message.body as? [String: Any], let bytes = try? JSONSerialization.data(withJSONObject: report)
        else { return }
        guard report["documents"] != nil, let view = message.webView else {
            FileHandle.standardOutput.write(bytes)
            exit(report["error"] == nil ? 0 : 1)
        }
        // Snapshot only this nonpersistent study view, never the user's screen.
        let file = temp.appendingPathComponent("result.png")
        view.takeSnapshot(with: nil) { image, _ in
            guard let tiff = image?.tiffRepresentation,
                  let data = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:])
            else { exit(3) }
            do {
                try data.write(to: file, options: .withoutOverwriting)
            } catch { exit(3) }
            FileHandle.standardOutput.write(bytes)
            exit(0)
        }
    }
}

let args = CommandLine.arguments
let showEditor = args.count == 5 && args[4] == "--show-editor"
guard (args.count == 4 || showEditor), let editor = URLComponents(string: args[3]), editor.scheme == "http",
      editor.host == "127.0.0.1", let port = editor.port, port > 1024,
      ![3000, 4000, 5001, 5002].contains(port), args[3] == "http://127.0.0.1:\(port)" else { exit(2) }
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let delegate = StudyHost(URL(fileURLWithPath: args[1]), URL(fileURLWithPath: args[2]), args[3])
let config = WKWebViewConfiguration()
config.websiteDataStore = .nonPersistent()
// Mirror the Hub window setting without an evaluation loop waking the view.
if #available(macOS 14.0, *) {
    config.preferences.inactiveSchedulingPolicy = .throttle
}
config.setURLSchemeHandler(delegate, forURLScheme: "tauri")
config.userContentController.add(delegate, name: "studyReceipt")
let window = NSPanel(contentRect: NSRect(x: -24000, y: 0, width: 1080, height: 760),
                     styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
let view = WKWebView(frame: window.contentView!.bounds, configuration: config)
view.navigationDelegate = delegate
window.contentView = view
window.ignoresMouseEvents = true
window.isExcludedFromWindowsMenu = true
window.orderBack(nil)
if showEditor {
    // The editor intentionally holds before its first mutation when occluded.
    // Reveal the same view without activating this app or synthesizing input.
    _ = Timer.scheduledTimer(withTimeInterval: 9, repeats: false) { _ in
        guard let area = NSScreen.main?.visibleFrame else { return }
        window.orderOut(nil)
        window.setFrameOrigin(NSPoint(x: area.midX - window.frame.width/2,
                                     y: area.midY - window.frame.height/2))
        window.level = .floating
        window.collectionBehavior = [.moveToActiveSpace, .transient]
        window.orderFront(nil)
        _ = Timer.scheduledTimer(withTimeInterval: 2, repeats: false) { _ in
            let visible = window.occlusionState.contains(.visible)
            let status = "study panel onScreen=\(area.intersects(window.frame)) visible=\(visible) key=\(window.isKeyWindow)" +
                         " shown=\(window.isVisible) onSpace=\(window.isOnActiveSpace)\n"
            FileHandle.standardError.write(Data(status.utf8))
        }
    }
}
view.load(URLRequest(url: URL(string: "tauri://localhost/")!))
_ = Timer.scheduledTimer(withTimeInterval: 95, repeats: false) { _ in
    FileHandle.standardError.write(Data("WKWebView study timed out\n".utf8))
    exit(2)
}
app.run()
