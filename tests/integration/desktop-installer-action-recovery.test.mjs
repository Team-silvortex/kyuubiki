import assert from "node:assert/strict";
import test from "node:test";
import {
  assertLanguageChange,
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

test("Installer idle replies preserve edited fields, newer records and unavailable gate status", async t => {
  const environment = await createDesktopShellRegressionEnvironment();
  t.after(() => environment.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1300, height: 850 } });
  page.setDefaultTimeout(10_000);
  await page.route("**/mock-tauri.js", async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: await response.text() + `
      ;(() => {
        const invoke = window.__TAURI__.core.invoke;
        const pending = window.pendingReads = {};
        window.__TAURI__.core.invoke = async (command, payload) => {
          if (command === "regression_gate_report") throw Error("no gate report");
          if (["update_source_config", "remote_deploy_policy", "latest_downloaded_update_record"].includes(command)) {
            if (!pending[command]) {
              const snapshot = await invoke(command, payload);
              await new Promise(resolve => { pending[command] = resolve; });
              return snapshot;
            }
            if (command === "latest_downloaded_update_record") {
              return { target_version: "test", rendered: "newer record" };
            }
          }
          return invoke(command, payload);
        };
      })();
    ` });
  });
  await page.goto(environment.installerUrl);
  await page.waitForFunction(() => Object.keys(window.pendingReads ?? {}).length === 3
    && document.querySelector("#regression-gate-status")?.textContent === "unavailable");
  for (const id of ["summary", "reasons", "catalog-path"]) {
    assert.ok(await page.locator("#regression-gate-" + id).evaluate(el => el.hidden));
  }
  assert.equal(await page.locator("#regression-gate-catalog-path").textContent(), "");
  const navigate = tab => page.locator(`button.sidebar-tab[data-tab="${tab}"]`).click();
  await navigate("updates");
  await page.locator('[data-installer-section-target="source"]').click();
  const source = page.locator("#update-source-catalog-path");
  await source.fill("new-catalog.json");
  await page.locator('[data-installer-section-target="delivery"]').click();
  await page.locator('[data-action="refresh-downloaded-update"]').click();
  await page.locator("#downloaded-update-output").filter({ hasText: "newer record" }).waitFor();

  await navigate("remote");
  const hosts = page.locator("#remote-policy-allowed-hosts");
  await hosts.fill("my-host");
  await page.evaluate(() => Object.values(window.pendingReads).forEach(resolve => resolve()));
  await page.waitForFunction(() =>
    document.querySelector("#remote-policy-allowed-workspaces").value === "/opt/kyuubiki"
      && document.querySelector("#update-source-artifact-root").value === "tmp/unified-update/artifacts");
  assert.equal(await source.inputValue(), "new-catalog.json");
  assert.equal(await hosts.inputValue(), "my-host");
  assert.equal(await page.locator("#downloaded-update-output").textContent(), "newer record");
  await page.locator('[data-action="refresh-remote-policy"]').click();
  await page.waitForFunction(() => document.querySelector("#remote-policy-allowed-hosts").value === "solver-a");
  await assertNoPageErrors(page);
});

test("Installer never reports a pass or a sample path when a failed check has no reasons", async t => {
  const environment = await createDesktopShellRegressionEnvironment();
  t.after(() => environment.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 720 } });
  page.setDefaultTimeout(10_000);
  await page.route("**/mock-tauri.js", async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: await response.text() + `
      ;(() => {
        const invoke = window.__TAURI__.core.invoke;
        window.__TAURI__.core.invoke = async (cmd, args) => cmd === "regression_gate_report"
          ? { overall_gate_status: "fail", lanes: [{ title: "fixture", gate_status: "fail" }] }
          : invoke(cmd, args);
      })();
    ` });
  });
  await page.goto(environment.installerUrl, { waitUntil: "networkidle" });
  const banner = page.locator("#completion-banner");
  await banner.filter({ hasText: "Regression checks failed." }).waitFor();
  assert.equal(await banner.getAttribute("data-severity"), "error");
  assert.doesNotMatch(await banner.innerText(), /ready|updated/i);
  assert.equal(await page.locator("#regression-gate-failing-count").textContent(), "1");
  for (const id of ["reasons", "catalog-path"]) {
    const field = page.locator("#regression-gate-" + id);
    assert.equal(await field.textContent(), "");
    assert.ok(await field.evaluate(el => el.hidden));
  }
  assert.ok(await banner.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  const reserved = await page.locator(".hero, #completion-banner").evaluateAll(nodes =>
    nodes.reduce((sum, el) => sum + el.getBoundingClientRect().height, 0),
  );
  assert.ok(reserved < 180, "The alert and header should leave most of a small window for the work area");
  await assertNoPageErrors(page);
});

