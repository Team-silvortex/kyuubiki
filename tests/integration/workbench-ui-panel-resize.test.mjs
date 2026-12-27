import assert from "node:assert/strict";
import { captureDesktopGuiArtifacts } from "./desktop-gui-artifacts.mjs";
import { assertPeerChoices } from "./peer-choice-geometry.shared.mjs";
import { test } from "node:test";
import { installProjectWorkbenchTestHooks, usingWorkbench, openWorkbench, invoke } from "./workbench-ui-project-fixture.shared.mjs";

installProjectWorkbenchTestHooks();
const key = "kyuubiki.workbench.panelLayout.v1";
const arrangementKey = "kyuubiki.workbench.dockArrangement.v1";
const handle = (page, panel) => page.locator(`[data-workbench-resize="${panel}"]`);
const reset = page => page.locator('[data-workbench-layout-reset="true"]');
const report = page => page.locator('[data-workbench-report-toggle="true"]');
const settle = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

async function panelNavigationBounds(scope) {
  await scope.locator('[data-workbench-panel-navigation="true"]').first().waitFor();
  return scope.evaluate(root => {
    const nav = root.querySelector('[data-workbench-panel-navigation]');
    const content = root.querySelector('[data-workbench-panel-content]');
    const rect = element => {
      const { x, y, width, height, bottom } = element.getBoundingClientRect();
      return { x, y, width, height, bottom };
    };
    return { root: rect(root), nav: rect(nav), content: rect(content), scrollTop: content.scrollTop,
      overflow: root.scrollHeight - root.clientHeight, buttons: [...nav.querySelectorAll('button')].map(rect) };
  });
}

async function assertPanelNavigation(scope) {
  const bounds = await panelNavigationBounds(scope);
  assert.ok(bounds.nav.height > 0 && bounds.nav.height <= bounds.root.height * 0.45, JSON.stringify(bounds));
  assert.ok(bounds.content.height >= bounds.root.height * 0.35, JSON.stringify(bounds));
  assert.ok(bounds.content.y >= bounds.nav.bottom - 1, "navigation must not overlay a form");
  assert.ok(bounds.content.bottom <= bounds.root.bottom + 1 && bounds.overflow <= 1, JSON.stringify(bounds));
  assert.ok(bounds.buttons.length > 0, "navigation must retain its real action targets");
  for (const button of bounds.buttons) {
    assert.ok(button.x >= bounds.nav.x && button.x + button.width <= bounds.nav.x + bounds.nav.width + 1, JSON.stringify(bounds));
    assert.ok(button.y >= bounds.nav.y && button.bottom <= bounds.nav.bottom + 1, JSON.stringify(bounds));
  }
  return bounds;
}

for (const viewport of [{ width: 1280, height: 720 }, { width: 1100, height: 620 }, { width: 390, height: 844 }]) {
  test(`panel navigation remains reachable after scrolling the sample library at ${viewport.width}px`, { timeout: 90_000 }, async () => {
    await usingWorkbench(async page => {
      await page.setViewportSize(viewport);
      await openWorkbench(page);
      await page.evaluate(() => window.__kyuubikiPwdt.buildParametricTruss2d({ bays: 4, span: 12, height: 2, loadY: -800 }));
      await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("library"));
      await page.evaluate(() => window.__kyuubikiPwdt.openTabs({ libraryTab: "samples" }));
      await page.getByRole("button", { name: "Refresh workflows", exact: true }).waitFor();
      const panel = page.locator('[data-workbench-library="panel"]');
      await panel.scrollIntoViewIfNeeded();
      const sampleOverflow = await panel.locator(".sample-group-list").evaluate(list => ({
        list: list.scrollWidth - list.clientWidth,
        rows: [...list.querySelectorAll(".history-item")].map(row => row.scrollWidth - row.clientWidth),
      }));
      assert.ok(sampleOverflow.rows.length > 0, "the fixture must contain real sample cards");
      assert.ok(sampleOverflow.list <= 1 && sampleOverflow.rows.every(width => width <= 1), JSON.stringify(sampleOverflow));
      const formOverflow = await panel.locator(".form-grid").evaluateAll(forms => forms.map(form => form.scrollWidth - form.clientWidth));
      assert.ok(formOverflow.length > 0 && formOverflow.every(width => width <= 1), `Sidebar form columns overflow: ${formOverflow}`);
      const before = await assertPanelNavigation(panel);
      await panel.locator('[data-workbench-panel-content]').evaluate(element => { element.scrollTop = element.scrollHeight; });
      const after = await assertPanelNavigation(panel);
      assert.ok(after.scrollTop > 100, "the fixture must exercise a genuinely long page");
      assert.ok(Math.abs(before.nav.y - after.nav.y) <= 1, "scrolling content must not move navigation");
      await page.getByRole("button", { name: "Refresh workflows", exact: true }).press("Tab");
      await assertPanelNavigation(panel);
      const projects = panel.locator('[data-workbench-library-tab="projects"]');
      await projects.click();
      assert.equal(await projects.getAttribute("aria-pressed"), "true");
      assert.equal((await panelNavigationBounds(panel)).scrollTop, 0);
      await page.evaluate(() => window.__kyuubikiPwdt.openTabs({ libraryTab: "samples" }));
      assert.equal((await panelNavigationBounds(panel)).scrollTop, 0, "PWDT navigation follows the same scroll lifecycle");
      if (process.env.KYUUBIKI_UI_LAYOUT_ARTIFACTS === "1") {
        await captureDesktopGuiArtifacts(page, { suite: "panel-navigation", scenario: "sample-library", viewport });
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    });
  });
}

