import assert from "node:assert/strict";
import test from "node:test";
import { routes, studyRoute, suggestStudy } from "../ui/hub-study-intent.js";
import { studyPlan } from "../ui/hub-study-plan.js";
import { loadStudyRunner } from "../ui/hub-research.js";
import { instrumentRack } from "../ui/shared/truss-study.js";
import { instrumentStand } from "../ui/shared/stand-mission.js";
import { readFile } from "node:fs/promises";
import { studyComposerCopy } from "../ui/hub-study-composer-copy.js";

test("every bundled home example is translated and routable, not just a visible placeholder", async () => {
  const json = async path=>JSON.parse(await readFile(new URL("../../../"+path,import.meta.url),"utf8"));
  const {builtins,localeSource}=await json("config/localization/ui-copy-modules.json");
  const names=[...builtins,...(await json(localeSource)).locales.map(row=>row.language)];
  const failures=[];
  for (const lang of names) {
    const copy=studyComposerCopy(lang);
    if (lang!=="en") assert.notEqual(copy.title,studyComposerCopy("en").title,lang);
    assert.ok(Object.values(copy).every(label=>label.trim()),lang);
    const hint=suggestStudy(copy.example);
    if (hint?.mode!=="lese-beam" || hint?.force!==-3 || hint.check) failures.push(lang);
  }
  assert.deepEqual(failures,[]);
});

test("an input method can commit a complete beam request with Unicode units and signs", () => {
  for (const [input,force] of [
    ["设计一根悬臂梁，末端向下受力 ５ Ｎ。",-5],["懸臂梁，力為 −２ 牛頓",-2],
    ["Cantilever, Fy = −3 N",-3],["cantilever beam with 5N downward",-5],
    ["片持ち梁に下向き 3 N",-3],["viga en voladizo con 3 N hacia abajo",-3],
  ]) assert.deepEqual(suggestStudy(input),{mode:"lese-beam",force,check:false},input);
  assert.deepEqual(suggestStudy("梁向下2牛顿","follow"),{mode:"follow",force:-2,check:false});
  assert.deepEqual(suggestStudy("末端向下 5 N","lese-beam"),{mode:"lese-beam",force:-5,check:false});
  assert.deepEqual(suggestStudy("支架 -5 N","lese-beam"),{mode:"lese-beam",check:true});
  assert.deepEqual(suggestStudy("梁和三维支架 -5 N","lese-beam"),{mode:"lese-beam",check:true});
});

test("missing direction, mixed constraints or unsupported units cannot silently select a load", () => {
  for (const input of [
    "梁 3N","梁 3 kN 向下","beam -3N/m","梁 -5 N·m","beam +3 N downward","梁 3 向下",
    "梁 −3 N 向上","梁 Fx=-2N","梁 -2 N 和 -5 N","beam -2 N and 15 mm","beam -3N/mm²",
    "beam 3e-5 N down","beam -3 N upward","悬臂梁，质量 5 千克","悬臂梁向下 0 N",
    "beam -3 n","beam -3 N.m","梁 3 牛顿每米向下",
  ]) assert.deepEqual(suggestStudy(input),{mode:"lese-beam",check:true},input);
});

test("3D stand vectors are independent; omission, extras and conflicting inputs trigger review", () => {
  const text="设计一个三维支架，２６０×１９０×２１５ mm，弹性模量 71 GPa，应力 ≤ 8 MPa，位移上限 0.05 mm，"+
    "两组载荷［0，0，−200］Ｎ [30, -20, -130] N。";
  assert.deepEqual(suggestStudy(text),{mode:"lese-stand",check:false,stand:{
    widthMm:260,depthMm:190,heightMm:215,modulusGPa:71,limitMPa:8,limitMm:0.05,
    loadsN:[[0,0,-200],[30,-20,-130]],
  }});
  for (const bad of [text+"应力上限 7MPa",text+"[-2,0,0] kN",text.replace("两组","三组"),
    text.replace("MPa","mPa"),text.replace("GPa","gPa"),text.replace("mm","Mm"),text.replace(" N。"," n。"),
    text+" 200×200×200 mm",text+" 8 kg",text.replace("mm，弹","cm，弹"),text+" 10%"])
    assert.deepEqual(suggestStudy(bad),{mode:"lese-stand",check:true},bad);
  assert.ok(suggestStudy("3D stand 240x180x200 mm").check);
});

test("stand prose requires named dimensions and an explicit apex direction",()=>{
  const expected={mode:"lese-stand",check:false,stand:{widthMm:240,depthMm:180,heightMm:200,loadsN:[[0,0,-180]]}};
  assert.deepEqual(suggestStudy("设计一个仪器支架，宽 240 毫米、深 180 毫米、高 200 毫米，顶部向下受力 180 牛顿。"),expected);
  assert.deepEqual(suggestStudy("3D stand: depth 180 mm, height 200 mm, width 240 mm, apex downward load of 180 N."),expected);
  assert.deepEqual(suggestStudy("240 × 180 × 200 mm, [0,0,-180] N","lese-stand"),expected);
  for (const suffix of ["承受 180 N","顶部向下 180 kN","顶部向下 180 N 和 [0,0,-90] N",
      "顶部向下 -180 N","顶部向下 180 N，含自重","高度 200 mm，顶部向下 180 N"])
    assert.deepEqual(suggestStudy("支架 240x180x200 mm，"+suffix),{mode:"lese-stand",check:true},suffix);
  assert.ok(suggestStudy("支架宽度 80 mm，顶部向下 90 N").check);
  assert.equal(suggestStudy("做一个二维仪器支架").mode,"lese");
});

