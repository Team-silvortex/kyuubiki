import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { chromium, ROOT, assertLanguageChange, assertNoPageErrors, createDesktopShellRegressionEnvironment } from "./desktop-shell-regression.shared.mjs";
import { createWorkbenchRegressionEnvironment } from "./workbench-shell-regression.shared.mjs";
import { launchIntegrationBrowser } from "./playwright-browser.shared.mjs";
import { assertPeerChoices } from "./peer-choice-geometry.shared.mjs";
import { captureDesktopGuiArtifacts } from "./desktop-gui-artifacts.mjs";

test("Hub report failures stay distinct from sample or passing results across a language switch", async t => {
  const desktop = await createDesktopShellRegressionEnvironment();
  t.after(() => desktop.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route("**/mock-tauri.js", async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: await response.text() + `
      ;(() => {
        const invoke = window.__TAURI__.core.invoke;
        window.__TAURI__.core.invoke = async (command, args) => {
          if (command === "hub_regression_gate_report" || command === "hub_direct_mesh_regression_snapshot") {
            throw new Error("Report unavailable");
          }
          return invoke(command, args);
        };
      })();
    ` });
  });
  await page.goto(desktop.hubUrl, { waitUntil: "networkidle" });
  await page.locator("#projects-tab-guides").click();
  const gate = page.locator("#guides-gate-status-value[data-verdict=unavailable]");
  await gate.waitFor();
  await page.locator("#guides-regression summary").press("Enter");
  const note = page.locator("#guides-regression-note");
  await note.filter({ hasText: "Report unavailable" }).waitFor();
  const receipt = await note.textContent();
  const status = page.locator("#guides-regression-status-value");
  assert.equal(await status.textContent(), "Failed");
  await assertLanguageChange(page, "zh");
  assert.equal(await gate.textContent(), "操作不可用");
  assert.equal(await status.textContent(), "失败");
  assert.equal(await note.textContent(), receipt);
  for (const id of [
    "gate-catalog-path", "gate-warning-count", "gate-failing-count", "regression-elapsed-value",
    "regression-rss-value", "regression-repeat-value", "regression-network-value",
    "regression-baseline-path", "regression-output-path", "regression-latest-value",
  ]) assert.equal(await page.locator("#guides-" + id).textContent(), "", id);
  await assertNoPageErrors(page);
});

test("command palette navigates registered desktop pages, not actions", { timeout: 90_000 }, async t => {
  const desktop = await createDesktopShellRegressionEnvironment();
  t.after(() => desktop.cleanup());
  const workbench = await createWorkbenchRegressionEnvironment();
  t.after(() => workbench.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  for (const [name, url, query, target] of [
    ["Hub", desktop.hubUrl, "projects library", "projects"],
    ["Installer", desktop.installerUrl, "updates", "updates"],
    ["Workbench", workbench.workbenchUrl, "workbench", "workbench"],
  ]) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.setDefaultTimeout(5000);
    await page.goto(url, { waitUntil: "networkidle" });
    if (name === "Workbench") await page.locator(".viewer__back-button").click();
    const trigger = page.locator("[data-command-trigger]");
    const dialog = page.locator("#command-palette");
    const input = dialog.getByRole("combobox");
    const current = () => page.evaluate(() => window.__kyuubikiGui.state());
    const before = await current();
    await trigger.click();
    await input.waitFor();
    await input.press("ArrowUp");
    const last = await dialog.getByRole("option").last().getAttribute("id");
    assert.equal(await input.getAttribute("aria-activedescendant"), last);
    await page.setViewportSize({ width: 320, height: 400 });
    await page.waitForFunction(id => {
      const row = document.getElementById(id);
      const { x, y, width, height } = row.getBoundingClientRect();
      return row.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    }, last);
    assert.equal(await input.getAttribute("aria-activedescendant"), last);
    await page.setViewportSize({ width: 1280, height: 800 });
    await input.press("ArrowDown");
    assert.equal(await input.getAttribute("aria-activedescendant"), "command-option-0");
    await input.fill("runtime/start-local()");
    await input.press("Enter");
    assert.equal(await dialog.getByRole("option").count(), 0);
    assert.equal(await input.getAttribute("aria-activedescendant"), null);
    assert.ok(await dialog.getByRole("status").isVisible());
    await input.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.ok(await trigger.evaluate(el => el === document.activeElement));
    assert.deepEqual(await current(), before);

    await page.keyboard.press("Meta+Shift+p");
    await input.fill("preferences");
    await dialog.getByRole("option").click();
    await page.locator("#desktop-settings[open]").waitFor();
    const version = page.locator("#desktop-settings [data-desktop-version]");
    await version.waitFor({ state: "visible" });
    assert.match(await version.innerText(), /\d+\.\d+\.\d+/u);
    await page.keyboard.press("Control+Shift+p");
    assert.ok(!(await dialog.isVisible()));
    await page.locator("#shell-language-select").selectOption("zh");
    await page.locator("#desktop-settings").getByText("所有应用", { exact: true }).waitFor();
    await page.locator("#desktop-settings > button").click();
    await page.keyboard.press("Control+Shift+p");
    await input.waitFor();
    assert.equal(await input.getAttribute("placeholder"), "转到…");
    if (name === "Hub") {
      if (process.env.KYUUBIKI_COMMAND_SCREENSHOT) {
        await dialog.screenshot({ path: process.env.KYUUBIKI_COMMAND_SCREENSHOT });
      }
      await input.fill("项目库");
      assert.equal(await dialog.getByRole("option").locator("span").textContent(),
        await page.locator("#projects-tab-library").textContent());
    }
    for (const [width, height] of [[320, 400], [844, 330]]) {
      await page.setViewportSize({ width, height });
      assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1 &&
        el.getBoundingClientRect().bottom <= innerHeight), name + ": palette overflow at " + width);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await input.fill(query);
    await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
    assert.ok(await dialog.isVisible());
    assert.deepEqual(await current(), before);
    await input.press("Enter");
    await dialog.waitFor({ state: "hidden" });
    const state = await current();
    assert.equal(state.page, target);
    if (name === "Hub") {
      assert.equal(state.tab, "library");
      const commands = () => page.evaluate(() => window.__mockInvocations.map(entry => entry.command)
        .filter(command => !command.startsWith("get_global_") && !command.startsWith("claim_")));
      const called = await commands();
      await trigger.click();
      await input.fill("LLM");
      await input.press("Enter");
      await page.locator("#assistant-llm-panel").waitFor();
      assert.deepEqual(await commands(), called);
      assert.deepEqual(await current(), state);
    }
    if (name === "Installer") await page.locator('[data-panel="updates"].panel-visible').waitFor();
    if (name === "Workbench") assert.ok(await page.locator("#workbench-frame").isVisible());
    await page.close();
  }
});

