import assert from "node:assert/strict";
import { verifyVisibleModelRun } from "./hub-model-control.shared.mjs";
import { assertNoPageErrors, createDesktopShellRegressionEnvironment } from "./desktop-shell-regression.shared.mjs";

// Substitute the OS launch/mailbox and local services, not the editor's selection or its receipt.
export async function verifyThreeShellRecovery(page, editor, runtime, setOffline) {
  const env = await createDesktopShellRegressionEnvironment();
  try {
    let hub, row, open, check, resume, feedback;
    const installer = await page.context().newPage();
    const original = await editor.selected();
    const id = "recovery-beam";
    const label = "Cantilever";
    const bundle = "recovery-beam.kyuubiki";
    let inspectedId = id;
    runtime.state.projects[0].name = label;
    runtime.state.projects.push({ ...runtime.state.projects[0], project_id: id, models: [] });
    const receipts = [];
    const visits = [];
    let pending = null;
    let legacyLauncher = true;
    let reply;
    await installer.exposeFunction("fixtureClaimView", () => {
      const visit = pending;
      pending = null;
      return visit;
    });
    await installer.exposeFunction("fixtureFinishView", args => { reply(args); });
    await installer.route("**/mock-tauri.js", async route => {
      const response = await route.fetch();
      await route.fulfill({ response, body: await response.text() + `
        ;(() => { const core = window.__TAURI__.core, previous = core.invoke;
          core.invoke = (cmd, args) => cmd === "claim_services_view" ? window.fixtureClaimView()
            : cmd === "finish_services_view" ? window.fixtureFinishView(args) : previous(cmd, args);
        })();` });
    });
    const attempts = [];
    async function launchInstaller(args) {
      attempts.push("installer");
      assert.deepEqual(args, { view: "services", ...(args.modelStep && { modelStep: [2, 3] }) });
      if (legacyLauncher) return "Installer launched";
      const id = "services-" + visits.length;
      pending = { id, modelStep: args.modelStep, expires: Date.now() + 15_000 };
      const received = new Promise(resolve => { reply = resolve; });
      if (installer.url() === "about:blank") await installer.goto(env.installerUrl, { waitUntil: "networkidle" });
      await installer.bringToFront();
      const receipt = await received;
      if (receipt.stopPlan) return "stopped";
      assert.deepEqual(receipt, { id, visible: true });
      visits.push(receipt);
      return "services";
    }
    async function openProject(args) {
      const { projectId, modelStep } = args;
      assert.deepEqual(args, { projectId, ...(modelStep && { modelStep }) });
      attempts.push("workbench");
      assert.equal(projectId, id);
      const request = "recovery-" + receipts.length;
      await page.bringToFront();
      const calls = await editor.handoff(projectId, request, modelStep);
      const receipt = calls.find(value => value?.id === request);
      assert.equal(receipt.id, request);
      receipts.push(receipt);
      return receipt;
    }
    function installBridge({ bundle }) {
      const core = window.__TAURI__.core;
      const prior = core.invoke;
      async function afterReadback(peer) {
        if (window.holdReceipt !== peer) return;
        window.holdReceipt = null;
        await new Promise(resolve => { window.releaseReceipt = resolve; });
      }
      core.invoke = async (command, args) => {
        if (command === "launch_installer_gui") {
          const view = await window.fixtureLaunchInstaller(args);
          if (view === "stopped") throw Error("handoff:model_stopped");
          await afterReadback("installer");
          return view;
        }
        if (command === "project_bundle_inspect" && args?.payload?.path === bundle) {
          return JSON.stringify({ project_id: await window.fixtureInspectedProject() });
        }
        if (command === "launch_workbench_gui") {
          const receipt = await window.fixtureOpenProject(args);
          await afterReadback("workbench");
          if (receipt.reason || !receipt.selected) throw Error("handoff:" + (receipt.reason || "unconfirmed"));
          return receipt.selected;
        }
        return prior(command, args);
      };
    }
    async function startHub() {
      const previous = hub;
      if (previous) { await assertNoPageErrors(previous); await previous.close(); }
      const before = [...attempts];
      hub = await page.context().newPage();
      await hub.exposeFunction("fixtureInspectedProject", () => inspectedId);
      await hub.exposeFunction("fixtureLaunchInstaller", launchInstaller);
      await hub.exposeFunction("fixtureOpenProject", openProject);
      await hub.route("**/mock-tauri.js", async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: await response.text() + `\n;(${installBridge})(${JSON.stringify({ bundle })});` });
      });
      if (!previous) await hub.addInitScript(({ label, id, original, bundle }) => {
        localStorage.setItem("kyuubiki.hub.workloads.v1", JSON.stringify([
          { label, projectId: original, bundlePath: "other.kyuubiki" }, { label, projectId: id, bundlePath: bundle },
        ]));
      }, { label, id, original, bundle });
      hub.on("dialog", dialog => dialog.accept());
      await hub.goto(env.hubUrl, { waitUntil: "networkidle" });
      await hub.locator("#projects-tab-library").click();
      row = hub.locator("#workload-library-list .hub-history-item")
        .filter({ has: hub.locator(".hub-history-item__alias").filter({ hasText: id }) });
      await row.waitFor();
      open = row.getByRole("button", { name: /open existing project in Workbench|continue opening/i });
      check = row.getByRole("button", { name: "Check runtime in Installer" });
      resume = row.getByRole("button", { name: "Continue opening " + id });
      feedback = hub.locator("#workload-library-output");
      assert.deepEqual(attempts, before, "opening Hub or entering the library must not replay a handoff");
      assert.deepEqual(await hub.evaluate(() => window.__mockInvocations.filter(call =>
        call.command === "guarded_mutation_action")), [], "recovery must not issue native mutations");
    }
    await startHub();
    async function tryOpen(expected) {
      await hub.bringToFront();
      await open.click();
      await open.and(hub.locator(":enabled")).waitFor();
      await feedback.filter({ hasText: expected }).waitFor();
    }
    async function redrawWhileWaiting(peer, button) {
      await hub.evaluate(peer => { window.holdReceipt = peer; window.releaseReceipt = null; }, peer);
      await button.focus();
      await button.press("Enter");
      await hub.waitForFunction(() => typeof window.releaseReceipt === "function");
      try {
        await hub.bringToFront();
        const before = [...attempts];
        const old = await button.elementHandle();
        await hub.locator("#library-filter-all").click();
        try { await hub.waitForFunction(el => !el.isConnected, old); }
        finally { await old.dispose(); }
        assert.equal(await button.getAttribute("aria-busy"), "true");
        assert.equal(await button.getAttribute("aria-describedby"), await row.getByRole("status").getAttribute("id"));
        if (await check.count()) assert.ok(await check.isDisabled());
        assert.ok(await open.isDisabled());
        assert.ok(await row.getByRole("status").filter({ hasText: "…" }).isVisible());
        if (peer === "workbench" && await resume.count() && process.env.KYUUBIKI_WAITING_HANDOFF_SCREENSHOT)
          await row.screenshot({ path: process.env.KYUUBIKI_WAITING_HANDOFF_SCREENSHOT });
        const other = hub.locator("#workload-library-list .hub-history-item")
          .filter({ has: hub.locator(".hub-history-item__alias").filter({ hasText: original }) });
        const otherOpen = other.getByRole("button", { name: /open existing project in workbench/i });
        assert.ok(await otherOpen.isDisabled());
        assert.ok(await other.getByRole("button", { name: "Use", exact: true }).isEnabled());
        await otherOpen.evaluate(el => el.click());
        if (await check.count()) await check.evaluate(el => el.click());
        await open.evaluate(el => el.click());
        assert.deepEqual(attempts, before, "redrawing the row cannot dispatch a second handoff");
      } finally { await hub.evaluate(() => window.releaseReceipt()); }
    }

    setOffline(true);
    await redrawWhileWaiting("workbench", open);
    await row.getByRole("status").filter({ hasText: /could not verify its project library/i }).waitFor();
    assert.ok(await check.isEnabled(), "an unsuccessful readback must release the gate for the next step");
    assert.ok(await check.evaluate(el => el.classList.contains("desktop-shell-button-primary")));
    assert.equal(await editor.selected(), original);
    await startHub();
    await check.waitFor();
    assert.equal(await resume.count(), 0, "no services receipt existed before close");
    await hub.bringToFront();
    await check.click();
    await feedback.filter({ hasText: /did not confirm the Services page/ }).waitFor();
    assert.equal(await resume.count(), 0);
    assert.equal(receipts.length, 1);
    legacyLauncher = false;
    for (const warm of [false, true]) {
      if (warm) await installer.locator('button.sidebar-tab[data-tab=updates]').click();
      await hub.bringToFront();
      if (warm) await check.click();
      else await redrawWhileWaiting("installer", check);
      await check.and(hub.locator(":enabled")).waitFor();
      await resume.waitFor();
      assert.equal(await installer.evaluate(() => window.__kyuubikiGui.state().page), "services");
      assert.equal(await installer.evaluate(() => window.__mockInvocations.filter(c => c.command === "guarded_mutation_action").length), 0);
    }
    await installer.locator('[data-action=service-start-local]:visible').click();
    await installer.waitForFunction(() => window.__kyuubikiInstallerLastCompletedAction === "service-start-local");
    assert.equal(await installer.evaluate(() => window.__mockInvocations.filter(call =>
      call.command === "guarded_mutation_action" && call.payload?.payload?.action === "service_start" &&
      call.payload?.payload?.mode === "local").length), 1);
    assert.equal(visits.length, 2);
    assert.equal(receipts.length, 1, "starting services must not replay a project-open request");

    await startHub();
    await resume.waitFor();
    assert.ok(await resume.evaluate(el => el.classList.contains("desktop-shell-button-primary")));
    assert.equal(await editor.selected(), original, "reopening Hub must not change the editor selection");
    // A filter rerender keeps the explicit continuation bound to the same row.
    await hub.bringToFront();
    if (process.env.KYUUBIKI_THREE_SHELL_SCREENSHOT) {
      await row.screenshot({ path: process.env.KYUUBIKI_THREE_SHELL_SCREENSHOT });
    }
    await hub.locator("#library-filter-all").click();
    await resume.waitFor();
    assert.equal(await hub.getByRole("button", { name: /continue opening/i }).count(), 1);
    await tryOpen(/could not verify its project library/i);
    assert.equal(await editor.selected(), original, "a start receipt is not catalog readiness");
    setOffline(false);
    const beforeMismatch = [...attempts];
    inspectedId = original;
    await tryOpen(`expected project ${id}; inspected project ${original}`);
    assert.deepEqual(attempts, beforeMismatch, "a replaced bundle must fail before opening a peer");
    assert.equal(await editor.selected(), original);
    assert.ok(await resume.isEnabled(), "fixing the bundle should not require a new Services visit");
    inspectedId = id;

    const projectIndex = runtime.state.projects.findIndex(p => p.project_id === id);
    assert.notEqual(projectIndex, -1, "the exact project must exist before testing its removal");
    const [removed] = runtime.state.projects.splice(projectIndex, 1);
    await tryOpen("no project with ID " + id);
    assert.deepEqual(receipts.at(-1), { id: "recovery-2", selected: null, reason: "project_not_found" });
    assert.equal(await editor.selected(), original, "a same-name project must not satisfy the resume request");
    if (process.env.KYUUBIKI_MISSING_PROJECT_SCREENSHOT) {
      await feedback.screenshot({ path: process.env.KYUUBIKI_MISSING_PROJECT_SCREENSHOT });
    }
    await startHub();
    await resume.waitFor();
    assert.equal(await hub.getByRole("button", { name: /continue opening/i }).count(), 1);
    assert.deepEqual(attempts, [...beforeMismatch, "workbench"]);
    runtime.state.projects.splice(projectIndex, 0, removed);
    await redrawWhileWaiting("workbench", resume);
    await feedback.filter({ hasText: "Workbench confirmed project " + id }).waitFor();
    await row.getByRole("status").filter({ hasText: "Workbench confirmed project " + id }).waitFor();
    assert.equal(await hub.evaluate(() => document.activeElement?.id), "library-filter-all",
      "a delayed receipt must not steal focus from the user's latest control");
    assert.equal(await resume.count(), 0);
    assert.equal(await check.count(), 0);
    assert.equal(await editor.selected(), id);
    await startHub();
    assert.equal(await check.count(), 0, "a completed handoff must not return after restart");
    assert.equal(await resume.count(), 0);
    assert.equal(await installer.evaluate(() => window.__mockInvocations.filter(call =>
      call.command === "guarded_mutation_action").length), 1, "only the explicit service start may mutate Installer");
    assert.deepEqual(receipts.map(r => r.selected ?? r.reason),
      ["catalog_unavailable", "catalog_unavailable", "project_not_found", id]);
    assert.deepEqual(runtime.state.projects.map(p => p.project_id), [original, id]);
    await page.bringToFront();
    await editor.handoff(original, "manual-reset");
    assert.equal(await editor.selected(), original);
    await verifyVisibleModelRun({ hub, installer, workbench: page, editor, id, attempts, original, bundle });
    await assertNoPageErrors(hub);
    await assertNoPageErrors(installer);
  } finally {
    await env.cleanup();
  }
}
