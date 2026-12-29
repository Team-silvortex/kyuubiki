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

async function installerRecordFixture(t) {
  const env = await createDesktopShellRegressionEnvironment();
  t.after(() => env.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1050, height: 740 } });
  page.setDefaultTimeout(8_000);
  await page.goto(env.installerUrl, { waitUntil: "networkidle" });
  await page.locator("#completion-message").filter({ hasText: "Regression checks" }).waitFor();
  await page.evaluate(() => {
    const mock = window.__TAURI__.core.invoke;
    window.recordTest = { replies: {}, events: [], writes: [], reads: [] };
    document.addEventListener("kyuubiki:installer-action", event => window.recordTest.events.push(event.detail));
    window.__TAURI__.core.invoke = async (cmd, args) => {
      if (cmd === "guarded_mutation_action") {
        window.recordTest.writes.push(args.payload.action);
        if (window.recordTest.rejectWrite) throw new Error("Mock action rejected");
        if (window.recordTest.hold) await new Promise(resolve => { window.recordTest.release = resolve; });
        return "Mock action confirmed";
      }
      if (cmd === "unified_update_preview" || cmd === "unified_update_plan") {
        if (window.recordTest.replies[cmd] === "reject") throw new Error("Mock channel read failed");
        const report = await mock(cmd, args);
        return { ...report, channel: args.channel, target_channel: args.channel, rendered: cmd + " " + args.channel };
      }
      const path = "fixture/" + "long-document-name-".repeat(6) + "copy.json";
      const kind = /^latest_(staged|downloaded|applied)_update_record$/.exec(cmd)?.[1];
      if (kind) {
        window.recordTest.reads.push(kind);
        switch (window.recordTest.replies[kind]) {
          case "empty": return null;
          case "broken": return {};
          case "reject": throw new Error("Mock read failed");
          default: return {
            target_version: "1.13.0", channel: "stable", rendered: "Record A", manifest_path: path,
            download_dir: "copies", downloaded_paths: ["memo"], apply_dir: "read", source_download_manifest_path: "copy.json",
            release_dir: "drafts", audit_path: "notes", source_download_manifest_path: path,
          };
        }
      }
      if (cmd === "runtime_payload_status") {
        if (window.recordTest.replies.runtime === "reject") throw new Error("Mock runtime read failed");
        return { active_version: "B", previous_version: "A", installed_versions: ["A", "B"], store_root: path, rendered: "A B" };
      }
      return mock(cmd, args);
    };
  });
  const section = id => page.locator('[data-installer-section-target="' + id + '"]').click();
  const button = id => page.locator('button[data-action="' + id + '"]:visible').first();
  const click = async (id, { replies = {}, rejectWrite = false } = {}) => {
    await page.evaluate(options => Object.assign(window.recordTest, options), { replies, rejectWrite, events: [] });
    await button(id).click();
    await page.waitForFunction(id => window.recordTest.events.some(e => e.action === id && e.status !== "running"), id);
    return page.evaluate(() => window.recordTest.events.at(-1).status);
  };
  const writes = () => page.evaluate(() => window.recordTest.writes);
  await page.locator('button.sidebar-tab[data-tab="updates"]').click();
  await section("staging");
  await page.locator("#update-preview-pill").filter({ hasText: "ready_for_apply" }).waitFor();
  return { page, button, click, section, writes };
}

test("Installer record refresh distinguishes empty, unreadable and confirmed records", async t => {
  const { page, click, section, writes } = await installerRecordFixture(t);
  for (const kind of ["staged", "downloaded", "applied"]) {
    if (kind === "downloaded") await section("delivery");
    const field = name => page.locator("#" + kind + "-update-" + name);
    const dependent = { staged: "#reprepare-update-button", downloaded: "#apply-downloaded-update-button" }[kind];
    for (const mode of ["ready", "reject", "empty", "broken", "ready"]) {
      const state = await click("refresh-" + kind + "-update", { replies: { [kind]: mode } });
      const ready = mode === "ready", failed = mode === "reject" || mode === "broken";
      assert.equal(state, failed ? "failed" : "completed", kind + ": " + mode);
      assert.equal(await field("version").textContent(), ready ? "1.13.0" : "--");
      assert.match(await field("output").textContent(), ready ? /Record A/ : failed ? /Unavailable/ : /No entries/);
      if (dependent) assert.equal(await page.locator(dependent).isEnabled(), ready);
      if (failed) {
        assert.equal(await field("pill").textContent(), "Unavailable");
        await assertLanguageChange(page, "zh");
        assert.equal(await field("pill").textContent(), "无法读取");
        await assertLanguageChange(page, "en");
      }
    }
  }
  assert.deepEqual(await writes(), []);
  await assertNoPageErrors(page);
});