test("panel navigation uses the same bounded layout across all workspaces and the inspector", { timeout: 90_000 }, async () => {
  await usingWorkbench(async page => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await openWorkbench(page);
    for (const [section, selector] of [
      ["model", '[data-workbench-model="panel"]'],
      ["workflow", '[data-workbench-workflow-surface]'],
      ["library", '[data-workbench-library="panel"]'],
      ["system", '[data-workbench-system-sidebar="root"]'],
      ["store", '[data-workbench-store-panel="true"]'],
    ]) {
      await page.evaluate(value => window.__kyuubikiPwdt.openSidebar(value), section);
      await assertPanelNavigation(page.locator(selector));
    }
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    await page.locator('[data-workbench-model-tools-page="generate"]').click();
    await assertPanelNavigation(page.locator('[data-workbench-model="panel"]'));
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("workflow"));
    await page.locator('[data-workflow-surface-tab="builder"]').click();
    await assertPanelNavigation(page.locator('[data-workbench-workflow-surface]'));
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("system"));
    await page.evaluate(() => window.__kyuubikiPwdt.openTabs({ systemPanelTab: "config" }));
    const system = page.locator('[data-workbench-system-sidebar="root"]');
    await assertPanelNavigation(system);
    await system.locator('[data-workbench-panel-content]').evaluate(element => { element.scrollTop = element.scrollHeight; });
    await assertPanelNavigation(system);
    await system.locator('[data-workbench-system-surface-tab="data"]').click();
    assert.equal((await panelNavigationBounds(system)).scrollTop, 0);
    const inspector = page.locator('[data-workbench-panel="inspector"]');
    for (const target of ["actions", "result", "status"]) {
      await inspector.locator(`[data-workbench-inspector-tab-target="${target}"]`).click();
      await assertPanelNavigation(inspector);
      assert.equal(await inspector.locator('[data-workbench-panel-navigation] .panel-tabs').count(), 2);
      await inspector.locator('[data-workbench-panel-content]').evaluate(element => { element.scrollTop = element.scrollHeight; });
      await assertPanelNavigation(inspector);
      if (target === "status") {
        const lines = await inspector.getByRole("button", { name: "Diagnostics", exact: true }).evaluate(element => {
          const range = document.createRange();
          range.selectNodeContents(element);
          return range.getClientRects().length;
        });
        assert.equal(lines, 1, "a short navigation label must not be broken into arbitrary letters");
      }
    }
  });
});

