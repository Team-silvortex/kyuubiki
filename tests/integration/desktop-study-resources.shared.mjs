import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { checkLog } from "./desktop-study-sequence-log.shared.mjs";

const json = path => JSON.parse(readFileSync(path,"utf8"));

function fixtures(input) {
  const {instruments} = input.costs;
  const best = {instrument:instruments[0],stations:[100,250].map(span_mm => ({span_mm,probe_pct:40})),
    training_n:[2.4],holdout_n:3,mounts:4,loads:8,readings:16,cost:132,costs_by_rounds:[132,184,236],
    margin_gpa:0.3495890527};
  const second = {...best,training_n:[0.75,2.4],loads:12,readings:24,cost:148,costs_by_rounds:[148,216,284]};
  function make(limit,floor,outcome) {
    const plans = floor===5 ? [] : [best,second];
    const affordable = limit===180 ? plans.length : 0;
    return {input:{...input,costs:{...input.costs,limit},min_margin_gpa:floor},
      outcome,plans,qualified:plans.length,affordable,unverified:0,examined:180,
      instruments:instruments.map((instrument,i)=>({instrument,affordable:i?0:affordable,qualified:i?0:plans.length}))};
  }
  return {resources:make(180,0.2,"affordable"),over:make(131,0.2,"over_budget"),none:make(180,5,"no_match")};
}

// Optional live pass: compare the user's UI request and the CLI answer to
// the Tauri command captured on the same two freshly archived specimens.
function liveCheck(dir,request,expected,extra=[]) {
  const {archives} = json(join(dir,"joint-design.json"));
  const sweep = json(join(dir,"infill.json")).directory;
  const folder = mkdtempSync(join(tmpdir(),"study-costs-"));
  const path = join(folder,"rates.json");
  writeFileSync(path,JSON.stringify(request.costs));
  try {
    const b = request.setup;
    const result = JSON.parse(execFileSync("sdks/rust/target/debug/examples/cantilever_lab_pilot",
      ["--joint-calibration",sweep,"1","10","1","B","1",join(dir,archives[0]),"--setup",
        String(b.probe_mm),String(b.span_mm),String(b.remount_pct),"--resource-pair",
        join(dir,archives[1]),String(request.min_margin_gpa),path,...extra],{encoding:"utf8",timeout:30000}));
    assert.deepEqual(result,expected);
    return result;
  } finally {
    unlinkSync(path);
    rmdirSync(folder);
  }
}

export async function checkResources(page,dialog,view,dir,narrow,pair) {
  const costs = json(new URL("../../sdks/rust/examples/cantilever_lab/resource-costs.json",import.meta.url));
  const input = {specimens:pair.specimens,setup:{probe_mm:0.05,span_mm:0.1,remount_pct:1},min_margin_gpa:0.2,costs};
  const reports = dir ? json(join(dir,"resources.json")) : fixtures(input);
  const calls = [];
  const handler = narrow ? "checkSmallBudget" : "checkWideBudget";
  await page.exposeFunction(handler,request => {
    const expected = [reports.resources,reports.over,reports.none][calls.length];
    calls.push(request);
    assert.deepEqual(request,expected.input);
    if (process.env.KYUUBIKI_RESOURCE_LIVE==="1") {
      assert.ok(dir);
      return liveCheck(dir,request,expected);
    }
    return expected;
  });
  await page.evaluate(handler => {
    const core = window.__TAURI__.core, original = core.invoke;
    core.invoke = async (cmd,args) => cmd==="plan_study_resources" ? window[handler](args.input) : original(cmd,args);
  },handler);
  const r = id => view.locator("#resource-"+id);
  await view.locator("#precision-resources").click();
  await r("rounds").fill("0");
  await r("run").click();
  assert.equal(calls.length,0);
  await r("rounds").fill("1");
  await r("sensor-1").fill("0.1");
  await r("run").click();
  assert.match(await view.innerText(),/#1 ≠ #2/);
  assert.equal(calls.length,0);
  await r("sensor-1").fill("0.2");
  const form = narrow ? process.env.KYUUBIKI_RESOURCE_FORM_NARROW : process.env.KYUUBIKI_RESOURCE_FORM;
  if (form) await dialog.screenshot({path:form});
  await checkSequence(page,dialog,view,dir,narrow,input,r);
  await r("run").click();
  await r("choice").waitFor({timeout:12000});
  assert.deepEqual(calls[0],input);
  assert.match(await r("review").innerText(),/预算内.*最低费用 132 \/ 180/s);
  assert.match(await r("choice").innerText(),/4 \/ 8 \/ 16.*2.4 → 3 N.*x = 40 mm.*x = 100 mm.*132 \/ 184 \/ 236/s);
  assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth+1 &&
    d.querySelector("#resource-next").getBoundingClientRect().bottom<=d.querySelector("footer").getBoundingClientRect().top));
  const image = narrow ? process.env.KYUUBIKI_RESOURCE_NARROW : process.env.KYUUBIKI_RESOURCE_IMAGE;
  if (image) await dialog.screenshot({path:image});
  await r("next").click();
  assert.match(await r("choice").innerText(),/148.*0.75 \+ 2.4 → 3 N/s);
  await r("edit").click();
  await r("limit").fill("131");
  await r("run").click();
  assert.match(await r("review").innerText(),/超预算.*132 \/ 131.*\+1/s);
  await r("edit").click();
  await r("limit").fill("180");
  await r("floor").fill("5");
  await r("run").click();
  assert.match(await r("review").innerText(),/没有满足/);
  assert.equal(await r("choice").count(),0);
  assert.equal(calls.length,3);
  await r("back").click();
  assert.match(await view.locator("#precision-choice").innerText(),/0.3496/);
}

