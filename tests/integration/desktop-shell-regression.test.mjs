import test from "node:test";
import assert from "node:assert/strict";
import {
  assertActionInvokes,
  assertLanguageChange,
  assertInstallerRegression,
  chromium,
  createDesktopShellRegressionEnvironment,
} from "./desktop-shell-regression.shared.mjs";
import { assertHubRegression } from "./hub-shell-regression.shared.mjs";
import { assertBundleCreationRegression } from "./hub-bundle-creation.shared.mjs";
import { checkCreateKeyboard, checkLatePicker } from "./hub-bundle-keyboard.shared.mjs";
import { assertHubHandoffRace } from "./hub-library-handoff-race.shared.mjs";
import { assertHubLibraryLanguageMatrix, assertHubTranslatedRecovery } from "./hub-library-localization.shared.mjs";
import { assertHubRuntimeLocalization } from "./hub-runtime-localization.shared.mjs";
import { assertHubBundleLanguageMatrix, assertInstallerLanguageMatrix } from "./desktop-localization.shared.mjs";
import { assertInstallerServiceLanguageMatrix } from "./installer-service-localization.shared.mjs";
import { captureDesktopGuiArtifacts } from "./desktop-gui-artifacts.mjs";
import { launchIntegrationBrowser } from "./playwright-browser.shared.mjs";
import { installerOverviewCopy } from "../../apps/installer-gui/ui/installer-overview-copy.js";

test("Hub keyboard: arrow up from an open menu title goes to the last enabled item", async t => {
  const env = await createDesktopShellRegressionEnvironment();
  t.after(() => env.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(env.hubUrl, { waitUntil: "networkidle" });
  await page.locator("#projects-tab-library").click();
  await page.locator("#library-intro-label").click();
  const title = page.locator('[data-action-menu="library"] > summary');
  const active = () => page.evaluate(() => document.activeElement.id);
  await title.press("ArrowDown");
  assert.equal(await active(), "library-action-export");
  await page.keyboard.press("Shift+Tab");
  assert.ok(await title.evaluate(node => node === document.activeElement && node.parentElement.open));
  await page.keyboard.press("ArrowUp");
  assert.equal(await active(), "library-action-clear");
  await page.keyboard.press("Escape");
  await title.press("ArrowUp");
  assert.equal(await active(), "library-action-clear");
  await page.keyboard.press("Escape");
  assert.ok(await title.evaluate(node => node === document.activeElement && !node.parentElement.open));
});

async function assertHistoryNotice(page, target) {
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert.ok(await target.evaluate(node => node === document.activeElement), "keep the retry control focused");
  assert.equal(await page.locator("#hub-event-bar").getAttribute("data-severity"), "warning");
  assert.equal(await page.locator("#hub-event-message").innerText(),
    await page.locator("#bundles-recent-actions-label").innerText());
  for (const item of [target, page.locator("#bundle-history-warning")]) {
    const visible = await item.evaluate(node => {
      const rect = node.getBoundingClientRect();
      return rect.height > 2 && [rect.top + 1, rect.bottom - 1].every(y =>
        node.contains(document.elementFromPoint(rect.left + rect.width / 2, y)));
    });
    assert.ok(visible, "both the warning and the retry control must be fully in view");
  }
}

test("Hub shared history: a stale pin and a failed write stay visible beside the row on a narrow screen", async t => {
  const env = await createDesktopShellRegressionEnvironment();
  t.after(() => env.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 480 } });
  page.setDefaultTimeout(5000);
  const key = "kyuubiki.hub.recents.v1";
  const actions = Array.from({ length: 7 }, (_, i) => ({
    action: "project inspect", bundlePath: "notes/" + i + "/draft.txt", note: "Note " + i, status: "ok", pinned: false,
  }));
  await page.addInitScript(([k, actions]) => localStorage.setItem(k, JSON.stringify({ actions })), [key, actions]);
  await page.goto(env.hubUrl, { waitUntil: "networkidle" });
  await page.locator("#projects-tab-bundles").click();
  await page.locator("#bundle-history-details > summary").click();
  actions.at(-1).note = "Revised note";
  await page.evaluate(([k, actions]) => {
    localStorage.setItem(k, JSON.stringify({ actions }));
    const save = Storage.prototype.setItem;
    window.historyWrites = 0;
    Storage.prototype.setItem = function (name, value) {
      if (name === k && ++window.historyWrites === 1) throw new Error("storage unavailable");
      return save.call(this, name, value);
    };
  }, [key, actions]);
  const warning = page.locator("#bundle-history-warning");
  const pin = page.getByRole("button", { name: "Pin", exact: true }).last();
  await pin.click();
  assert.match(await warning.innerText(), /history changed/i);
  assert.equal(await page.evaluate(() => window.historyWrites), 0);
  await assertHistoryNotice(page, pin);
  await page.keyboard.press("Enter");
  assert.doesNotMatch(await warning.innerText(), /history changed/i);
  assert.equal(await page.evaluate(() => window.historyWrites), 1);
  await assertHistoryNotice(page, pin);
  await page.keyboard.press("Enter");
  assert.ok(await warning.isHidden());
  assert.equal(await page.evaluate(() => window.historyWrites), 2);
  assert.equal(await page.locator("#hub-event-bar").getAttribute("data-severity"), "normal");
  assert.equal(await warning.count(), 1);
  assert.deepEqual(await page.evaluate(k => JSON.parse(localStorage.getItem(k)).actions.filter(row => row.pinned), key),
    [{ ...actions.at(-1), pinned: true }]);
});

