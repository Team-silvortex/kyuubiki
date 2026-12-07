import assert from "node:assert/strict";
import test from "node:test";
import {
  assertNoPageErrors,
  chromium,
  createDesktopShellRegressionEnvironment,
} from "./desktop-shell-regression.shared.mjs";
import { launchIntegrationBrowser } from "./playwright-browser.shared.mjs";

test("fleet actions keep their displayed targets across registry refresh and isolate failed rollout stages", async t => {
  const environment = await createDesktopShellRegressionEnvironment();
  t.after(() => environment.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(environment.installerUrl, { waitUntil: "networkidle" });
  await page.locator('.sidebar-tab[data-tab="remote"]').click();
  await page.locator('[data-installer-section-target="fleet"]').click();
  await page.evaluate(() => {
    const original = window.__TAURI__.core.invoke;
    const nodes = ["a", "b"].map(id => ({ agent_id: id, label: "Lab " + id, target_host: id + ".invalid",
      ssh_user: "test", remote_workspace: "/work", agent_port: 5001,
      control_mode: "offline_mesh", cluster_id: "lab", peer_endpoints: ["peer.invalid:5001"] }));
    const sim = window.fleetTest = { nodes, sent: [], fail: null, dropReceipt: false, writes: 0 };
    window.__TAURI__.core.invoke = async (cmd, args) => {
      if (cmd === "remote_node_registry") return { nodes: structuredClone(sim.nodes) };
      if (cmd === "guarded_mutation_action") {
        const { action, remoteAgent, remoteBootstrap, remoteNodes } = args.payload;
        if (action === "write_remote_nodes") {
          sim.writes++;
          if (sim.dropReceipt && sim.sent.at(-1)?.join("/") === "remote_start_agent/a.invalid") {
            throw Error("fixture receipt unavailable");
          }
          sim.nodes = structuredClone(remoteNodes.nodes);
          return "saved";
        }
        if (remoteAgent || remoteBootstrap) {
          const host = (remoteAgent || remoteBootstrap).targetHost;
          sim.sent.push([action, host]);
          if (action === sim.fail && host === "a.invalid") throw Error("fixture stage failure");
          return "fixture ok";
        }
      }
      return original(cmd, args);
    };
  });
  await page.locator('[data-action="refresh-remote-nodes"]').click();
  const card = page.locator(".remote-node-card").filter({ hasText: "Lab a" });
  await card.waitFor();
  await page.evaluate(() => window.fleetTest.nodes.reverse());
  await card.getByRole("button", { name: "Probe", exact: true }).click();
  const done = page.locator("#completion-message");
  await done.filter({ hasText: /Probed remote node/ }).waitFor();
  const snapshot = () => page.evaluate(() => window.fleetTest);
  const probed = await snapshot();
  assert.deepEqual(probed.sent, [["probe_remote_node", "a.invalid"]]);
  assert.deepEqual(probed.nodes.map(n => [n.agent_id, n.last_action ?? null]), [["b", null], ["a", "probe"]]);

  await page.evaluate(() => { window.fleetTest.sent = []; window.fleetTest.fail = "probe_remote_node"; });
  await page.locator('[data-remote-bulk-action="mesh-rollout"]').click();
  await done.filter({ hasText: /bootstrap 2, preflight 1, start 1/ }).waitFor();
  assert.deepEqual((await snapshot()).sent, [
    ["remote_bootstrap", "b.invalid"], ["remote_bootstrap", "a.invalid"],
    ["probe_remote_node", "b.invalid"], ["probe_remote_node", "a.invalid"], ["remote_start_agent", "b.invalid"],
  ]);
  await page.evaluate(() => { window.fleetTest.sent = []; window.fleetTest.fail = null; });
  await page.locator('[data-remote-mesh-failure-action="retry-failures"]').click();
  await done.filter({ hasText: /remaining failures 0/ }).waitFor();
  assert.deepEqual((await snapshot()).sent, [["probe_remote_node", "a.invalid"], ["remote_start_agent", "a.invalid"]]);
  const registryEditor = page.locator("#remote-node-registry");
  const draft = "unsaved registry draft";
  await registryEditor.fill(draft);
  await page.evaluate(() => { window.fleetTest.sent = []; window.fleetTest.dropReceipt = true; });
  await page.locator('[data-remote-bulk-action="mesh-rollout"]').click();
  await page.locator("#remote-mesh-rollout-failures").getByText(/succeeded on a.invalid, but its receipt could not be saved/).waitFor();
  assert.ok(await page.locator('[data-remote-mesh-failure-action="retry-failures"]').isDisabled());
  assert.equal(await registryEditor.inputValue(), draft);
  assert.equal((await snapshot()).sent.filter(call => call.join("/") === "remote_start_agent/a.invalid").length, 1);

  // No new render: the user is still pointing at the old card.
  for (const change of ["duplicate", "changed", "removed"]) {
    await page.evaluate(change => {
      const sim = window.fleetTest;
      const a = sim.nodes.find(n => n.agent_id === "a");
      sim.originalA ??= structuredClone(a);
      sim.nodes = sim.nodes.filter(n => n.agent_id !== "a");
      if (change === "duplicate") sim.nodes.push(sim.originalA, { ...sim.originalA, label: "Other label" });
      if (change === "changed") sim.nodes.push({ ...sim.originalA, ssh_port: 2222 });
    }, change);
    const before = await snapshot();
    await page.locator(".remote-node-card").filter({ hasText: "Lab b" }).getByRole("button", { name: "Use", exact: true }).click();
    await done.filter({ hasText: "Loaded remote node" }).waitFor();
    await card.getByRole("button", { name: "Start agent", exact: true }).click();
    await done.filter({ hasText: "Refresh nodes and select it again" }).waitFor();
    const after = await snapshot();
    assert.deepEqual(after.sent, before.sent, change);
    assert.equal(after.writes, before.writes, change);
  }
  await assertNoPageErrors(page);
});

test("Installer mock-IPC mutations reject overlap and recover after failure without automatic replay", {
  timeout: 120_000,
}, async () => {
  const environment = await createDesktopShellRegressionEnvironment();
  let browser;
  try {
    browser = await launchIntegrationBrowser(chromium);
    const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
    await page.goto(environment.installerUrl, { waitUntil: "networkidle", timeout: 60_000 });
    await page.waitForFunction(() => /Unified regression gate is warn/.test(
      document.querySelector("#completion-message")?.textContent || "",
    ));
    await page.evaluate(() => {
      window.__installerRecoveryEvents = [];
      window.__installerRecoveryRequests = [];
      document.addEventListener("kyuubiki:installer-action", (event) => {
        window.__installerRecoveryEvents.push(event.detail);
      });
      const original = window.__TAURI__.core.invoke;
      window.__TAURI__.core.invoke = async (command, payload) => {
        if (command === "guarded_mutation_action") {
          window.__installerRecoveryRequests.push(payload.payload.action);
          // The preview owns all IPC. Delay or fail it without touching a real installation.
          await new Promise((resolve, reject) => {
            window.__finishInstallerMutation = (fail) => fail
              ? reject(new Error("injected installer transport failure")) : resolve();
          });
        }
        return original(command, payload);
      };
    });

    await page.locator('[data-action="doctor"]:visible').first().click();
    await page.waitForFunction(() => window.__kyuubikiInstallerLastCompletedAction === "doctor");
    const completedAt = await page.evaluate(() => window.__kyuubikiInstallerActionCompletedAt);
    const bootstrap = page.locator('[data-action="bootstrap"]:visible').first();
    await bootstrap.click();
    await page.waitForFunction(() => window.__installerRecoveryRequests.length === 1);
    assert.equal(await bootstrap.getAttribute("aria-busy"), "true");
    await bootstrap.click();
    await page.waitForFunction(() => window.__kyuubikiInstallerActionStatus === "blocked");
    await page.locator('.sidebar-tab[data-tab="services"]').click();
    assert.equal(await page.locator('[data-panel="services"]').isVisible(), true);
    await page.locator('[data-action="service-start-local"]:visible').click();
    await page.waitForFunction(() => window.__kyuubikiInstallerLastAction === "service-start-local");
    assert.deepEqual(await page.evaluate(() => ({
      requests: window.__installerRecoveryRequests,
      status: window.__kyuubikiInstallerActionStatus,
      active: window.__kyuubikiInstallerActiveAction,
      completed: window.__kyuubikiInstallerLastCompletedAction,
      completedAt: window.__kyuubikiInstallerActionCompletedAt,
    })), { requests: ["bootstrap"], status: "blocked", active: "bootstrap", completed: "doctor", completedAt });

    await page.evaluate(() => window.__finishInstallerMutation(true));
    await page.waitForFunction(() => window.__kyuubikiInstallerActionStatus === "failed");
    assert.equal(await bootstrap.getAttribute("aria-busy"), null);
    assert.equal(await page.evaluate(() => window.__kyuubikiInstallerActiveAction), null);
    assert.equal(await page.evaluate(() => window.__kyuubikiInstallerActionCompletedAt), completedAt);
    assert.match(await page.locator("#output").textContent(), /injected installer transport failure/);

    await page.locator('.sidebar-tab[data-tab="setup"]').click();
    await bootstrap.click();
    await page.waitForFunction(() => window.__installerRecoveryRequests.length === 2);
    await page.evaluate(() => window.__finishInstallerMutation(false));
    await page.waitForFunction(() => window.__kyuubikiInstallerLastCompletedAction === "bootstrap");
    assert.match(await page.locator("#completion-message").textContent(), /Bootstrap complete/);
    assert.equal(await bootstrap.getAttribute("aria-busy"), null);

    await page.locator('.sidebar-tab[data-tab="services"]').click();
    await page.locator('[data-action="service-start-local"]:visible').click();
    await page.waitForFunction(() => window.__installerRecoveryRequests.length === 3);
    await page.evaluate(() => window.__finishInstallerMutation(false));
    await page.waitForFunction(() => window.__kyuubikiInstallerLastCompletedAction === "service-start-local");
    assert.deepEqual(await page.evaluate(() => window.__installerRecoveryRequests), [
      "bootstrap", "bootstrap", "service_start",
    ]);
    assert.deepEqual(await page.evaluate(() => window.__installerRecoveryEvents
      .filter(({ action }) => action !== "doctor").map(({ action, status }) => [action, status])), [
      ["bootstrap", "running"], ["bootstrap", "blocked"], ["service-start-local", "blocked"],
      ["bootstrap", "failed"], ["bootstrap", "running"], ["bootstrap", "completed"],
      ["service-start-local", "running"], ["service-start-local", "completed"],
    ]);
    await assertNoPageErrors(page);
  } finally {
    await browser?.close();
    await environment.cleanup();
  }
});
