// Read-only witness: look only at the labelled recovery controls in this
// trial's installed Workbench. Never touch application input or other windows.
import AppKit
import ApplicationServices
import Foundation

func attribute(_ node: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(node, name as CFString, &value) == .success else { return nil }
    return value
}

let args = CommandLine.arguments
guard args.count == 3, let pid = pid_t(args[1]), pid > 1,
      let app = NSRunningApplication(processIdentifier:pid),
      let url = app.bundleURL?.resolvingSymlinksInPath(),
      !app.isHidden, !app.isTerminated,
      url.lastPathComponent == "Kyuubiki Workbench.app",
      AXIsProcessTrusted() else { exit(2) }
let home = URL(fileURLWithPath:args[2], isDirectory:true).resolvingSymlinksInPath()
let prefix = "kyuubiki-study-native-"
let suffix = home.lastPathComponent.dropFirst(prefix.count).lowercased()
guard home.lastPathComponent.hasPrefix(prefix), suffix.count == 6,
      app.bundleIdentifier == "com.kyuubiki.workbench.trial" + suffix,
      url.path.hasPrefix(home.path + "/Library/Application Support/kyuubiki/desktop-bundles/versions/") else { exit(3) }

let root = AXUIElementCreateApplication(pid)
AXUIElementSetMessagingTimeout(root, 0.3)
var remaining = 3000
var flags: [String:Bool] = [:]
var matchedButtons = 0
let controls = ["Check receipt":"check", "Open saved version":"open", "Clear confirmed receipt":"clear"]
func read(_ node: AXUIElement, depth: Int) {
    guard depth < 60, remaining > 0 else { return }
    remaining -= 1
    let role = attribute(node, "AXRole") as? String
    if role == "AXStaticText", let value = attribute(node, "AXValue") as? String {
        if value == "Unconfirmed saves (1/64)" { flags["one"] = true }
        if value == "Cluster health · offline" { flags["offline"] = true }
        if value == "Not yet confirmed; keep this receipt" { flags["unknown"] = true }
        if value.contains("Action blocked by UX guardrails: Control plane is offline:") {
            flags["guarded"] = true
        }
    } else if role == "AXButton" {
        let labels = ["AXTitle","AXDescription"].compactMap { attribute(node,$0) as? String }
        if labels.contains("Refresh"), attribute(node,"AXEnabled") as? Bool == true {
            flags["refresh"] = true
        }
        if let key = labels.compactMap({ controls[$0] }).first,
           let enabled = attribute(node,"AXEnabled") as? Bool {
            flags[key] = enabled
            matchedButtons += 1
        }
    }
    if role == "AXTextField" || role == "AXTextArea" || role == "AXPopUpButton" { return }
    for child in attribute(node,"AXChildren") as? [AXUIElement] ?? [] { read(child,depth:depth+1) }
}

for win in attribute(root,"AXWindows") as? [AXUIElement] ?? [] { read(win,depth:0) }
guard !app.isTerminated, !app.isHidden, matchedButtons <= controls.count else { exit(4) }
let json = try JSONSerialization.data(withJSONObject:flags,options:[.sortedKeys])
FileHandle.standardOutput.write(json)
