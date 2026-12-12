import assert from "node:assert/strict";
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
            assert.equal(await page.locator("#library-action-clear").isVisible(), task === "intake");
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
