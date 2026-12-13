import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { chromium } from "./desktop-shell-regression.shared.mjs";
import { createWorkbenchRegressionEnvironment } from "./workbench-shell-regression.shared.mjs";
import { launchIntegrationBrowser } from "./playwright-browser.shared.mjs";
import { checkedFrontier } from "../../apps/workbench-gui/ui/first-research-frontier.js";
import { validStress } from "../../apps/workbench-gui/ui/first-research-sequence.js";
import { calibrationFixtures, checkCalibration } from "./desktop-study-calibration.shared.mjs";
import { repeatFixtures, checkRepeats } from "./desktop-study-repeats.shared.mjs";
import { checkJoint } from "./desktop-study-joint.shared.mjs";

test("Pareto coverage requires a strictly better witness, including the upper mass", () => {
  const point = (tip, stress, mass) => ({peak_tip_mm: tip, peak_stress_mpa: stress,
    mass_g: 1, envelope: {max_mass_g: mass}});
  const rows = [point(2, 2, 2), point(2, 2, 2), point(2, 2, 3), point(3, 2, 1.5), point(2, 1, 4)];
  assert.ok(checkedFrontier(rows, [0, 1, 3, 4]));
  for (const invalid of [null, [], [0, 3, 4], [0, 1, 2, 3, 4], [0, 1, 3, 4, 4], [0, 1, 3, 5]]) {
    assert.equal(checkedFrontier(rows, invalid), false);
  }
});

test("a stress screen cannot silently accept a nominal-only or incomplete reply", () => {
  const bounds={reading_pct:50,setup:{probe_mm:0.05,span_mm:0,remount_pct:0.25}};
  const nominal={projected_pass:true,margin_gpa:0.3534};
  const tally={cases:129,passed:129,fit_conflicts:0,holdout_conflicts:0,below_target:0,worst_margin_gpa:0.2288};
  const reply={...nominal,robust_pass:true,stress_test:tally};
  assert.ok(validStress(nominal,null,0.2));
  assert.ok(validStress(reply,bounds,0.2));
  assert.equal(validStress(nominal,bounds,0.2),false);
  assert.equal(validStress({...nominal,stress_test:tally},bounds,0.2),false);
  for (const change of [{cases:128,passed:128},{passed:128,holdout_conflicts:1},
      {worst_margin_gpa:0.199999},{fit_conflicts:1},{below_target:-1}]) {
    assert.equal(validStress({...reply,stress_test:{...tally,...change}},bounds,0.2),false);
  }
});

const bands = { youngs_pct: [3, 5], density_pct: [1, 2], load_pct: 10 };

// Independent fixed grid cases for CI. The native acceptance path replaces
// these with the optimization replies from the checked infill directory.
function optimizationFixtures({plan, variation}) {
  return [
    [1,25,1,[3714,3715],null,3715,0],
    [1,25,0.25,[3714,3715],[3715,3715],3715,1],
    [1,23,1,[3712,3717],[3714,3715],3715,1],
    [1,20,1,[3709,3720],[3711,3718],3715,1],
    [5,20,1,[3710,3720],[3715,3715],3715,1],
    [10,20,1,[3710,3720],null,3710,0],
    [1,10,1,[3699,3730],[3701,3728],3715,2],
  ].map(([step,p,u,physical,assured,best,distinguishable]) => {
    const capability = {step_nm: step * 1000, process_nm: p * 1000, error_nm: u * 1000};
    const range = pair => pair && {first_nm: pair[0]*1000, last_nm: pair[1]*1000, count: 1+(pair[1]-pair[0])/step};
    const room = best === 3715 ? 25573 : 21064;
    return {input: {plan, variation, max_mass_g: 186, capability}, materials: [
      {material: "A", part_nm: [5193381,10913091], accept_nm: [5193381+1000*u,10913091-1000*u],
        physical: null, assured: null, distinguishable: 0, balanced_nm: null, max_process_nm: null, max_error_nm: null},
      {material: "B", part_nm: [3688936,3740573], accept_nm: [3688936+1000*u,3740573-1000*u],
        physical: range(physical), assured: range(assured), distinguishable, balanced_nm: best*1000,
        max_process_nm: room-2000*u, max_error_nm: Math.floor((room-1000*p)/2)},
    ]};
  });
}

function observationFixtures(search) {
  return [[10,5], [0.1,0.1], [0.05,0.05]].map(([load_pct, youngs_pct]) => {
    const input = {search, material: "B", sensor_nm: 1000, load_pct, youngs_pct};
    const readings = search.plan.loads_n.map(force_n => {
      const tip = (t, sign) => 4000 * 250 ** 3 * force_n * (1 + sign * load_pct / 100) /
        (25 * 200 * (1 - sign * youngs_pct / 100) * (t / 1000) ** 3);
      const gap = t => Math.floor(tip(3711, -1)) - Math.ceil(tip(t - 10, 1));
      const light = Array.from({length: 5}, (_, i) => 3724 + i).find(t => gap(t) > 2000);
      const min_gap_nm = gap(3728);
      return {force_n, nominal_gap_um: (tip(3701, 0) - tip(3728, 0)) / 1000, min_gap_nm,
        reading_gap_nm: min_gap_nm - 2000, sensor_limit_nm: min_gap_nm > 0 ? Math.floor((min_gap_nm - 1)/2) : null,
        lightest_nm: light ? [3701000, light * 1000] : null, lightest_gap_nm: light ? gap(light) - 2000 : null};
    });
    return {input, pair_nm: [3701000, 3728000], readings};
  });
}

