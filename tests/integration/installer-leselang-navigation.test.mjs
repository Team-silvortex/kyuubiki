import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { assertNoPageErrors, chromium, createDesktopShellRegressionEnvironment,
  shellCommandsSince, traceShellPolling } from "./desktop-shell-regression.shared.mjs";
import { launchIntegrationBrowser } from "./playwright-browser.shared.mjs";
import { routeLeselangBridge, runShellLese } from "./leselang-browser-bridge.shared.mjs";
import { verifyProcessControls } from "./leselang-processes.shared.mjs";
import { describeLeselang, leseWorker } from "./leselang-version.shared.mjs";
import { verifyInstallerReadouts } from "./leselang-installer-readouts.shared.mjs";
import { openInspection, inspectServices, checkedInspection } from "../../apps/installer-gui/ui/lese-inspection.js";

const root = process.env.KYUUBIKI_LESELANG_ROOT;
test("Installer: field transfer needs the exact multi-solver ticket, not a single method or partial set",()=>{
  const ticket="inspect-field-"+"1".repeat(32);
  const solvers=["electrostatic_plane_triangle","heat_plane_triangle","thermal_plane_triangle",
    "electrostatic_plane_quad","heat_plane_quad"].map(op=>"solve_"+op+"_2d");
  const proof={ticket,solvers,count:2};
  assert.deepEqual(checkedInspection(ticket,proof),{solvers,count:2});
  for(const wrong of [solvers.slice(0,-1),solvers.concat(solvers[0]),solvers.map(()=>solvers[0]),solvers[0],null]) {
    assert.throws(()=>checkedInspection(ticket,{...proof,solvers:wrong}),/inspection:changed/);
  }
  assert.throws(()=>checkedInspection(ticket,{...proof,solver:"solve_beam_1d"}),/inspection:changed/);
});

test("Installer does not confuse a pool count with a solver-specific inspection receipt", () => {
  for (const [kind,solver] of [["beam","solve_beam_1d"],["truss","solve_truss_2d"],["stand","solve_truss_3d"]]) {
    const ticket="inspect-"+kind+"-"+"a".repeat(32);
    const proof={ticket,solver,count:2};
    assert.deepEqual(checkedInspection(ticket,{...proof,unused:"private"}),{solver,count:2});
    for (const wrong of [undefined, 2, {...proof,ticket:ticket+"1"}, {...proof,count:0}, {...proof,count:9},
      {...proof,count:1.5}, {...proof,solver:kind==="truss" ? "solve_truss_3d":"solve_truss_2d"}]) {
      assert.throws(()=>checkedInspection(ticket,wrong),/inspection:changed/);
    }
  }
});

// The real pinned VM and production registry run here. Only the native
// transport and solver lookup are substitutes; no Mac or real pool required.
test("Installer VM: a page alone, stale ticket or takeover cannot confirm a solver",{
  skip:root ? false : "set KYUUBIKI_LESELANG_ROOT to a built Leselang checkout", timeout:30_000,
},async t=>{
  const dist = path.resolve(root,"packages/javascript/dist");
  const { createNodeAgentTransport } = await import(pathToFileURL(path.join(dist,"node/index.js")));
  const previous={window:globalThis.window,document:globalThis.document};
  t.after(()=>{
    for (const [k,v] of Object.entries(previous)) {
      if (v===undefined) delete globalThis[k]; else globalThis[k]=v;
    }
  });
  globalThis.window={__TAURI__:{core:{Channel:class {}}}};
  for (const scenario of ["ok","before","old","back","interrupted","wrong-read"]) {
    let page="overview",revision=0,calls=0;
    const navigation={page:()=>page,revision:()=>revision,navigate(p){page=p;revision++;}};
    globalThis.document={querySelector:()=>page==="services"};
    const control=new AbortController();
    const id=randomUUID(),inspection="inspect-beam-"+"a".repeat(32);
    const visit={id,inspection,expires:Date.now()+10000};
    const sessions=new Set(), clicks=[];
    const carrier=createNodeAgentTransport({executable:leseWorker(root),catalog:raw=>raw});
    async function invoke(cmd,data) {
      if (cmd==="inspect_claimed_study") {
        assert.deepEqual(data,{id});
        assert.equal(page,"services");
        calls++;
        if (scenario==="back") { navigation.navigate("overview"); navigation.navigate("services"); }
        if (scenario==="interrupted") control.abort();
        return {ticket:scenario==="old" ? "inspect-beam-"+"b".repeat(32):inspection,solver:"solve_beam_1d",count:2};
      }
      if (cmd==="lese_reply") return carrier.reply(data.reply);
      assert.equal(cmd,"lese_execute");
      const {scope,source,effects}=data;
      assert.equal(scope.epoch,id);
      assert.ok(!sessions.has(scope.session));
      sessions.add(scope.session);
      const raw=await carrier.execute({scope,source,arguments:{},onRequest(req){
        if (req.operation==="gui.click") clicks.push(req.arguments.target.name);
        void effects.onmessage(req);
      }},control.signal);
      if (sessions.size===3 && scenario==="wrong-read")
        return JSON.stringify({result:{type:"string",value:"ready"}});
      return raw;
    }
    try {
      if (scenario==="before") navigation.navigate("overview");
      const task=inspectServices(invoke,navigation,visit,control.signal,()=>true,0);
      if (scenario==="ok") assert.deepEqual(await task,{solver:"solve_beam_1d",count:2});
      else await assert.rejects(task,scenario==="old" ? /inspection:changed/ :
        scenario==="wrong-read" ? /lese:readback/ : /inspection:expired/);
      assert.equal(calls,scenario==="before" ? 0:1);
      assert.equal(sessions.size,scenario==="before" ? 0:["ok","wrong-read"].includes(scenario) ? 3:2);
      assert.deepEqual(clicks,scenario==="before"?[]:["open_services","inspect_solvers"]);
    } finally { await carrier.close({window:"installer",epoch:id}); }
  }
});

