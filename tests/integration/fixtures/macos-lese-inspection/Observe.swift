// Read-only witness for the opt-in installed trial. Never prompt for AX
// permissions, click a control, inspect text fields or attach to a daily app.
import AppKit
import ApplicationServices
import Foundation

func now() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }
func attribute(_ node: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(node, name as CFString, &value) == .success else { return nil }
    return value
}

let tag = "Model control · 2/3 · Lese · 2 × solve_truss_2d"
let mismatch = "Installer could not match the approved Agents. Check their identities and builds in Services."
func shows(_ app: NSRunningApplication, _ text: String, foreground: Bool = true) -> Bool {
    guard (!foreground || app.isActive) && !app.isHidden && !app.isTerminated else { return false }
    let root = AXUIElementCreateApplication(app.processIdentifier)
    AXUIElementSetMessagingTimeout(root, 0.3)
    var remaining = 1500
    func find(_ node: AXUIElement, depth: Int) -> Bool {
        guard depth < 36, remaining > 0 else { return false }
        remaining -= 1
        let role = attribute(node,"AXRole") as? String
        if role == "AXStaticText" && attribute(node,"AXValue") as? String == text {
            return (!foreground || app.isActive) && !app.isHidden
        }
        let children = attribute(node,"AXChildren") as? [AXUIElement] ?? []
        return children.reversed().contains { find($0, depth:depth+1) }
    }
    let windows = attribute(root,"AXWindows") as? [AXUIElement] ?? []
    return windows.contains { find($0,depth:0) }
}

let args = CommandLine.arguments
guard args.count == 4, ["same","changed"].contains(args[3]), let hubPid = pid_t(args[1]), hubPid > 1,
      let hub = NSRunningApplication(processIdentifier:hubPid),
      let bundle = hub.bundleIdentifier,
      bundle.range(of:"^com[.]kyuubiki[.]hub[.]trial[a-z0-9]+$",options:.regularExpression) != nil,
      let app = hub.bundleURL, app.lastPathComponent == "Kyuubiki Hub.app",
      AXIsProcessTrusted() else { exit(2) }
let home = URL(fileURLWithPath:args[2],isDirectory:true).resolvingSymlinksInPath()
let parent = app.deletingLastPathComponent().resolvingSymlinksInPath()
guard home.lastPathComponent.hasPrefix("kyuubiki-study-native-"),
      parent.path.hasPrefix(home.path + "/Library/Application Support/kyuubiki/desktop-bundles/versions/") else { exit(3) }
let installer = parent.appendingPathComponent("Kyuubiki Installer.app")
let bid = bundle.replacingOccurrences(of:".hub.",with:".installer.")
let path = home.appendingPathComponent("Library/Application Support/kyuubiki/desktop-services-handoff-v1.json")
let until = now() + 180_000
var observation: [String:Any]?
while now() < until && !hub.isTerminated {
    defer { Thread.sleep(forTimeInterval:observation == nil ? 0.04 : 0.002) }
    // Read only this trial's short-lived, non-authorizing fingerprint. A file
    // being rewritten isn't a receipt. Never write to or lock the mailbox.
    guard let bytes = try? Data(contentsOf:path), bytes.count < 4096,
          let record = try? JSONSerialization.jsonObject(with:bytes) as? [String:Any],
          let ticket = record["ticket"] as? [String:Any],
          let step = ticket["modelStep"] as? [Int], step == [2,3],
          let name = ticket["projectId"] as? String, name.hasPrefix("inspect-truss-"),
          let expiry = ticket["expires"] as? Int64, expiry > now(),
          let digest = record["study_agent"] as? String,
          digest.range(of:"^[a-f0-9]{64}$",options:.regularExpression) != nil else { continue }
    if let prior = observation {
        guard prior["digest"] as? String == digest, prior["expires"] as? Int64 == expiry else { exit(4) }
        if record["phase"] as? String == "selected" {
            observation?["selected"] = now()
            if args[3] == "changed" {
                let deadline = now() + 12_000
                while !shows(hub,mismatch,foreground:false) {
                    if now() >= deadline || hub.isTerminated { exit(6) }
                    Thread.sleep(forTimeInterval:0.08)
                }
                observation?["refused"] = now()
                observation?["status"] = mismatch
            }
            let json = try JSONSerialization.data(withJSONObject:observation!,options:[.sortedKeys])
            FileHandle.standardOutput.write(json)
            exit(0)
        }
        continue
    }
    guard record["phase"] as? String == "claimed" else { continue }
    let apps = NSRunningApplication.runningApplications(withBundleIdentifier:bid).filter {
        $0.bundleURL?.resolvingSymlinksInPath().path == installer.path
    }
    if apps.count == 1 && shows(apps[0],tag) {
        observation = ["visible":now(), "expires":expiry, "label":tag,
            "pid":apps[0].processIdentifier,"digest":digest]
    }
}
exit(5)
