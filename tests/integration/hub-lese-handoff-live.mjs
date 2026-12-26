// Opt-in: two deterministic planners, real Lese VMs, editor, isolated jobs
// and native report export. Never connect to an installed service or model.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";
import { ROOT, createDesktopShellRegressionEnvironment } from "./desktop-shell-regression.shared.mjs";
import { launchStudyBrowser, missionBrowser, mockModelCommands } from "./hub-research.shared.mjs";
import { withStudyServices } from "./hub-research-live.shared.mjs";
import { describeLeselang } from "./leselang-version.shared.mjs";
import { observeStudyProgress } from "./hub-leselang-authoring.shared.mjs";
import { studyCarrier } from "./hub-lese-carrier.shared.mjs";
import { fixtureCards } from "./hub-lese-fixture.shared.mjs";
import { inspectEditor, exportAndReopen } from "./hub-lese-trial.shared.mjs";

const option=process.argv[2];
assert.ok(process.argv.length===3 && ["--beam","--rack","--full","--field","--held"].includes(option));
const full=option==="--full";
const beam=option==="--beam",held=option==="--held",field=held||option==="--field";
const viaHome=process.env.KYUUBIKI_STUDY_FROM_HOME==="1";
if (viaHome) assert.ok(beam,"The home handoff probe uses the beam workflow");
const kind=field?"field":beam?"beam":"truss";
const root=process.env.KYUUBIKI_LESELANG_ROOT;
assert.ok(root,"Set KYUUBIKI_LESELANG_ROOT to the built, pinned Lese checkout");
const version=await describeLeselang(root);
const author="offline-fixture",partner="design-fixture";
const delegateAfter=beam?10:field?7:4;
const requiredSolver=field?[
  "solve_electrostatic_plane_triangle_2d","solve_heat_plane_triangle_2d","solve_thermal_plane_triangle_2d",
  "solve_electrostatic_plane_quad_2d","solve_heat_plane_quad_2d",
]:beam?"solve_beam_1d":"solve_truss_2d";
const solvers=field?(held?requiredSolver.slice(3):requiredSolver.slice(0,3)):Array(beam?2:full?48:24).fill(requiredSolver);
const total=solvers.length;
const out=path.join(ROOT,"outputs");
await mkdir(out,{recursive:true});
const folder=await mkdtemp(path.join(out,"hub-lese-"));
console.log(path.relative(ROOT,folder),option,version.projectVersion);
const save=(name,data)=>writeFile(path.join(folder,name+".json"),JSON.stringify(data,null,2)+"\n",
  {flag:"wx",mode:0o600});

