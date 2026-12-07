import AppKit
import XCTest

final class Reopen: XCTestCase {
    let hub = XCUIApplication(bundleIdentifier: "com.kyuubiki.hub")
    let installer = XCUIApplication(bundleIdentifier: "com.kyuubiki.installer")
    let bench = XCUIApplication(bundleIdentifier: "com.kyuubiki.workbench")
    let file = FileManager.default
    let tmp = URL(fileURLWithPath: "/tmp/kyuubiki-hosted-qualification", isDirectory: true)

    func button(_ text: String) -> XCUIElement {
        hub.descendants(matching: .button).matching(NSPredicate(
            format: "label == %@ OR title == %@ OR identifier == %@", text, text, text)).firstMatch
    }
    func click(_ text: String) {
        let item = button(text)
        XCTAssertTrue(item.waitForExistence(timeout: 12), "missing: " + text)
        item.click()
    }
    func library() {
        hub.activate()
        let sync = button("Sync local control plane")
        for attempt in 1...3 {
            if sync.exists && sync.isHittable { return }
            click("Library")
            if sync.waitForExistence(timeout: 3) { return }
            print("NAV: Library did not show controls on click \(attempt)")
        }
        print("AX: " + hub.debugDescription.prefix(6500))
        XCTFail("Library page never displayed controls")
    }
    func checkpoint(_ phase: String, timeout: TimeInterval = 15) throws {
        let done = tmp.appendingPathComponent(phase + ".done")
        let observed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            self.file.fileExists(atPath: done.path)
        }, object: nil)
        wait(for: [observed], timeout: timeout)
    }
    func requestServices() {
        hub.activate()
        click("Check runtime in Installer")
        let ok = hub.buttons["OK"].firstMatch
        if ok.waitForExistence(timeout: 2) { ok.click() }
    }
    func visitServices() {
        requestServices()
        XCTAssertTrue(installer.wait(for: .runningForeground, timeout: 20))
        XCTAssertTrue(button("Continue opening qual-beam").waitForExistence(timeout: 45))
    }
    func testFullExitAndExplicitResume() throws {
        continueAfterFailure = false
        XCTAssertTrue(file.fileExists(atPath: tmp.appendingPathComponent("hosted-only").path))
        hub.launch()
        library()
        click("Sync local control plane")
        let launch = hub.buttons.matching(NSPredicate(
            format: "(label == %@ OR title == %@) AND enabled == true",
            "Open existing project in Workbench", "Open existing project in Workbench")).firstMatch
        XCTAssertTrue(launch.waitForExistence(timeout: 15))
        launch.click()
        XCTAssertTrue(bench.wait(for: .runningForeground, timeout: 20))
        // Do not steal focus before Workbench finishes the first request.
        let check = button("Check runtime in Installer")
        XCTAssertTrue(check.waitForExistence(timeout: 45))
        if file.fileExists(atPath: tmp.appendingPathComponent("inflight-project").path) {
            try projectResumeAfterSelection()
            return
        }
        let beforeServices = file.fileExists(atPath: tmp.appendingPathComponent("before-services").path)
        let inflight = file.fileExists(atPath: tmp.appendingPathComponent("inflight-services").path)
        let needsRetry = beforeServices || inflight
        if needsRetry {
            XCTAssertEqual(installer.state, .notRunning)
            XCTAssertFalse(button("Continue opening qual-beam").exists)
            if inflight {
                requestServices()
                try checkpoint("pending-held")
                XCTAssertTrue(installer.wait(for: .runningForeground, timeout: 15))
                XCTAssertTrue(installer.windows.firstMatch.waitForExistence(timeout: 10))
                XCTAssertFalse(button("Continue opening qual-beam").exists)
                print("INFLIGHT: foreground Installer window; no Continue before termination")
            }
        } else {
            visitServices()
        }
        func hubPID() throws -> pid_t {
            try XCTUnwrap(NSRunningApplication.runningApplications(withBundleIdentifier: "com.kyuubiki.hub").first).processIdentifier
        }
        let oldPID = try hubPID()
        let hardKill = file.fileExists(atPath: tmp.appendingPathComponent("sigkill-mode").path)
        if hardKill && !inflight { try checkpoint("peers-visible") }
        bench.terminate()
        if !needsRetry { installer.terminate() }
        if hardKill {
            try checkpoint("sigkill-\(oldPID)")
        } else {
            hub.activate()
            hub.typeKey("q", modifierFlags: .command)
        }
        XCTAssertTrue(hub.wait(for: .notRunning, timeout: 12))
        XCTAssertTrue(bench.wait(for: .notRunning, timeout: 12))
        if inflight {
            installer.activate()
            try checkpoint("late-receipt", timeout: 20)
            installer.terminate()
        }
        XCTAssertTrue(installer.wait(for: .notRunning, timeout: 12))
        try checkpoint("after-quit")
        // The observer is armed before the new Hub exists.
        let unexpected = expectation(description: "no Installer or Workbench launch")
        unexpected.isInverted = true
        let center = NSWorkspace.shared.notificationCenter
        func rejectLaunch(_ bundle: String) -> NSObjectProtocol {
            center.addObserver(forName: NSWorkspace.didLaunchApplicationNotification,
                               object: nil, queue: .main) { note in
                let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
                if app?.bundleIdentifier == bundle {
                    XCTFail("Peer launched without its own explicit action: " + bundle)
                    unexpected.fulfill()
                }
            }
        }
        let watchWorkbench = rejectLaunch("com.kyuubiki.workbench")
        let watchInstaller = rejectLaunch("com.kyuubiki.installer")
        hub.launch()
        let newPID = try hubPID()
        XCTAssertNotEqual(oldPID, newPID)
        library()
        wait(for: [unexpected], timeout: 6)
        XCTAssertEqual(bench.state, .notRunning)
        XCTAssertEqual(installer.state, .notRunning)
        XCTAssertFalse(file.fileExists(atPath: tmp.appendingPathComponent("qual-selected").path))
        print("REOPEN: \(hardKill ? "SIGKILL" : "Quit"); old PID \(oldPID), new PID \(newPID); no unsolicited shell launch")
        try checkpoint("after-relaunch")
        let resumed = button("Continue opening qual-beam")
        if needsRetry {
            XCTAssertTrue(button("Check runtime in Installer").waitForExistence(timeout: 15))
            XCTAssertFalse(resumed.exists, "catalog readiness must not manufacture an Installer receipt")
            XCTAssertFalse(button("Continue opening qual-other").exists)
            XCTAssertEqual(installer.state, .notRunning)
            center.removeObserver(watchInstaller)
            if inflight {
                requestServices()
                if !installer.wait(for: .runningForeground, timeout: 5) {
                    XCTAssertTrue(file.fileExists(atPath: tmp.appendingPathComponent("allow-legacy-busy").path),
                                  "New candidates must reopen Installer on the first manual retry; do not wait for the TTL")
                    // The old sender cannot clear its live ticket. Only retry if the UI
                    // rejected this attempt without advancing the project or launching a peer.
                    XCTAssertEqual(installer.state, .notRunning)
                    XCTAssertTrue(check.isEnabled)
                    XCTAssertFalse(resumed.exists)
                    XCTAssertFalse(button("Continue opening qual-other").exists)
                    XCTAssertEqual(bench.state, .notRunning)
                    print("RETRY: first explicit Services request did not open Installer; waiting for old ticket expiry")
                    try checkpoint("old-expired", timeout: 50)
                    visitServices()
                } else {
                    print("RETRY: first explicit Services request reopened Installer")
                    if !file.fileExists(atPath: tmp.appendingPathComponent("allow-legacy-busy").path) {
                        try checkpoint("fresh-before-expiry")
                    }
                    XCTAssertTrue(resumed.waitForExistence(timeout: 45))
                }
            } else {
                visitServices()
            }
            hub.activate()
            print("RECEIPT: needed on restart; explicit Services visit enabled Continue for qual-beam")
        }
        let found = resumed.waitForExistence(timeout: 15)
        if !found {
            print("LIBRARY: sync=\(button("Sync local control plane").exists), normal open=\(button("Open existing project in Workbench").exists), check=\(button("Check runtime in Installer").exists)")
            print("AX buttons: " + hub.buttons.allElementsBoundByIndex.map { $0.title + ":" + $0.label }.joined(separator: "|").prefix(3000))
        }
        XCTAssertTrue(found, "new PID must offer the exact continuation")
        XCTAssertFalse(button("Continue opening qual-other").exists)
        XCTAssertEqual(bench.state, .notRunning)
        if !needsRetry {
            XCTAssertEqual(installer.state, .notRunning)
            center.removeObserver(watchInstaller)
        }
        XCTAssertFalse(file.fileExists(atPath: tmp.appendingPathComponent("qual-selected").path))
        center.removeObserver(watchWorkbench)
        resumed.click()
        XCTAssertTrue(bench.wait(for: .runningForeground, timeout: 20))
        let result = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            self.file.fileExists(atPath: self.tmp.appendingPathComponent("qual-selected").path)
        }, object: nil)
        wait(for: [result], timeout: 30)
        XCTAssertTrue(button("Open existing project in Workbench").waitForExistence(timeout: 10))
        XCTAssertTrue(resumed.waitForNonExistence(timeout: 12))
    }
}