test("Installer reports a lost service read without taking over the output disclosure", async t => {
  const environment = await createDesktopShellRegressionEnvironment();
  t.after(() => environment.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 720 } });
  page.setDefaultTimeout(6_000);
  await page.goto(environment.installerUrl, { waitUntil: "networkidle" });
  await page.locator('.sidebar-tab[data-tab="services"]').click();
  await page.evaluate(() => {
    const invoke = window.__TAURI__.core.invoke;
    window.__TAURI__.core.invoke = async (command, ...args) => {
      if (command === "service_status" && window.rejectServiceRead) throw Error("status unavailable");
      return invoke(command, ...args);
    };
  });
  const refresh = async reject => {
    await page.evaluate(value => { window.rejectServiceRead = value; }, reject);
    await page.locator('[data-panel="services"] [data-action="service-status"]').click();
  };
  const agent = page.locator('#service-status-plane [data-runtime-detail="runtime:local:agent-a"]');
  const output = page.locator("#service-status");
  const unavailable = page.locator("#service-status-unavailable");
  for (const expanded of [false, true]) {
    if (expanded) await page.locator("#service-report-label").press("Enter");
    assert.equal(await output.isVisible(), expanded);
    await agent.press("Enter");
    await page.locator("#service-status-plane .desktop-runtime-detail").waitFor();
    await refresh(true);
    await unavailable.waitFor();
    assert.equal(await agent.count(), 0);
    assert.equal(await output.textContent(), "");
    assert.equal(await page.locator("#service-report-label").isVisible(), false);
    if (!expanded) {
      await assertLanguageChange(page, "zh");
      await unavailable.filter({ hasText: "无法读取" }).waitFor();
    }
    await refresh(false);
    await agent.waitFor();
    assert.equal(await unavailable.isVisible(), false);
    assert.equal(await page.locator("#service-status-plane .desktop-runtime-detail").count(), 0);
    assert.equal(await output.isVisible(), expanded);
  }
  await assertNoPageErrors(page);
});

