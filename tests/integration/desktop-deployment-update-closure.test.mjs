import assert from "node:assert/strict";
import test from "node:test";

import {
  assertActionInvokes,
  assertLanguageChange,
  assertNoPageErrors,
  assertTauriInvocations,
  chromium,
  createDesktopShellRegressionEnvironment,
} from "./desktop-shell-regression.shared.mjs";
import { launchIntegrationBrowser } from "./playwright-browser.shared.mjs";

test("Installer wizard only advances from current receipts and never starts on navigation", {
  timeout: 45_000,
}, async t => {
  const environment = await createDesktopShellRegressionEnvironment();
  t.after(() => environment.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1366, height: 820 } });
  page.setDefaultTimeout(5000);
  await page.goto(environment.installerUrl, { waitUntil: "networkidle" });
  await page.locator('[data-overview-page="wizard"]').click();
  const wizard = page.locator('[data-panel="wizard"]');
  const action = name => wizard.locator(`[data-action="${name}"]`);
  const next = wizard.locator("#wizard-next");
  const go = async step => {
    await wizard.locator(`[data-wizard-to="${step}"]`).click();
    const visible = wizard.locator(".wizard-step:visible");
    assert.equal(await visible.count(), 1);
    assert.equal(await visible.getAttribute("id"), "wizard-" + step);
    assert.equal(await wizard.locator('[aria-current="step"]').getAttribute("data-wizard-to"), step);
  };
  const mutations = () => page.evaluate(() => window.__mockInvocations
    .filter(call => call.command === "guarded_mutation_action").map(call => call.payload.payload.action));
  await go("services");
  assert.ok(await action("wizard-start-active").isDisabled());
  await go("workspace");
  assert.ok(await action("bootstrap").isDisabled());
  await go("release");
  await wizard.locator("#wizard-back").click();
  assert.equal(await wizard.getAttribute("data-wizard-step"), "workspace");
  await go("profile");
  await action("use-cloud-mode").click();
  await next.click();
  assert.ok(await action("validate-env").isDisabled());
  assert.ok(await next.isDisabled());
  assert.deepEqual(await mutations(), []);
  assert.doesNotMatch(await wizard.innerText(), /ecto:|postgres:postgres/);
  await action("write-env").click();
  await page.evaluate(() => {
    const invoke = window.__TAURI__.core.invoke;
    let refuseValidation = true;
    window.__TAURI__.core.invoke = async (cmd, payload) => {
      if (payload?.payload?.action === "validate_env" && refuseValidation) {
        refuseValidation = false;
        throw new Error("fixture invalid environment");
      }
      if (cmd === "service_status" && window.failStatus) throw new Error("fixture status unavailable");
      return invoke(cmd, payload);
    };
  });
  await action("validate-env").click();
  await wizard.locator('#wizard-receipt[data-status="failed"]').waitFor();
  assert.ok(await next.isDisabled());
  await action("validate-env").click();
  await next.click();
  await action("bootstrap").click();
  await next.click();
  assert.ok(await action("wizard-start-active").isEnabled());
  await go("environment");
  await wizard.locator('[data-wizard-page="setup"]').click();
  await page.locator("#agent-endpoints").fill("127.0.0.1:5003");
  await page.locator("#wizard-return").click();
  assert.equal(await wizard.getAttribute("data-wizard-stage"), "draft");
  await go("services");
  assert.ok(await action("wizard-start-active").isDisabled());
  await next.click();
  assert.equal(await wizard.getAttribute("data-wizard-step"), "environment");
  await go("profile");
  await action("use-distributed-mode").click();
  assert.equal(await page.locator("#database-url").inputValue(), "", "preserve the saved database configuration");
  await next.click();
  await action("write-env").click();
  await action("validate-env").click();
  await assertLanguageChange(page, "zh");
  assert.equal(await wizard.getAttribute("data-wizard-stage"), "validated");
  await next.click();
  await action("bootstrap").click();
  await next.click();
  assert.equal(await wizard.locator("#wizard-service-help").getAttribute("data-installer-setup-copy"), "distributedServiceHelp");
  assert.deepEqual(await mutations(), ["write_env_file", "validate_env", "bootstrap", "write_env_file", "validate_env", "bootstrap"]);
  await page.evaluate(() => { window.failStatus = true; });
  await action("wizard-start-active").click();
  await page.locator('[data-wizard-stage="started"]').waitFor();
  assert.equal(await page.locator("#completion-banner").getAttribute("data-severity"), "warning");
  assert.equal(await wizard.locator("#wizard-frontend").textContent(), "无法读取");
  assert.ok(await action("wizard-start-active").isDisabled());
  await page.evaluate(() => { window.failStatus = false; });
  await action("service-status").click();
  assert.equal(await wizard.locator("#wizard-frontend").textContent(), "进行中");
  assert.match(await wizard.locator("#wizard-agents").textContent(), /2 \/ 2/);
  assert.equal((await mutations()).filter(name => name === "service_start").length, 1);
  await go("release");
  await page.locator("#build-mode").selectOption("release-bundle");
  await action("build-installer").click();
  assert.equal(await page.evaluate(() => window.__mockInvocations.filter(call =>
    call.payload?.payload?.action === "build_installer_bundle").at(-1).payload.payload.bundleMode), "release-bundle");
  await next.click();
  await page.locator("#release-build-mode").selectOption("release-no-bundle");
  await page.locator('[data-panel="release"] [data-action="build-installer"]').click();
  assert.equal(await page.evaluate(() => window.__mockInvocations.filter(call =>
    call.payload?.payload?.action === "build_installer_bundle").at(-1).payload.payload.bundleMode), "release-no-bundle");
  await assertNoPageErrors(page);
});