test("shared settings separate app controls and never dispatch background actions", { timeout: 90_000 }, async t => {
  const desktop = await createDesktopShellRegressionEnvironment();
  t.after(() => desktop.cleanup());
  const workbench = await createWorkbenchRegressionEnvironment();
  t.after(() => workbench.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  for (const [name, url] of [["Hub", desktop.hubUrl], ["Installer", desktop.installerUrl], ["Workbench", workbench.workbenchUrl]]) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(url, { waitUntil: "networkidle" });
    const dialog = page.locator("#desktop-settings");
    const trigger = page.locator(name === "Workbench" ? "[data-desktop-settings-open]" : "#desktop-settings-open");
    const calls = () => page.evaluate(() => window.__mockInvocations.map(entry => entry.command)
      .filter(command => !command.startsWith("get_global_") && !command.startsWith("claim_")));
    const before = await calls();
    await trigger.focus();
    await page.keyboard.press("Control+,");
    await dialog.waitFor({ timeout: 3000 });
    assert.equal(await dialog.locator("legend").first().textContent(), "All apps");
    assert.equal(await dialog.locator("legend").last().textContent(), name);
    assert.equal(await dialog.locator("#hub-show-event-bar").count(), name === "Hub" ? 1 : 0);
    if (name === "Workbench") {
      // A mock frame without an editor must not offer controls that cannot take effect.
      assert.equal(await dialog.locator("#editor-theme").isVisible(), false);
      await page.keyboard.press("Control+Shift+r");
      await page.keyboard.press("Control+2");
      assert.equal(await page.evaluate(() => window.__kyuubikiGui.state().page), "workbench");
    }
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.ok(await trigger.evaluate(el => el === document.activeElement));
    assert.deepEqual(await calls(), before);
    await trigger.click();
    await dialog.locator("#shell-language-select").selectOption("zh");
    await dialog.getByText("所有应用", { exact: true }).waitFor({ timeout: 4000 });
    for (const [width, height] of [[390, 844], [320, 400], [844, 330]]) {
      await page.setViewportSize({ width, height });
      assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1 &&
        el.getBoundingClientRect().bottom <= innerHeight), name + ": settings overflow at " + width);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    const actions = dialog.locator(".desktop-settings-link");
    const afterLanguage = await calls();
    if (name === "Hub") {
      assert.equal(await actions.textContent(), await page.locator("#model-control-open").textContent());
      await actions.click();
      await page.locator("#assistant-llm-panel").waitFor();
    } else if (name === "Installer") {
      for (const tab of ["updates", "setup"]) {
        const target = page.locator('.sidebar-tab[data-tab="' + tab + '"] span:last-child');
        await dialog.getByRole("button", { name: await target.textContent(), exact: true }).click();
        await page.locator('[data-panel="' + tab + '"].panel-visible').waitFor();
        if (tab === "updates") await page.keyboard.press("Meta+,");
      }
    } else {
      await dialog.locator(":scope > button").click();
      assert.ok(await page.locator("#workbench-frame").isVisible());
    }
    assert.ok(!(await dialog.isVisible()));
    assert.deepEqual(await calls(), afterLanguage);
    await page.close();
  }
});