test("Installer wizard stays usable without waiting for diagnostics, service probes or disk scans", async t => {
  const environment = await createDesktopShellRegressionEnvironment();
  t.after(() => environment.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1300, height: 850 } });
  page.setDefaultTimeout(10_000);
  // Hold IPC requests, rather than asserting a wall-clock threshold on shared CI.
  await page.route("**/mock-tauri.js", async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: await response.text() + `
      ;(() => {
        const invoke = window.__TAURI__.core.invoke;
        const pending = window.pendingReads = {};
        const count = window.readCounts = {};
        window.__TAURI__.core.invoke = async (command, payload) => {
          count[command] = (count[command] ?? 0) + 1;
          const first = count[command] === 1;
          if (first && ["read_env_file", "doctor_report", "service_status", "installation_integrity_report",
            "unified_update_preview", "latest_downloaded_update_record"].includes(command)) {
            await new Promise((resolve, reject) => {
              pending[command] = fail => fail ? reject(Error("fixture offline")) : resolve();
            });
          }
          const report = await invoke(command, payload);
          if (command === "unified_update_preview" && !first) {
            return { ...report, overall_status: "blocked", blocking_issues: 1 };
          }
          if (command === "installation_integrity_report") {
            report.layout = [{ label: "Root", relative_path: ".", required: true, present: true, size_bytes: 100 },
              { label: "Temp", relative_path: "tmp", required: false, present: true, size_bytes: 30 }];
          }
          return report;
        };
      })();
    ` });
  });
  const navigate = tab => page.locator(`button.sidebar-tab[data-tab="${tab}"]`).click();
  const count = cmd => page.evaluate(key => window.readCounts[key] ?? 0, cmd);
  const release = (cmd, fail = false) => page.evaluate(([key, fail]) => window.pendingReads[key](fail), [cmd, fail]);
  await page.goto(environment.installerUrl);
  await page.waitForFunction(() => window.pendingReads?.doctor_report && window.pendingReads.service_status
    && window.pendingReads.latest_downloaded_update_record && document.querySelector("#regression-gate-status")?.textContent === "warn");
  await navigate("wizard");
  const profile = page.locator('#wizard-profile [data-action="use-local-mode"]');
  assert.ok(await profile.isDisabled());
  assert.equal(await count("packaged_boot_ready"), 0);
  await release("read_env_file");
  await page.waitForFunction(() => window.readCounts.packaged_boot_ready === 1);
  assert.ok(await profile.isEnabled());
  await profile.click();
  assert.equal(await profile.getAttribute("aria-pressed"), "true");
  assert.equal(await count("installation_integrity_report"), 0);
  assert.equal(await count("unified_update_preview"), 0);

  await navigate("release");
  await page.locator("#release-platform").selectOption("linux");
  await page.locator("#release-target").fill("dist/user-selected");
  await release("doctor_report");
  await page.waitForFunction(() => document.querySelector("#doctor-grid")?.children.length === 3);
  assert.equal(await page.locator("#release-platform").inputValue(), "linux");
  assert.equal(await page.locator("#release-target").inputValue(), "dist/user-selected");
  assert.equal(await page.locator("#wizard-workspace-path").textContent(), await page.locator("#workspace-label").textContent());

  await navigate("services");
  await page.locator('[data-panel="services"] [data-action="service-status"]').click();
  await page.waitForFunction(() => document.querySelector("#service-status-plane")?.children.length > 0);
  const current = await page.locator("#service-status").textContent();
  await release("service_status", true);
  await release("latest_downloaded_update_record");

  await navigate("integrity");
  const repair = page.locator('[data-action="repair-installation"]');
  await page.waitForFunction(() => window.pendingReads.installation_integrity_report);
  assert.ok(await repair.isDisabled());
  await navigate("overview");
  await navigate("integrity");
  assert.equal(await count("installation_integrity_report"), 1);
  await release("installation_integrity_report", true);
  await page.locator("#integrity-headline").filter({ hasText: "Unavailable" }).waitFor();
  assert.ok(await repair.isDisabled());
  await page.locator('[data-action="refresh-integrity"]').click();
  await page.locator("#integrity-headline").filter({ hasText: "healthy" }).waitFor();
  assert.ok(await repair.isEnabled());
  assert.equal(await page.locator("#integrity-layout-size").textContent(), "100 B");

  await navigate("updates");
  const prepare = page.locator("#prepare-update-button");
  assert.equal(await count("unified_update_preview"), 0);
  assert.ok(await prepare.isDisabled());
  await page.locator('[data-installer-section-target="staging"]').click();
  await page.waitForFunction(() => window.pendingReads.unified_update_preview);
  assert.ok(await prepare.isDisabled());
  await page.locator("#update-channel-select").selectOption("daji:latest");
  await page.locator("#update-preview-pill").filter({ hasText: "blocked" }).waitFor();
  await release("unified_update_preview");
  await page.waitForFunction(() => window.__mockInvocations.filter(item => item.command === "unified_update_preview").length === 2);
  assert.equal(await page.locator("#update-preview-pill").textContent(), "blocked");
  assert.ok(await prepare.isDisabled());
  assert.ok(await page.locator("#reprepare-update-button").isDisabled());
  assert.equal(await page.locator("#service-status").textContent(), current);
  assert.equal(await count("guarded_mutation_action"), 0);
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
    await page.waitForFunction(() => /Regression checks raised a warning/.test(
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
    await page.locator('.sidebar-tab[data-tab="setup"]').click();
    const bootstrap = page.locator('[data-panel="setup"] [data-action="bootstrap"]');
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
