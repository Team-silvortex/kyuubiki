import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { jointCopy, jointKeys } from "../../apps/workbench-gui/ui/first-research-joint-copy.js";
import { planCopy, planKeys } from "../../apps/workbench-gui/ui/first-research-plan-copy.js";
import { repeatCopy } from "../../apps/workbench-gui/ui/first-research-repeat-copy.js";
import { studyCopy } from "../../apps/workbench-gui/ui/first-research-copy.js";

function fixtures(dir) {
  if (dir) return JSON.parse(readFileSync(dir + "/joint.json", "utf8")).slice(6);
  const reports = ["3701","3728"].map((target,i) => {
    const path = new URL("../../sdks/rust/examples/cantilever_lab/synthetic-joint-" + target + ".json",import.meta.url);
    const {input} = JSON.parse(readFileSync(path,"utf8"));
    for (const s of input.spans) {
      s.probe_pct = 50;
      s.probe_um = s.mid_um;
      delete s.mid_um;
    }
    const range = x => [x-3,x+3];
    return {input,nominal_gpa:200,reference_mm:250,finding:"fixture_required",
      fit:{modulus_gpa:i ? [195.4914702,212.1071698] : [189.962,205.158],translation_um_per_n:[1.85,5.75],rotation_tip_um_per_n:[0,20.46]},
      checks:input.spans.map(s => ({span_mm:s.span_mm,probe_um:range(s.probe_um[2]),tip_um:range(s.tips_um[2]),consistent:true}))};
  });
  const bad = structuredClone(reports[0]);
  bad.finding = "holdout_mismatch";
  bad.input.spans[0].probe_um[2] += 8;
  bad.checks[0].consistent = false;
  const precise = reports.map((report,i) => {
    const r = structuredClone(report);
    r.input.observation.sensor_nm = 100;
    r.finding = "both_required";
    r.fit.modulus_gpa = i ? [200.888,203.131] : [194.786,196.878];
    return r;
  });
  return [...reports,bad,...precise];
}