test("desktop docks leave room for work and recent projects lead to an explicit inspection", { timeout: 90_000 }, async t => {
  const env = await createDesktopShellRegressionEnvironment();
  t.after(() => env.cleanup());
  const workbench = await createWorkbenchRegressionEnvironment();
  t.after(() => workbench.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const sample = "samples/Mechanics/Frame A.kyuubiki";
  for (const [name, url, header] of [
    ["hub", env.hubUrl, ".hub-head"], ["installer", env.installerUrl, ".hero"],
    ["workbench", workbench.workbenchUrl, ".shell-head"],
  ]) {
    const page = await browser.newPage({ viewport: { width: 1366, height: 820 } });
    if (name === "hub") await page.addInitScript(bundle => {
      localStorage.setItem("kyuubiki.hub.recents.v1", JSON.stringify({ bundles: [bundle, "samples/Thermal/Plate.kyuubiki"] }));
    }, sample);
    await page.goto(url, { waitUntil: "networkidle" });
    if (name === "workbench") await page.locator(".viewer__back-button").click();
    const rect = await page.locator(header).boundingBox();
    assert.ok(rect && rect.height < 100, name + ": oversized header " + JSON.stringify(rect));
    assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1), name);
    if (name === "hub") {
      const recent = page.locator("#home-recent-list button").first();
      assert.equal(await recent.locator("strong").textContent(), "Frame A.kyuubiki");
      await recent.click();
      assert.equal(await page.locator("#project-bundle-path").inputValue(), sample);
      assert.ok(await page.locator("#bundles-action-inspect").evaluate(el => el === document.activeElement));
    }
    if (name === "installer") {
      assert.ok(await page.locator('[data-panel="overview"]').isVisible());
      await page.locator('.sidebar-tab[data-tab="setup"]').click();
      assert.ok(await page.locator(".mode-grid").isVisible());
      const positions = await page.locator(".mode-grid button").evaluateAll(items => items.map(el => el.getBoundingClientRect().top));
      assert.equal(positions.length, 3);
      assert.ok(Math.max(...positions) - Math.min(...positions) <= 1, JSON.stringify(positions));
      await page.locator('[data-tab="services"]').click();
    }
    for (const width of [1024, 840, 390]) {
      await page.setViewportSize({ width, height: 844 });
      const extent = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(extent <= width + 1, name + ": " + extent + "px at " + width);
    }
    await page.close();
  }
});

