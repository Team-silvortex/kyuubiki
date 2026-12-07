import AppKit
import WebKit

// The host supplies only the desktop origin and records the main frame's test result.
// Never pass native capabilities to the embedded engineering UI.
final class Host: NSObject, WKURLSchemeHandler, WKScriptMessageHandler {
    let assets: [String: (URL, String)]
    init(_ directory: URL, _ productionBridge: URL) {
        assets = [
            "/": (directory.appendingPathComponent("index.html"), "text/html"),
            "/qualification.js": (directory.appendingPathComponent("qualification.js"), "text/javascript"),
            "/project-handoff.js": (productionBridge, "text/javascript")
        ]
    }
    func webView(_ view: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, url.host == "localhost",
              let asset = assets[url.path.isEmpty ? "/" : url.path], let bytes = try? Data(contentsOf: asset.0)
        else { task.didFailWithError(URLError(.fileDoesNotExist)); return }
        task.didReceive(URLResponse(url: url, mimeType: asset.1, expectedContentLength: bytes.count, textEncodingName: "utf-8"))
        task.didReceive(bytes)
        task.didFinish()
    }
    func webView(_ view: WKWebView, stop task: WKURLSchemeTask) {}
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url?.scheme == "tauri",
              let report = message.body as? [String: Any],
              let bytes = try? JSONSerialization.data(withJSONObject: report) else { return }
        FileHandle.standardOutput.write(bytes)
        exit(report["error"] == nil ? 0 : 1)
    }
}

let args = CommandLine.arguments
guard args.count == 4, let origin = URLComponents(string: args[3]), origin.scheme == "http",
      origin.host == "127.0.0.1", origin.port != nil, origin.path.isEmpty else { exit(2) }
let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = Host(URL(fileURLWithPath: args[1]), URL(fileURLWithPath: args[2]))
let config = WKWebViewConfiguration()
config.websiteDataStore = .nonPersistent()
config.setURLSchemeHandler(delegate, forURLScheme: "tauri")
config.userContentController.add(delegate, name: "qualification")
let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1000, height: 720),
                      styleMask: [.titled, .closable], backing: .buffered, defer: false)
let view = WKWebView(frame: window.contentView!.bounds, configuration: config)
window.title = "Kyuubiki · Isolated Workbench qualification"
window.contentView = view
window.center()
window.makeKeyAndOrderFront(nil)
window.makeFirstResponder(view)
app.activate(ignoringOtherApps: true)
var url = URLComponents(string: "tauri://localhost/")!
url.queryItems = [URLQueryItem(name: "editor", value: args[3])]
view.load(URLRequest(url: url.url!))
_ = Timer.scheduledTimer(withTimeInterval: 70, repeats: false) { _ in
    FileHandle.standardError.write(Data("Timed out waiting for the WKWebView receipt\n".utf8))
    exit(2)
}
app.run()