test("Installer overview distinguishes installed versions, packages and failed reads without deploying", {
  timeout: 45_000,
}, async t => {
  const environment = await createDesktopShellRegressionEnvironment();
  t.after(() => environment.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1366, height: 820 } });
  page.setDefaultTimeout(5000);
  await page.addInitScript(() => { window.__installerDoctorUnavailable = true; });
  await page.goto(environment.installerUrl, { waitUntil: "networkidle" });
  const overview = page.locator('[data-panel="overview"]');
  const home = page.locator('[data-tab="overview"]');
  const refresh = overview.locator('[data-action="refresh-inventory"]');
  const tasks = page.locator("#inventory-tasks .inventory-row");
  await overview.locator('[data-state="active"]').waitFor();
  await page.locator("#inventory-packages [data-state=empty]").waitFor();
  assert.equal(await page.locator("#inventory-package-count").textContent(), "");
  assert.equal(await overview.locator(".inventory-tasks").isVisible(), false);
  assert.equal(await page.locator('[data-action="bootstrap"]:visible').count(), 0);
  await page.locator("#doctor-grid").getByText(/Unavailable/).waitFor({ state: "attached" });
  assert.equal(await page.locator("#platform-label").textContent(), "--");
  await page.evaluate(() => {
    const original = window.__TAURI__.core.invoke;
    window.__TAURI__.core.invoke = async (command, payload) => {
      if (command === "runtime_payload_status") {
        if (window.__breakInventory) throw new Error("fixture read failed");
        return {
          installed_versions: ["3.8.8", "3.9.1", "3.9.2"], active_version: "3.9.2", previous_version: "3.9.1",
          store_root: "test/" + "long-folder/".repeat(14) + "runtime", rendered: "runtime inventory",
        };
      }
      if (command === "unified_update_plan") {
        return {
          target_channel: "stable", target_version: "3.9.2", artifacts: [
            { product: "Hub", kind: "dmg", platform: "macos", exists: true, path: "Hub.dmg" },
            { product: "Agent", kind: "tar", platform: "linux", exists: false, path: "Agent.tar" },
          ],
        };
      }
      return original(command, payload);
    };
  });
  await refresh.click();
  await tasks.first().getByText("Completed").waitFor();
  assert.deepEqual(await page.locator("#inventory-runtimes strong").allTextContents(),
    ["Kyuubiki 3.9.2", "Kyuubiki 3.9.1", "Kyuubiki 3.8.8"]);
  const history = overview.locator("#inventory-runtimes summary");
  const oldVersion = overview.getByText("Kyuubiki 3.8.8");
  assert.equal(await oldVersion.isVisible(), false);
  assert.equal(await history.textContent(), "Other versions (1)");
  assert.equal(await page.locator("#inventory-runtime-count").textContent(), "3");
  assert.equal(await overview.getByText(/long-folder/).count(), 0);
  await history.press("Enter");
  await oldVersion.waitFor();
  await assertLanguageChange(page, "zh");
  assert.equal(await history.textContent(), "其他版本 (1)");
  assert.equal(await oldVersion.isVisible(), true);
  await assertLanguageChange(page, "en");
  assert.deepEqual(await page.locator("#inventory-packages .inventory-row > span").allTextContents(),
    ["File present", "Listed only"]);
  for (const width of [1366, 875, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    assert.ok(await overview.evaluate(el => el.scrollWidth <= el.clientWidth + 1 &&
      document.documentElement.scrollWidth <= innerWidth + 1), "overflow at " + width);
  }
  for (const [section, target] of [["runtime", "#runtime-payload-active"], ["source", "#update-artifact-list"]]) {
    await overview.locator(`[data-update-section="${section}"]`).click();
    await page.locator(`[data-installer-section="${section}"] ${target}`).waitFor();
    assert.equal(await page.locator("#runtime-payload-active").textContent(), "3.9.2");
    if (section === "runtime") assert.match(await page.locator("#runtime-payload-store").textContent(), /long-folder/);
    await home.click();
  }
  await page.evaluate(() => { window.__breakInventory = true; });
  await refresh.click();
  await page.locator("#inventory-runtimes [data-state=unavailable]").waitFor();
  assert.equal(await page.locator("#inventory-packages .inventory-row").count(), 2);
  assert.equal(await page.locator("#rollback-runtime-payload-button").isDisabled(), true);
  assert.equal(await tasks.first().getAttribute("data-state"), "failed");
  await page.evaluate(() => { window.__breakInventory = false; });
  await refresh.click();
  await overview.locator('[data-state="active"]').waitFor();
  assert.deepEqual(await tasks.evaluateAll(items => items.map(item => item.dataset.state)),
    ["completed", "failed", "completed"]);
  for (const tab of ["wizard", "output"]) {
    await overview.locator(`[data-overview-page="${tab}"]`).click();
    await page.locator(`[data-panel="${tab}"].panel-visible`).waitFor();
    await home.click();
  }
  assert.ok(await page.evaluate(() => window.__mockInvocations.every(call => call.command !== "guarded_mutation_action")));
  await page.setViewportSize({ width: 1366, height: 820 });
  await page.evaluate(() => { window.__installerDoctorUnavailable = false; });
  await overview.locator('[data-action="doctor"]').click();
  await tasks.first().getByText("Completed").waitFor();
  assert.equal(await page.locator("#platform-label").textContent(), "macOS");
  assert.ok(await page.locator("#doctor-grid .doctor-card").count() > 0);
  await assertLanguageChange(page, "zh");
  await tasks.first().getByText("运行诊断").waitFor();
  assert.equal(await tasks.first().locator("span").textContent(), "已完成");
  await assertNoPageErrors(page);
});