test("navigation updates default panel widths even while animation frames are delayed", { timeout: 90_000 }, async () => {
  await usingWorkbench(async page => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await openWorkbench(page);
    await sizes(page);
    await page.evaluate(() => {
      const request = window.requestAnimationFrame.bind(window);
      const cancel = window.cancelAnimationFrame.bind(window);
      const pending = new Map();
      let id = 0;
      window.requestAnimationFrame = callback => { pending.set(--id, callback); return id; };
      window.cancelAnimationFrame = handle => { if (handle < 0) pending.delete(handle); else cancel(handle); };
      window.__restoreLayoutFrames = () => {
        window.requestAnimationFrame = request;
        window.cancelAnimationFrame = cancel;
        for (const callback of pending.values()) request(callback);
        pending.clear();
      };
    });
    try {
      for (const section of ["workflow", "model", "workflow"]) {
        await page.evaluate(value => window.__kyuubikiPwdt.openSidebar(value), section);
        await page.locator(`[data-workbench-shell="root"][data-workbench-section="${section}"]`).waitFor();
        const width = await page.locator(".workspace-sidebar").evaluate(element => element.getBoundingClientRect().width);
        assert.ok(section === "workflow" ? width >= 280 : width < 280, `${section} retained a stale width: ${width}`);
      }
      assert.equal(await page.evaluate(storageKey => localStorage.getItem(storageKey), key), null, "navigation must not save a user preference");
    } finally { await page.evaluate(() => window.__restoreLayoutFrames()); }
  });
});