test("Installer language changes relabel only the current receipt, without repeating reads or translating output", async t => {
  const { page, click, section, writes } = await installerRecordFixture(t);
  await section("delivery");
  const action = "refresh-downloaded-update";
  const expectCopy = async (language, state) => {
    const original = await page.locator("#output").textContent();
    const before = await page.evaluate(() => window.recordTest.reads);
    await assertLanguageChange(page, language);
    const message = await page.locator("#completion-message").textContent();
    assert.match(message, state);
    const captions = language === "zh"
      ? ["重新读取已暂存的更新记录", "重新读取已下载的更新记录", "重新读取已应用的更新记录"]
      : ["Refresh staged record", "Refresh downloaded record", "Refresh applied record"];
    for (const [index, kind] of ["staged", "downloaded", "applied"].entries()) {
      const control = page.locator(`button[data-action="refresh-${kind}-update"]`).first();
      assert.equal(await control.textContent(), captions[index]);
    }
    assert.ok(message.startsWith(captions[1] + " · "), message);
    assert.equal(await page.locator("#completion-guide").textContent(), message);
    assert.equal(await page.locator("#output").textContent(), original);
    assert.equal(await page.evaluate(() => window.recordTest.events.length), 2);
    assert.deepEqual(await page.evaluate(() => window.recordTest.reads), before);
  };
  assert.equal(await click(action, { replies: { downloaded: "reject" } }), "failed");
  await expectCopy("zh", /失败/);
  assert.equal(await click(action), "completed");
  await expectCopy("en", /Completed/);
  await expectCopy("zh", /已完成/);
  assert.equal(await page.locator("#downloaded-update-output").textContent(), "Record A");
  assert.deepEqual(await page.evaluate(() => window.recordTest.reads), ["downloaded", "downloaded"]);
  assert.deepEqual(await writes(), []);
  await assertNoPageErrors(page);
});

test("Installer labels each rejected update action with its own button before manual retry", async t => {
  const { page, button, click, section, writes } = await installerRecordFixture(t);
  await click("refresh-staged-update");
  for (const id of ["prepare-update", "reprepare-update", "install-runtime-payload", "rollback-runtime-payload"]) {
    if (id === "install-runtime-payload") {
      await section("runtime");
      await click("refresh-runtime-payload");
      await page.locator("#runtime-payload-source").fill("fixture/notes");
    }
    const label = (await button(id).textContent()).trim();
    assert.equal(await click(id, { rejectWrite: true }), "failed");
    assert.equal(await page.locator("#completion-banner").getAttribute("data-failed-action"), id);
    assert.ok((await page.locator("#completion-message").innerText()).startsWith(label + " · Failed"));
    assert.equal(await click(id), "completed");
    assert.equal(await page.locator("#completion-banner").getAttribute("data-severity"), "normal");
  }
  assert.deepEqual(await writes(), [
    "prepare_staged_update", "prepare_staged_update", "prepare_staged_update", "prepare_staged_update",
    "install_runtime_payload", "install_runtime_payload", "rollback_runtime_payload", "rollback_runtime_payload",
  ]);
  await assertNoPageErrors(page);
});

test("Installer confirms writes separately from a missing readback and retries only the read", async t => {
  const { page, click, section, writes } = await installerRecordFixture(t);
  const expected = [];
  for (const [tab, id, kind, command] of [
    ["source", "download-update", "downloaded", "download_update"],
    ["delivery", "apply-downloaded-update", "applied", "apply_downloaded_update"],
    ["staging", "prepare-update", "staged", "prepare_staged_update"],
  ]) {
    await section(tab);
    for (const mode of ["reject", "empty"]) {
      assert.equal(await click(id, { replies: { [kind]: mode } }), "completed");
      expected.push(command);
      const banner = page.locator("#completion-banner");
      assert.equal(await banner.getAttribute("data-severity"), "warning");
      const read = "refresh-" + kind + "-update";
      const label = await page.locator('[data-action="' + read + '"]').textContent();
      const receipt = await page.locator("#completion-message").textContent();
      assert.match(receipt, /Completed/);
      assert.ok(receipt.includes(label), receipt);
      if (kind === "downloaded") await section("delivery");
      assert.equal(await click(read), "completed");
      assert.equal(await banner.getAttribute("data-severity"), "normal");
      assert.equal(await page.locator("#" + kind + "-update-version").textContent(), "1.13.0");
      assert.deepEqual(await writes(), expected);
      if (kind === "downloaded") await section("source");
    }
  }
  await assertNoPageErrors(page);
});