test(
  "Hub-to-Installer deployment update closes handoff, source, download, apply, and integrity layers",
  async () => {
    const environment = await createDesktopShellRegressionEnvironment();
    let browser;

    try {
      browser = await launchIntegrationBrowser(chromium);
      const hub = await browser.newPage();
      await hub.goto(environment.hubUrl, { waitUntil: "networkidle", timeout: 60_000 });
      await hub.waitForSelector('html[data-hub-ready="true"] .hub-nav__item[data-target="deploy"]');
      await hub.locator('.hub-nav__item[data-target="deploy"]').click();
      await hub.locator('[data-panel-page-group="deploy"][data-panel-page="bootstrap"]').click();
      await assertActionInvokes(
        hub,
        "open-installer",
        "launch_installer_gui",
        undefined,
        "#deploy-bootstrap-stage",
        { acceptConfirmation: true },
      );
      await assertNoPageErrors(hub);
      await hub.close();

      const installer = await browser.newPage();
      await installer.goto(environment.installerUrl, { waitUntil: "networkidle", timeout: 60_000 });
      await installer.locator('button.sidebar-tab[data-tab="updates"]').click();
      await installer.waitForSelector('[data-panel="updates"].panel-visible #update-state-headline');
      await installer.locator('[data-installer-section-target="source"]').click();
      await assertActionInvokes(
        installer,
        "save-update-source",
        "guarded_mutation_action",
        "write_update_source_config",
      );
      await assertActionInvokes(
        installer,
        "download-update",
        "guarded_mutation_action",
        "download_update",
        undefined,
        { acceptConfirmation: true },
      );

      await installer.locator('[data-installer-section-target="delivery"]').click();
      assert.equal(await installer.locator("#downloaded-update-version").textContent(), "2.7.1");
      assert.equal(await installer.locator("#apply-downloaded-update-button").isEnabled(), true);
      await assertActionInvokes(
        installer,
        "apply-downloaded-update",
        "guarded_mutation_action",
        "apply_downloaded_update",
        undefined,
        { acceptConfirmation: true },
      );
      assert.equal(await installer.locator("#applied-update-version").textContent(), "2.7.1");
      assert.match(
        await installer.locator("#applied-update-source-manifest").textContent(),
        /downloaded-update\.json/u,
      );

      await installer.locator('button.sidebar-tab[data-tab="integrity"]').click();
      await assertActionInvokes(installer, "refresh-integrity", "installation_integrity_report");
      await assertTauriInvocations(installer, [
        "update_source_config",
        "latest_downloaded_update_record",
        "latest_applied_update_record",
        "installation_integrity_report",
      ]);
      await assertNoPageErrors(installer);
      await installer.close();
    } finally {
      await browser?.close();
      await environment.cleanup();
    }
  },
  { timeout: 120_000 },
);