test("Installer: Leselang confirms the visible Services page but never controls services", {
  skip: root ? false : "set KYUUBIKI_LESELANG_ROOT to a built Leselang checkout",
  timeout: 60_000,
}, async t => {
  t.diagnostic("Leselang: " + JSON.stringify(await describeLeselang(root)));
  const dist = path.resolve(root, "packages/javascript/dist");
  const { createNodeAgentTransport } = await import(pathToFileURL(path.join(dist, "node/index.js")));
  const program = await readFile(new URL("../../apps/installer-gui/examples/leselang/open-services.lese", import.meta.url), "utf8");
  const desktop = await createDesktopShellRegressionEnvironment();
  t.after(() => desktop.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage();
  await traceShellPolling(page);
  const { sdk } = await routeLeselangBridge(page, desktop.installerUrl, dist);
  await page.goto(desktop.installerUrl, { waitUntil: "networkidle" });
  const endpoint = { window: "installer", epoch: randomUUID() };
  const carrier = createNodeAgentTransport({
    executable: leseWorker(root), catalog: raw => raw,
  });
  t.after(() => carrier.close(endpoint));
  const run = afterClick => runShellLese({ page, carrier, endpoint, sdk, program, afterClick });
  async function visible(name) {
    await page.locator('[data-panel="' + name + '"]').waitFor({ state: "visible" });
    assert.equal(await page.locator(".sidebar-tab[aria-current=page]").getAttribute("data-tab"), name);
    assert.deepEqual(await page.locator(".panel[data-panel]:visible").evaluateAll(els => els.map(el => el.dataset.panel)), [name]);
  }
  await visible("overview");
  const count = await page.evaluate(() => window.__mockInvocations.length);
  const opened = await run();
  assert.deepEqual(opened.report.result, { type: "boolean", value: true });
  assert.deepEqual(opened.trace.filter(r => r.op === "gui.click"), [{ op: "gui.click", target: "open_services", value: true }]);
  assert.equal(opened.trace.at(-1).value.value, "services");
  await visible("services");
  const repeated = await run();
  assert.equal(repeated.report.result.value, false);
  assert.ok(!repeated.trace.some(r => r.op === "gui.click"));
  const home = () => page.locator('.sidebar-tab[data-tab="overview"]').click();
  await home();
  const interrupted = await run(async () => { await visible("services"); await home(); });
  assert.deepEqual(interrupted.report.result, { type: "boolean", value: false });
  assert.equal(interrupted.trace.at(-1).value.value, "overview");
  await visible("overview");
  const stale=await run(async()=>{
    await home();
    await page.locator(".sidebar-tab[data-tab=services]").click();
  });
  assert.deepEqual(stale.report.result,{type:"boolean",value:false});
  assert.equal(stale.trace.at(-1).value.value,"expired");
  await visible("services");
  await home();
  // The shipped inspection uses a separate script from the tutorial.
  // Nested GUI effects are rejected before any click in Lese 0.5.1.
  const inspection = await runShellLese({page,carrier,endpoint,sdk,program:openInspection});
  assert.deepEqual(inspection.report.result,{type:"string",value:"services"});
  assert.deepEqual(inspection.trace.filter(r=>r.op==="gui.click").map(r=>r.target),["open_services"]);
  await visible("services");
  const commands = await shellCommandsSince(page, count);
  assert.deepEqual(commands, [], "navigating must not invoke native commands");
  await t.test("A separate visit refreshes only local process status", () =>
    verifyProcessControls({ page, carrier, endpoint, sdk }));
  await t.test("Installer check counts expire on takeover, reject incomplete reports and never repair", () =>
    verifyInstallerReadouts({ page, carrier, endpoint, sdk }));
  await assertNoPageErrors(page);
});