async function sizes(page) {
  await page.waitForFunction(() => [
    '[data-workbench-panel="sidebar"]', '[data-workbench-panel="inspector"]', ".console-panel",
    '[data-workbench-viewport="stage"] .viewport-svg',
  ].every(selector => document.querySelector(selector)), undefined, { timeout: 15_000 });
  await settle(page);
  return page.evaluate(() => {
    const rect = selector => {
      const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
      return { x, y, width, height };
    };
    return {
      sidebar: rect('[data-workbench-panel="sidebar"]'), inspector: rect('[data-workbench-panel="inspector"]'),
      report: rect(".console-panel"), stage: rect('[data-workbench-viewport="stage"]'),
      svg: rect('[data-workbench-viewport="stage"] .viewport-svg'), main: rect(".workspace-main"),
      overflow: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
}

async function assertFits(page) {
  const current = await sizes(page);
  assert.ok(current.svg.width > 100 && current.svg.height > 50, JSON.stringify(current));
  for (const axis of ["x", "y"]) {
    const size = axis === "x" ? "width" : "height";
    assert.ok(current.svg[axis] >= current.stage[axis] - 1, JSON.stringify(current));
    assert.ok(current.svg[axis] + current.svg[size] <= current.stage[axis] + current.stage[size] + 1, JSON.stringify(current));
  }
  assert.ok(current.overflow <= 1, JSON.stringify(current));
  const tabBars = await page.locator(".workspace-inspector .panel-tabs").evaluateAll(bars => bars.map(bar => bar.getBoundingClientRect().height));
  assert.ok(tabBars.length >= 2, "Inspector primary and secondary navigation must both be checked");
  assert.ok(tabBars.every(height => height <= 140), `Inspector tab containers stretched: ${tabBars}`);
  return current;
}

async function beginDrag(page, panel, dx, dy = 0) {
  const box = await handle(page, panel).boundingBox();
  assert.ok(box?.height && box?.width, `${panel} splitter is invisible`);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy, { steps: 12 });
  await settle(page);
}

async function dragHeader(page, selector, x, y) {
  const grip = await page.locator(selector).boundingBox();
  assert.ok(grip?.width && grip.height, selector);
  await page.mouse.move(grip.x + 12, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 6 });
}

test("dock headers join and split without remounting; Escape cancels and reversed splitters follow the pointer", { timeout: 90_000 }, async () => {
  await usingWorkbench(async page => {
    await page.setViewportSize({ width: 1366, height: 820 });
    await openWorkbench(page);
    await page.evaluate(() => window.__kyuubikiPwdt.buildParametricTruss2d({ bays: 6, span: 18, height: 3.5, loadY: -1500 }));
    const root = page.locator('[data-workbench-shell="root"]');
    const generator = page.locator(".workspace-sidebar input:visible").first();
    await generator.fill("9");
    const originalNode = await generator.elementHandle();
    const start = await sizes(page);
    const head = ".workspace-inspector > .panel-head";
    await dragHeader(page, head, start.sidebar.x + 95, 160);
    assert.equal(await root.getAttribute("data-dock-target"), "join");
    await page.keyboard.press("Escape");
    await page.mouse.up();
    assert.equal(await root.getAttribute("data-dock-layout"), "split");
    assert.equal(await page.evaluate(k => localStorage.getItem(k), arrangementKey), null);

    await dragHeader(page, head, start.sidebar.x + 95, 160);
    await page.mouse.up();
    const joined = await sizes(page);
    assert.equal(await root.getAttribute("data-dock-layout"), "start");
    assert.ok(joined.sidebar.width === 0 && joined.inspector.x < joined.main.x && joined.main.width > start.main.width);
    await handle(page, "inspector").press("Shift+ArrowRight");
    const widened = await sizes(page);
    assert.ok(Math.abs(widened.inspector.width - joined.inspector.width - 40) < 2);
    const tab = '.dock-group-tabs [data-workbench-dock-grip="sidebar"]';
    await page.locator(tab).click();
    assert.equal(await originalNode.evaluate(node => node.isConnected && node.value), "9");
    assert.equal((await sizes(page)).main.width, widened.main.width);
    await dragHeader(page, tab, 1350, 180);
    assert.equal(await root.getAttribute("data-dock-target"), "end");
    await page.mouse.up();
    const swapped = await assertFits(page);
    assert.ok(swapped.inspector.x < swapped.main.x && swapped.main.x < swapped.sidebar.x);
    await beginDrag(page, "sidebar", -50);
    await page.mouse.up();
    assert.ok(Math.abs((await sizes(page)).sidebar.width - swapped.sidebar.width - 50) < 2);
    await page.reload({ waitUntil: "networkidle" });
    assert.equal((await sizes(page)).inspector.x < 10, true);
    await reset(page).click();
    assert.equal(await root.getAttribute("data-dock-layout"), "split");
    assert.equal(await page.evaluate(k => localStorage.getItem(k), arrangementKey), null);
  });
});

test("task layouts reveal built-in tools and store without replaying actions on reload", { timeout: 90_000 }, async () => {
  await usingWorkbench(async page => {
    await page.setViewportSize({ width: 1366, height: 820 });
    await openWorkbench(page);
    await page.evaluate(() => window.__kyuubikiPwdt.buildParametricTruss2d({ bays: 6, span: 18, height: 3.5, loadY: -1500 }));
    const menu = page.locator("[data-workbench-layout-menu]");
    const root = page.locator('[data-workbench-shell="root"]');
    await invoke(page, "settings/patch", { language: "zh" });
    await page.locator('[data-workbench-layout-menu][aria-label="布局"]').waitFor();
    const preset = async name => {
      await menu.click();
      await page.locator(`[data-workbench-preset="${name}"]`).click();
      await settle(page);
    };
    await menu.press("Enter");
    await page.keyboard.press("Escape");
    assert.equal(await menu.getAttribute("aria-expanded"), "false");
    await preset("study");
    await page.locator('[data-workbench-model-tools-page="study"].panel-tab--active').waitFor();
    assert.equal(await root.getAttribute("data-dock-layout"), "start");
    if (process.env.KYUUBIKI_DOCK_SCREENSHOT) {
      await menu.click();
      await page.screenshot({ path: process.env.KYUUBIKI_DOCK_SCREENSHOT });
      await page.keyboard.press("Escape");
    }
    await preset("result");
    await page.locator('[data-workbench-inspector-tab="result"]').waitFor();
    assert.equal(await root.getAttribute("data-dock-layout"), "end");
    await invoke(page, "nav/setSidebarSection", { section: "store" });
    const store = page.locator('[data-workbench-store-panel="true"]');
    await store.waitFor();
    await assertPanelNavigation(store);
    const query = store.locator("[data-workbench-store-search]");
    await query.fill("elastic");
    await page.locator('.dock-group-tabs [data-workbench-dock-grip="inspector"]').click();
    assert.equal(await store.isVisible(), false);
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("store"));
    await store.waitFor();
    assert.equal(await query.inputValue(), "elastic");
    await preset("model");
    assert.equal(await root.getAttribute("data-dock-layout"), "split");
    await preset("store");
    await store.waitFor();
    const grouped = await sizes(page);
    assert.ok(grouped.sidebar.x > grouped.main.x && grouped.sidebar.width >= 350 && grouped.inspector.width === 0);
    assert.equal(await root.getAttribute("data-workbench-shell-extensible"), "false");
    await page.setViewportSize({ width: 390, height: 844 });
    await menu.waitFor({ state: "detached" });
    await assertPanelNavigation(store);
    assert.ok(await page.locator(".workspace-inspector").isVisible());
    await page.setViewportSize({ width: 1366, height: 820 });
    await menu.waitFor();
    assert.equal(await root.getAttribute("data-dock-layout"), "end");
    await page.reload({ waitUntil: "networkidle" });
    await sizes(page);
    assert.equal(await root.getAttribute("data-dock-layout"), "end");
    assert.notEqual(await root.getAttribute("data-workbench-section"), "store");
    await menu.click();
    await page.locator('[data-workbench-arrange="reverse"]').press("Enter");
    assert.ok((await sizes(page)).inspector.x < 10);
  });
});

