import AppKit
import XCTest

extension Reopen {
    func projectResumeAfterSelection() throws {
        func pid(_ app: String) throws -> pid_t {
            let matches = NSRunningApplication.runningApplications(withBundleIdentifier: "com.kyuubiki." + app)
            XCTAssertEqual(matches.count, 1)
            return try XCTUnwrap(matches.first).processIdentifier
        }
        func windowID(_ owner: pid_t) throws -> Int {
            let info = try XCTUnwrap(CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements],
                                                                 kCGNullWindowID) as? [[String: Any]])
            let windows = info.filter { $0[kCGWindowOwnerPID as String] as? Int32 == owner &&
                $0[kCGWindowLayer as String] as? Int == 0 }
            XCTAssertEqual(bench.windows.count, 1)
            XCTAssertEqual(windows.count, 1)
            return try XCTUnwrap(windows.first?[kCGWindowNumber as String] as? Int)
        }
        let firstHub = try pid("hub")
        visitServices()
        bench.terminate()
        installer.terminate()
        try checkpoint("project-ready")
        hub.activate()
        click("Continue opening qual-beam")
        try checkpoint("project-killed", timeout: 45)
        XCTAssertTrue(hub.wait(for: .notRunning, timeout: 10))
        let original = try pid("workbench")
        let originalWindow = try windowID(original)
        let watcher = NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didLaunchApplicationNotification, object: nil, queue: .main) { note in
                let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
                if ["com.kyuubiki.workbench", "com.kyuubiki.installer"].contains(app?.bundleIdentifier ?? "") {
                    XCTFail("recovery launched a new peer process")
                }
            }
        defer { NSWorkspace.shared.notificationCenter.removeObserver(watcher) }
        try checkpoint("after-quit")
        hub.launch()
        XCTAssertNotEqual(try pid("hub"), firstHub)
        library()
        try checkpoint("after-relaunch")
        XCTAssertEqual(try pid("workbench"), original)
        XCTAssertEqual(try windowID(original), originalWindow)
        XCTAssertEqual(hub.state, .runningForeground)
        XCTAssertEqual(installer.state, .notRunning)
        let resume = button("Continue opening qual-beam")
        XCTAssertTrue(resume.isEnabled)
        XCTAssertFalse(button("Continue opening qual-other").exists)
        resume.click()
        XCTAssertTrue(bench.wait(for: .runningForeground, timeout: 10))
        try checkpoint("project-retry")
        try checkpoint("editor-reused")
        XCTAssertTrue(resume.waitForNonExistence(timeout: 12))
        XCTAssertEqual(try pid("workbench"), original)
        XCTAssertEqual(try windowID(original), originalWindow)
        XCTAssertEqual(installer.state, .notRunning)
        print("PROJECT REUSE: one click; same Workbench PID \(original) and window \(originalWindow); bookmark cleared")
    }
}