test("Hub shared history: wrong, broken and truncated JSON leave the current record intact and allow a retry", async t => {
  const env = await createDesktopShellRegressionEnvironment();
  t.after(() => env.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 590 } });
  page.setDefaultTimeout(5000);
  const key = "kyuubiki.hub.recents.v1";
  const record = { action: "Text", bundlePath: "notes/draft.txt" };
  await page.goto(env.hubUrl, { waitUntil: "networkidle" });
  await page.locator("#projects-tab-bundles").click();
  await page.locator("#bundle-history-details > summary").click();
  const menu = page.locator('[data-action-menu="history"] > summary');
  const notice = page.locator("#bundle-history-warning");
  const output = page.locator("#project-bundle-output");
  const stored = () => page.evaluate(k => localStorage.getItem(k), key);
  const select = async text => {
    const next = page.waitForEvent("filechooser");
    await menu.click();
    await page.locator("#bundles-history-import").click();
    await (await next).setFiles({ name: "notes.json", mimeType: "application/json", buffer: Buffer.from(text) });
    await page.waitForFunction(() => !document.querySelector("#history-import-input").files.length);
  };
  await output.evaluate(node => { node.textContent = "Previous receipt"; });
  const initial = await stored();
  for (const raw of ['{"title":"Ordinary note"}', '{"actions":[', JSON.stringify({ actions: [record], actionCount: 2 })]) {
    await select(raw);
    assert.equal(await stored(), initial);
    assert.equal(await output.textContent(), "Previous receipt");
    assert.match(await notice.innerText(), /history JSON/i);
    await assertHistoryNotice(page, menu);
  }
  const valid = JSON.stringify({ actions: [record], actionCount: 1 });
  await select(valid);
  assert.equal(JSON.parse(await stored()).actions[0].bundlePath, record.bundlePath);
  assert.match(await notice.innerText(), /1/);
  assert.equal(await page.locator("#hub-event-bar").getAttribute("data-severity"), "normal");
  const saved = await stored();
  await select(valid);
  assert.equal(await stored(), saved);
  assert.match(await notice.innerText(), /0/);
  assert.equal(await output.textContent(), "Previous receipt");
});