test("only supported routes are suggested; no global default, code or provider is resolved", () => {
  for (const text of ["","  ","help","支架和悬臂梁都做一下","a truss and a rack","fn main() = submit()","梁".repeat(1001)])
    assert.equal(suggestStudy(text),undefined);
  for (const [text,id] of [["梁的批量扫描","batch"],["减轻仪器机架","lese"],["电热场传递","lese-field"],["桁架","truss"]])
    assert.equal(suggestStudy(text).mode,id);
  for (const mode of routes) assert.deepEqual(suggestStudy("something else",mode),
    mode==="lese-stand" ? {mode,stand:{},check:true} : {mode,check:true});
  assert.deepEqual(suggestStudy("设计一个三维支架"),{mode:"lese-stand",stand:{},check:true});
  assert.deepEqual(suggestStudy("支架，顶部载荷 12 kN"),{mode:"lese-stand",check:true});
  assert.equal(suggestStudy("something else","launch"),undefined);
});

test("every suggested task has one reviewed field set, compatible pool, budget and host runner", async () => {
  const cases = {
    "lese-stand": ["stand bind", "standStudy", "stand", "startLeseStand", 12, 9],
    "lese-beam": ["bind force", "beamMission", "beam", "startLeseBeam", 13, 2],
    lese: ["reverse bind goal", "trussStudy", "truss", "startLeseStudy", 12, 24],
    "lese-field": ["fixed bind", "fieldTransfer", "field", "startLeseField", 11, 3],
    truss: ["goal truss", "trussStudy", undefined, "startTrussSession", 6, 24],
    batch: ["goal batch", "beamMission", undefined, "startResearchSession", 2, 384],
    follow: ["force", "beamMission", undefined, "startGuidedSession", 1, 2],
  };
  assert.deepEqual(routes, Object.keys(cases));
  for (const [mode, [fields, action, pool, runner, calls, jobs]] of Object.entries(cases)) {
    const input = {brief:instrumentRack(), rounds:2, goal:mode==="lese-stand" ? "minimum_volume" : "free_potential"};
    const preview = studyPlan(mode, input);
    const plan = studyPlan(mode, {...input, boot:true});
    assert.equal(plan.route, studyRoute(mode));
    assert.equal(plan.route.fields.join(" "),fields);
    assert.equal(plan.route.action,"workbench/"+action);
    assert.equal(plan.route.pool,pool);
    assert.deepEqual([preview.calls,preview.jobs,plan.calls,plan.jobs],[calls,jobs,calls,jobs]);
    assert.equal(preview.allowStart,false);
    assert.equal(plan.allowStart,pool===undefined);
    assert.ok([plan,plan.route,plan.route.fields].every(Object.isFrozen));
    assert.deepEqual(structuredClone(preview), preview, "the preview must be plain data");
    assert.equal((await loadStudyRunner(plan.route.mode)).name,runner);
  }
});

test("free-form Harness stays separate from the preset list and has a host runner", async () => {
  const preview = studyPlan("harness", {goal:"design a bracket", boot:true});
  assert.deepEqual(structuredClone(preview), preview);
  assert.equal(preview.allowStart, false);
  assert.equal((await loadStudyRunner(preview.route.mode)).name, "runHarness");
  await assert.rejects(loadStudyRunner("not-a-mode"), /unknown_route/);
});

test("a mission cannot inherit another route's service grant or limits", () => {
  for (const value of ["constructor","__proto__","",undefined,{},["batch"]])
    assert.throws(()=>studyPlan(value,{rounds:1}),/unknown_route/);
  for (const rounds of [0,1.5,4,"1",Infinity]) assert.throws(()=>studyPlan("batch",{rounds}));
  assert.throws(()=>studyPlan("lese-field",{goal:"unknown"}));
  assert.equal(studyPlan("lese-field",{goal:"prescribed_potentials"}).jobs,2);
  const brief=instrumentRack(true);
  const plan=studyPlan("lese",{brief,boot:true});
  assert.deepEqual([plan.calls,plan.jobs,plan.allowStart],[12,48,false]);
  assert.throws(()=>studyPlan("truss",{brief,boot:true}));
  const stand=instrumentStand();
  stand.loadsN.pop();
  const goal={objective:"minimum_volume",brief:stand};
  const approved=studyPlan("lese-stand",{goal});
  assert.equal(approved.jobs,6);
  stand.designs++;
  assert.throws(()=>studyPlan("lese-stand",{goal}));
  assert.equal(approved.jobs,6);
});