test("Hub Home filters recent paths locally and requires an unambiguous selection", { timeout: 30_000 }, async t => {
  const desktop = await createDesktopShellRegressionEnvironment();
  t.after(() => desktop.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.setDefaultTimeout(5000);
  await page.goto(desktop.hubUrl, { waitUntil: "networkidle" });
  const search = page.locator("#home-project-search");
  const empty = page.locator("#home-recent-empty");
  const rows = page.locator("#home-recent-list button");
  const selected = page.locator("#project-bundle-path");
  assert.equal(await search.isVisible(), false);
  assert.equal(await empty.isVisible(), false);
  assert.equal(await page.locator("#home-recent-count").isVisible(), false);
  assert.equal(await page.locator("#home-study-hint").isVisible(), false);
  assert.equal(await page.locator("#hub-action-state").isVisible(), false);
  assert.equal(await page.locator("#home-project-create").isVisible(), true);
  assert.equal(await page.locator("#home-project-open").isVisible(), true);
  assert.equal(await page.locator("#home-first-research").isVisible(), true);
  const paths = [
    "/research/" + "long-folder/".repeat(9) + "Beam-A/板.kyuubiki",
    "D:\\Lab\\Beam-B\\板.kyuubiki",
    "/lab/Cafe\u0301.kyuubiki",
  ];
  await page.evaluate(bundles => localStorage.setItem("kyuubiki.hub.recents.v1",
    JSON.stringify({ bundles: [...bundles, bundles[0], " "] })), paths);
  await page.reload({ waitUntil: "networkidle" });
  await search.waitFor();
  const before = await selected.inputValue();
  assert.equal(await rows.count(), 3);
  assert.equal(await page.locator("#home-recent-count").isVisible(), true);
  for (const width of [1280, 875, 390]) {
    await page.setViewportSize({ width, height: 720 });
    const layout = await page.evaluate(() => {
      const main = document.querySelector(".hub-main");
      const buttons = Array.from(document.querySelectorAll(".hub-project-launch button, #home-project-search"));
      const row = document.querySelector("#home-recent-list button");
      return {
        overflow: main.scrollWidth - main.clientWidth,
        visible: buttons.every(el => el.getBoundingClientRect().bottom < innerHeight),
        stacked: row.querySelector("span").getBoundingClientRect().top >= row.querySelector("strong").getBoundingClientRect().bottom,
        end: row.querySelector("bdi").getBoundingClientRect().right,
        limit: row.querySelector("span").getBoundingClientRect().right,
      };
    });
    assert.ok(layout.overflow <= 1 && layout.visible, JSON.stringify(layout));
    assert.equal(layout.stacked, width === 390);
    assert.ok(layout.end <= layout.limit + 1, "long locations keep their final directory visible");
  }
  await search.fill("missing");
  assert.equal(await rows.count(), 0);
  assert.match(await empty.innerText(), /no matching/i);
  await search.press("Escape");
  assert.equal(await rows.count(), 3);
  await search.fill("板");
  await search.press("Enter");
  assert.equal(await selected.inputValue(), before);
  assert.equal(await rows.count(), 2);
  await search.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  assert.equal(await page.locator(":focus").getAttribute("title"), paths[1]);
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  assert.equal(await search.evaluate(el => el === document.activeElement), true);
  await search.fill("CAFÉ");
  assert.equal(await rows.count(), 1);
  await search.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  assert.equal(await selected.inputValue(), before);
  await search.fill("lab/beam-b");
  await assertLanguageChange(page, "zh");
  assert.equal(await search.inputValue(), "lab/beam-b");
  assert.equal(await search.getAttribute("placeholder"), "搜索项目名或路径");
  assert.equal(await rows.count(), 1);
  await search.press("Enter");
  assert.equal(await selected.inputValue(), paths[1]);
  assert.ok(await page.locator("#bundles-action-inspect").evaluate(el => el === document.activeElement));
  assert.deepEqual(await page.evaluate(() => window.__mockInvocations.map(entry => entry.command)
    .filter(name => /^(service_start|launch_workbench_gui|project_bundle_inspect|guarded_mutation_action)$/.test(name))), []);
});

async function openSurface(page, url, surface) {
  await page.goto(url, { waitUntil: "networkidle" });
  if (surface === "workbench") await page.locator(".viewer__back-button").click();
  if (surface === "hub") await page.locator('[data-target="runtimes"]').click();
  if (surface === "installer") await page.locator('[data-tab="services"]').click();
}

test("peer choices stay aligned in long and short languages as their panel narrows", { timeout: 90_000 }, async t => {
  const desktop = await createDesktopShellRegressionEnvironment();
  t.after(() => desktop.cleanup());
  const workbench = await createWorkbenchRegressionEnvironment();
  t.after(() => workbench.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  for (const [surface, url, selector, count] of [
    ["hub", desktop.hubUrl, "#projects-panel > .hub-panel-tabs", 4],
    ["installer", desktop.installerUrl, ".wizard-step:first-child .action-row", 3],
    ["workbench", workbench.workbenchUrl, ".logs-panel__toolbar .segmented-tabs", 4],
  ]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(url, { waitUntil: "networkidle" });
    if (surface === "hub") await page.locator(".hub-home-shortcuts > summary").click();
    if (surface === "installer") await page.locator('[data-tab="wizard"]').click();
    if (surface === "workbench") {
      await page.locator(".viewer__back-button").click();
      await page.locator('[data-console-tab="logs"]').click();
    }
    for (const language of ["de", "zh"]) {
      await page.locator("#desktop-settings-open").click();
      await page.locator("#shell-language-select").selectOption(language);
      await page.waitForFunction(lang => document.documentElement.lang === lang, language);
      await page.locator("#desktop-settings > button").click();
      for (const width of [1440, 840, 390]) {
        await page.setViewportSize({ width, height: 900 });
        const rows = await assertPeerChoices(page.locator(selector), count);
        if (surface === "hub" && width !== 840) {
          assert.deepEqual(rows, width === 1440 ? [4] : [2, 2]);
        }
        if (surface === "hub") {
          const cards = page.locator(".hub-home-shortcuts .hub-cluster-card");
          const layout = await cards.evaluateAll(items => {
            const counts = new Map();
            for (const card of items) {
              const row = Math.round(card.getBoundingClientRect().top);
              counts.set(row, (counts.get(row) ?? 0) + 1);
            }
            return [...counts.values()].join("+");
          });
          assert.ok(["5", "3+2", "1+1+1+1+1"].includes(layout), `orphaned shortcut at ${width}px: ${layout}`);
          if (width === 390 && language === "zh" && process.env.KYUUBIKI_PEER_CHOICES_SCREENSHOT)
            await page.locator(selector).screenshot({ path: process.env.KYUUBIKI_PEER_CHOICES_SCREENSHOT });
        }
      }
    }
    if (surface === "hub") {
      await page.locator("#projects-tab-library").click();
      await page.locator('#workload-library-list[data-empty="true"]').waitFor();
      assert.equal(await page.locator("#library-task-browse .hub-filter-stack").isVisible(), false);
      assert.equal(await page.locator("#workload-library-output").isVisible(), false);
      assert.equal(await page.locator("#workload-library-search").isVisible(), false);
      assert.equal(await page.locator("#library-search-clear").isVisible(), false);
      assert.equal(await page.locator("#library-intro-copy").isVisible(), false);
      assert.ok((await page.locator("#workload-library-list").innerText()).trim());
      const menu = page.locator("#library-tasks");
      await assertPeerChoices(menu, 3);
      await menu.getByRole("button", { name: "管理项目库" }).click();
      assert.equal(await page.locator("#workload-catalog-url").isVisible(), true);
      await menu.getByRole("button", { name: "查找项目" }).click();
      assert.equal(await page.locator("#workload-catalog-url").isVisible(), false);
      if (process.env.KYUUBIKI_LIBRARY_TASKS_SCREENSHOT) {
        await page.setViewportSize({ width: 1100, height: 800 });
        await page.locator(".hub-card--library").screenshot({ path: process.env.KYUUBIKI_LIBRARY_TASKS_SCREENSHOT });
      }
    }
    await page.close();
  }
});

test("Hub settings remember the event bar without hiding the assistant or the main workflow", { timeout: 60_000 }, async t => {
  const env = await createDesktopShellRegressionEnvironment();
  t.after(() => env.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1120, height: 760 } });
  await page.goto(env.hubUrl, { waitUntil: "networkidle" });
  await page.waitForSelector('html[data-hub-ready="true"]');
  const settings = page.locator("#desktop-settings-open");
  const bar = page.locator("#hub-event-bar");
  assert.doesNotMatch(await bar.innerText(), /boot.probe|stream.chunk|target:page|app:ready/i);
  assert.equal(await page.locator("[data-desktop-version]:visible").count(), 0);
  const notify = (meta, message) => page.evaluate(detail => {
    document.dispatchEvent(new CustomEvent("kyuubiki:hub-event", { detail }));
  }, { meta, message });
  await notify("boot-probe:app-missing", "Still starting");
  assert.equal(await bar.getAttribute("data-severity"), "error");
  await notify("language:sync", "Language saved");
  assert.equal(await bar.getAttribute("data-event-code"), "boot-probe:app-missing");
  await notify("app:ready", "Ready");
  assert.equal(await bar.getAttribute("data-severity"), "normal");
  assert.equal(await bar.locator("#hub-event-message").innerText(), "Ready");
  const toggle = page.locator("#hub-show-event-bar");
  assert.equal(await bar.isVisible(), true);
  await settings.press("Enter");
  await page.locator("#shell-language-select").selectOption("zh");
  await page.getByRole("dialog", { name: "设置" }).waitFor();
  assert.equal(await page.getByLabel("显示事件栏").isChecked(), true);
  if (process.env.KYUUBIKI_SETTINGS_SCREENSHOT)
    await page.locator("#desktop-settings").screenshot({ path: process.env.KYUUBIKI_SETTINGS_SCREENSHOT });
  await toggle.uncheck();
  await page.keyboard.press("Escape");
  assert.equal(await settings.evaluate(el => el === document.activeElement), true);
  assert.equal(await bar.isVisible(), false);
  assert.equal(await page.locator("#home-project-create").isVisible(), true);
  await page.reload({ waitUntil: "networkidle" });
  assert.equal(await bar.isVisible(), false);
  await page.locator("#hub-assistant-fab").click();
  assert.equal(await page.locator("#hub-assistant-fab").getAttribute("aria-expanded"), "true");
  await page.locator("#hub-assistant-close").click();
  await settings.click();
  await toggle.check();
  await page.locator("#desktop-settings > button").click();
  assert.equal(await bar.locator("#hub-assistant-fab").count(), 1);
  await page.locator("#nav-tools").click();
  const guide = page.locator("#tools-panel .hub-page-guide");
  assert.equal(await guide.locator("article").first().isVisible(), false);
  await guide.locator("summary").press("Enter");
  assert.equal(await guide.locator("article").first().isVisible(), true);
  await guide.locator("summary").press("Enter");
  await page.locator("#tools-packages-status").click();
  await page.waitForFunction(() => document.querySelector("#hub-event-bar").dataset.eventCode === "action:complete");
  assert.equal(await bar.getAttribute("data-severity"), "normal");
  await page.evaluate(() => document.dispatchEvent(new CustomEvent("kyuubiki:hub-event", {
    detail: { message: "Busy", meta: "action:busy" },
  })));
  assert.equal(await bar.locator("[data-shell-caption=warning]").isVisible(), true);
  await page.evaluate(() => {
    const invoke = window.__TAURI__.core.invoke;
    window.__TAURI__.core.invoke = async (cmd, args) => {
      if (cmd === "desktop_status") throw new Error("test failure");
      return invoke(cmd, args);
    };
  });
  await page.locator("#tools-packages-status").click();
  await page.waitForFunction(() => document.querySelector("#hub-event-bar").dataset.severity === "error");
  const failure = await bar.locator("#hub-event-message").textContent();
  assert.ok(failure);
  await page.locator("#nav-runtimes").click();
  for (const meta of ["stream:hydrate", "target:page", "boot-probe:app-missing", "app:ready", "startup:ready", "language:sync"]) {
    await notify(meta, "Background panel loaded");
  }
  assert.equal(await bar.locator("#hub-event-message").textContent(), failure);
  assert.equal(await bar.locator("#hub-event-message").getAttribute("title"), failure);
  assert.equal(await bar.getAttribute("data-event-code"), "action:failed");
  assert.equal(await bar.locator("[data-shell-caption=error]").isVisible(), true);
  assert.equal(await bar.locator("[data-shell-caption=normal]").isVisible(), false);
});