test("model tree preserves fractional loads in a compact or expanded sidebar", { timeout: 90_000 }, async () => {
  await usingWorkbench(async page => {
    await page.setViewportSize({ width: 1320, height: 920 });
    await openWorkbench(page);
    await page.evaluate(() => window.__kyuubikiPwdt.buildParametricTruss2d({ bays: 4, span: 12, height: 2 }));
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    await page.locator('.panel-tab[data-workbench-model-tab="tree"]').click();
    const row = page.locator('[data-model-tree-node="2"]');
    await row.click();
    await page.locator('[data-model-inspect="load"]').click();
    const field = page.locator('[data-model-field="load_y"]');
    await field.fill("-120.12");
    await field.blur();
    const verify = async compact => {
      await settle(page);
      const value = row.locator('[data-node-value="Fy"]');
      assert.equal(await value.textContent(), "-120.12");
      assert.equal(await field.inputValue(), "-120.12");
      assert.equal(await row.getAttribute("aria-pressed"), "true");
      const box = await row.boundingBox();
      assert.equal(box.height, 40);
      assert.equal(box.width < 280, compact);
      assert.equal(await row.evaluate(el => [...el.children].every(cell =>
        cell.scrollWidth <= cell.clientWidth + 1 && cell.scrollHeight <= cell.clientHeight + 1)), true);
    };
    await verify(true);
    await page.setViewportSize({ width: 1660, height: 940 });
    await settle(page);
    await beginDrag(page, "sidebar", 185);
    await page.mouse.up();
    await verify(false);
  });
});

test("all three panel splitters resize real surfaces, persist on release and restore on reload", { timeout: 90_000 }, async () => {
  await usingWorkbench(async page => {
    await page.setViewportSize({ width: 1470, height: 900 });
    await openWorkbench(page);
    await page.evaluate(() => window.__kyuubikiPwdt.buildParametricTruss2d({ bays: 4, span: 12, height: 2 }));
    await page.evaluate(storageKey => {
      window.__layoutWrites = 0;
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function (name, value) {
        if (name === storageKey) window.__layoutWrites++;
        return original.call(this, name, value);
      };
    }, key);
    const initial = await sizes(page);
    await beginDrag(page, "sidebar", 90);
    assert.equal(await page.evaluate(() => window.__layoutWrites), 0, "pointer moves must not write storage");
    await page.mouse.up();
    assert.equal(await page.evaluate(() => window.__layoutWrites), 1);
    assert.ok((await assertFits(page)).sidebar.width > initial.sidebar.width + 75);
    await beginDrag(page, "inspector", -60);
    await page.mouse.up();
    assert.ok((await assertFits(page)).inspector.width > initial.inspector.width + 45);
    await beginDrag(page, "inspector", 85);
    await page.mouse.up();
    assert.ok((await sizes(page)).inspector.width < initial.inspector.width);
    await assertPeerChoices(page.locator('[data-workbench-inspector-tab-target="status"]').locator(".."), 3);
    await assertPeerChoices(page.locator("[data-workbench-inspector-navigation]:visible"), 2);
    await report(page).click();
    const opened = await sizes(page);
    await beginDrag(page, "report", 0, -80);
    await page.mouse.up();
    const resized = await assertFits(page);
    assert.ok(resized.report.height > opened.report.height + 65);
    assert.ok(resized.main.height - resized.report.height > resized.main.height * 0.5);
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForFunction(() => Boolean(window.__kyuubikiPwdt));
    await report(page).click();
    const restored = await assertFits(page);
    for (const panel of ["sidebar", "inspector", "report"]) {
      const dimension = panel === "report" ? "height" : "width";
      assert.ok(Math.abs(restored[panel][dimension] - resized[panel][dimension]) < 2, panel);
    }
    await reset(page).click();
    assert.equal(await page.evaluate(storageKey => localStorage.getItem(storageKey), key), null);
    assert.ok(Math.abs((await sizes(page)).sidebar.width - initial.sidebar.width) < 2);
  });
});