function fixtureMargins(candidates, plan, supplemental, tolerance) {
  function slack(limit, value) {
    const remaining = limit - value;
    return { remaining, percent: remaining / limit * 100 };
  }
  const {max_tip_mm, max_stress_mpa} = plan;
  const steps = new Map([[3.714, 0.033], [3.715, 0.552], [3.675, 8.861], [3.7, 22.088],
    [3.725, 35.384], [3.75, 48.748]]);
  const rows = candidates.map(({ material, thickness_mm, run_id, peak_tip_mm, peak_stress_mpa, envelope }, index) => {
    const tip_mm = slack(max_tip_mm, peak_tip_mm), stress_mpa = slack(max_stress_mpa, peak_stress_mpa);
    const mass_g = supplemental ? slack(186, envelope.max_mass_g) : null;
    const pct = [tip_mm.percent, stress_mpa.percent, mass_g?.percent ?? Infinity];
    const min = Math.min(...pct);
    const tightest = ["tip", "stress", "mass"].filter((_, i) => pct[i] === min);
    const widening = min < 0 ? {state: "over"} : !tolerance ? {state: "fixed"} :
      thickness_mm === 4 ? {state: "at_least", extra_pct: 100} :
        {state: "limited", extra_pct: steps.get(thickness_mm), limited_by: ["stress"]};
    return {index, material, thickness_mm, run_id, tip_mm, stress_mpa, mass_g, tightest, widening};
  });
  return {limits: {max_tip_mm, max_stress_mpa, max_mass_g: supplemental ? 186 : null}, rows};
}

// Independent rectangular beam fixture for CI. Native acceptance can replace
// it with the exact solver receipts produced by first_research::live_check.
function fixture(variation, tolerance = 0, supplemental = false) {
  const plan = { span_mm: 250, width_mm: 25, min_mm: 3, max_mm: 4, step_mm: 0.25,
    youngs_gpa: [69, 200], density_kg_m3: [2700, 7800], loads_n: [0.75, 1.5, 3],
    max_tip_mm: 1, max_stress_mpa: 15 };
  const refinement = Array.from({length: 9}, (_, i) => 3525 + 25 * i);
  const points = [3, 3.25, 3.5, 3.75, 4];
  if (tolerance) points.push(...refinement.map(n => n / 1000));
  let infill;
  if (supplemental) {
    Object.assign(plan, {max_tip_mm: 0.88, max_stress_mpa: 14.55});
    const sampled_um = points.map(t => Math.round(t * 1000)).sort((a, b) => a - b);
    infill = {input: {plan, sampled_um, tolerance_mm: tolerance, variation, max_mass_g: 186},
      points_um: [3714, 3715], solves: 24};
    points.splice(0, points.length, 3.714, 3.715);
  }
  const runs = new Map();
  function solve(t, m, adverse) {
    const f = 3 * (adverse ? 1 + variation.load_pct / 100 : 1);
    const modulus = plan.youngs_gpa[m] * (adverse ? 1 - variation.youngs_pct[m] / 100 : 1);
    const name = t + ":" + (adverse && Boolean(variation.load_pct || variation.youngs_pct.some(Boolean)));
    if (!runs.has(name)) runs.set(name, "beam-" + (runs.size + 1));
    return { id: runs.get(name), tip: 4 * f * 250 ** 3 / (1000 * modulus * 25 * t ** 3),
      stress: 6 * f * 250 / (25 * t ** 2) };
  }
  const candidates = points.flatMap(t => ["A", "B"].map((material, m) => {
    const lower = +(t - tolerance).toFixed(3);
    const n = solve(t, m, false), w = solve(lower, m, Boolean(variation));
    const mass = plan.density_kg_m3[m] * 250 * 25 / 1e6;
    const row = { material, thickness_mm: t, run_id: n.id, mass_g: mass * t, peak_tip_mm: w.tip,
      peak_stress_mpa: w.stress, over_tip: w.tip > plan.max_tip_mm, over_stress: w.stress > plan.max_stress_mpa,
      lightest: material === "B" && t === (supplemental ? 3.714 : tolerance ? 3.675 : 3.5) };
    if (variation) row.envelope = { lower_run_id: w.id, lower_mm: lower, nominal_tip_mm: n.tip,
      nominal_stress_mpa: n.stress, max_mass_g: mass * (t + tolerance) * (1 + variation.density_pct[m] / 100) };
    return row;
  }));
  const impact = (tip_pct, stress_pct, mass_pct) => ({tip_pct, stress_pct, mass_pct});
  const sensitivity = variation && candidates.map((row, i) => {
    const {run_id, material, thickness_mm, envelope: e} = row;
    const ratio = thickness_mm / e.lower_mm;
    const change = (a, b) => (a / b - 1) * 100;
    return {run_id, material, thickness_mm,
      thickness: impact((ratio ** 3 - 1) * 100, (ratio ** 2 - 1) * 100, 100 * tolerance / thickness_mm),
      youngs: impact(change(100, 100 - variation.youngs_pct[i % 2]), 0, 0),
      density: impact(0, 0, variation.density_pct[i % 2]),
      load: impact(variation.load_pct, variation.load_pct, 0),
      combined: impact(change(row.peak_tip_mm, e.nominal_tip_mm), change(row.peak_stress_mpa, e.nominal_stress_mpa),
        change(e.max_mass_g, row.mass_g))};
  });
  return { state: "complete", completed: runs.size * 6, directory: "Kyuubiki-sweep-04", sensitivity,
    margins: fixtureMargins(candidates, plan, supplemental, tolerance),
    nondominated: candidates.map((_, i) => i),
    summary: { plan, candidates, agent_id: "local-review-run", variation,
      ...(tolerance ? {tolerance_mm: tolerance, ...(infill ? {infill} : {refinement_um: refinement})} : {}),
      run_sha256: Array.from({ length: runs.size }, (_, i) => (i + 1).toString(16).padStart(64, "0")) } };
}

