import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { controlProgram } from "./workbench-leselang-projection-author.shared.mjs";
import { compareHeadless, runStudyController } from "./workbench-headless-control.shared.mjs";

const actions = ["prepare_headless", "verify_result", "show_result"];

async function atom({vm,read}, session, choice, interrupt) {
  const visit = await session.evaluateHandle(s => s.open());
  const controls = await visit.evaluateHandle(v => v.controls);
  try {
    assert.deepEqual(await visit.evaluate(v => Object.keys(v.card().options)), [choice]);
    const proposal = await vm(controls, controlProgram(choice), false);
    assert.equal(proposal.receipt.phase, "prepared");
    const commit = () => visit.evaluate((v,text) => v.confirm(text), proposal.text);
    if (interrupt) return await interrupt(commit);
    const confirmed = await commit();
    await assert.rejects(session.evaluate(s => s.open()), /study:readback_required/);
    const observed = await read(await session.evaluateHandle(s => s.observe()));
    assert.equal(observed.text, confirmed);
    assert.equal(observed.receipt.choice, choice);
    assert.equal(observed.receipt.phase, "confirmed");
    assert.doesNotMatch(observed.text, /youngs_modulus|load_z|elements|project_id|worker_id|job_id|http:/);
    return observed;
  } finally {
    await controls.dispose();
    await visit.dispose();
  }
}

// Hold a real GET until the editor has been taken back. Never replace the response.
async function takeover(page, id, commit) {
  let interrupted = 0;
  const route = "**/api/v1/results/" + id;
  const hold = async request => {
    assert.equal(request.request().method(), "GET");
    await page.keyboard.press("Shift");
    interrupted++;
    await request.continue();
  };
  await page.route(route, hold);
  try {
    await assert.rejects(commit(), /study:context_changed/);
    assert.equal(interrupted, 1);
  } finally {
    await page.unroute(route, hold);
  }
}