test("keyboard, double-click and window guards preserve preferred layout without clipping", { timeout: 90_000 }, async () => {
  await usingWorkbench(async page => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await openWorkbench(page);
    await handle(page, "sidebar").focus();
    const before = await sizes(page);
    await page.keyboard.press("Shift+ArrowRight");
    assert.ok(Math.abs((await sizes(page)).sidebar.width - before.sidebar.width - 40) < 2);
    await handle(page, "inspector").press("End");
    await report(page).click();
    await handle(page, "report").press("End");
    const expanded = await assertFits(page);
    const saved = await page.evaluate(storageKey => localStorage.getItem(storageKey), key);
    for (const viewport of [{ width: 1100, height: 620 }, { width: 390, height: 844 }, { width: 1600, height: 900 }]) {
      await page.setViewportSize(viewport);
      await assertFits(page);
      assert.equal(await handle(page, "sidebar").isVisible(), viewport.width > 980);
      assert.equal(await page.evaluate(storageKey => localStorage.getItem(storageKey), key), saved);
    }
    assert.ok(Math.abs((await sizes(page)).inspector.width - expanded.inspector.width) < 2);
    await handle(page, "inspector").dblclick();
    const stored = await page.evaluate(storageKey => JSON.parse(localStorage.getItem(storageKey)), key);
    assert.equal(stored.sizes.inspector, undefined);
    assert.ok(stored.sizes.sidebar > 0 && stored.sizes.report > 0);
    await invoke(page, "nav/setSidebarSection", { section: "workflow" });
    assert.ok(Math.abs((await sizes(page)).sidebar.width - expanded.sidebar.width) < 2);
  });
});

test("Escape, pointer cancellation, window blur and resizing abort uncommitted drags", { timeout: 90_000 }, async () => {
  await usingWorkbench(async page => {
    await openWorkbench(page);
    await handle(page, "sidebar").press("ArrowRight");
    const before = await sizes(page);
    const saved = await page.evaluate(storageKey => localStorage.getItem(storageKey), key);
    for (const abort of ["escape", "cancel", "blur", "resize"]) {
      await beginDrag(page, "sidebar", 55);
      assert.ok((await sizes(page)).sidebar.width > before.sidebar.width + 40);
      if (abort === "escape") await page.keyboard.press("Escape");
      if (abort === "cancel") await handle(page, "sidebar").dispatchEvent("pointercancel", { pointerId: 1 });
      if (abort === "blur") await page.evaluate(() => window.dispatchEvent(new Event("blur")));
      if (abort === "resize") await page.setViewportSize({ width: 1440, height: 950 });
      await page.mouse.up();
      assert.equal(await page.locator('[data-workbench-shell="root"]').getAttribute("data-workbench-resizing"), null);
      const after = await assertFits(page);
      assert.ok(Math.abs(after.sidebar.width - before.sidebar.width) < 2, `${abort}: ${before.sidebar.width} -> ${after.sidebar.width}`);
      assert.equal(await page.evaluate(storageKey => localStorage.getItem(storageKey), key), saved, abort);
    }
  });
});

test("invalid saved layouts and denied storage leave the workbench usable", { timeout: 90_000 }, async () => {
  await usingWorkbench(async page => {
    await page.addInitScript(storageKey => localStorage.setItem(storageKey, '{"version":1,"sizes":{"sidebar":1e999,"report":-200}}'), key);
    await openWorkbench(page);
    const before = await assertFits(page);
    await page.evaluate(storageKey => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function (name, value) {
        if (name === storageKey) throw new DOMException("Storage denied", "QuotaExceededError");
        return original.call(this, name, value);
      };
    }, key);
    await handle(page, "sidebar").press("Shift+ArrowRight");
    assert.equal(await page.locator('[data-workbench-shell="root"]').getAttribute("data-workbench-layout-storage"), "memory");
    await invoke(page, "nav/setSidebarSection", { section: "store" });
    assert.ok(Math.abs((await assertFits(page)).sidebar.width - before.sidebar.width - 40) < 2);
    await reset(page).click();
    assert.ok(Math.abs((await sizes(page)).sidebar.width - before.sidebar.width) < 2);
  });
});