function sequenceFixture(input) {
  const blank = {checked_spans:0,modulus_gpa:null,margin_gpa:null,finding:null,passed:false};
  const a = {target_nm:3701000,span_mm:250,probe_pct:40,level:1,load_n:0.75,cost:89};
  const first = {instrument:input.costs.instruments[0],limit:180,min_margin_gpa:0.2,state:"next",
    spent:0,remaining:180,shortfall:0,next:a,history:[],evidence:[blank,blank]};
  const s = input.specimens[0].spans[2];
  const reading = {force_n:s.loads_n[0],tip_um:s.tips_um[0],probe_um:s.probe_um[0]};
  const value = {...blank,modulus_gpa:[190.65,208.15],margin_gpa:0,finding:"fixture_required"};
  return {steps:[first,{...first,spent:89,remaining:91,next:{...a,cost:4,level:2,load_n:2.4},
    history:[{action:a,reading,spent:89,evidence:value}],evidence:[value,blank]}],
    blocked:{...first,state:"budget_stop",limit:131,remaining:131,shortfall:1,next:null}};
}

async function checkSequence(page,dialog,view,dir,narrow,input,r) {
  const data = dir ? json(join(dir,"sequence.json")) : sequenceFixture(input);
  const handler = narrow ? "sequenceNarrow" : "sequenceWide";
  const seen = [];
  await page.exposeFunction(handler,({input:request,sensorNm,steps}) => {
    assert.deepEqual(request,{...input,costs:{...input.costs,limit:request.costs.limit}});
    assert.equal(sensorNm,100);
    seen.push(steps);
    const expected = request.costs.limit===131 ? data.blocked : data.steps[steps];
    if (process.env.KYUUBIKI_RESOURCE_LIVE==="1") {
      return liveCheck(dir,request,expected,["--sequence",String(sensorNm),String(steps)]);
    }
    return expected;
  });
  await page.evaluate(handler => {
    const core = window.__TAURI__.core, previous = core.invoke;
    core.invoke = async (cmd,args) => cmd==="plan_study_sequence" ? window[handler](args) : previous(cmd,args);
  },handler);
  const s = id => view.locator("#sequence-"+id);
  await r("rounds").fill("2");
  await r("sequence").click();
  assert.equal(await s("quotes").count(),0);
  await r("rounds").fill("1");
  await r("sequence").click();
  await s("pick-100").click();
  const decision = s("decision");
  assert.match(await decision.innerText(),/3.701 mm.*250 mm.*0.75 N.*180 − 89 = 91/s);
  for (let i=1;i<data.steps.length;i++) {
    await s("next").click();
    await s("status").getByText("#"+i+" ·",{exact:false}).waitFor({timeout:4000});
    const status = await s("status").innerText();
    const report = data.steps[i];
    assert.ok(status.includes(report.spent+" / "+report.remaining));
    if (i===1) {
      await s("history").click();
      assert.equal(await s("ledger").locator("div").count(),1);
      await s("return").click();
      assert.match(await decision.innerText(),/2.4 N/);
    }
    if (i===4) assert.match(await decision.innerText(),/复核.*3.701 mm.*100 mm.*3 N/s);
    if (i===9) {
      assert.match(await decision.innerText(),/拟合.*3.728 mm.*100 mm.*E₀ = 200 GPa.*0 < 0.2 GPa.*2.4 N/s);
      assert.ok(await dialog.evaluate(d => d.scrollWidth<=d.clientWidth+1 &&
        d.querySelector("#sequence-next").getBoundingClientRect().bottom<=d.querySelector("footer").getBoundingClientRect().top));
      const path = narrow ? process.env.KYUUBIKI_SEQUENCE_NARROW : process.env.KYUUBIKI_SEQUENCE_IMAGE;
      if (path) await dialog.screenshot({path});
    }
  }
  if (dir) {
    assert.match(await decision.innerText(),/满足约束.*第三档相符.*0.34959/s);
    assert.equal(await s("next").count(),0);
  }
  assert.deepEqual(seen,data.steps.map((_,i)=>i));
  await s("back").click();
  await r("sequence").click();
  await s("pick-100").click();
  await checkLog(page,data.steps,input,narrow);
  await r("limit").fill("131");
  await r("sequence").click();
  await s("pick-100").click();
  assert.match(await decision.innerText(),/超预算.*\+1/s);
  assert.equal(await s("next").count(),0);
  await s("back").click();
  await r("limit").fill("180");
}
