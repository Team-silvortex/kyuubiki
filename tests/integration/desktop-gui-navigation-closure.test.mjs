import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  assertNoPageErrors,
  chromium,
  createDesktopShellRegressionEnvironment,
} from "./desktop-shell-regression.shared.mjs";
import {
  createWorkbenchRegressionEnvironment,
} from "./workbench-shell-regression.shared.mjs";
import { launchIntegrationBrowser } from "./playwright-browser.shared.mjs";

async function openHelp(t) {
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true, serviceWorkers: "block", viewport: { width: 320, height: 560 } });
  const shelf = "/apps/hub-gui/ui/docs/";
  const pages = new Set([
    ...["index.html", "current-line.html", "installation-integrity.html", "docs.css"].map(name => shelf + name),
    "/docs/book.html", "/docs/book-ch08-reading-paths.html", "/docs/tutorial-recovery.html",
  ]);
  // Only the checked-in markup and CSS. Never resolve or follow external references.
  await page.route("**/*", async route => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin !== "https://help.invalid" || !pages.has(pathname)) return route.abort();
    return route.fulfill({
      body: await readFile(new URL("../.." + pathname, import.meta.url)),
      contentType: pathname.endsWith(".css") ? "text/css" : "text/html; charset=utf-8",
    });
  });
  page.setDefaultTimeout(5_000);
  const visit = path => page.goto("https://help.invalid" + path);
  return { page, visit, shelf };
}

test("Hub help: narrow cards and long examples leave both page edges visible", async t => {
  const { page, visit, shelf } = await openHelp(t);
  await visit(shelf + "installation-integrity.html");
  const width = () => page.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(await width() <= 320, "nested card must fit without page-wide scrolling");
  const longLine = "Long example ".repeat(20);
  await page.locator(".docs-card").first().evaluate((el, text) => {
    const example = el.appendChild(document.createElement("pre"));
    example.textContent = text;
    example.id = "example";
  }, longLine);
  assert.ok(await width() <= 320);
  assert.equal(await page.locator("#example").evaluate(el => {
    el.scrollLeft = el.scrollWidth;
    return el.scrollLeft + el.clientWidth >= el.scrollWidth - 1 && getComputedStyle(el).overflowX !== "hidden";
  }), true, "a long example is still readable to the last word");
});

test("Hub help: body links stay legible on the dark shelf", async t => {
  const { page, visit, shelf } = await openHelp(t);
  await visit(shelf + "current-line.html");
  const colors = await page.locator(".docs-card :is(li, p) a:not(.docs-link)").evaluateAll(links =>
    links.map(link => getComputedStyle(link).color.match(/\d+/g).map(Number)));
  assert.ok(colors.length > 0);
  for (const [r, g, b] of colors) assert.ok(r + g + b > 460, "light link on a dark card, not browser default blue");
});

