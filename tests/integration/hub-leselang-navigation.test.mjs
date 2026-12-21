import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { assertNoPageErrors, chromium, createDesktopShellRegressionEnvironment } from "./desktop-shell-regression.shared.mjs";
import { launchIntegrationBrowser } from "./playwright-browser.shared.mjs";
import { verifyLeselangProjectLookup } from "./hub-leselang-lookup.shared.mjs";
import { checkStudyAuthoring } from "./hub-leselang-authoring.shared.mjs";
import { routeLeselangBridge, runShellLese } from "./leselang-browser-bridge.shared.mjs";
import { describeLeselang, leseWorker } from "./leselang-version.shared.mjs";

const root = process.env.KYUUBIKI_LESELANG_ROOT;
if (process.env.KYUUBIKI_LESELANG_STUDY_SOURCE !== undefined && !root) {
  throw Error("Set KYUUBIKI_LESELANG_ROOT to test a candidate study program");
}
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
  const makeCarrier = () => createNodeAgentTransport({
    executable: leseWorker(root),
    catalog: raw => raw,
  });
  const carrier = makeCarrier();
  t.after(() => carrier.close(endpoint));
  function run(afterClick, profile = "tools", projectId) {
    const program = { tools: source, library: librarySource, lookup: lookupSource }[profile];
    return runShellLese({ page, carrier, endpoint, sdk, program, profile, projectId, afterClick });
  }
  await assertVisiblePage("projects", "tools");
  await t.test("Study source: prewritten and authored programs use the same bounded Hub controls",
    async ctx => checkStudyAuthoring(ctx, { browser, carrier: makeCarrier(), dist, hubUrl: desktop.hubUrl }));
  const assertLibrary = async () => {
    await assertVisiblePage("projects", "tools");
    await page.locator("[data-projects-pane=library]").waitFor({ state: "visible" });
    await page.locator("#library-intro-title").waitFor({ state: "visible" });
    await page.locator("[data-projects-pane=start]").waitFor({ state: "hidden" });
    assert.equal(await page.locator("[data-projects-page][aria-pressed=true]").getAttribute("data-projects-page"), "library");
  };
  await t.test("Lese can prepare a blank study and read progress but cannot run or replace a connection", async () => {
    const profile = "study";
    const open = await readFile(new URL("open-study.lese", sample), "utf8");
    const observe = await readFile(new URL("observe-study.lese", sample), "utf8");
    const study = (program, modelProfile) =>
      runShellLese({ page, carrier, endpoint, sdk, program, profile, modelProfile });
    const progress = async () => JSON.parse((await study(observe)).report.result.value);
    const idle = { visible: false, phase: "idle", round: 0, jobs: 0, feasible: null };
    assert.deepEqual(await progress(), idle);
    const model = { protocol: "ollama", baseUrl: "http://127.0.0.1:11434", model: "test:small" };
    for (const invalid of [{ ...model, apiKey: "not-allowed" }, { ...model, approve: true },
      { ...model, baseUrl: "http://model.example" }, { ...model, baseUrl: "https://test.invalid?key=test" }]) {
      await assert.rejects(study(open, invalid), /Invalid non-secret model profile/);
    }
    const result = await study(open, model);
    assert.deepEqual(result.report.result, { type: "boolean", value: true });
    assert.ok(!JSON.stringify(result.trace).includes(model.model));
    assert.equal(await page.locator("#mission-room[open]").count(), 1);
    assert.equal(await page.locator("#assistant-model-name").inputValue(), model.model);
    assert.equal(await page.locator("#assistant-base-url").inputValue(), model.baseUrl);
    assert.deepEqual(await progress(), { ...idle, visible: true, phase: "review" });
    assert.equal(await page.locator("#mission-stage iframe").count(), 0);
    assert.equal((await study(open)).report.result.value, false);
    await page.locator("#mission-hide").click();
    assert.deepEqual(await progress(), idle);
    assert.equal((await study(open, { ...model, model: "other" })).report.result.value, false);
    assert.equal(await page.locator("#assistant-model-name").inputValue(), model.model);
    const exposed = await page.evaluate(async () => Object.keys((await import("./app.js")).createHubLeselangSessionControls("study")));
    assert.deepEqual(exposed.sort(), ["open_study", "study_progress", "study_view"]);
  });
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