test("Installer readback warning tracks only unresolved reads, including empty and repeated failures", async t => {
  const { page, click, section, writes } = await installerRecordFixture(t);
  const message = page.locator("#completion-message");
  const banner = page.locator("#completion-banner");
  const label = id => page.locator('button[data-action="' + id + '"]').first().textContent();
  const staged = await label("refresh-staged-update");
  const applied = await label("refresh-applied-update");
  const shows = async (...parts) => {
    const receipt = await message.innerText();
    assert.equal(await banner.getAttribute("data-severity"), "warning", receipt);
    for (const part of parts) assert.ok(receipt.includes(part), receipt);
  };
  assert.equal(await click("prepare-update", { replies: { staged: "empty", applied: "reject" } }), "completed");
  await shows("Completed", staged, applied);
  await section("delivery");
  assert.equal(await click("refresh-applied-update"), "completed");
  await shows("Completed", staged);
  assert.ok(!(await message.innerText()).includes(applied));
  await assertLanguageChange(page, "zh");
  await shows("已完成", "暂无记录");
  await assertLanguageChange(page, "en");
  await section("staging");
  assert.equal(await click("refresh-staged-update", { replies: { staged: "reject" } }), "failed");
  await shows("Completed", "Unavailable", staged);
  assert.equal(await click("refresh-staged-update", { replies: { staged: "empty" } }), "completed");
  await shows("Completed", "No entries", staged);
  assert.equal(await click("refresh-staged-update"), "completed");
  assert.equal(await banner.getAttribute("data-severity"), "normal");
  assert.deepEqual(await writes(), ["prepare_staged_update"]);
  await assertNoPageErrors(page);
});

test("Installer keeps the write receipt when a runtime status read fails", async t => {
  const { page, click, section, writes } = await installerRecordFixture(t);
  await section("runtime");
  const expected = [];
  for (const action of ["install-runtime-payload", "rollback-runtime-payload"]) {
    await click("refresh-runtime-payload");
    await page.locator("#runtime-payload-source").fill("fixture/notes");
    assert.equal(await click(action, { replies: { runtime: "reject" } }), "completed");
    const banner = page.locator("#completion-banner");
    assert.equal(await banner.getAttribute("data-severity"), "warning");
    assert.match(await page.locator("#completion-message").innerText(), /Completed.*Refresh runtime status/);
    assert.equal(await click("refresh-runtime-payload"), "completed");
    assert.equal(await banner.getAttribute("data-severity"), "normal");
    expected.push(action.replaceAll("-", "_"));
    assert.deepEqual(await writes(), expected);
  }
  await assertNoPageErrors(page);
});

test("Installer overview refresh clears its own failed receipt only after both inputs recover", async t => {
  const { page, click, writes } = await installerRecordFixture(t);
  await page.locator('button.sidebar-tab[data-tab="overview"]').click();
  const banner = page.locator("#completion-banner");
  for (const field of ["runtime", "unified_update_plan"]) {
    const action = "refresh-inventory";
    assert.equal(await click(action, { replies: { [field]: "reject" } }), "failed");
    assert.equal(await banner.getAttribute("data-failed-action"), action);
    assert.equal(await click(action), "completed");
    assert.equal(await banner.getAttribute("data-severity"), "normal");
    assert.equal(await banner.getAttribute("data-failed-action"), null);
    assert.match(await page.locator("#completion-message").innerText(), /Refresh.*Completed/);
  }
  assert.deepEqual(await writes(), []);
  await assertNoPageErrors(page);
});

test("Installer matches pending plans and previews to the channel of the original request", async t => {
  const { page, button, click, writes } = await installerRecordFixture(t);
  const banner = page.locator("#completion-banner");
  const select = async channel => {
    await page.evaluate(() => { window.recordTest.replies = {}; });
    await page.locator("#update-channel-select").selectOption(channel);
    await page.locator("#update-preview-output").filter({ hasText: "unified_update_preview " + channel }).waitFor();
  };
  const pending = async () => {
    assert.equal(await banner.getAttribute("data-severity"), "warning");
    assert.match(await page.locator("#completion-message").innerText(), /stable/);
  };
  for (const [field, read] of [
    ["unified_update_preview", "refresh-update-preview"],
    ["unified_update_plan", "refresh-update-plan"],
  ]) {
    assert.equal(await click("prepare-update", { replies: { [field]: "reject" } }), "completed");
    await select("daji:latest");
    assert.equal(await click(read), "completed");
    await pending();
    await select("stable");
    assert.equal(await click(read), "completed");
    assert.equal(await banner.getAttribute("data-severity"), "normal");
  }
  await page.evaluate(() => Object.assign(window.recordTest, { hold: true, events: [] }));
  await button("prepare-update").click();
  await page.waitForFunction(() => typeof window.recordTest.release === "function");
  await select("daji:latest");
  await page.evaluate(() => window.recordTest.release());
  await page.waitForFunction(() => window.recordTest.events.some(e => e.action === "prepare-update" && e.status === "completed"));
  await pending();
  await select("stable");
  await click("refresh-update-plan");
  await pending();
  await click("refresh-update-preview");
  assert.equal(await banner.getAttribute("data-severity"), "normal");
  assert.deepEqual(await writes(), Array(3).fill("prepare_staged_update"));
  await assertNoPageErrors(page);
});