test("Hub help: narrow tables keep column names aligned with their data", async t => {
  const { page, visit } = await openHelp(t);
  await visit("/docs/tutorial-recovery.html");
  const table = page.locator("table.docs-table").first();
  const headings = table.getByRole("columnheader");
  assert.ok(await headings.count() > 1, "narrow view must retain the header row");
  const first = table.locator("tbody tr").first().locator("td");
  assert.equal(await headings.count(), await first.count());
  for (let i = 0; i < await first.count(); ++i) {
    const heading = await headings.nth(i).boundingBox();
    const cell = await first.nth(i).boundingBox();
    assert.ok(heading && cell && Math.abs(heading.x - cell.x) < 1 && heading.width > 60);
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

test("Hub help: role shortcuts open their named reading path, not an unrelated chapter", async t => {
  const { page, visit, shelf } = await openHelp(t);
  await visit(shelf + "index.html");
  const roles = page.locator(".docs-role-card[href*='book']");
  assert.equal(await roles.count(), 8);
  for (let i = 0; i < 8; ++i) {
    const link = roles.nth(i);
    const name = (await link.innerText()).trim();
    await link.focus();
    await link.press("Enter");
    await page.waitForURL(url => url.pathname.startsWith("/docs/"));
    const target = page.locator("li:target");
    assert.equal(await target.count(), 1, name);
    assert.equal(await target.locator("strong").innerText(), name);
    const box = await target.boundingBox();
    assert.ok(box && box.y >= 0 && box.y < 560, name);
    await page.goBack();
  }
});

async function assertVisibleSurface(page, selector, label) {
  const surface = await page.locator(selector).evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const interactiveCount = element.querySelectorAll(
      "button, input, select, textarea, iframe, [role=button]",
    ).length;
    const semanticCount = element.querySelectorAll(
      "h1, h2, h3, p, pre, strong, code",
    ).length;
    return {
      display: getComputedStyle(element).display,
      height: rect.height,
      interactiveCount,
      semanticCount,
      textLength: element.textContent.trim().length,
      width: rect.width,
    };
  });

  assert.notEqual(surface.display, "none", `${label} must not be display:none`);
  assert.ok(surface.width > 0 && surface.height > 0, `${label} must occupy visible space`);
  assert.ok(
    surface.interactiveCount > 0 || surface.semanticCount > 0,
    `${label} must contain semantic or interactive content`,
  );
  assert.ok(
    surface.interactiveCount > 0 || surface.textLength > 20,
    `${label} must not be an empty navigation shell`,
  );
}

async function verifyHubNavigation(page) {
  const targets = await page.locator(".hub-nav__item[data-target]").evaluateAll((items) =>
    items.map((item) => item.dataset.target),
  );
  assert.ok(targets.length >= 5, "Hub should expose its primary navigation");

  for (const target of targets) {
    await page.locator(`.hub-nav__item[data-target="${target}"]`).click();
    await page.waitForFunction(
      (currentTarget) =>
        document.querySelector(`.hub-nav__item[data-target="${currentTarget}"]`)
          ?.classList.contains("hub-nav__item--active"),
      target,
    );
    await assertVisibleSurface(page, "#hub-main", `Hub ${target}`);
    assert.ok(
      (await page.locator("#section-title").textContent())?.trim(),
      `Hub ${target} should publish a section title`,
    );
    const projects = target === "projects";
    const tabs = page.locator(projects ? "[data-projects-page]" : `[data-panel-page-group="${target}"]`);
    for (const button of await tabs.all()) {
      await button.click();
      const tab = await button.getAttribute(projects ? "data-projects-page" : "data-panel-page");
      const pane = page.locator(`#${target}-panel`).locator(projects ? "[data-projects-pane]:visible" : "[data-panel-pane]:visible");
      assert.equal(await pane.count(), 1);
      assert.equal(await pane.getAttribute(projects ? "data-projects-pane" : "data-panel-pane"), tab);
      assert.equal(await page.locator("#home-mainline-entry").isVisible(), projects && tab === "start");
      assert.equal(await page.locator("#hero-start-local").isVisible(), target === "runtimes" && tab === "local");
      assert.equal(await page.locator("#hero-validate-env").isVisible(), target === "runtimes" && tab === "local");
    }
  }

  await page.locator(`.hub-nav__item[data-target="${targets[0]}"]`).click();
  for (const destination of ["library", "bundles", "guides"]) {
    await page.locator(".hub-nav__item[data-target=tools]").click();
    await page.locator("#hub-assistant-fab").click();
    await page.locator(`#assistant-local-action-${destination}`).press("Enter");
    await page.locator(`[data-projects-pane="${destination}"]`).waitFor({ state: "visible", timeout: 3000 });
    await page.locator("#hub-assistant-panel").waitFor({ state: "hidden" });
    assert.equal(await page.locator(":focus").getAttribute("data-projects-page"), destination);
    assert.equal(await page.locator(".hub-nav__item[aria-current=page]").getAttribute("data-target"), "projects");
    assert.equal(await page.locator(`#projects-tab-${destination}`).getAttribute("aria-pressed"), "true");
  }
  await page.locator("#projects-tab-start").click();
}

async function verifyInstallerNavigation(page) {
  const tabs = await page.locator(".sidebar-tab[data-tab]").evaluateAll((items) =>
    items.map((item) => item.dataset.tab),
  );
  assert.ok(tabs.length >= 8, "Installer should expose its primary navigation");

  for (const tab of tabs) {
    await page.locator(`.sidebar-tab[data-tab="${tab}"]`).click();
    const panel = `[data-panel="${tab}"]`;
    await page.waitForFunction(
      (selector) => document.querySelector(selector)?.classList.contains("panel-visible"),
      panel,
    );
    await assertVisibleSurface(page, panel, `Installer ${tab}`);
  }

  await page.locator(`.sidebar-tab[data-tab="${tabs[0]}"]`).click();
}

async function verifyWorkbenchNavigation(page) {
  const pages = await page.locator("[data-shell-page]").evaluateAll((items) =>
    items.map((item) => item.dataset.shellPage),
  );
  assert.deepEqual(pages.sort(), ["control", "workbench"]);

  for (const shellPage of pages) {
    if (shellPage === "control" && await page.locator('[data-shell-target="control"]:visible').count()) {
      await page.locator('[data-shell-target="control"]:visible').click();
    } else {
      await page.locator(`[data-shell-page="${shellPage}"]`).click();
    }
    const pane = `[data-shell-pane="${shellPage}"]`;
    await page.waitForFunction(
      (selector) => !document.querySelector(selector)?.classList.contains("hidden"),
      pane,
    );
    await assertVisibleSurface(page, pane, `Workbench ${shellPage}`);
  }

  await page.locator('[data-shell-target="control"]:visible').click();
}

async function verifyGuiHost(page, surface, tabSelector, pageAttribute) {
  const version = "kyuubiki.gui-automation/v1";
  const request = (op, rest = {}) => page.evaluate(async input =>
    JSON.parse(await window.__kyuubikiGui.request(JSON.stringify(input))),
    { version, surface, op, ...rest });
  const catalog = (await request("describe")).result;
  assert.equal(catalog.surface, surface);
  const before = (await request("state")).result;
  const tabs = await page.locator(tabSelector).evaluateAll(
    (nodes, key) => nodes.map(node => node.getAttribute(key)), pageAttribute);
  assert.deepEqual(before.pages.slice().sort(), tabs.slice().sort());
  for (const tab of [...tabs, before.page]) {
    const reply = await request("invoke", { action: "nav/open", payload: { page: tab } });
    assert.deepEqual(reply, { ok: true, result: { page: tab } });
    const visible = surface === "hub" ? `#${tab}-panel` : surface === "installer"
      ? `[data-panel="${tab}"]` : `[data-shell-pane="${tab}"]`;
    await page.locator(visible).waitFor({ state: "visible" });
    if (surface === "hub") {
      const projects = tab === "projects";
      const sub = projects ? "data-projects-page" : "data-panel-page";
      const buttons = projects ? "[data-projects-page]" : `[data-panel-page-group="${tab}"]`;
      const available = await page.locator(buttons).evaluateAll((rows, key) => rows.map(row => row.getAttribute(key)), sub);
      const state = (await request("state")).result;
      assert.ok(available.length > 0);
      assert.deepEqual(state.tabs.slice().sort(), available.slice().sort());
      for (const target of [...available, state.tab]) {
        assert.deepEqual(await request("invoke", { action: "nav/openTab", payload: { page: tab, tab: target } }),
          { ok: true, result: { page: tab, tab: target } });
        const pane = projects ? `[data-projects-pane="${target}"]` : `[data-panel-pane-group="${tab}"][data-panel-pane="${target}"]`;
        await page.locator(pane).waitFor({ state: "visible" });
        if (projects && target === "library") {
          const menu = page.locator("#library-tasks");
          const state = () => request("state").then(reply => reply.result);
          const choose = task => request("invoke", { action: "nav/chooseTask", payload: { task } });
          assert.deepEqual((await state()).tasks, ["browse", "intake", "workflows"]);
          await menu.locator('[aria-controls="library-task-browse"]').press("Enter");
          await page.locator("#workload-library-search").fill("beam");
          for (const task of ["workflows", "intake", "browse"]) {
            await menu.locator(`[aria-controls="library-task-${task}"]`).press("Enter");
            assert.equal((await state()).task, task);
            assert.equal(await page.locator('[id^="library-task-"]:visible').count(), 1);
            assert.equal(await page.locator(`#library-task-${task}`).isVisible(), true);
            const more = page.locator('[data-action-menu="library"] > summary');
            assert.equal(await more.isVisible(), task === "intake");
            assert.equal(await page.locator("#library-action-clear").isVisible(), false);
            if (task === "intake") {
              await more.press("Enter");
              await page.locator("#library-action-clear").waitFor({ state: "visible" });
              await page.keyboard.press("Escape");
              await page.locator("#library-action-clear").waitFor({ state: "hidden" });
            }
          }
          assert.equal(await page.locator("#workload-library-search").inputValue(), "beam");
          assert.equal((await choose("absent")).ok, false);
          assert.equal((await state()).task, "browse");
          for (const task of ["intake", "workflows", "browse"]) {
            assert.deepEqual((await choose(task)).result, { page: "projects", tab: "library", task });
            assert.equal(await menu.locator("[aria-pressed=true]").getAttribute("aria-controls"), `library-task-${task}`);
            assert.equal(await page.locator(`#library-task-${task}`).isVisible(), true);
          }
        } else {
          assert.equal((await request("invoke", { action: "nav/chooseTask", payload: { task: "intake" } })).ok, false);
        }
      }
    }
  }
  for (const id of ["repair-installation", "constructor"]) {
    assert.equal((await request("invoke", { action: id })).ok, false);
  }
  assert.equal((await request("invoke", { action: "nav/open", payload: { page: "absent" } })).ok, false);
  assert.equal((await request("state", { surface: "other" })).ok, false);
  assert.deepEqual((await request("state")).result, before);
  if (surface === "workbench-shell") return;
  await request("invoke", { action: "nav/open", payload: { page: surface === "hub" ? "tools" : "output" } });
  const panel = page.locator("[data-gui-command-panel]");
  await panel.locator("summary").click();
  await panel.locator("button").click();
  await page.waitForFunction(() => document.querySelector("[data-gui-command-panel] pre")?.textContent.includes('"actions"'));
  assert.deepEqual(JSON.parse(await panel.locator("pre").textContent()).result, catalog);
  for (const { id } of catalog.actions.filter(action => action.risk === "read-only")) {
    assert.equal((await request("invoke", { action: id })).ok, true, id);
    if (surface === "installer") {
      assert.equal(await page.evaluate(() => window.__kyuubikiInstallerActionStatus), "completed");
    }
  }
  if (surface === "hub") {
    await page.evaluate(() => { window.__mockHubStatusUnavailable = true; });
    assert.equal((await request("invoke", { action: "runtime/refreshStatus" })).ok, false);
  }
}

test("toolbar action menus stay in context across keyboard, mouse and scripted navigation", { timeout: 45_000 }, async t => {
  const desktop = await createDesktopShellRegressionEnvironment();
  t.after(() => desktop.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(5000);
  await page.goto(desktop.hubUrl, { waitUntil: "networkidle" });
  await page.locator("#desktop-settings-open").click();
  await page.locator("#shell-language-select").selectOption("zh");
  await page.locator("#desktop-settings").getByText("所有应用", { exact: true }).waitFor();
  await page.locator("#desktop-settings > button").click();
  await page.locator("#projects-tab-library").click();
  await page.locator("#library-intro-label").click();
  const trigger = page.locator('[data-action-menu="library"] > summary');
  const menu = page.locator('[data-action-menu="library"] > [role=menu]');
  const primary = page.locator("#library-action-register");
  const focused = () => page.evaluate(() => document.activeElement.id);
  const calls = () => page.evaluate(() => window.__mockInvocations.map(entry => entry.command)
    .filter(command => !command.startsWith("get_global_") && !command.startsWith("claim_")));
  const before = await calls();
  assert.equal(await trigger.getAttribute("aria-label"), "更多操作");
  await primary.press("Shift+F10");
  await menu.waitFor();
  assert.equal(await focused(), "library-action-export");
  await page.keyboard.press("ArrowUp");
  assert.equal(await focused(), "library-action-clear");
  const repeatBlocked = await page.evaluate(() => !document.activeElement.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", repeat: true, cancelable: true, bubbles: true })));
  assert.equal(repeatBlocked, true);
  assert.ok(await menu.isVisible());
  await page.keyboard.press("ArrowDown");
  assert.equal(await focused(), "library-action-export");
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  assert.ok(await primary.evaluate(node => node === document.activeElement));
  await primary.click({ button: "right" });
  await menu.waitFor();
  const start = await primary.boundingBox();
  const bounds = await menu.boundingBox();
  assert.ok(Math.abs(bounds.x - start.x - start.width / 2) <= 2);
  await page.keyboard.press("Escape");
  await trigger.click();
  await menu.waitFor();
  if (process.env.KYUUBIKI_MENU_SCREENSHOT) {
    const clip = await menu.evaluate(node => {
      const row = node.parentElement.parentElement.getBoundingClientRect();
      const box = node.getBoundingClientRect();
      const left = Math.max(0, Math.min(box.x, row.x) - 10);
      const top = Math.max(0, Math.min(box.y, row.y) - 10);
      return { x: left, y: top, width: Math.max(box.right, node.parentElement.getBoundingClientRect().right) - left + 10,
        height: Math.max(row.bottom, box.bottom) - top + 10 };
    });
    await page.screenshot({ path: process.env.KYUUBIKI_MENU_SCREENSHOT, clip });
  }
  await page.locator("#library-action-import").evaluate(el => { el.disabled = true; });
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowDown");
  assert.equal(await focused(), "library-action-clear");
  await page.keyboard.press("Home");
  assert.equal(await focused(), "library-action-export");
  await page.keyboard.press("Control+Shift+p");
  await page.locator("#command-palette").waitFor();
  await menu.waitFor({ state: "hidden" });
  await page.keyboard.press("Escape");
  assert.ok(await trigger.evaluate(node => node === document.activeElement));
  await trigger.click();
  await menu.waitFor();
  await page.evaluate(() => window.__kyuubikiGui.invoke("nav/chooseTask", { task: "browse" }));
  await menu.waitFor({ state: "hidden" });
  await page.locator("#library-intro-label").click();
  assert.equal(await trigger.evaluate(el => el.parentNode.open), false);
  assert.deepEqual(await calls(), before);

  await page.setViewportSize({ width: 360, height: 430 });
  await page.locator("#projects-tab-bundles").click();
  await page.locator("#bundle-history-details > summary").click();
  await page.locator('[data-action-menu="history"] > summary').click();
  const history = page.locator('[data-action-menu="history"] > [role=menu]');
  await history.waitFor();
  assert.ok(await history.evaluate(el => {
    const box = el.getBoundingClientRect();
    return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight &&
      el.scrollWidth <= el.clientWidth + 1;
  }));
  const download = page.waitForEvent("download");
  await page.locator("#bundles-history-export").click();
  assert.equal((await download).suggestedFilename(), "kyuubiki-hub-recent-actions-all.json");
  await history.waitFor({ state: "hidden" });
  await assertNoPageErrors(page);

  // A WebView without the top layer must still expose the original guarded buttons.
  const legacy = await browser.newPage({ viewport: { width: 360, height: 640 } });
  legacy.setDefaultTimeout(5000);
  await legacy.addInitScript(() => { Object.defineProperty(HTMLElement.prototype, "showPopover", { value: undefined }); });
  await legacy.goto(desktop.installerUrl, { waitUntil: "networkidle" });
  await legacy.locator('.sidebar-tab[data-tab="setup"]').click();
  const inline = legacy.locator('[data-action-menu="environment"][data-inline-menu]');
  await inline.locator("summary").click();
  const prepare = inline.locator('[data-action="prepare-layout"]');
  await prepare.waitFor();
  assert.ok(await inline.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await prepare.click();
  await legacy.waitForFunction(() => window.__kyuubikiInstallerLastCompletedAction === "prepare-layout");
  await prepare.waitFor({ state: "hidden" });
  assert.equal(await legacy.evaluate(() => window.__mockInvocations.filter(entry =>
    entry.command === "guarded_mutation_action" && entry.payload?.payload?.action === "prepare_layout").length), 1);
  await assertNoPageErrors(legacy);
});

test("Installer menu survives a queued scroll but closes if its anchor moves", { timeout: 30_000 }, async t => {
  const desktop = await createDesktopShellRegressionEnvironment();
  t.after(() => desktop.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
  page.setDefaultTimeout(5000);
  await page.goto(desktop.installerUrl, { waitUntil: "networkidle" });
  await page.locator('[data-tab="setup"]').click();
  const trigger = page.locator('[data-action-menu="environment"] > summary');
  const init = page.locator('[data-action="init-env"]');
  const panel = page.locator('[data-panel="setup"]');
  // Moving the trigger into view changes geometry synchronously, but the browser
  // delivers the scroll event in a later frame. Open before that event arrives.
  for (const input of ["keyboard", "click"]) {
    const moved = await trigger.evaluate(async (summary, method) => {
      const setup = summary.closest("[data-panel]");
      const before = setup.scrollTop;
      summary.scrollIntoView({ block: "center" });
      if (method === "keyboard") {
        summary.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
      } else {
        summary.click();
      }
      await new Promise(requestAnimationFrame);
      return setup.scrollTop !== before;
    }, input);
    assert.ok(moved, "the setup panel must scroll to reach the environment menu");
    await init.waitFor();
    await panel.evaluate(el => { el.scrollTop = 0; });
    await init.waitFor({ state: "hidden" });
    assert.equal(await trigger.evaluate(el => el.parentElement.open), false);
  }
  assert.equal(await page.evaluate(() => window.__mockInvocations.some(call =>
    call.command === "guarded_mutation_action")), false);
  await assertNoPageErrors(page);
});

test("desktop primary navigation forms a reversible non-empty loop", async () => {
  const desktop = await createDesktopShellRegressionEnvironment();
  const workbench = await createWorkbenchRegressionEnvironment();
  let browser;

  try {
    browser = await launchIntegrationBrowser(chromium);
    for (const [name, url, verify] of [
      ["Hub", desktop.hubUrl, verifyHubNavigation],
      ["Installer", desktop.installerUrl, verifyInstallerNavigation],
      ["Workbench", workbench.workbenchUrl, verifyWorkbenchNavigation],
    ]) {
      const page = await browser.newPage();
      try {
        if (name === "Hub") await page.addInitScript(() => {
          localStorage.setItem("kyuubiki.hub.workloads.v1", JSON.stringify([
            { label: "Beam", projectId: "beam", bundlePath: "beam.kyuubiki" },
          ]));
        });
        await page.goto(url, { waitUntil: "networkidle", timeout: 60_000 });
        await verify(page);
        if (name === "Hub") await verifyGuiHost(page, "hub", ".hub-nav__item[data-target]", "data-target");
        if (name === "Installer") await verifyGuiHost(page, "installer", ".sidebar-tab[data-tab]", "data-tab");
        if (name === "Workbench") await verifyGuiHost(page, "workbench-shell", "[data-shell-page]", "data-shell-page");
        await assertNoPageErrors(page);
      } finally {
        await page.close();
      }
      assert.ok(name);
    }
  } finally {
    await browser?.close();
    await Promise.all([desktop.cleanup(), workbench.cleanup()]);
  }
}, { timeout: 180_000 });
