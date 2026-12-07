import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { assertNoPageErrors, chromium, createDesktopShellRegressionEnvironment } from "./desktop-shell-regression.shared.mjs";
import { launchIntegrationBrowser } from "./playwright-browser.shared.mjs";
import { verifyLeselangProjectLookup } from "./hub-leselang-lookup.shared.mjs";
import { routeLeselangBridge } from "./leselang-browser-bridge.shared.mjs";
import { describeLeselang } from "./leselang-version.shared.mjs";

const root = process.env.KYUUBIKI_LESELANG_ROOT;
const sample = new URL("../../apps/hub-gui/examples/leselang/open-tools.lese", import.meta.url);

test("Leselang VM navigates the real Hub and reads the visible destination", {
  skip: root ? false : "set KYUUBIKI_LESELANG_ROOT to a built Leselang checkout",
  timeout: 60_000,
}, async t => {
  t.diagnostic("Leselang: "+JSON.stringify(await describeLeselang(root)));
  const dist = path.resolve(root, "packages/javascript/dist");
  const { createNodeAgentTransport } = await import(pathToFileURL(path.join(dist, "node/index.js")));
  const source = await readFile(sample, "utf8");
  const librarySource = await readFile(new URL("open-project-library.lese", sample), "utf8");
  const lookupSource = await readFile(new URL("lookup-library-project.lese", sample), "utf8");
  const desktop = await createDesktopShellRegressionEnvironment();
  t.after(() => desktop.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage();
  // Serve just the real SDK Bridge implementation, only on this test page.
  const {sdk}=await routeLeselangBridge(page,desktop.hubUrl,dist);
  await page.goto(desktop.hubUrl, { waitUntil: "networkidle" });
  async function assertVisiblePage(current, other) {
    await page.locator(`#${current}-panel`).waitFor({ state: "visible" });
    await page.locator(`#${other}-panel`).waitFor({ state: "hidden" });
    assert.equal(await page.locator(".hub-nav__item[aria-current=page]").getAttribute("data-target"), current);
  }
  const endpoint = { window: "hub", epoch: randomUUID() };
  const carrier = createNodeAgentTransport({
    executable: path.resolve(root, "target/lean/examples/agent_worker"),
    catalog: raw => raw,
  });
  t.after(() => carrier.close(endpoint));
  async function run(afterClick, profile = "tools", projectId) {
    const scope = { ...endpoint, session: randomUUID() };
    const bridge = await page.evaluateHandle(async ({ sdk, scope, profile, projectId }) => {
      const { Bridge } = await import(sdk);
      const { createHubLeselangSessionControls, createHubLeselangProjectLookup } = await import("./app.js");
      const live = new Bridge(scope);
      const controls = profile === "lookup" ? createHubLeselangProjectLookup(projectId) : createHubLeselangSessionControls(profile);
      for (const [name, control] of Object.entries(controls)) live.register(name, control);
      return live;
    }, { sdk, scope, profile, projectId });
    const trace = [];
    const controller = new AbortController();
    let transportError;
    try {
      const program = { tools: source, library: librarySource, lookup: lookupSource }[profile];
      const raw = await carrier.execute({ scope, source: program, arguments: {}, onRequest(req) {
        void bridge.evaluate((live, req) => live.handle(req), req).then(async reply => {
          trace.push({ op: req.operation, target: req.arguments.target?.name, value: reply.value });
          if (req.operation === "gui.click" && reply.status === "ok") await afterClick?.();
          return carrier.reply(reply);
        }).catch(error => { transportError = error; controller.abort(); });
      } }, controller.signal);
      return { report: JSON.parse(raw), trace };
    } catch (error) {
      throw transportError ?? error;
    } finally {
      await bridge.evaluate(live => live.close());
      await bridge.dispose();
    }
  }
  await assertVisiblePage("projects", "tools");
  const assertLibrary = async () => {
    await assertVisiblePage("projects", "tools");
    await page.locator("[data-projects-pane=library]").waitFor({ state: "visible" });
    await page.locator("#library-intro-title").waitFor({ state: "visible" });
    await page.locator("[data-projects-pane=start]").waitFor({ state: "hidden" });
    assert.equal(await page.locator("[data-projects-page][aria-pressed=true]").getAttribute("data-projects-page"), "library");
  };
  const library = await run(undefined, "library");
  assert.deepEqual(library.report.result, { type: "boolean", value: true });
  const libraryClicks = library.trace.filter(row => row.op === "gui.click");
  assert.deepEqual(libraryClicks, [{ op: "gui.click", target: "open_library", value: true }]);
  const locations = rows => rows.filter(row => row.op === "gui.observe" && row.target === "current_location").map(row => row.value.value);
  const libraryClick = library.trace.indexOf(libraryClicks[0]);
  assert.ok(locations(library.trace.slice(0, libraryClick)).includes("projects/start"));
  assert.ok(locations(library.trace.slice(libraryClick + 1)).includes("projects/library"));
  await assertLibrary();
  const pilot = process.env.KYUUBIKI_PILOT_PROJECT_JSON;
  await t.test(pilot ? "sealed six-case pilot lookup during sync, failure and retry" : "fixture project lookup during sync, failure and retry",
    () => verifyLeselangProjectLookup(page, id => run(undefined, "lookup", id), pilot));
  await t.test("a Leselang departure supersedes a pending handoff even after the user returns", async () => {
    const list = page.locator("#workload-library-list");
    const open = list.getByRole("button", { name: /open existing project in Workbench/i }).and(page.locator(":enabled"));
    assert.equal(await open.count(), 1, "only the inspected project has an attached local bundle");
    const launches = () => page.evaluate(() => window.__mockInvocations.filter(call => call.command === "launch_workbench_gui").length);
    const before = await launches();
    await page.evaluate(() => {
      const core = window.__TAURI__.core;
      const original = core.invoke;
      core.invoke = async (command, args) => {
        if (command === "project_bundle_inspect") {
          core.invoke = original;
          await new Promise(resolve => { window.releasePilotInspection = resolve; });
        }
        return original(command, args);
      };
    });
    await open.click();
    await page.waitForFunction(() => typeof window.releasePilotInspection === "function");
    try {
      const away = await run(undefined, "tools");
      assert.deepEqual(away.report.result, { type: "boolean", value: true });
      await assertVisiblePage("tools", "projects");
      await page.locator(".hub-nav__item[data-target=projects]").click();
      await assertLibrary();
    } finally {
      await page.evaluate(() => { window.releasePilotInspection(); delete window.releasePilotInspection; });
    }
    await list.getByRole("status").filter({ hasText: /selection changed/i }).waitFor();
    assert.equal(await launches(), before);
  });
  const alreadyInLibrary = await run(undefined, "library");
  assert.deepEqual(alreadyInLibrary.report.result, { type: "boolean", value: false });
  assert.equal(alreadyInLibrary.trace.some(row => row.op === "gui.click"), false);
  await page.locator("#projects-tab-start").click();
  const changedTab = await run(async () => {
    await assertLibrary();
    await page.locator("#projects-tab-bundles").click();
  }, "library");
  assert.deepEqual(changedTab.report.result, { type: "boolean", value: false });
  assert.deepEqual(changedTab.trace.filter(row => row.op === "gui.click"), libraryClicks);
  assert.equal(locations(changedTab.trace).at(-1), "projects/bundles");
  await page.locator("[data-projects-pane=bundles]").waitFor({ state: "visible" });
  await page.locator("#projects-tab-start").click();
  const first = await run();
  assert.deepEqual(first.report.result, { type: "boolean", value: true });
  const clicks = first.trace.filter(row => row.op === "gui.click");
  assert.deepEqual(clicks, [{ op: "gui.click", target: "open_tools", value: true }]);
  const reads = rows => rows.filter(row => row.op === "gui.observe" && row.target === "current_page")
    .map(row => row.value.value);
  const split = first.trace.indexOf(clicks[0]);
  assert.ok(reads(first.trace.slice(0, split)).includes("projects"));
  assert.ok(reads(first.trace.slice(split + 1)).includes("tools"));
  await assertVisiblePage("tools", "projects");
  const second = await run();
  assert.deepEqual(second.report.result, { type: "boolean", value: false });
  assert.equal(second.trace.some(row => row.op === "gui.click"), false);
  await assertVisiblePage("tools", "projects");
  const back = () => page.locator(".hub-nav__item[data-target=projects]").click();
  await back();
  const interrupted = await run(async () => {
    await assertVisiblePage("tools", "projects");
    await back();
  });
  assert.deepEqual(interrupted.report.result, { type: "boolean", value: false });
  assert.deepEqual(interrupted.trace.filter(row => row.op === "gui.click"), clicks);
  assert.equal(reads(interrupted.trace).at(-1), "projects");
  await assertVisiblePage("projects", "tools");
  await assertNoPageErrors(page);
});