// Only the opt-in physical-fixture replay runs three corner sweeps in the
// debug SDK, in addition to the ordinary browser checks and process restarts.
const stressReplay = process.env.KYUUBIKI_RESOURCE_LIVE==="1" && process.env.KYUUBIKI_LOG_LOOSE==="1";
test("bounded study checks inputs, load-case identity, upper mass and offline settings",
  { timeout: stressReplay ? 150000 : 45000 }, async t => {
    const dir = process.env.KYUUBIKI_BOUNDED_DIR;
    const report = dir ? JSON.parse(readFileSync(dir + "/bounded.json", "utf8")) : fixture(bands, 0.025);
    report.directory = "Kyuubiki-sweep-04";
    const supplement = dir ? JSON.parse(readFileSync(dir + "/infill.json", "utf8")) : fixture(bands, 0.025, true);
    supplement.directory = "Kyuubiki-sweep-05";
    const history = dir ? JSON.parse(readFileSync(dir + "/bounded-history.json", "utf8")) : null;
    const budgets = dir ? JSON.parse(readFileSync(dir + "/budgets.json", "utf8")) : null;
    const manufacturing = dir ? JSON.parse(readFileSync(dir + "/manufacturing.json", "utf8")) : null;
    const optimized = dir ? JSON.parse(readFileSync(dir + "/optimization.json", "utf8")) : optimizationFixtures(supplement.summary);
    const observations = dir ? JSON.parse(readFileSync(dir + "/observation.json", "utf8")) : observationFixtures(optimized.at(-1).input);
    const fits = dir ? JSON.parse(readFileSync(dir + "/calibration.json", "utf8")) : calibrationFixtures(observations[0].input);
    const repeat = dir ? JSON.parse(readFileSync(dir + "/repeats.json", "utf8")) : repeatFixtures(fits);
    fits.push(...repeat.singles);
    const density = { youngs_pct: [0, 0], density_pct: [1, 2], load_pct: 0 };
    const desktop = await createWorkbenchRegressionEnvironment();
    t.after(() => desktop.cleanup());
    const browser = await launchIntegrationBrowser(chromium);
    t.after(() => browser.close());
    const page = await browser.newPage({viewport: {width: 1280, height: 960}});
    page.setDefaultTimeout(5000);
    await page.goto(desktop.workbenchUrl, {waitUntil: "networkidle"});
    await page.evaluate(([bounded, densityOnly, plain, history, budgets, supplement, manufacturing, optimized, observations, fits, reports]) => {
      const core = window.__TAURI__.core, invoke = core.invoke;
      core.Channel = class {};
      window.submits = [];
      window.budgetCalls = [];
      window.infillRuns = [];
      let opened = 0;
      core.invoke = async (command, args) => {
        if (command === "study_agent") return bounded.summary.agent_id;
        if (command === "save_study_repeats") {
          window.savedMounts = structuredClone(args.input);
          return "Kyuubiki-mounts-01.json";
        }
        if (command === "open_study_repeats") {
          if (!window.savedMounts) return null;
          return {...reports[5], input: window.savedMounts};
        }
        if (command === "study_repeats") {
          const list = args.input.mounts;
          const reply = structuredClone(reports[list[0].sample.tips_um[2] === 761.1 ? 6 : list.length-1]);
          if (window.badMount) reply.specimens[0].rows[0].id = 20;
          return reply;
        }
        if (command === "study_calibration") {
          const s = args.input.sample;
          const result = structuredClone(fits.find(({input: {sample}}) =>
            sample.target_nm === s.target_nm && sample.tips_um[2] === s.tips_um[2]));
          if (window.delayFit) return new Promise(resolve => {
            window.delayFit = false;
            window.releaseFit = () => resolve(result);
          });
          if (window.falsePass) result.fit.consistent = true;
          return result;
        }
        if (command === "study_observation") {
          const r = structuredClone(observations.find(({input}) => input.load_pct === args.input.load_pct &&
            input.youngs_pct === args.input.youngs_pct));
          if (window.holdReadings && r) return new Promise(resolve => {
            window.holdReadings = false;
            window.releaseReadings = () => resolve(r);
          });
          if (window.badReadings && r) r.readings[2].lightest_nm = [3701000, 3702000];
          return r;
        }
        if (command === "study_manufacturing_optimum") {
          const c = args.input.capability;
          const reply = structuredClone(optimized.find(({input: {capability: v}}) =>
            v.step_nm === c.step_nm && v.process_nm === c.process_nm && v.error_nm === c.error_nm));
          if (window.holdOptimum) return new Promise(resolve => {
            window.holdOptimum = false;
            window.releaseOptimum = () => resolve(reply);
          });
          if (window.staleOptimum) reply.input.max_mass_g = 185;
          if (window.badOptimum) reply.materials[1].assured = reply.materials[1].physical;
          return reply;
        }
        if (command === "study_manufacturing_screen") {
          const {input} = args;
          const {step_nm: step, process_nm: p, error_nm: e} = input.capability;
          const rows = input.targets.map(target => {
            const t = target.thickness_um * 1000;
            return {target, on_grid: t % step === 0, part_nm: [t - p, t + p], reading_nm: [t - p - e, t + p + e]};
          });
          const covered = p <= input.verified_um * 1000;
          const pairs = covered && rows.every(r => r.on_grid) ? [{material: "B",lower_um: 3714,upper_um: 3715,
            part_gap_nm: 1000 - 2*p, reading_gap_nm: 1000 - 2*(p+e)}] : [];
          const reply = manufacturing ? structuredClone(manufacturing.find(r => {
            const c = r.input.capability;
            return c.step_nm === step && c.process_nm === p && c.error_nm === e;
          })) : {input,rows,covered,pairs};
          if (window.holdProcess) return new Promise(resolve => {
            window.holdProcess = false;
            window.releaseProcess = () => resolve(reply);
          });
          if (window.badProcess && reply) reply.pairs[0].reading_gap_nm = 1;
          return reply;
        }
        if (command === "open_study_sweep") {
          if (window.staleMargins) {
            const stale = structuredClone(supplement);
            stale.margins.rows[1].run_id = stale.margins.rows[3].run_id;
            return stale;
          }
          return window.reopenInfill ? supplement : opened++ === 0 ? plain : bounded;
        }
        if (command === "study_infill_plan") {
          const {input} = args;
          const stress = input.plan.max_stress_mpa;
          const empty = {input, points_um: [], solves: 0};
          if (stress === 14.51) return new Promise(resolve => { window.releasePlan = () => resolve(empty); });
          if (stress === 14.52) return {input, points_um: [3700], solves: 12};
          if (stress === 14.53) return {input, points_um: [3714], solves: 24};
          if (stress === 14.54 || stress === 14.55) return structuredClone(supplement.summary.infill);
          return empty;
        }
        if (command === "run_study_sweep" && args.search.infill) {
          window.infillRuns.push([args.agent, args.search.infill, args.variation]);
          const attempt = window.infillRuns.length;
          if (attempt === 1) return null;
          args.progress.onmessage([7, 24]);
          if (attempt === 2) return {state: "stopped", completed: 7};
          const reply = structuredClone(supplement);
          if (attempt === 3) reply.summary.infill.input.max_mass_g = 187;
          if (attempt === 4) reply.summary.candidates[1].over_mass = true;
          return reply;
        }
        if (command === "study_history") return history;
        if (command === "study_design_budget") {
          const {input} = args;
          window.budgetCalls.push(input);
          const cap = input.max_mass_g, thin = input.thickness_mm === 3.65;
          const boundary = (current, limit, reason) => ({current, limit, limited_by: [reason]});
          if (input.thickness_mm === 3.7) return budgets?.[3] ?? {
            request: input,
            max_tolerance_mm: boundary(0.025, 0.032, "tip"),
            min_youngs_gpa: boundary(190, 188.886, "tip"),
            max_force_n: boundary(3 * 1.1, 3.319, "tip"),
          };
          const result = budgets ? structuredClone(budgets[thin ? 2 : cap === 183 ? 1 : 0]) : {
            request: structuredClone(input),
            max_tolerance_mm: boundary(0.025, thin ? 0.016 : cap === 183 ? 0.005 : 0.041, cap === 183 ? "mass" : "stress"),
            min_youngs_gpa: boundary(190, cap || thin ? null : 169.659, cap ? "mass" : thin ? "stress" : "tip"),
            max_force_n: boundary(3 * 1.1, thin ? 3.285 : cap ? null : 3.33, cap ? "mass" : "stress"),
          };
          if (cap === 184) return new Promise(resolve => {
            result.request = structuredClone(input);
            window.releaseBudget = () => resolve(result);
          });
          if (cap === 185) result.request.material = "A";
          if (cap === 186) result.max_tolerance_mm.limit = 0.0419;
          return result;
        }
        if (command !== "run_study_sweep") return invoke(command, args);
        window.submits.push(args.variation);
        const result = structuredClone(bounded);
        const rows = result.summary.candidates;
        switch (window.submits.length) {
          case 1: return densityOnly;
          case 2: result.summary.variation.load_pct = 5; break;
          case 3: rows[1].envelope.max_mass_g /= 1.02; break;
          case 4: {
            // The worst case at 3.675 mm and nominal 3.65 mm have the same
            // physical thickness, but not the same modulus and force.
            const id = rows.find(c => c.thickness_mm === 3.65).run_id;
            rows.filter(c => c.thickness_mm === 3.675).forEach(c => { c.envelope.lower_run_id = id; });
            break;
          }
          case 5: {
            const items = result.sensitivity;
            [items[0], items[1]] = [items[1], items[0]];
            break;
          }
          case 6: result.sensitivity[1].combined.stress_pct = 0; break;
          case 7: result.sensitivity[1].youngs.mass_pct = 5; break;
          case 8: result.nondominated.pop(); break;
          case 9: result.nondominated[1] = 0; break;
        }
        args.progress.onmessage([61, 168]);
        return result;
      };
    }, [report, fixture(density), fixture(undefined), history, budgets, supplement, manufacturing, optimized, observations, fits, repeat.reports]);

    if (await page.locator(".viewer__back-button").isVisible()) await page.locator(".viewer__back-button").click();
    await page.locator("#desktop-settings-open").click();
    await page.locator("#shell-language-select").selectOption("zh");
    await page.locator("#desktop-settings > button").click();
    await page.locator("#open-study").click();
    await page.locator("#study-sweep").click();
    const dialog = page.locator("#first-study");
    const field = id => page.locator("#sweep-" + id);
    const phase = p => page.locator('#sweep-view[data-phase="' + p + '"]').waitFor();
    const act = () => field("action").click();
    await field("variation").locator("summary").click();
    for (const invalid of ["", "-1", "100", "101"]) {
      await field("load-pct").fill(invalid);
      assert.ok(await field("action").isDisabled());
    }
    await field("load-pct").fill("0");
    for (const id of ["ea-pct", "rb-pct", "load-pct"]) {
      await field(id).fill("1e-20");
      assert.ok(await field("action").isDisabled());
      await field(id).fill("0");
      assert.ok(await field("action").isEnabled());
    }
    await field("ra-pct").fill("1");
    await field("rb-pct").fill("2");
    assert.match(await field("status").textContent(), /30/);
    await act();
    await phase("complete");
    assert.match(await field("status").textContent(), /30 \/ 30/);
    const effects = field("sensitivity");
    const factors = effects.locator("tbody tr");
    const viewEffects = () => field("result").getByRole("button", {name: "敏感性"}).click();
    await viewEffects();
    assert.equal(await effects.locator(".dominant").count(), 1);
    assert.match(await factors.nth(2).innerText(), /密度.*\+2%/);
    assert.equal(await effects.locator("tfoot td").first().evaluate(el => el.firstChild.data), "0%");
    await act();
    await field("ea-pct").fill("3");
    await field("eb-pct").fill("5");
    assert.match(await field("status").textContent(), /60/);
    await field("load-pct").fill("10");
    await field("tolerance").fill("0.025");
    await field("adaptive").check();
    assert.ok(await field("action").isEnabled());
    if (process.env.KYUUBIKI_BOUNDS_INPUT) await dialog.screenshot({path: process.env.KYUUBIKI_BOUNDS_INPUT});
    await field("variation").locator("summary").click();
    assert.match(await field("bands").innerText(), /E ±3\/5%.*ρ ±1\/2%.*F ±10%/);
    assert.match(await field("status").textContent(), /60–276/);
    for (const expected of [...Array(8).fill("failed"), "complete"]) {
      await act();
      await phase(expected);
      if (expected === "failed") {
        assert.equal(await field("result").textContent(), "");
        await act();
      }
    }
    assert.match(await field("status").textContent(), /168 \/ 168.*108.*5 \/ 28/);
    assert.match(await field("result").innerText(), /190 GPa.*7956 kg.*3\.3 N/);
    assert.match(await field("result").locator("strong").textContent(), /3\.675 mm.*183\.98/);
    assert.equal(await field("result").locator("details p").count(), 28);
    const labels = await field("result").locator("details p").allTextContents();
    assert.equal(labels.filter(label => label.startsWith("3.65 mm · ")).length, 2);
    assert.equal(labels.filter(label => label.startsWith("3.65 mm · Eₘᵢₙ / Fₘₐₓ")).length, 1);
    if (process.env.KYUUBIKI_BOUNDS_RESULT) await dialog.screenshot({path: process.env.KYUUBIKI_BOUNDS_RESULT});
    await viewEffects();
    const select = effects.locator("select");
    assert.equal(await select.locator("option").count(), 28);
    assert.equal(await select.locator("option:checked").textContent(), "B · 3.675 mm");
    assert.deepEqual(await effects.locator(".dominant").allTextContents(), ["+2%", "+10%", "+10%"]);
    assert.ok(await factors.nth(1).evaluate(row =>
      getComputedStyle(row.cells[2]).color === getComputedStyle(row.cells[3]).color));
    assert.deepEqual(await effects.locator("tfoot td").evaluateAll(cells => cells.map(c => c.firstChild.data)),
      ["+18.19%", "+11.51%", "+2.69%"]);
    assert.equal(await factors.nth(1).locator("td").first().textContent(), "+5.26%");
    if (process.env.KYUUBIKI_SENSITIVITY_IMAGE) await dialog.screenshot({path: process.env.KYUUBIKI_SENSITIVITY_IMAGE});
    await select.selectOption({label: "A · 3.675 mm"});
    assert.equal(await factors.nth(1).locator("td").first().textContent(), "+3.09%");
    await select.selectOption({label: "B · 3.65 mm"});
    assert.equal(await effects.locator("output").textContent(), "σ↑");
    assert.equal(await effects.locator("tfoot .sweep-over").textContent(), "15.0678 MPa");
    await field("result").getByRole("button", {name: "全部候选"}).click();
    assert.equal(await field("result").locator("tbody tr:visible").count(), 28);
    await viewEffects();
    assert.equal(await select.locator("option:checked").textContent(), "B · 3.65 mm");
    const budget = field("budget");
    const viewBudget = () => field("result").getByRole("button", {name: "反推设计"}).click();
    const mass = budget.locator("#budget-mass");
    const limits = () => budget.locator("tbody td:nth-child(3)").allTextContents();
    assert.equal(await page.evaluate(() => window.budgetCalls.length), 0);
    await viewBudget();
    assert.doesNotMatch(await field("status").innerText(), /满足约束/);
    assert.equal(await budget.locator("option:checked").textContent(), "B · 3.65 mm");
    assert.deepEqual(await limits(), ["≤ 0.016", "无解", "≤ 3.285"]);
    await budget.locator("select").selectOption({label: "B · 3.675 mm"});
    assert.deepEqual(await limits(), ["≤ 0.041", "≥ 169.659", "≤ 3.330"]);
    if (process.env.KYUUBIKI_BUDGET_IMAGE) await dialog.screenshot({path: process.env.KYUUBIKI_BUDGET_IMAGE});
    await mass.fill("0");
    assert.equal(await budget.locator("table").count(), 0);
    assert.equal(await page.evaluate(() => window.budgetCalls.length), 2);
    for (const cap of ["185", "186"]) {
      await mass.fill(cap);
      assert.match(await budget.innerText(), /无法复核/);
      assert.equal(await budget.locator("table").count(), 0);
    }
    await mass.fill("184");
    assert.equal(await budget.locator("table").count(), 0);
    await mass.fill("183");
    await page.evaluate(() => window.releaseBudget());
    assert.deepEqual(await limits(), ["≤ 0.005", "无解", "无解"]);
    assert.deepEqual(await budget.locator("tbody td:last-child").allTextContents(), Array(3).fill("质量上限"));
    if (process.env.KYUUBIKI_BUDGET_CAP) await dialog.screenshot({path: process.env.KYUUBIKI_BUDGET_CAP});
    await viewEffects();
    assert.match(await field("status").innerText(), /满足约束/);
    assert.equal(await select.locator("option:checked").textContent(), "B · 3.675 mm");
    assert.equal(await effects.locator("output").textContent(), "最轻");
    const trade = () => field("result").getByRole("button", {name: "方案权衡"}).click();
    const tip = budget.locator("#budget-tip"), stress = budget.locator("#budget-stress");
    const points = budget.locator("tbody button");
    const calls = await page.evaluate(() => window.budgetCalls.length);
    await trade();
    assert.equal(await mass.inputValue(), "183");
    assert.match(await budget.innerText(), /已扫描的方案中没有/);
    assert.equal(await budget.locator("table").count(), 0);
    assert.ok(await select.isHidden());
    await mass.fill("");
    assert.deepEqual(await points.allTextContents(), ["B · 3.675 ›", "B · 3.7 ›", "B · 3.725 ›", "B · 3.75 ›", "B · 4 ›"]);
    assert.equal(await budget.locator("td.pareto-min").count(), 3);
    assert.match(await budget.innerText(), /满足约束: 5 \/ 28/);
    assert.doesNotMatch(await field("status").innerText(), /满足约束/);
    if (process.env.KYUUBIKI_PARETO_IMAGE) await dialog.screenshot({path: process.env.KYUUBIKI_PARETO_IMAGE});
    await mass.fill("186");
    assert.equal(await points.count(), 2);
    await tip.fill("0.88");
    assert.deepEqual(await points.allTextContents(), ["B · 3.7 ›"]);
    await stress.fill("14.5");
    assert.equal(await points.count(), 0);
    const runInfill = page.locator("#infill-run");
    assert.match(await budget.innerText(), /没有建议补算/);
    for (const wrong of ["14.52", "14.53", "14.54"]) {
      await stress.fill(wrong);
      assert.match(await budget.innerText(), /无法复核/);
      assert.equal(await runInfill.count(), 0);
    }
    await stress.fill("14.51");
    await stress.fill("14.55");
    await page.evaluate(() => window.releasePlan());
    assert.match(await budget.innerText(), /3\.714 \/ 3\.715 mm.*24/);
    assert.deepEqual(await page.evaluate(() => window.infillRuns), []);
    if (process.env.KYUUBIKI_INFILL_PLAN) await dialog.screenshot({path: process.env.KYUUBIKI_INFILL_PLAN});
    await runInfill.click();
    await phase("complete");
    assert.equal(await stress.inputValue(), "14.55");
    for (const state of ["stopped", "failed", "failed"]) {
      await runInfill.click();
      await phase(state);
      assert.equal(await field("result").textContent(), "");
      if (state === "stopped") assert.match(await field("status").innerText(), /7 \/ 24/);
      await act();
      await phase("complete");
      assert.equal(await mass.inputValue(), "186");
    }
    await runInfill.click();
    await phase("complete");
    assert.match(await field("status").innerText(), /补算.*24 \/ 24.*2 \/ 4/);
    assert.equal(await field("action").textContent(), "‹ 方案权衡");
    assert.match(await field("result").locator("strong").textContent(), /3\.714 mm/);
    assert.match(await field("result").innerText(), /m ≤ 186 g/);
    assert.deepEqual(await page.evaluate(() => window.infillRuns),
      Array(5).fill([report.summary.agent_id, supplement.summary.infill, null]));
    if (process.env.KYUUBIKI_INFILL_RESULT) await dialog.screenshot({path: process.env.KYUUBIKI_INFILL_RESULT});
    const margins = field("margins");
    const openMargins = () => field("result").getByRole("button", {name: "设计裕度"}).click();
    const widen = margins.locator("#margin-widening");
    const verdicts = () => margins.locator("tbody tr").evaluateAll(rows => rows.map(r => r.dataset.margin));
    await openMargins();
    assert.doesNotMatch(await field("status").innerText(), /满足约束/);
    assert.equal(await margins.locator("output").textContent(), "满足约束: 1 / 2");
    assert.deepEqual(await verdicts(), ["short", "pass", "over", "over"]);
    assert.match(await margins.innerText(), /3\.714.*\+0\.0005063.*\+0\.033% · σ.*裕度不足/s);
    assert.match(await margins.innerText(), /3\.715.*\+0\.0285.*\+0\.552% · σ.*满足约束/s);
    assert.deepEqual(await margins.locator("[data-tight]").evaluateAll(cells => cells.map(c => c.dataset.tight)),
      ["stress", "mass", "tip", "tip"]);
    if (process.env.KYUUBIKI_MARGIN_IMAGE) await dialog.screenshot({path: process.env.KYUUBIKI_MARGIN_IMAGE});
    for (const invalid of ["", "-1", "100.001", "0.0331"]) {
      await widen.fill(invalid);
      assert.ok(await margins.locator("table").isHidden());
      assert.equal(await margins.locator("output").textContent(), "");
      assert.equal(await widen.getAttribute("aria-invalid"), "true");
    }
    for (const [value, a, b] of [["0.033", "pass", "pass"], ["0.034", "short", "pass"],
      ["0.552", "short", "pass"], ["0.553", "short", "short"]]) {
      await widen.fill(value);
      assert.ok(await margins.locator("table").isVisible());
      assert.deepEqual(await verdicts(), [a, b, "over", "over"]);
      assert.equal(await margins.locator("output").textContent(),
        "满足约束: " + [a, b].filter(state => state === "pass").length + " / 2");
    }
    assert.equal(await page.evaluate(() => window.infillRuns.length), 5);
    const manufacturingView = field("manufacturing");
    const openManufacturing = () => field("result").getByRole("button", {name: "制造筛选"}).click();
    const input = id => manufacturingView.locator("#process-" + id);
    const machineStep = input("step"), processBound = input("bound"), readingError = input("error");
    await openManufacturing();
    await manufacturingView.getByText(/读数范围 · 重叠 51 µm/).waitFor();
    assert.match(await manufacturingView.innerText(), /不能保证区分.*Δt = 1 µm.*Δt > 52 µm.*重叠 49 µm/s);
    assert.deepEqual(await manufacturingView.locator("tbody tr").evaluateAll(rows =>
      rows.map(row => Array.from(row.cells, cell => cell.textContent))), [
      ["B · 3.714", "3.689 … 3.739", "3.688 … 3.740", "可设定"],
      ["B · 3.715", "3.690 … 3.740", "3.689 … 3.741", "可设定"],
    ]);
    if (process.env.KYUUBIKI_PROCESS_IMAGE) await dialog.screenshot({path: process.env.KYUUBIKI_PROCESS_IMAGE});
    const optimize = manufacturingView.locator("#process-optimize");
    const optimum = manufacturingView.locator(".process-optimum").last();
    await optimize.click();
    assert.match(await optimum.innerText(), /3\.714 … 3\.715 mm × 2.*保证一次验收.*无解.*居中目标 · 3\.715 mm/s);
    assert.match(await optimum.innerText(), /23\.573 µm.*0\.286 µm/);
    if (process.env.KYUUBIKI_OPTIMUM_IMAGE) await dialog.screenshot({path: process.env.KYUUBIKI_OPTIMUM_IMAGE});
    await readingError.fill("0.25");
    assert.match(await optimum.innerText(), /保证一次验收.*3\.715 mm × 1/s);
    await readingError.fill("1");
    await page.evaluate(() => { window.holdOptimum = true; });
    await processBound.fill("23");
    await page.waitForFunction(() => window.releaseOptimum);
    await processBound.fill("20");
    await page.evaluate(() => window.releaseOptimum());
    assert.match(await optimum.innerText(), /3\.711 … 3\.718 mm × 8.*可区分 × 1/s);
    assert.equal(await optimum.locator("[data-observe]").count(), 0);
    await machineStep.fill("5");
    assert.match(await optimum.innerText(), /3\.715 mm × 1/);
    await machineStep.fill("10");
    assert.match(await optimum.innerText(), /保证一次验收\s*无解/);
    await machineStep.fill("1");
    await processBound.fill("10");
    assert.match(await optimum.innerText(), /3\.701 … 3\.728 mm × 28.*可区分 × 2/s);
    assert.match(await optimum.innerText(), /3\.701 \/ 3\.728 mm.*读数范围 · 间隔 5 µm/s);
    if (process.env.KYUUBIKI_OPTIMUM_PAIR) await dialog.screenshot({path: process.env.KYUUBIKI_OPTIMUM_PAIR});
    const observe = id => manufacturingView.locator("#observe-" + id);
    const enter = manufacturingView.locator("[data-observe=B]");
    const table = manufacturingView.locator(".observation-table");
    async function changeBounds(value) {
      await observe("load").fill(value);
      await observe("young").fill(value);
    }
    await enter.click();
    assert.equal(await observe("load").inputValue(), "10");
    assert.equal(await observe("young").inputValue(), "5");
    assert.match(await manufacturingView.innerText(), /-217\.893.*不能保证区分/s);
    await checkCalibration(page, dialog, manufacturingView, false);
    await checkRepeats(page, dialog, manufacturingView, repeat, false);
    await checkJoint(page, dialog, manufacturingView, dir, false);
    await observe("back").click();
    await enter.click();
    await observe("calibrate").click();
    assert.match(await manufacturingView.locator("#mount-history").innerText(), /多轮对照 · 6/);
    await manufacturingView.locator("#cal-back").click();
    await page.evaluate(() => { window.holdReadings = true; });
    await changeBounds("0.1");
    await page.waitForFunction(() => window.releaseReadings);
    await changeBounds("0.05");
    await page.evaluate(() => window.releaseReadings());
    assert.match(await manufacturingView.innerText(), /最低可辨载荷 · 3 N.*3\.701 \/ 3\.727 mm.*\+0\.082 µm/s);
    assert.deepEqual(await table.locator("tbody tr").evaluateAll(rows => rows.map(r => r.dataset.separated)),
      ["false", "false", "true"]);
    assert.match(await table.innerText(), /15\.956.*\+0\.672.*1\.335/s);
    if (process.env.KYUUBIKI_OBSERVE_IMAGE) await dialog.screenshot({path: process.env.KYUUBIKI_OBSERVE_IMAGE});
    await observe("sensor").fill("1.0001");
    assert.ok(await observe("calibrate").isDisabled());
    assert.match(await manufacturingView.innerText(), /允许范围/);
    assert.equal(await table.count(), 0);
    await observe("sensor").fill("0.5");
    assert.match(await manufacturingView.innerText(), /无法复核/);
    await observe("sensor").fill("1");
    await observe("young").fill("5.1");
    assert.match(await manufacturingView.innerText(), /允许范围/);
    assert.equal(await table.count(), 0);
    await page.evaluate(() => { window.badReadings = true; });
    await observe("young").fill("0.05");
    assert.match(await manufacturingView.innerText(), /无法复核/);
    await page.evaluate(() => { window.badReadings = false; });
    await changeBounds("0.1");
    assert.match(await manufacturingView.innerText(), /-0\.791.*不能保证区分/s);
    await observe("back").click();
    assert.equal(await processBound.inputValue(), "10");
    assert.ok(await enter.evaluate(el => document.activeElement === el));
    await page.evaluate(() => { window.staleOptimum = true; });
    await processBound.fill("20");
    assert.match(await manufacturingView.innerText(), /无法复核/);
    await page.evaluate(() => { window.staleOptimum = false; window.badOptimum = true; });
    await processBound.fill("25");
    assert.match(await manufacturingView.innerText(), /无法复核/);
    await page.evaluate(() => { window.badOptimum = false; });
    await optimize.click();
    assert.match(await manufacturingView.innerText(), /重叠 51 µm/);
    await machineStep.fill("5");
    assert.match(await manufacturingView.innerText(), /不足两个.*3\.714.*不对齐.*3\.715.*可设定/s);
    assert.equal(await manufacturingView.locator("[data-separation]").count(), 0);
    await machineStep.fill("1");
    await processBound.fill("26");
    assert.match(await manufacturingView.innerText(), /超出已校核公差/);
    await processBound.fill("25");
    await readingError.fill("0");
    assert.match(await manufacturingView.innerText(), /读数范围 · 重叠 49 µm/);
    await page.evaluate(() => { window.holdProcess = true; });
    await readingError.fill("1");
    await page.waitForFunction(() => window.releaseProcess);
    await processBound.fill("0.25");
    await readingError.fill("0.25");
    assert.match(await manufacturingView.innerText(), /不能保证区分.*间隔 0\.5 µm.*端点相接/s);
    await readingError.fill("0.249");
    await page.evaluate(() => window.releaseProcess());
    assert.match(await manufacturingView.innerText(), /可区分.*间隔 0\.002 µm/s);
    assert.equal(await manufacturingView.locator("[data-separation=apart]").count(), 1);
    for (const value of ["", "-1", "0.0001"]) {
      await readingError.fill(value);
      assert.match(await manufacturingView.innerText(), /允许范围/);
      assert.equal(await manufacturingView.locator("table").count(), 0);
    }
    await page.evaluate(() => { window.badProcess = true; });
    await readingError.fill("0.25");
    assert.match(await manufacturingView.innerText(), /无法复核/);
    assert.equal(await manufacturingView.locator("table").count(), 0);
    await page.evaluate(() => { window.badProcess = false; });
    assert.equal(await page.evaluate(() => window.infillRuns.length), 5);
    await trade();
    assert.equal(await mass.inputValue(), "186");
    assert.equal(await points.count(), 2);
    await act();
    assert.equal(await stress.inputValue(), "14.55");
    assert.equal(await tip.inputValue(), "0.88");
    await stress.fill("0");
    assert.match(await budget.innerText(), /正数/);
    await stress.fill("15");
    assert.equal(await page.evaluate(() => window.budgetCalls.length), calls);
    await points.click();
    assert.equal(await budget.locator("option:checked").textContent(), "B · 3.7 mm");
    assert.deepEqual(await limits(), ["≤ 0.032", "≥ 188.886", "≤ 3.319"]);
    const chosen = await page.evaluate(() => window.budgetCalls.at(-1));
    assert.deepEqual([chosen.material, chosen.thickness_mm, chosen.plan.max_tip_mm, chosen.plan.max_stress_mpa,
      chosen.max_mass_g], ["B", 3.7, 0.88, 15, 186]);
    if (process.env.KYUUBIKI_PARETO_PICK) await dialog.screenshot({path: process.env.KYUUBIKI_PARETO_PICK});
    await trade();
    await tip.fill("1.1");
    await stress.fill("17");
    assert.equal(await points.first().textContent(), "B · 3.5 ›");
    await field("result").getByRole("button", {name: "全部候选"}).click();
    assert.match(await field("status").innerText(), /5 \/ 28/);
    assert.match(await field("result").locator("strong").textContent(), /3\.675 mm/);
    await field("open").click();
    await phase("complete");
    assert.equal(await effects.count(), 0);
    await openMargins();
    assert.equal(await widen.count(), 0);
    assert.equal(await margins.locator("[data-margin=fixed]").count(), 3);
    assert.doesNotMatch(await margins.innerText(), /Δm|100%/);
    await act();
    assert.equal(await field("eb-pct").inputValue(), "0");
    assert.equal(await field("tolerance").inputValue(), "0");
    assert.equal(await field("variation").evaluate(e => e.open), false);
    await page.setViewportSize({width: 390, height: 680});
    await field("open").click();
    await phase("complete");
    assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1));
    if (process.env.KYUUBIKI_BOUNDS_NARROW) await dialog.screenshot({path: process.env.KYUUBIKI_BOUNDS_NARROW});
    await openMargins();
    assert.match(await margins.innerText(), /≥ \+100%/);
    assert.doesNotMatch(await margins.innerText(), /Δm/);
    await widen.fill("100");
    assert.equal(await margins.locator("output").textContent(), "满足约束: 1 / 5");
    await viewEffects();
    assert.equal(await select.locator("option:checked").textContent(), "B · 3.675 mm");
    assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1));
    assert.ok(await dialog.evaluate(d =>
      d.querySelector("#sweep-sensitivity tfoot").getBoundingClientRect().bottom <=
      d.querySelector("footer").getBoundingClientRect().top));
    if (process.env.KYUUBIKI_SENSITIVITY_NARROW) await dialog.screenshot({path: process.env.KYUUBIKI_SENSITIVITY_NARROW});
    await viewBudget();
    assert.equal(await mass.inputValue(), "");
    assert.deepEqual(await limits(), ["≤ 0.041", "≥ 169.659", "≤ 3.330"]);
    assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1 &&
      d.querySelector("#sweep-budget table").getBoundingClientRect().bottom <= d.querySelector("footer").getBoundingClientRect().top));
    if (process.env.KYUUBIKI_BUDGET_NARROW) await dialog.screenshot({path: process.env.KYUUBIKI_BUDGET_NARROW});
    await mass.fill("184");
    await trade();
    await page.evaluate(() => window.releaseBudget());
    assert.deepEqual(await points.allTextContents(), ["B · 3.675 ›"]);
    await mass.fill("");
    assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1 &&
      d.querySelector(".pareto-list").scrollHeight <= d.querySelector(".pareto-list").clientHeight + 1 &&
      d.querySelector(".pareto-list").getBoundingClientRect().bottom <= d.querySelector("footer").getBoundingClientRect().top));
    if (process.env.KYUUBIKI_PARETO_NARROW) await dialog.screenshot({path: process.env.KYUUBIKI_PARETO_NARROW});
    await page.evaluate(() => { window.reopenInfill = true; });
    await field("open").click();
    await phase("complete");
    assert.match(await field("status").innerText(), /补算.*24 \/ 24.*2 \/ 4/);
    await trade();
    assert.equal(await mass.inputValue(), "186");
    assert.equal(await stress.inputValue(), "14.55");
    await mass.fill("185");
    assert.match(await budget.innerText(), /请打开原扫描目录/);
    assert.equal(await runInfill.count(), 0);
    await openMargins();
    assert.match(await margins.innerText(), /m ≤ 186 g/);
    assert.equal(await widen.inputValue(), "0.1");
    assert.deepEqual(await verdicts(), ["short", "pass", "over", "over"]);
    assert.ok(await dialog.evaluate(d => d.querySelector("#sweep-margins tbody tr:nth-child(2)").getBoundingClientRect().bottom
      <= d.querySelector("footer").getBoundingClientRect().top));
    if (process.env.KYUUBIKI_MARGIN_NARROW) await dialog.screenshot({path: process.env.KYUUBIKI_MARGIN_NARROW});
    await openManufacturing();
    assert.equal(await processBound.inputValue(), "25");
    assert.equal(await readingError.inputValue(), "1");
    assert.match(await manufacturingView.innerText(), /读数范围 · 重叠 51 µm/);
    assert.ok(await dialog.evaluate(d => d.querySelector("#sweep-manufacturing table").getBoundingClientRect().bottom
      <= d.querySelector("footer").getBoundingClientRect().top));
    if (process.env.KYUUBIKI_PROCESS_NARROW) await dialog.screenshot({path: process.env.KYUUBIKI_PROCESS_NARROW});
    await optimize.click();
    assert.match(await optimum.innerText(), /可验收读数.*3\.689936 … 3\.739573 mm/s);
    assert.ok(await dialog.evaluate(d => d.querySelector(".process-optimum:last-child").getBoundingClientRect().bottom
      <= d.querySelector("footer").getBoundingClientRect().top));
    if (process.env.KYUUBIKI_OPTIMUM_NARROW) await dialog.screenshot({path: process.env.KYUUBIKI_OPTIMUM_NARROW});
    await processBound.fill("10");
    await enter.click();
    await checkCalibration(page, dialog, manufacturingView, true);
    await checkRepeats(page, dialog, manufacturingView, repeat, true);
    await checkJoint(page, dialog, manufacturingView, dir, true);
    await changeBounds("0.05");
    assert.match(await manufacturingView.innerText(), /3\.701 \/ 3\.727 mm/);
    assert.ok(await dialog.evaluate(d => d.querySelector(".process-optimum").getBoundingClientRect().bottom
      <= d.querySelector("footer").getBoundingClientRect().top));
    if (process.env.KYUUBIKI_OBSERVE_NARROW) await dialog.screenshot({path: process.env.KYUUBIKI_OBSERVE_NARROW});
    assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1));
    await page.evaluate(() => { window.staleMargins = true; });
    await field("open").click();
    await phase("complete");
    await openMargins();
    assert.match(await margins.innerText(), /无法复核/);
    assert.equal(await margins.locator("table").count(), 0);
    await act();
    assert.equal(await field("eb-pct").inputValue(), "5");
    assert.equal(await field("load-pct").inputValue(), "10");
    assert.ok(await field("variation").evaluate(e => e.open));
    assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1));
    if (history) {
      await page.locator("#study-sweep").click();
      await page.locator("#study-compare").click();
      await page.locator("#study-folder").click();
      await page.locator("#study-folder:enabled").waitFor();
      assert.match(await page.locator("#study-history-status").textContent(), /14 \/ 14.*名义值.*材料与载荷波动/);
    }
    assert.deepEqual(await page.evaluate(() => window.submits), [density, ...Array(9).fill(bands)]);
    assert.deepEqual(await page.evaluate(() => window.__mockErrors), []);
  });