async function exercise(browser,desktop,suite) {
  const {api,frontend,builds}=suite;
  const {page:hub,workbench,windows,context,open,configure,start,errors,confirmations}=await missionBrowser(browser,{
    frontend,width:1460,height:1010,
  });
  const installer=await browser.newPage({viewport:{width:1320,height:880}});
  const snap=(name,page=hub)=>page.screenshot({path:path.join(folder,name+".png")});
  const {calls,respond}=fixtureCards(api,{beam,beamForce:viaHome?-5:-3,field:field && (held?"held":"field"),delegateAfter,full});
  const {writes,checkpoints}=await inspectEditor({workbench,frontend,windows,errors,calls,solvers,separateModels:field});
  const observations=[];
  let carrier;
  async function observe(phase,jobs) {
    const {snapshot,revision}=await observeStudyProgress(hub);
    assert.equal(revision,version.revision);
    assert.equal(snapshot.phase,phase);
    assert.equal(snapshot.jobs,jobs);
    assert.equal(snapshot.round,calls.length);
    assert.deepEqual(snapshot.handoff,{lastPlanner:"partner",transfers:1,
      remainingCalls:(beam?13:field?11:12)-calls.length});
    observations.push(snapshot);
  }
  const endpoint="https://model.example/v1/chat/completions",revision="a1".repeat(16);
  const binding={saves:0,completions:0,reloaded:false};
  async function reply(body) {
    assert.ok(!body.includes("test-session-only") && !body.includes(revision));
    const content=await respond(body);
    if (calls.length===delegateAfter+1) {
      await observe("planning",beam||field?1:full?8:4);
      const handoff="Handed off to "+partner+" · FEM ✓ "+calls.at(-1).jobs;
      assert.ok((await hub.locator("#mission-status").innerText()).includes(handoff));
      await snap("handoff");
      if (beam && process.env.KYUUBIKI_UPDATE_DOC_SCREENSHOTS==="1")
        await hub.locator("#mission-room").screenshot({path:path.join(ROOT,"docs/assets/screenshots/hub-lese-handoff.png")});
    }
    return {choices:[{message:{role:"assistant",content},finish_reason:"stop"}]};
  }
  // The beam uses a single opaque device binding across a full Hub page
  // reload. A browser request instead of native completion is a failure.
  if (beam) await mockModelCommands(hub,async(command,payload)=>{
    try {
      assert.deepEqual(payload.binding,{protocol:"chat",endpoint});
      if (command==="model_credential") {
        const {action}=payload;
        if (action.action==="save") {
          assert.ok(!binding.saves && !binding.reloaded);
          assert.equal(action.expected,null);
          assert.equal(action.token,"test-session-only");
          binding.saves++;
        } else assert.deepEqual(action,{action:"status"});
        return {revision:binding.saves?revision:null};
      }
      assert.equal(command,"model_completion");
      assert.ok(binding.saves===1 && binding.reloaded);
      assert.equal(payload.revision,revision);
      binding.completions++;
      return {status:200,body:await reply(payload.body)};
    } catch(e) {
      errors.push(e.stack.slice(0,460));
      return {failure:"credential_changed"};
    }
  });
  await hub.route(endpoint,async route=>{
    const req=route.request(),headers={"access-control-allow-origin":"http://tauri.localhost",
      "access-control-allow-methods":"POST","access-control-allow-headers":"authorization, content-type"};
    try {
      assert.ok(!beam,"no browser fallback from the device binding");
      if (req.method()==="OPTIONS") return await route.fulfill({status:204,headers});
      assert.equal(req.method(),"POST");
      await route.fulfill({headers,json:await reply(req.postData())});
    } catch(e) {
      errors.push(e.stack.slice(0,460));
      await route.abort().catch(()=>{});
    }
  });
  try {
    await installer.goto(desktop.installerUrl,{waitUntil:"networkidle"});
    await hub.bringToFront();
    await open();
    await hub.locator("#mission-lese").click();
    if (beam||field) await hub.locator("#mission-lese-"+kind).click();
    await configure();
    await hub.locator("#assistant-model-name").fill(author);
    await hub.locator("#mission-partner").selectOption(":custom");
    await hub.locator("#mission-partner-name").fill(partner);
    if (beam) {
      await hub.locator("#model-credential-save").click();
      const active=hub.locator("#model-credential-note").filter({hasText:"Using the saved key"});
      await active.waitFor({state:"attached",timeout:4000});
      assert.equal(binding.saves,1);
      if (viaHome) {
        await open(async page=>{
          await page.locator("#home-study-settings").click();
          await page.locator("#home-study-route").selectOption("");
          await page.locator("#home-study-settings").click();
          await page.locator("#home-study-request").fill("设计一根悬臂梁，末端向下受力 5 N，在满足要求的前提下尽量轻。");
          await snap("request",page);
          await page.locator("#home-study-request").press("Control+Enter");
        });
        assert.equal(await hub.locator("#mission-request-check").isVisible(),false);
        assert.equal(await hub.locator("#mission-force").inputValue(),"-5");
      } else {
        await open();
        await hub.locator("#mission-lese").click();
        await hub.locator("#mission-lese-beam").click();
      }
      await active.waitFor({state:"attached",timeout:4000});
      assert.equal(await hub.locator("#assistant-api-key").inputValue(),"");
      assert.equal(await hub.locator("#assistant-model-name").inputValue(),author);
      assert.equal(await hub.locator("#mission-partner-name").inputValue(),partner);
      assert.ok((await hub.locator("#mission-provider").innerText()).includes(author+" ↔ "+partner));
      assert.equal(calls.length,0);
      assert.equal(windows.opened,0);
      binding.reloaded=true;
    }
    carrier=await studyCarrier({root,hub,windows,installer,suite,kind,inspect:()=>snap("installer",installer)});
    if (await hub.locator("#mission-connection").evaluate(el=>el.open)) await hub.locator("#mission-provider").click();
    await hub.locator("#mission-bind").check();
    if (full) await hub.locator("#mission-reverse").check();
    if (held) await hub.locator("#mission-fixed").check();
    if (beam && !viaHome) await hub.locator("#mission-force").selectOption("-3");
    await snap("approval");
    const started=Date.now();
    await start();
    await hub.locator('#mission-room:is([data-tone="done"],[data-tone="failed"],[data-tone="stopped"])')
      .waitFor({timeout:full?240000:150000});
    const ms=Date.now()-started;
    assert.deepEqual(errors.concat(carrier.errors),[]);
    assert.equal(await hub.locator("#mission-room").getAttribute("data-tone"),"done");
    assert.equal(await workbench.locator("#study-state").getAttribute("data-phase"),"done");
    assert.equal(confirmations.length,1);
    assert.equal(windows.opened,1);
    assert.deepEqual([...new Set(carrier.trace.map(row=>row.window))].sort(),["hub","installer","workbench"]);
    await observe("done",total);
    assert.equal(calls.length,beam?12:field?9:10);
    assert.equal(writes.length,total*2+2);
    assert.equal(windows.journal.pending.size,0);
    assert.equal(new Set(checkpoints.map(row=>row.requestId)).size,total);
    assert.deepEqual(windows.journal.completed,checkpoints);
    await snap("hub-summary");
    await snap("workbench",workbench);
    await hub.locator("#mission-report").click();
    await hub.waitForFunction(()=>window.__studySaves?.length===1);
    const [doc]=await hub.evaluate(()=>window.__studySaves);
    assert.equal(doc.kind,"page");
    assert.doesNotMatch(doc.content,/test-session-only|model\.example|@next-model/);
    if (beam) {
      assert.deepEqual(binding,{saves:1,completions:calls.length,reloaded:true});
      const storage=await hub.evaluate(()=>JSON.stringify([localStorage,sessionStorage]));
      assert.ok(!storage.includes("test-session-only") && !storage.includes(revision) && !doc.content.includes(revision));
      assert.equal(await hub.evaluate(()=>JSON.parse(localStorage.getItem("kyuubiki.hub.model-connections.v1"))[0].model),author);
    }
    const report=JSON.parse(doc.content);
    assert.deepEqual(report.modelCalls.map(c=>c.model),calls.map(c=>c.model));
    assert.deepEqual(report.modelCalls.filter(c=>c.requestedNext).map(c=>[c.round,c.requestedNext]),
      [[delegateAfter,partner]]);
    await save("report",report);
    await save("trial",{mode:"--fixture"+(option==="--rack"?"":option.slice(1))+"-bind",builds,version,
      browser:{engine:browser.browserType().name(),version:browser.version()},entry:viaHome?"home-request":"mission-form",
      ms,calls,writes,visits:carrier.trace,shell:"browser-fixture",author,partner,observations,
      ...(beam && {syntheticDevice:binding}),checkpointReceipts:checkpoints.map(row=>row.operation)});
    console.log({ms,calls:calls.length,visits:carrier.trace.length,writes:writes.length});
    await exportAndReopen(folder,api);
  } catch(e) {
    await snap("stopped").catch(()=>{});
    await snap("stopped-editor",workbench).catch(()=>{});
    console.error({calls:calls.length,writes:writes.slice(-3),visits:carrier?.trace.slice(-3),errors,transport:carrier?.errors,
      status:await hub.locator("#mission-status").textContent({timeout:1000}).catch(()=>"no status")});
    throw e;
  } finally {
    await carrier?.close();
    await context.close();
    await installer.close();
  }
}

const desktop=await createDesktopShellRegressionEnvironment();
try {
  const browser=await launchStudyBrowser();
  try { await withStudyServices(suite=>exercise(browser,desktop,suite),{requiredSolver}); }
  finally { await browser.close(); }
} finally { await desktop.cleanup(); }
