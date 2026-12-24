import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { assertNoPageErrors, chromium, createDesktopShellRegressionEnvironment,
  shellCommandsSince, traceShellPolling } from "./desktop-shell-regression.shared.mjs";
import { launchIntegrationBrowser } from "./playwright-browser.shared.mjs";
import { verifyLeselangProjectLookup } from "./hub-leselang-lookup.shared.mjs";
import { checkStudyAuthoring } from "./hub-leselang-authoring.shared.mjs";
import { routeLeselangBridge, runShellLese } from "./leselang-browser-bridge.shared.mjs";
import { verifyProcessControls } from "./leselang-processes.shared.mjs";
import { attach } from "./hub-lese-carrier.shared.mjs";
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
  const homeSource = await readFile(new URL("open-home.lese", sample), "utf8");
  const choose = await readFile(new URL("choose-library-task.lese", sample), "utf8");
  const lookupSource = await readFile(new URL("lookup-library-project.lese", sample), "utf8");
  const desktop = await createDesktopShellRegressionEnvironment();
  t.after(() => desktop.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage();
  await traceShellPolling(page);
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
    const program = { tools:source, library:librarySource, home:homeSource, lookup:lookupSource, browse:choose, workflows:choose }[profile];
    return runShellLese({ page, carrier, endpoint, sdk, program, profile, projectId, afterClick });
  }
  await assertVisiblePage("projects", "tools");
  await t.test("each public model action owns one Lese control and a fresh read-only receipt (dispatch isolated)",async ctx=>{
    const host=await browser.newPage();
    ctx.after(()=>host.close());
    await host.goto(desktop.hubUrl,{waitUntil:"networkidle"});
    const trace=[];
    const close=await attach(host,root,["hub"],[],null,trace);
    try {
      const result=await host.evaluate(async()=>{
        const {runApprovedStep}=await import("./hub-lese-route.js");
        const {HUB_ASSISTANT_ACTIONS:catalog,hubActionBinding}=await import("./hub-app-config.js");
        const {invoke}=window.__TAURI__.core, signal=new AbortController().signal;
        const controls=[],sessions=new Set(),epochs=new Set();
        async function record(command,data) {
          if (command==="lese_execute") {
            const {source,scope}=data;
            sessions.add(scope.session);
            epochs.add(scope.epoch);
            if (source.includes("gui.click")) controls.push(source.match(/gui\.find\(name: "([a-z_]+)"\)/)[1]);
            else if (source.includes("gui.set_text")) throw Error("Receipt may not mutate");
          }
          return invoke(command,data);
        }
        const completed=[];
        for (const {id:action} of catalog) {
          const step=await runApprovedStep({action,invoke:record,current:()=>true,signal,
            dispatch(commit){
              commit();
              return {action,status:"completed"};
            }});
          if (step.status==="completed") completed.push(hubActionBinding(step.action).control);
        }
        let sent=0,approved=true;
        const revoked=await runApprovedStep({action:catalog[0].id,invoke:record,signal,current:()=>approved,
          dispatch(commit){
            approved=false; // operator takes over while the separate confirmation is open
            commit();
            sent++;
          }}).catch(e=>e.message);
        return {controls,completed,revoked,sent,sessions:sessions.size,epochs:epochs.size,count:catalog.length};
      });
      assert.equal(result.epochs,1);
      assert.equal(result.sessions,2*result.count+1);
      assert.equal(result.sessions,trace.length);
      assert.ok(trace.every(v=>v.effects>0 && !v.error));
      assert.equal(new Set(result.completed).size,result.count);
      assert.deepEqual(result.controls,[...result.completed,result.completed[0]]);
      assert.equal(result.revoked,"lese:not-started");
      assert.equal(result.sent,0);
      ctx.diagnostic(result.count+" registered controls, "+result.sessions+" separate visits");
    } finally { await close(); }
  });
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
    const preset = { provider: "ollama", model: model.model };
    for (const invalid of [{ ...preset, baseUrl: model.baseUrl }, { ...preset, provider: "unknown" },
      { ...preset, protocol: "chat" }, { ...preset, apiKey: "never" }, { ...preset, approve: true }])
      await assert.rejects(study(open, invalid), /Invalid non-secret model profile/);
    const result = await study(open, preset);
    assert.equal(await page.locator("#assistant-provider").inputValue(), preset.provider);
    assert.equal(await page.locator("#assistant-model-picker").inputValue(), model.model);
    assert.equal(await page.locator("#assistant-api-key").inputValue(), "");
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
  await t.test("a library task is a scoped destination, not an import, refresh or launch",async()=>{
    const selected=async name=>{
      await page.locator("#library-task-"+name).waitFor({state:"visible",timeout:3000});
      assert.equal(await page.locator("#library-tasks [aria-pressed=true]").getAttribute("aria-controls"),"library-task-"+name);
    };
    const actions=async()=>page.evaluate(()=>window.__mockInvocations
      .filter(c=>/catalog|workload|import|launch|install/.test(c.command)).map(c=>c.command));
    await selected("browse");
    const before=await actions();
    const opened=await run(undefined,"workflows");
    assert.deepEqual(opened.report.result,{type:"string",value:"workflows"});
    const clicks=trace=>trace.filter(row=>row.op==="gui.click").map(row=>row.target);
    assert.deepEqual(clicks(opened.trace),["open_task"]);
    assert.equal(opened.trace.filter(row=>row.op==="gui.observe" && row.target==="library_task").at(-1).value.value,"workflows");
    await selected("workflows");
    const repeated=await run(undefined,"workflows");
    assert.equal(repeated.report.result.value,"workflows");
    assert.deepEqual(clicks(repeated.trace),[]);
    assert.equal((await run(undefined,"browse")).report.result.value,"browse");
    await selected("browse");
    const stale=await run(async()=>{
      await selected("workflows");
      await page.locator("#library-managed-workloads-label").click();
      await page.locator("#workflow-catalog-label").click();
    },"workflows");
    assert.equal(stale.report.result.value,"expired");
    await selected("workflows");
    await page.locator("#library-intro-label").click();
    const unavailable=await run(undefined,"browse");
    assert.equal(unavailable.report.result.value,"unavailable");
    assert.deepEqual(clicks(unavailable.trace),[]);
    await selected("intake");
    const blocked=await run(undefined,"home");
    assert.equal(blocked.report.result.value,"unavailable");
    assert.deepEqual(clicks(blocked.trace),[]);
    await selected("intake");
    await page.locator("#library-managed-workloads-label").click();
    assert.deepEqual(await actions(),before);
  });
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
  await t.test("navigation does not outlive an operator taking over the same page",async()=>{
    const beforeClick=async()=>{
      await page.evaluate(async()=>{
        await window.__kyuubikiGui.invoke("nav/open",{page:"tools"});
        await window.__kyuubikiGui.invoke("nav/open",{page:"projects"});
      });
    };
    await assert.rejects(runShellLese({page,carrier,endpoint,sdk,program:librarySource,profile:"library",beforeClick}),
      /stale_revision|stale revision|control is disabled/);
    await assertVisiblePage("projects","tools");
    await page.locator("[data-projects-pane=start]").waitFor({state:"visible"});
    const expired=await run(async()=>{
      await back();
      await page.locator(".hub-nav__item[data-target=tools]").click();
    });
    assert.deepEqual(expired.report.result,{type:"boolean",value:false});
    assert.equal(reads(expired.trace).at(-1),"expired");
    await assertVisiblePage("tools","projects");
    await back();
  });
  await t.test("Separate runtime page and process grants cannot stand in for solver readiness", () =>
    verifyProcessControls({ page, carrier, endpoint, sdk }));
  await t.test("a fresh return grant connects runtime and library without extra commands",async()=>{
    async function returnHome() {
      const index=await page.evaluate(()=>window.__mockInvocations.length);
      const home=await run(undefined,"home");
      assert.deepEqual(home.trace[0].value.slice().sort(),["current_location","open_home"]);
      assert.deepEqual(home.trace.filter(e=>e.op==="gui.click").map(e=>e.target),["open_home"]);
      assert.equal(home.report.result.value,"projects/start");
      await assertVisiblePage("projects","runtimes");
      assert.equal(await page.locator("[data-projects-pane=start]").isVisible(),true);
      assert.deepEqual(await shellCommandsSince(page,index),[]);
    }
    await returnHome();
    assert.equal((await run(undefined,"library")).report.result.value,true);
    await assertLibrary();
    await returnHome();
    assert.equal((await run(undefined,"home")).report.result.value,"unavailable");
  });
  await t.test("a direct preference read cannot hide behind the background poll",async()=>{
    const start=await page.evaluate(async()=>{
      const start=window.__mockInvocations.length;
      await window.__TAURI__.core.invoke("get_global_language_preference",{});
      return start;
    });
    await page.waitForFunction(i=>window.__mockInvocations.slice(i).some(c=>window.__mockPreferencePolls.has(c)),
      start,{timeout:6000});
    assert.deepEqual(await shellCommandsSince(page,start),["get_global_language_preference"]);
  });
  await assertNoPageErrors(page);
});