test("Installer separates version and path labels from their complete values", async t => {
  const { page, click, section, writes } = await installerRecordFixture(t);
  for (const [panel, actions, count] of [
    ["staging", ["refresh-staged-update"], 5],
    ["delivery", ["refresh-applied-update", "refresh-downloaded-update"], 10],
    ["runtime", ["refresh-runtime-payload", "refresh-installer-provenance"], 8],
  ]) {
    await section(panel);
    for (const id of actions) assert.equal(await click(id), "completed");
    for (const width of [320, 768, 1160]) {
      await page.setViewportSize({ width, height: 640 });
      const rows = await page.locator("#update-panel-root .sidebar-list__row:visible").evaluateAll(elements => {
        const bounds = el => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return range.getBoundingClientRect();
        };
        return elements.map(row => {
          const key = bounds(row.querySelector("span"));
          const field = row.querySelector("strong");
          const value = bounds(field);
          const list = row.closest(".installer-panel-section");
          return {
            id: field.id,
            separate: key.right + 6 <= value.left || key.bottom + 1 <= value.top,
            fits: row.scrollWidth <= row.clientWidth + 1 && value.right <= list.getBoundingClientRect().right + 1,
          };
        });
      });
      assert.equal(rows.length, count);
      assert.deepEqual(rows.filter(r => !r.separate || !r.fits), [], panel + " at " + width);
    }
  }
  assert.deepEqual(await writes(), []);
  await assertNoPageErrors(page);
});

function inView(locator) {
  return locator.evaluate(el => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth && el.contains(hit);
  });
}

test("Installer narrow window keeps the read failure and keyboard retry in view together", async t => {
  const { page, button, click, section, writes } = await installerRecordFixture(t);
  await section("delivery");
  const id = "refresh-downloaded-update";
  const banner = page.locator("#completion-banner");
  const refresh = button(id);
  for (const [language, width, height] of [["en", 375, 480], ["de", 736, 300], ["zh", 840, 670], ["ar", 841, 672]]) {
    await page.setViewportSize({ width, height });
    if (language !== "en") await assertLanguageChange(page, language);
    const check = async severity => {
      assert.equal(await banner.getAttribute("data-severity"), severity);
      assert.ok(await inView(banner), language + ": receipt outside viewport");
      assert.ok(await refresh.evaluate(el => document.activeElement === el));
      assert.ok(await inView(refresh), language + ": receipt hid the active control");
    };
    assert.equal(await click(id, { replies: { downloaded: "reject" } }), "failed");
    await check("error");
    await page.evaluate(() => { window.recordTest.replies = {}; window.recordTest.events = []; });
    await page.keyboard.press("Enter");
    await page.waitForFunction(id => window.recordTest.events.some(e => e.action === id && e.status === "completed"), id);
    await check("normal");
  }
  assert.deepEqual(await writes(), []);
  await assertNoPageErrors(page);
});

test("Installer wizard returns from Setup with a visible heading and keyboard path", { timeout: 40_000 }, async t => {
  const env = await createDesktopShellRegressionEnvironment();
  t.after(() => env.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(env.installerUrl, { waitUntil: "networkidle" });
  const focusedInView = async locator => await inView(locator) && await locator.evaluate(el => el === document.activeElement);
  for (const [language, width, height] of [["en", 375, 480], ["zh", 375, 480], ["de", 736, 300], ["ar", 390, 510]]) {
    await page.setViewportSize({ width, height });
    if (language !== "en") await assertLanguageChange(page, language);
    await page.locator('.sidebar-tab[data-tab="wizard"]').click();
    await page.locator('[data-wizard-to="environment"]').press("Enter");
    const setup = page.locator('[data-wizard-page="setup"]');
    await setup.press("Enter");
    assert.ok(await focusedInView(page.locator("#wizard-return")), language + ": return to wizard");
    await page.keyboard.press("Enter");
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.ok(await focusedInView(page.locator("#wizard-environment h3")), language + ": current heading");
    await page.keyboard.press("Tab");
    assert.ok(await focusedInView(setup), language + ": setup");
    await page.keyboard.press("Tab");
    assert.ok(await focusedInView(page.locator('#wizard-environment [data-action="write-env"]')), language + ": write");
  }
  assert.equal(await page.evaluate(() => window.__mockInvocations.some(call => call.command === "guarded_mutation_action")), false);
  await assertNoPageErrors(page);
});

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