test("Hub shared history: temporary read failures never replace saved paths while new file checks finish", async t => {
  const env = await createDesktopShellRegressionEnvironment();
  t.after(() => env.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const key = "kyuubiki.hub.recents.v1";
  const row = { action: "Text", bundlePath: "notes/first.txt", pinned: true, favoriteLabel: "Saved" };
  const raw = JSON.stringify({ bundles: [row.bundlePath], actions: [row] });
  await page.addInitScript(([k, text]) => {
    localStorage.setItem(k, text);
    const read = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if (key === k && window.holdRead) throw Error("temporary read failure");
      return read.call(this, key);
    };
    window.raw = () => read.call(localStorage, k);
  }, [key, raw]);
  await page.goto(env.hubUrl, { waitUntil: "networkidle" });
  await page.locator("#projects-tab-bundles").click();
  await page.evaluate(() => { window.holdRead = true; });
  const calls = () => page.evaluate(() => window.__mockInvocations.filter(e => e.command === "project_bundle_inspect").length);
  const check = async file => {
    await page.locator("#project-bundle-path").fill(file);
    await page.locator("#bundles-action-inspect").click();
    await page.waitForFunction(() => window.__kyuubikiHubLastCompletedAction === "project-inspect");
    assert.match(await page.locator("#project-bundle-output").textContent(), /ui-project/);
  };
  await check("notes/second.kyuubiki");
  assert.equal(await calls(), 1);
  assert.equal(await page.evaluate(() => window.raw()), raw);
  assert.ok(await page.locator("#bundle-history-warning").isVisible());
  await page.locator("#bundle-history-details > summary").click();
  await page.locator('[data-action-menu="history"] > summary').click();
  await page.locator("#bundles-history-clear").click();
  assert.equal(await page.evaluate(() => window.raw()), raw);
  assert.equal(await page.locator("#favorite-action-list strong").innerText(), "Saved");
  await page.evaluate(() => { window.holdRead = false; });
  await check("notes/third.kyuubiki");
  assert.equal(await calls(), 2);
  const result = JSON.parse(await page.evaluate(() => window.raw()));
  assert.deepEqual(result.bundles, ["notes/third.kyuubiki", row.bundlePath]);
  assert.deepEqual(result.actions.find(entry => entry.pinned), row);
  assert.ok(await page.locator("#bundle-history-warning").isHidden());
});

test("Hub shared history: a reordered older duplicate cannot receive a repeated key", async t => {
  const env = await createDesktopShellRegressionEnvironment();
  t.after(() => env.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 580, height: 525 } });
  page.setDefaultTimeout(5000);
  const key = "kyuubiki.hub.recents.v1";
  const older = { action: "Text", bundlePath: "notes/same.txt", note: "First draft", pinned: true, favoriteLabel: "Earlier" };
  const newer = { ...older, outputPath: "", note: "Second draft", favoriteLabel: "Later" };
  await page.addInitScript(([k, actions]) => localStorage.setItem(k, JSON.stringify({ actions })), [key, [newer, older]]);
  await page.goto(env.hubUrl, { waitUntil: "networkidle" });
  await page.locator("#projects-tab-bundles").click();
  await page.locator("#bundle-history-details > summary").click();
  const rows = page.locator("#favorite-action-list .hub-history-item");
  const current = rows.filter({ hasText: "Second draft" });
  const button = name => current.getByRole("button", { name, exact: true });
  page.once("dialog", dialog => dialog.accept("Reviewed"));
  await button("Label").press("Enter");
  assert.equal(await current.locator("strong").innerText(), "Reviewed");
  assert.ok(await button("Label").evaluate(node => node === document.activeElement));
  await button("Pinned").focus();
  const changed = [older, { ...newer, favoriteLabel: "Reviewed" }];
  await page.evaluate(([k, actions]) => localStorage.setItem(k, JSON.stringify({ actions })), [key, changed]);
  await page.keyboard.press("Enter");
  await assertHistoryNotice(page, page.locator("#bundles-history-all"));
  await page.keyboard.press("Enter");
  assert.deepEqual(await page.evaluate(k => JSON.parse(localStorage.getItem(k)).actions, key), changed);
  await button("Pinned").press("Enter");
  assert.equal(await rows.count(), 1);
  assert.equal(await rows.locator("strong").innerText(), "Earlier");
  assert.ok(await page.locator("#recent-action-list").getByRole("button", { name: "Pin", exact: true })
    .evaluate(node => node === document.activeElement));
});

test("Hub shared history: rejected and out-of-order clipboard replies never replace a document receipt", async t => {
  const env = await createDesktopShellRegressionEnvironment();
  t.after(() => env.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 590 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.addInitScript(() => {
    const actions = ["first", "second"].map(name => ({
      action: "project inspect", bundlePath: "notes/" + name + ".txt", pinned: true, favoriteLabel: name,
    }));
    localStorage.setItem("kyuubiki.hub.recents.v1", JSON.stringify({ actions }));
  });
  await page.goto(env.hubUrl, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    // The shell fixture provides an in-memory clipboard during page load.
    window.copies = [];
    navigator.clipboard.writeText = async text => {
      window.copies.push(text);
      if (window.copies.length === 1) throw Error("synthetic denial");
      if (window.copies.length === 2) return new Promise(resolve => { window.finishFirst = resolve; });
    };
  });
  await page.locator("#projects-tab-bundles").click();
  await page.locator("#bundle-history-details > summary").click();
  const output = page.locator("#project-bundle-output");
  await output.evaluate(node => { node.textContent = "Previous file receipt"; });
  const cli = page.getByRole("button", { name: "Copy CLI", exact: true }).first();
  const stub = page.getByRole("button", { name: "Copy Pwdt stub", exact: true }).last();
  const status = page.locator("#bundle-history-warning");
  await cli.click();
  await assertHistoryNotice(page, cli);
  assert.match(await status.innerText(), /could not copy.*CLI/i);
  await cli.click();
  await stub.click();
  await page.evaluate(() => window.finishFirst());
  assert.match(await status.innerText(), /copied.*Pwdt/i);
  assert.ok(await status.evaluate(el => el.previousElementSibling.querySelector("strong").textContent === "second"));
  assert.equal(await page.locator("#hub-event-bar").getAttribute("data-severity"), "normal");
  assert.equal(await output.textContent(), "Previous file receipt");
  const copies = await page.evaluate(() => window.copies);
  assert.equal(copies.length, 3);
  assert.match(copies[1], /notes\/first\.txt/);
  assert.match(copies[2], /notes\/second\.txt/);
  assert.deepEqual(errors, []);
});