test("refresh in each desktop shell closes a departed Agent without switching objects", { timeout: 60_000 }, async t => {
  const desktop = await createDesktopShellRegressionEnvironment();
  t.after(() => desktop.cleanup());
  const workbench = await createWorkbenchRegressionEnvironment();
  t.after(() => workbench.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  for (const [surface, url, selector, refresh] of [
    ["hub", desktop.hubUrl, "#runtime-status-plane", '[data-runtime-refresh="local"]'],
    ["installer", desktop.installerUrl, "#service-status-plane", '[data-panel="services"] [data-action="service-status"]'],
    ["workbench", workbench.workbenchUrl, "#status-plane", '.panel--console [data-action="refresh"]'],
  ]) {
    const page = await browser.newPage();
    try {
      await openSurface(page, url, surface);
      await page.evaluate(() => {
        const invoke = window.__TAURI__.core.invoke;
        window.previewReads = 0;
        window.__TAURI__.core.invoke = async (command, ...args) => {
          if (command !== "service_status") return invoke(command, ...args);
          window.previewReads++;
          const agents = window.previewPorts.map(port => ({ label: "agent[" + port + "]", status: "running" }));
          return { rendered: "Test services", summary: {
            frontend_status: "running", orchestrator_status: "running", deployment_mode: "local",
            control_mode: "standalone", authority_mode: "self_directed",
            agent_count: agents.length, active_agent_count: agents.length, agents,
          } };
        };
      });
      const update = async ports => {
        await page.evaluate(value => { window.previewPorts = value; }, ports);
        await page.locator(refresh).click();
        await page.waitForFunction(({ selector, ports }) => {
          const labels = document.querySelectorAll(selector + " .desktop-runtime-plane__card--type-agent .desktop-runtime-plane__label");
          return labels.length === ports.length && ports.every((port, i) => labels[i].textContent === "agent[" + port + "]");
        }, { selector, ports });
      };
      const plane = page.locator(selector);
      const details = plane.locator('.desktop-runtime-detail, [data-runtime-detail][aria-current="true"]');
      const title = plane.locator(".desktop-runtime-detail__title");
      await update([5151, 5252]);
      assert.equal(await details.count(), 0, surface);
      await plane.locator(".desktop-runtime-plane__card--type-agent").first().press("Enter");
      assert.equal(await title.textContent(), "agent[5151]", surface);
      await update([5252, 5151]);
      assert.equal(await title.textContent(), "agent[5151]", surface);
      const reads = () => page.evaluate(() => window.previewReads);
      const count = await reads();
      await assertLanguageChange(page, "zh");
      await plane.locator(".desktop-runtime-detail__value").filter({ hasText: /^独立运行$/ }).waitFor({ timeout: 5000 });
      if (surface === "installer") assert.equal(await page.locator("#current-mode-label").textContent(), "本机");
      assert.equal(await title.textContent(), "agent[5151]", surface);
      assert.deepEqual(await plane.locator(".desktop-runtime-detail__value").allTextContents(),
        ["运行中", "本机", "独立运行", "自主控制"], surface);
      assert.equal(await reads(), count, "language change must not request another observation");
      await update([5252]);
      assert.equal(await details.count(), 0, surface);
      await assertLanguageChange(page, "en");
      if (surface === "installer") assert.equal(await page.locator("#current-mode-label").textContent(), "Local");
      assert.equal(await details.count(), 0, surface);
      await update([5151, 5252]);
      assert.equal(await details.count(), 0, surface);
    } finally { await page.close(); }
  }
});

async function assertRuntimeSelection(page, selector) {
  const result = await page.evaluate(async selector => {
    const { renderRuntimeStatusPlane } = await import("./shared/runtime-status-summary.js");
    const plane = document.querySelector(selector);
    const summary = { frontend_status: "running", orchestrator_status: "running", agents: [] };
    const health = {
      deployment: { mode: "distributed" },
      remote_solver_registry: { active_agents: 1, total_agents: 1, control_modes: { offline_mesh: 1 } },
      solver_agents: [{ id: "lab-device", control_mode: "offline_mesh", session_state: "running" }],
    };
    const render = () => renderRuntimeStatusPlane(plane, summary, health);
    const card = () => plane.querySelector('[data-runtime-detail="runtime:mesh:lab-device"]');
    const read = () => [plane.querySelectorAll(".desktop-runtime-plane__card").length,
      plane.querySelector(".desktop-runtime-detail__title")?.textContent ?? null, plane.querySelectorAll("[data-runtime-filter]").length];
    const closed = () => plane.dataset.runtimeDetailSelection === "" &&
      !plane.querySelector('.desktop-runtime-detail, [data-runtime-detail][aria-current="true"], [data-runtime-detail][aria-expanded="true"]');
    render();
    const initial = read();
    card().click();
    const selected = read();
    card().click();
    const toggled = closed();
    card().focus();
    const press = key => card().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    press(" ");
    const expanded = card().getAttribute("aria-expanded");
    press("Escape");
    const escaped = closed() && document.activeElement === card();
    press("Enter");
    plane.querySelector('[data-runtime-filter="offline-mesh"]').click();
    const filtered = read();
    render();
    const refreshed = read();
    plane.querySelector("[data-runtime-detail^='panel-item:'] .desktop-runtime-plane__mesh-head").click();
    const nested = read();
    const nestedKey = plane.dataset.runtimeDetailSelection;
    card().focus();
    press("Enter");
    const focused = document.activeElement === card();
    renderRuntimeStatusPlane(plane, summary, null);
    const lost = read();
    const agents = [{ id: "lab-device", status: "running" }, { label: "other", status: "stopped" }];
    renderRuntimeStatusPlane(plane, { ...summary, agents }, health);
    plane.querySelector('[data-runtime-detail="runtime:local:lab-device"]').click();
    renderRuntimeStatusPlane(plane, { ...summary, agents: agents.reverse() }, health);
    const reordered = plane.dataset.runtimeDetailSelection;
    const selectedCount = plane.querySelectorAll('[data-runtime-detail][aria-current="true"]').length;
    const reorderedTitle = read()[1];
    renderRuntimeStatusPlane(plane, { ...summary, agents: [agents[0]] }, health);
    const removed = closed();
    renderRuntimeStatusPlane(plane, { ...summary, agents }, health);
    const returned = closed();
    card().click();
    plane.querySelector('[data-runtime-filter="offline-mesh"]').click();
    renderRuntimeStatusPlane(plane, { ...summary, agents }, { ...health, solver_agents: [] });
    const disappeared = closed();
    render();
    return { initial, selected, toggled, expanded, escaped, filtered, refreshed, nested, nestedKey, focused, lost, reordered,
      reorderedTitle, selectedCount, removed, returned, disappeared, reconnected: closed() };
  }, selector);
  assert.deepEqual(result.initial, [3, null, 2]);
  assert.deepEqual(result.selected, [3, "lab-device", 2]);
  assert.equal(result.toggled, true);
  assert.equal(result.expanded, "true");
  assert.equal(result.escaped, true);
  assert.deepEqual(result.filtered, [1, "lab-device", 2]);
  assert.deepEqual(result.refreshed, result.filtered);
  assert.deepEqual(result.nested, result.filtered);
  assert.match(result.nestedKey, /^panel-item:/);
  assert.equal(result.focused, true);
  assert.deepEqual(result.lost, [2, null, 0]);
  assert.equal(result.reordered, "runtime:local:lab-device");
  assert.equal(result.reorderedTitle, "lab-device");
  assert.equal(result.selectedCount, 1);
  assert.equal(result.removed, true, "A remote namesake must not replace a removed local agent");
  assert.equal(result.returned, true);
  assert.equal(result.disappeared, true);
  assert.equal(result.reconnected, true, "A returning agent must not reopen a dismissed detail");
}

async function renderUnevenSummary(page, selector) {
  return page.evaluate(async (selector) => {
    const { renderRuntimeStatusPlane } = await import("./shared/runtime-status-summary.js");
    const target = document.querySelector(selector);
    renderRuntimeStatusPlane(target, {
      summary: "Density regression",
      runtimes: [
        { id: "long", label: "Long runtime description", status: "stopped", note: "详细说明 / Ausführliche Laufzeitinformationen ".repeat(30) },
        { id: "short", label: "Agent A", status: "stopped", note: "Local runtime summary" },
        { id: "other", label: "Agent B", status: "running", note: "Ready" },
      ],
      meshPanels: [
        { label: "Local shell", title: "Frontend runtime", pills: [{ label: "Status", value: "stopped" }], items: [] },
        { label: "Long detail", title: "Runtime information", pills: [], items: [{ title: "Deployment", copy: "Full detail remains available. ".repeat(30) }] },
      ], filters: [], topology: [], detailSelection: null,
    });
    const rect = (node) => { const r = node.getBoundingClientRect(); return { top:r.top, bottom:r.bottom, height:r.height, left:r.left, right:r.right }; };
    return {
      cards: Array.from(target.querySelectorAll(".desktop-runtime-plane__card"), rect),
      panels: Array.from(target.querySelectorAll(".desktop-runtime-plane__mesh-panel"), rect),
      longText: target.textContent.includes("Ausführliche Laufzeitinformationen"),
      width: target.clientWidth, scrollWidth: target.scrollWidth,
    };
  }, selector);
}

test("runtime summaries keep short cards compact across all three desktop shells", async () => {
  const desktop = await createDesktopShellRegressionEnvironment();
  const workbench = await createWorkbenchRegressionEnvironment();
  let browser;
  try {
    browser = await launchIntegrationBrowser(chromium);
    for (const [surface, url, selector] of [
      ["workbench", workbench.workbenchUrl, "#status-plane"],
      ["hub", desktop.hubUrl, "#runtime-status-plane"],
      ["installer", desktop.installerUrl, "#service-status-plane"],
    ]) {
      for (const viewport of [{ width:1440, height:1000 }, { width:1080, height:760 }, { width:768, height:900 }, { width:390, height:844 }]) {
        const page = await browser.newPage({ viewport });
        try {
          await openSurface(page, url, surface);
          if (viewport.width === 1080) await assertRuntimeSelection(page, selector);
          const layout = await renderUnevenSummary(page, selector);
          assert.equal(layout.cards.length, 3);
          assert.ok(layout.cards[1].height <= 180, `${surface}: short runtime card stretched to ${layout.cards[1].height}px`);
          assert.ok(layout.panels[0].height <= 200, `${surface}: brief mesh panel stretched to ${layout.panels[0].height}px`);
          assert.ok(Math.min(...layout.panels.map(p => p.top)) >= Math.max(...layout.cards.map(c => c.bottom)) - 1, "Details must occupy their own row after runtime summaries");
          assert.ok(layout.longText, "Compaction must not remove long descriptions");
          assert.ok(layout.scrollWidth <= layout.width + 1, "Long descriptions must wrap inside the status plane");
        } catch (error) {
          await captureDesktopGuiArtifacts(page, { suite:"desktop-gui-content-density", scenario:surface, viewport, error });
          throw error;
        } finally { await page.close(); }
      }
    }
  } finally {
    await browser?.close();
    await workbench.cleanup();
    await desktop.cleanup();
  }
}, { timeout:180_000 });

test("Workbench control overview stacks auxiliary cards without reserved empty height", async () => {
  const environment = await createWorkbenchRegressionEnvironment();
  let browser;
  try {
    browser = await launchIntegrationBrowser(chromium);
    for (const viewport of [{ width:1440, height:1000 }, { width:1080, height:760 }, { width:390, height:844 }]) {
      const page = await browser.newPage({ viewport });
      try {
        await openSurface(page, environment.workbenchUrl, "workbench");
        await page.evaluate(() => {
          const invoke = window.__TAURI__.core.invoke;
          window.__TAURI__.core.invoke = async (command, payload) => command === "service_status" ? {
            rendered: "frontend stopped | orchestrator stopped | agents stopped",
            summary: {
              deployment_mode:"local", control_mode:"standalone", authority_mode:"self_directed",
              frontend_status:"stopped", orchestrator_status:"stopped", agent_count:2,
              agents:[{label:"Agent[5001]",status:"stopped"},{label:"Agent[5002]",status:"stopped"}],
            },
          } : invoke(command,payload);
        });
        await page.locator('.panel--console [data-action="refresh"]').click();
        await page.waitForSelector("#status-plane .desktop-runtime-plane__card--state-stopped");
        assert.equal(await page.locator(".panel--console .panel__title").textContent(), "Runtime Console");
        assert.equal(await page.locator(".panel--runtime .panel__title").textContent(), "Runtime");
        assert.equal(await page.locator(".panel--controls .panel__title").textContent(), "Viewer controls");
        await page.locator("#desktop-settings-open").click();
        await page.locator("#shell-language-select").selectOption("zh");
        await page.waitForFunction(() => document.querySelector(".panel--console .panel__title")?.textContent === "运行控制台");
        assert.equal(await page.locator(".panel--runtime .panel__title").textContent(), "运行时");
        assert.equal(await page.locator(".panel--controls .panel__title").textContent(), "视图控制");
        await page.locator("#shell-language-select").selectOption("en");
        await page.locator("#desktop-settings > button").click();
        await page.waitForFunction(() => document.querySelector(".panel--console .panel__title")?.textContent === "Runtime Console");
        const layout = await page.evaluate(() => {
          const rect = s => { const r=document.querySelector(s).getBoundingClientRect(); return { height:r.height, top:r.top, bottom:r.bottom }; };
          return { runtime:rect(".panel--runtime"), controls:rect(".panel--controls"), ribbon:rect(".workflow-ribbon"), documentWidth:document.documentElement.scrollWidth, viewportWidth:innerWidth };
        });
        assert.ok(layout.runtime.height <= 240, `Runtime metadata reserves ${layout.runtime.height}px`);
        assert.ok(layout.controls.top - layout.runtime.bottom <= 24, "Auxiliary cards should form a compact stack");
        if (viewport.width >= 1080) assert.ok(layout.ribbon.height <= 140, "Workflow hints must not reserve oversized tiles");
        assert.ok(layout.documentWidth <= layout.viewportWidth + 1, "Control overview must not scroll horizontally");
        await page.locator('[data-console-tab="logs"]').click();
        await page.waitForSelector("#logs-panel:not(.is-hidden)");
        assert.match(await page.locator("#log-output").textContent(), /log mock/);
        await page.locator('[data-console-tab="status"]').click();
        assert.equal(await page.locator("#status-plane .desktop-runtime-plane__card").count(), 4);
        await page.locator('#status-plane [data-runtime-detail="runtime:frontend"]').click();
        await page.waitForSelector(".desktop-runtime-detail");
        assert.equal(await page.locator(".desktop-runtime-detail__title").textContent(), "Frontend runtime");
        await page.locator('#status-plane [data-runtime-detail="runtime:orchestrator"]').focus();
        await page.keyboard.press("Enter");
        assert.equal(await page.locator(".desktop-runtime-detail__title").textContent(), "Orchestrator runtime");
        await page.locator('#status-plane [data-runtime-detail="runtime:frontend"]').click();
        if (viewport.width === 1440) {
          await page.evaluate(() => Promise.all(document.querySelector("#status-plane").getAnimations({subtree:true}).map(animation => animation.finished.catch(() => {}))));
          await page.screenshot({ path:path.join(ROOT,"tmp/desktop-control-density.png"), fullPage:true });
        }
      } catch (error) {
        await captureDesktopGuiArtifacts(page, { suite:"desktop-gui-content-density", scenario:"workbench-control", viewport, error });
        throw error;
      } finally { await page.close(); }
    }
  } finally { await browser?.close(); await environment.cleanup(); }
}, { timeout:120_000 });

test("informational overview grids do not stretch short cards to match long siblings", async () => {
  let browser;
  try {
    browser = await launchIntegrationBrowser(chromium);
    const page = await browser.newPage({ viewport:{width:1280,height:900} });
    await page.setContent('<main style="width:900px;max-width:100%"></main>');
    for (const file of [
      "apps/hub-gui/ui/styles/hub-panels.css",
      "apps/installer-gui/ui/styles/installer-workspace/layout.css",
      "apps/installer-gui/ui/styles/installer-update.css",
      "apps/frontend/src/app/styles/globals-workflow-diagnostics.css",
    ]) await page.addStyleTag({ content:readFileSync(path.join(ROOT,file),"utf8") });
    for (const name of ["hub-overview-strip", "service-grid", "doctor-grid", "integrity-summary-grid", "update-summary-grid", "runtime-overview-grid"]) {
      const sizes = await page.evaluate(name => {
        const grid=document.createElement("section"); grid.className=name;
        for (const long of [false,true]) { const card=document.createElement("article"); card.textContent=long ? "Long translated information. ".repeat(100) : "Ready"; grid.append(card); }
        document.querySelector("main").replaceChildren(grid);
        return Array.from(grid.children, c=>c.getBoundingClientRect().height);
      }, name);
      assert.ok(sizes[0] < sizes[1]/2, `${name}: short card stretched (${sizes})`);
    }
  } finally { await browser?.close(); }
}, { timeout:60_000 });