export async function checkJoint(page,dialog,view,dir,narrow) {
  for (const language of Object.keys(repeatCopy)) {
    const copy = studyCopy(language);
    assert.equal(jointCopy[language].length,jointKeys.length);
    assert.deepEqual(jointKeys.map(k => copy[k]),jointCopy[language]);
    assert.equal(planCopy[language].length,planKeys.length);
    assert.deepEqual(planKeys.map(k => copy[k]),planCopy[language]);
  }
  const reports = fixtures(dir);
  const plan = dir ? JSON.parse(readFileSync(dir + "/joint-design.json","utf8")).plan : {
    input:{observation:reports[0].input.observation,force_error_n:0.0001},examined:20580,admissible:16800,
    baseline:{error_um_per_n:17.526},recommended:{spans_mm:[100,225,250],probe_pct:[40,20,40],
      loads_n:[0.75,2.4,3],error_um_per_n:7.976}};
  await page.evaluate(v => { window.jointPlan = v; },plan);
  const q = id => view.locator("#joint-" + id);
  const cal = id => view.locator("#cal-" + id);
  const expectedE = index => reports[index].fit.modulus_gpa.map(v => v.toFixed(3)).join(" … ") + " GPa";
  await page.evaluate(([thin,,changed,fineThin,fineThick]) => {
    const core = window.__TAURI__.core, original = core.invoke;
    window.jointFile = thin;
    window.restoreJoint = () => { core.invoke = original; };
    core.invoke = async (command,args) => {
      if (command === "plan_study_joint") {
        window.planRequest = args.input;
        return structuredClone(window.jointPlan);
      }
      if (command === "open_study_joint") return structuredClone(window.jointFile);
      if (command === "study_joint") {
        if (args.input.observation.sensor_nm === 100) {
          return structuredClone(args.input.target_nm === 3701000 ? fineThin : fineThick);
        }
        const data = args.input.spans[0].probe_um[2] === 75.2 ? changed : thin;
        return structuredClone(data);
      }
      if (command === "save_study_joint") {
        window.savedJoint = structuredClone(args.input);
        return "Kyuubiki-joint-01.json";
      }
      return original(command,args);
    };
  },reports);
  await view.locator("#observe-calibrate").click();
  await cal("source").selectOption("manual");
  await cal("joint").click();
  await q("plan").click();
  assert.equal(await q("design").count(),0);
  await q("meter").fill("0.0001");
  await q("plan").click();
  assert.deepEqual(await page.evaluate(() => window.planRequest),plan.input);
  assert.match(await q("body").innerText(),/16800 \/ 20580.*17.526 → 7.976/s);
  assert.deepEqual(await q("design").locator("tbody td").allTextContents(),
    ["100","40","40","225","20","45","250","40","100"]);
  assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth+1 &&
    d.querySelector("#joint-apply").getBoundingClientRect().bottom <= d.querySelector("footer").getBoundingClientRect().top));
  const planImage = narrow ? process.env.KYUUBIKI_PLAN_NARROW : process.env.KYUUBIKI_PLAN_IMAGE;
  if (planImage) await dialog.screenshot({path:planImage});
  await q("apply").click();
  assert.equal(await q("span").inputValue(),"100");
  assert.equal(await q("probe").inputValue(),"40");
  assert.equal(await q("loads_n1").getAttribute("placeholder"),"2.4");
  assert.equal(await q("loads_n1").inputValue(),"");
  assert.equal(await q("tips_um1").inputValue(),"");
  await q("span-1").click();
  assert.equal(await q("span").inputValue(),"225");
  assert.equal(await q("probe").inputValue(),"20");
  await q("loads_n0").fill("0.7501");
  await q("plan").click();
  assert.ok(await q("apply").isDisabled());
  await q("cancel").click();
  assert.equal(await q("loads_n0").inputValue(),"0.7501");
  await q("back").click();
  await cal("source").selectOption("simulation");
  await cal("joint").click();
  const input = reports[0].input;
  if (narrow) {
    await q("open").click();
  } else {
    await q("solve").click();
    assert.equal(await q("checks").count(),0);
    await q("thickness").fill(String(input.thickness_mm));
    await q("meter").fill(String(input.force_error_n));
    for (const [i,s] of input.spans.entries()) {
      if (i === 2) await q("add").click();
      if (i === 1) await q("span-1").click();
      await q("span").fill(String(s.span_mm));
      for (const row of ["loads_n","probe_um","tips_um"]) {
        for (const [k,v] of s[row].entries()) await q(row+k).fill(String(v));
      }
    }
    assert.ok(await q("open").isDisabled());
    await q("solve").click();
  }
  assert.match(await q("body").innerText(),/必须考虑.*夹具附加柔度/s);
  assert.ok((await q("body").innerText()).includes(expectedE(0)));
  assert.equal(await q("checks").locator("[data-paired=true]").count(),3);
  assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth+1 &&
    d.querySelector("#joint-save").getBoundingClientRect().bottom <= d.querySelector("footer").getBoundingClientRect().top));
  const path = narrow ? process.env.KYUUBIKI_JOINT_NARROW : process.env.KYUUBIKI_JOINT_IMAGE;
  if (path) await dialog.screenshot({path});
  await q("precision").click();
  assert.ok((await q("body").innerText()).includes(expectedE(3)));
  assert.match(await q("body").innerText(), /E ≠ 200 GPa/);
  assert.equal(await q("save").count(),0);
  if (!narrow && process.env.KYUUBIKI_JOINT_FINE) await dialog.screenshot({path:process.env.KYUUBIKI_JOINT_FINE});
  await q("restore").click();
  assert.ok((await q("body").innerText()).includes(expectedE(0)));
  await q("save").click();
  assert.deepEqual(await page.evaluate(() => window.savedJoint),input);
  await q("edit").click();
  await q("span-0").click();
  assert.equal(await q("probe_um2").inputValue(),"67.2");
  await q("probe_um2").fill("75.2");
  await q("solve").click();
  assert.equal(await q("checks").locator("[data-paired=false]").count(),1);
  assert.doesNotMatch(await q("body").innerText(), /必须考虑/);
  await q("back").click();
  await cal("target").selectOption("3728000");
  await cal("joint").click();
  await q("open").click();
  assert.equal(await q("checks").count(),0);
  assert.match(await view.innerText(),/无法复核/);
  await page.evaluate(thick => { window.jointFile = thick; },reports[1]);
  await q("open").click();
  assert.ok((await q("body").innerText()).includes(expectedE(1)));
  await q("budget").fill("1");
  await q("precision").click();
  assert.equal(await q("restore").count(),0);
  await q("budget").fill("0.1");
  await q("precision").click();
  assert.ok((await q("body").innerText()).includes(expectedE(4)));
  await q("restore").click();
  await q("edit").click();
  const optimized = dir ? JSON.parse(readFileSync(dir + "/joint-design.json","utf8")).comparisons[5] :
    structuredClone(reports[1]);
  if (!dir) {
    const url = new URL("../../sdks/rust/examples/cantilever_lab/synthetic-plan-3728.json",import.meta.url);
    optimized.input = JSON.parse(readFileSync(url,"utf8")).input;
    optimized.checks = optimized.input.spans.map(s => ({span_mm:s.span_mm,consistent:true,
      probe_um:[s.probe_um[2]-1,s.probe_um[2]+1],tip_um:[s.tips_um[2]-1,s.tips_um[2]+1]}));
    optimized.fit.modulus_gpa = [197.496,206.648];
  }
  await page.evaluate(data => { window.jointFile = data; },optimized);
  await q("open").click();
  assert.match(await q("body").innerText(),/197.496 … 206.648 GPa/);
  assert.match(await q("checks").innerText(),/x = 40%.*x = 20%.*x = 40%/s);
  await q("edit").click();
  assert.equal(await q("probe").inputValue(),"40");
  assert.equal(await q("loads_n1").getAttribute("placeholder"),"2.4");
  assert.equal(await q("loads_n1").inputValue(),"2.3998");
  await q("back").click();
  await cal("target").selectOption("3701000");
  await cal("joint").click();
  assert.equal(await q("checks").locator("[data-paired=false]").count(),1);
  await q("back").click();
  await cal("back").click();
  await page.evaluate(() => window.restoreJoint());
}