test("Hub shared history: other-window pins cannot be exported or cleared sight unseen", async t => {
  const env = await createDesktopShellRegressionEnvironment();
  t.after(() => env.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 390, height: 590 } });
  context.setDefaultTimeout(5000);
  const first = await context.newPage();
  const second = await context.newPage();
  const key = "kyuubiki.hub.recents.v1";
  const record = { action: "project inspect", bundlePath: "notes/draft.txt", status: "ok", pinned: false };
  await first.addInitScript(([key, row]) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ actions: [row] }));
  }, [key, record]);
  for (const page of [first, second]) {
    await page.goto(env.hubUrl, { waitUntil: "networkidle" });
    await page.locator("#projects-tab-bundles").click();
    await page.locator("#bundle-history-details > summary").click();
  }
  const manage = async id => {
    await first.locator('[data-action-menu="history"] > summary').click();
    await first.locator("#bundles-history-" + id).click();
  };
  const stored = () => first.evaluate(key => JSON.parse(localStorage.getItem(key)).actions, key);
  const downloads = [];
  first.on("download", file => downloads.push(file));
  await second.getByRole("button", { name: "Pin", exact: true }).click();
  await manage("export");
  assert.match(await first.locator("#bundle-history-warning").innerText(), /history changed/i);
  await assertHistoryNotice(first, first.locator('[data-action-menu="history"] > summary'));
  assert.equal(await first.locator("#favorite-action-list .hub-history-item").count(), 1);
  second.once("dialog", dialog => dialog.accept("Reviewed"));
  await second.getByRole("button", { name: "Label", exact: true }).click();
  await manage("clear");
  await assertHistoryNotice(first, first.locator('[data-action-menu="history"] > summary'));
  assert.deepEqual(await stored(), [{ ...record, pinned: true, favoriteLabel: "Reviewed" }]);
  assert.equal(await first.locator("#favorite-action-list strong").innerText(), "Reviewed");
  assert.equal(downloads.length, 0);
  await first.evaluate(() => document.dispatchEvent(new CustomEvent("kyuubiki:hub-event", {
    detail: { message: "A newer error", meta: "action:failed" },
  })));
  await manage("clear");
  assert.deepEqual(await stored(), []);
  assert.ok(await first.locator("#bundle-history-warning").isHidden());
  assert.equal(await first.locator("#hub-event-message").innerText(), "A newer error");
});

for (const response of ["rejected", "empty"]) {
  test("Installer distinguishes export failure (" + response + ") after success from an explicit retry", async t => {
    const env = await createDesktopShellRegressionEnvironment();
    t.after(() => env.cleanup());
    const browser = await launchIntegrationBrowser(chromium);
    t.after(() => browser.close());
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    await page.goto(env.installerUrl, { waitUntil: "networkidle" });
    await assertLanguageChange(page, "zh");
    await page.locator('.sidebar-tab[data-tab="release"]').click();
    await assertActionInvokes(page, "stage-release", "guarded_mutation_action", "stage_release");
    await page.evaluate(response => {
      const invoke = window.__TAURI__.core.invoke;
      window.exportsRequested = 0;
      window.__TAURI__.core.invoke = async (command, args) => {
        if (command === "export_launch" && ++window.exportsRequested === 1) {
          if (response === "empty") return "  ";
          throw new Error("fixture detail: could not read manifest");
        }
        return invoke(command, args);
      };
    }, response);
    const receipt = page.locator("#completion-message");
    const severity = () => page.locator("#completion-banner").getAttribute("data-severity");
    await page.locator('[data-action="export-launch"]').click();
    await page.waitForFunction(() => window.__kyuubikiInstallerLastAction === "export-launch" &&
      window.__kyuubikiInstallerActionStatus !== "running");
    assert.equal(await page.evaluate(() => window.__kyuubikiInstallerActionStatus), "failed");
    assert.equal(await severity(), "error");
    assert.equal(await receipt.textContent(), "导出启动清单 · 失败 → 输出");
    assert.equal(await page.evaluate(() => window.exportsRequested), 1);
    await assertActionInvokes(page, "export-launch", "export_launch");
    assert.equal(await page.evaluate(() => window.exportsRequested), 2);
    assert.equal(await severity(), "normal");
    assert.equal(await receipt.textContent(), "导出启动清单 · 已完成");
    assert.match(await page.locator("#output").textContent(), /launch manifest for/);
  });
}