async function roundTrip(ctx, controller, request, interrupt = false) {
  const {page, api, out, observeAgents} = ctx;
  const state = () => page.evaluate(() => window.__kyuubikiGui.state());
  const before = await state();
  const kind = before.studyKind;
  assert.equal(before.hasResult, false);
  const session = await page.evaluateHandle(grant => window.__kyuubikiStudyLeseVisit(grant), {kind, actions});
  const reads = [], mutations = [];
  function trace(r) {
    const route = new URL(r.url()).pathname;
    if (!route.startsWith("/api/")) return;
    if (!["GET","HEAD","OPTIONS"].includes(r.method())) mutations.push(route);
    if (/^\/api\/v1\/(jobs|results)\/[^/]+$/.test(route)) reads.push(route);
  }
  page.on("request", trace);
  try {
    const {text} = await atom(ctx, session, actions[0]);
    const model = await session.evaluate((s,t) => s.takeStudy(t), text);
    assert.deepEqual(model, request);
    await assert.rejects(session.evaluate((s,t) => s.takeStudy(t), text), /study:receipt/);
    const run = await runStudyController(api,controller,model);
    const counts = await observeAgents();
    const {job_id:id, record} = run;
    const offer = (submittedId, value) => session.evaluate((s,[i,r]) => s.offerResult(i,r), [submittedId,value]);
    await assert.rejects(offer(id+"x", record), /study:wrong_receipt/);
    await offer(id, record);
    assert.deepEqual(reads, []);
    const preview = await atom(ctx, session, actions[1]);
    const result = record.result;
    assert.equal(preview.receipt.displayed, false);
    assert.equal(preview.receipt.maxDisplacementM, result.max_displacement);
    assert.equal(preview.receipt.maxStressPa, result.max_stress);
    assert.equal((await state()).hasResult, false);
    const displayed = await atom(ctx, session, actions[2], interrupt ? commit => takeover(page,id,commit) : null);
    const after = await state();
    assert.equal(after.hasResult, !interrupt);
    assert.equal(after.jobStatus, interrupt ? null : "completed");
    for (const key of ["studyKind","selectionModelToken","selectedTruss3dNodeIndices","selectedNode",
      "selectedElement","selectedProjectId","selectedModelId","selectedVersionId"]) {
      assert.deepEqual(after[key],before[key],key);
    }
    if (!interrupt) {
      assert.equal(displayed.receipt.displayed, true);
      assert.equal(displayed.receipt.maxDisplacementM, result.max_displacement);
      assert.equal(displayed.receipt.maxStressPa, result.max_stress);
      const inspector = page.locator('[data-workbench-inspector-tab="result"][data-workbench-inspector-result-page="details"]');
      const displacement = kind === "truss_3d" ? "max_displacement" : "tip_displacement";
      for (const [field,unit] of [[displacement,"m"],["max_stress","Pa"]]) {
        const metric = inspector.locator('[data-workbench-metric="'+field+'"]');
        await metric.waitFor({state:"visible", timeout:5000});
        assert.ok((await metric.locator("span").innerText()).endsWith("("+unit+")"));
        assert.equal(await metric.locator("strong").innerText(),result[field].toExponential(3));
      }
      await assert.rejects(session.evaluate(s => s.open()), /study:not_ready/);
    } else {
      await assert.rejects(session.evaluate(s => s.observe()), /study:context_changed/);
    }
    const pair = ["/api/v1/jobs/"+id, "/api/v1/results/"+id];
    assert.deepEqual(reads, [...pair,...pair]);
    assert.deepEqual(mutations, []);
    assert.deepEqual(await observeAgents(),counts);
    const shot = kind + (interrupt ? "-taken-back" : "-returned") + ".png";
    await page.screenshot({path:path.join(out, shot)});
    ctx.returns.push({kind,controller,id,reads,mutations,displayed:after.hasResult,interrupt,
      selected:after.selectedTruss3dNodeIndices,shot,maxDisplacementM:result.max_displacement,maxStressPa:result.max_stress});
    console.log("headless return",kind,controller,interrupt ? "interrupted" : "displayed",id);
    return run;
  } finally {
    page.off("request",trace);
    await session.evaluate(s => s.close());
    await session.dispose();
  }
}

export async function checkStudyExchange(ctx) {
  const {page, api, out, observeAgents} = ctx;
  ctx.returns = [];
  try {
    const comparison = await compareHeadless({...ctx,
      exchange:(controller,request) => roundTrip(ctx, controller, request, controller === "callback")});
    await page.reload({waitUntil:"networkidle"});
    await page.waitForFunction(() => window.__kyuubikiStudyLeseVisit && window.__kyuubikiGui?.state().projectCatalogLoaded);
    const before = await observeAgents();
    const axial = await roundTrip(ctx,"callback",{solve_kind:"axial_bar_1d",
      payload:{length:1.2,area:0.01,elements:6,tip_force:1800,youngs_modulus:210e9}});
    const result = axial.record.result;
    const expected = 1800 * 1.2 / (0.01 * 210e9);
    assert.ok(Math.abs(result.tip_displacement - expected) < 1e-12 * expected);
    assert.ok(Math.abs(result.max_stress - 180000) < 1e-6);
    const end = await observeAgents();
    assert.deepEqual(end.map((a,i) => a.starts-before[i].starts).sort(),[0,1]);
    const get = async key => {
      const res = await fetch(api+"/api/v1/"+key,{redirect:"error",signal:AbortSignal.timeout(5000)});
      assert.equal(res.status,200);
      return (await res.json())[key];
    };
    assert.deepEqual(await get("projects"),[]);
    const ids = [...comparison.comparisons.map(r=>r.jobId).filter(Boolean),axial.job_id];
    assert.deepEqual((await get("jobs")).map(j=>j.job_id).sort(),ids.sort());
    return {...comparison,returns:ctx.returns,axial:{expected,actual:result.tip_displacement}};
  } finally {
    await writeFile(path.join(out,"study-exchange.json"),JSON.stringify(ctx.returns,null,2)+"\n",{mode:0o600,flag:"wx"});
  }
}