test("Installer release and build receipts identify the actual action on both pages", async t => {
  const env = await createDesktopShellRegressionEnvironment();
  t.after(() => env.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(env.installerUrl, { waitUntil: "networkidle" });
  for (const [language, tab] of [["en", "release"], ["zh", "wizard"], ["fr", "release"]]) {
    if (language !== "en") await assertLanguageChange(page, language);
    await page.locator('.sidebar-tab[data-tab="' + tab + '"]').click();
    if (tab === "wizard") await page.locator('[data-wizard-to="release"]').click();
    for (const [action, command] of [["build-installer", "build_installer_bundle"], ["stage-release", "stage_release"]]) {
      const label = await page.locator('button[data-action="' + action + '"]:visible').textContent();
      await assertActionInvokes(page, action, "guarded_mutation_action", command);
      const message = label + " · " + installerOverviewCopy(language).completed;
      assert.equal(await page.locator("#completion-message").textContent(), message);
      assert.equal(await page.locator("#completion-guide").textContent(), message);
    }
  }
});

test("Installer idle startup cannot restart the user's active log choice", { timeout: 45_000 }, async t => {
  const env = await createDesktopShellRegressionEnvironment();
  t.after(() => env.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.addInitScript(() => {
    const idle = window.requestIdleCallback.bind(window);
    window.deferredStartup = [];
    window.requestIdleCallback = (fn, opts) => opts?.timeout === 1200
      ? window.deferredStartup.push(fn) : idle(fn, opts);
  });
  await page.goto(env.installerUrl, { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.deferredStartup.length > 0);
  await page.locator('button.sidebar-tab[data-tab="services"]').click();
  await page.locator("#log-service").selectOption("frontend");
  await page.locator("#log-autorefresh").check();
  const operations = () => page.evaluate(() => window.__mockInvocations
    .filter(({ command }) => ["read_runtime_log", "start_log_stream", "stop_log_stream"].includes(command))
    .map(({ command, payload }) => [command, payload.payload.service]));
  const current = [["read_runtime_log", "frontend"], ["start_log_stream", "frontend"], ["read_runtime_log", "frontend"]];
  assert.deepEqual(await operations(), current);
  await page.evaluate(async () => {
    window.deferredStartup.splice(0).forEach(task => task());
    await new Promise(resolve => requestAnimationFrame(resolve));
  });
  assert.deepEqual(await operations(), current);
  await page.locator("#log-autorefresh").uncheck();
  assert.deepEqual(await operations(), [...current, ["stop_log_stream", "frontend"], ["read_runtime_log", "frontend"]]);
});

test(
  "Hub and Installer desktop shells render regression-critical panels in a headless preview",
  async (t) => {
    const environment = await createDesktopShellRegressionEnvironment();
    let browser;

    try {
      browser = await launchIntegrationBrowser(chromium);
      await t.test("Hub guides regression gate stays visible and stable", async () => {
        const page = await browser.newPage();
        try {
          for (const viewport of [
            { width: 1440, height: 1100 },
            { width: 1180, height: 920 },
            { width: 1080, height: 760 },
          ]) {
            await page.goto(environment.hubUrl, { waitUntil: "networkidle", timeout: 60_000 });
            try {
              await assertHubRegression(page, viewport);
            } catch (error) {
              await captureDesktopGuiArtifacts(page, {
                suite: "hub-shell-regression",
                scenario: "guides-gate",
                viewport,
                error,
              });
              throw error;
            }
          }
        } finally {
          await page.close();
        }
      });

      await t.test("Hub bundle chooser, validation, cancellation and retry keep the active project safe", async () => {
        const page = await browser.newPage({ viewport: { width: 1180, height: 920 } });
        try {
          await page.goto(environment.hubUrl, { waitUntil: "networkidle", timeout: 60_000 });
          await assertBundleCreationRegression(page);
        } catch (error) {
          await captureDesktopGuiArtifacts(page, { suite: "hub-bundle-creation", scenario: "create-retry", error });
          throw error;
        } finally {
          await page.close();
        }
      });

      for (const [name, check] of [
        ["creation errors return keyboard focus to the editable name", checkCreateKeyboard],
        ["a late file picker respects newer keyboard focus", page => checkLatePicker(page, "keyboard")],
        ["a late file picker does not outlive a trip away and back", page => checkLatePicker(page, "revisit")],
      ]) {
        await t.test("Hub: " + name, async () => {
          const page = await browser.newPage({ viewport: { width: 1180, height: 920 } });
          try {
            await page.goto(environment.hubUrl, { waitUntil: "networkidle", timeout: 60_000 });
            await check(page);
          } finally {
            await page.close();
          }
        });
      }

      await t.test("Hub keeps late editable-project handoffs scoped to their originating selection", async () => {
        const page = await browser.newPage();
        try {
          await assertHubHandoffRace(page, environment.hubUrl);
        } finally {
          await page.close();
        }
      });

      await t.test("Hub keeps translated library search, custom labels and project recovery in sync", async () => {
        const page = await browser.newPage({ viewport: { width: 1180, height: 920 } });
        try {
          await assertHubTranslatedRecovery(page, environment.hubUrl);
          await assertHubLibraryLanguageMatrix(page);
        } catch (error) {
          await captureDesktopGuiArtifacts(page, { suite: "desktop-localization", scenario: "hub-library", error });
          throw error;
        } finally {
          await page.close();
        }
      });

      await t.test("Hub panels keep readings, logs and status separate across 34 languages", async () => {
        const page = await browser.newPage({ viewport: { width: 1080, height: 760 } });
        try {
          await assertHubRuntimeLocalization(page, environment.hubUrl);
        } catch (error) {
          await captureDesktopGuiArtifacts(page, { suite: "desktop-localization", scenario: "hub-runtime", error });
          throw error;
        } finally {
          await page.close();
        }
      });

      await t.test("Hub's 30 packs and Installer's 34 languages preserve project and deployment edits", async () => {
        const page = await browser.newPage({ viewport: { width: 1180, height: 920 } });
        try {
          await page.goto(environment.hubUrl, { waitUntil: "networkidle", timeout: 60_000 });
          await assertHubBundleLanguageMatrix(page);
          await page.goto(environment.installerUrl, { waitUntil: "networkidle", timeout: 60_000 });
          await assertInstallerLanguageMatrix(page);
        } catch (error) {
          await captureDesktopGuiArtifacts(page, { suite: "desktop-localization", scenario: "language-matrix", error });
          throw error;
        } finally {
          await page.close();
        }
      });

      await t.test("Installer service actions and log fallbacks use the selected language without changing native targets", async () => {
        const page = await browser.newPage({ viewport: { width: 1180, height: 920 } });
        try {
          await page.goto(environment.installerUrl, { waitUntil: "networkidle", timeout: 60_000 });
          await assertInstallerServiceLanguageMatrix(page);
        } catch (error) {
          await captureDesktopGuiArtifacts(page, { suite: "desktop-localization", scenario: "service-language-matrix", error });
          throw error;
        } finally {
          await page.close();
        }
      });

      await t.test("Installer startup, integrity, updates, and logs mount cleanly", async () => {
        const page = await browser.newPage();
        try {
          for (const viewport of [
            { width: 1440, height: 1100 },
            { width: 1180, height: 920 },
          ]) {
            await page.goto(environment.installerUrl, { waitUntil: "networkidle", timeout: 60_000 });
            try {
              await assertInstallerRegression(page, viewport);
            } catch (error) {
              await captureDesktopGuiArtifacts(page, {
                suite: "installer-shell-regression",
                scenario: "startup-integrity-updates",
                viewport,
                error,
              });
              throw error;
            }
          }
        } finally {
          await page.close();
        }
      });
    } finally {
      await browser?.close();
      await environment.cleanup();
    }
  },
  { timeout: 240_000 },
);
