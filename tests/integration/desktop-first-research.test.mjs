import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { chromium, createDesktopShellRegressionEnvironment } from "./desktop-shell-regression.shared.mjs";
import { createWorkbenchRegressionEnvironment } from "./workbench-shell-regression.shared.mjs";
import { launchIntegrationBrowser } from "./playwright-browser.shared.mjs";
import { studyCopy } from "../../apps/workbench-gui/ui/first-research-copy.js";
import { firstStudyGuidance } from "../../apps/workbench-gui/ui/shared/first-study-guidance.js";
import { BUNDLE_CREATION_TRANSLATIONS } from "../../apps/hub-gui/ui/hub-bundle-creation-copy.js";

test("first study offers translated actions in every desktop language", () => {
  const english = studyCopy("en");
  for (const locale of Object.keys(BUNDLE_CREATION_TRANSLATIONS)) {
    const copy = studyCopy(locale);
    const hints = firstStudyGuidance(locale);
    assert.equal(hints.run, copy.run, locale);
    if (locale !== "en") assert.notEqual(hints.identity, firstStudyGuidance("en").identity, locale);
    assert.ok(Object.values(copy).every(v => v?.trim()), locale);
    if (locale !== "en") {
      assert.notEqual(copy.title, english.title, locale);
      assert.notEqual(copy.different, english.different, locale);
      assert.notEqual(copy.compare, english.compare, locale);
      assert.notEqual(copy.legend, english.legend, locale);
      assert.notEqual(copy.assumptions, english.assumptions, locale);
      assert.notEqual(copy.sweepScope, english.sweepScope, locale);
      for (const key of ["adaptive", "boundary", "allPoints", "extraSolves", "tolerance", "envelope", "nominal",
        "variation", "boundCase", "sensitivity", "force", "combined", "effectsHint",
        "budget", "adverse", "bound", "binding", "infeasible", "massLimit", "optional", "budgetHint",
        "frontier", "noPoints", "frontierHint", "infill", "runInfill", "noInfill", "infillHint", "originalSweep",
        "margins", "grow", "reserve", "marginHint", "alreadyOver", "shortfall", "modelRange",
        "manufacturing", "machineStep", "processBound", "readError", "partBand", "readBand", "onGrid", "offGrid",
        "notCovered", "noPair", "overlap", "gap", "contact", "distinct", "ambiguous", "machineHint",
        "optimizeProcess", "processFit", "assured", "centered", "acceptBand", "adjustOne", "optimizeHint",
        "observe", "sensor", "worstGap", "lightestPair", "firstLoad", "observationHint",
        "calibrate", "simulated", "manualEntry", "forceError", "fitHint", "fitConflict", "holdoutOK", "holdoutMiss", "checkReadings",
        "recordMount", "editMount", "mountReview", "crossCheck", "needMounts", "commonE", "checkMount", "saveMounts", "openMounts", "mountHint"]) {
        assert.notEqual(copy[key], english[key], locale + ": " + key);
      }
    }
  }
});

test("Hub asks only for the study view and requires its exact receipt", { timeout: 45000 }, async t => {
  const desktop = await createDesktopShellRegressionEnvironment();
  t.after(() => desktop.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(desktop.hubUrl, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    const core = window.__TAURI__.core;
    const invoke = core.invoke;
    window.visits = [];
    core.invoke = async (cmd, payload) => {
      if (cmd !== "launch_workbench_gui") return invoke(cmd, payload);
      window.visits.push(payload);
      return window.visits.length === 1 ? "launched" : "first-research";
    };
  });
  const study = page.locator("#home-first-research");
  await study.click();
  await page.locator("#home-project-feedback").getByText(/did not confirm/).waitFor();
  await study.click();
  await page.locator("#home-project-feedback [data-study=ready]").waitFor();
  assert.match(await page.locator("#home-project-feedback").textContent(), /Workbench.*Choose folder and run/);
  assert.deepEqual(await page.evaluate(() => window.visits), Array(2).fill({ view: "first-research" }));
});

test("a study visit never submits; only verified native receipts complete the preview", { timeout: 45000 }, async t => {
  const source = process.env.KYUUBIKI_STUDY_REPORT || new URL(
    "../../evidence/lab-cantilever/interruptions-macos-arm64-3.8.5-20261203/run/predictions.json", import.meta.url);
  const { rows } = JSON.parse(readFileSync(source, "utf8"));
  const workbench = await createWorkbenchRegressionEnvironment();
  t.after(() => workbench.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(workbench.workbenchUrl, { waitUntil: "networkidle" });
  const nominal = { span_mm: 200, width_mm: 20, thickness_mm: [3, 4], youngs_gpa: [69, 69], loads_n: [0.5, 1, 2] };
  // CI reorders archived cases without modifying their physics. A live replay
  // can instead supply a full independent native A/B report.
  const custom = process.env.KYUUBIKI_STUDY_CUSTOM_REPORT
    ? JSON.parse(readFileSync(process.env.KYUUBIKI_STUDY_CUSTOM_REPORT, "utf8"))
    : { state: "complete", parameters: { ...nominal, thickness_mm: [4, 3] },
      rows: [...rows.slice(3), ...rows.slice(0, 3)].map((row, i) => {
        const key = (i < 3 ? "A" : "B") + "-F" + (i % 3 + 1);
        return { ...row, case: key, job_id: "beam-9876-" + key };
      }) };
  await page.evaluate(({ rows, nominal, custom }) => {
    const core = window.__TAURI__.core;
    const invoke = core.invoke;
    core.Channel = class {};
    window.receipts = [];
    window.runs = 0;
    let checks = 0, pending, ticket = { id: "visit", expires: Date.now() + 10000, view: "first-research" };
    core.invoke = async (cmd, args) => {
      if (cmd === "claim_project_handoff") {
        const visit = ticket;
        ticket = null;
        return visit;
      }
      if (cmd === "finish_first_research") return window.receipts.push(args);
      if (cmd === "study_agent") {
        if (++checks === 1) throw new Error("offline");
        return rows[0].agent_id;
      }
      if (cmd === "run_study") {
        window.runs++;
        window.submitted = args.parameters;
        if (args.agent !== rows[0].agent_id) throw new Error("wrong agent");
        if (window.runs === 1) return null;
        const result = { state: "complete", rows, parameters: nominal, directory: "Kyuubiki-beam-01" };
        if (window.runs === 2) {
          args.progress.onmessage(2);
          return new Promise(resolve => {
            pending = { id: args.id, stop: () => resolve({ ...result, state: "stopped", rows: rows.slice(0, 2) }) };
          });
        }
        args.progress.onmessage(6);
        if (window.runs === 3) return { ...result, rows: rows.slice(0, 5) };
        if (window.runs === 5) return { ...custom, directory: "Kyuubiki-beam-02" };
        if (window.runs === 6) return { ...custom, parameters: { ...custom.parameters, width_mm: 500 } };
        return result;
      }
      if (cmd === "stop_study" && args.id === pending?.id) {
        pending.stop();
        return true;
      }
      return invoke(cmd, args);
    };
    window.dispatchEvent(new Event("focus"));
  }, { rows, nominal, custom });
  const phase = name => page.locator('#first-study[data-phase="' + name + '"]').waitFor();
  const act = () => page.locator("#study-action").click();
  await phase("unavailable");
  await page.waitForFunction(() => window.receipts.length);
  assert.deepEqual(await page.evaluate(() => window.receipts), [{ id: "visit", visible: true, agent: null }]);
  await act();
  await phase("ready");
  assert.equal(await page.evaluate(() => window.runs), 0);
  const field = id => page.locator("#study-" + id);
  for (const [id, value] of [["span", ""], ["ea", "0"], ["tb", "3"], ["f2", "2"], ["span", "15"], ["f3", "400"]]) {
    await field(id).fill(value);
    assert.ok(await field("action").isDisabled(), id);
    assert.ok(await field("issue").textContent());
    await field("reset").click();
  }
  await field("width").fill("25");
  await act();
  await phase("ready");
  assert.equal(await field("width").inputValue(), "25");
  assert.deepEqual(await page.evaluate(() => window.submitted), { ...nominal, width_mm: 25 });
  await field("reset").click();
  await act();
  await phase("running");
  assert.ok(await field("compare").isDisabled());
  assert.ok(await field("width").isDisabled());
  await page.keyboard.press("Escape");
  assert.ok(await page.locator("#first-study").isVisible());
  await act();
  await phase("stopped");
  assert.equal(await page.locator("#first-study tr[data-result=pass]").count(), 2);
  assert.equal(await page.locator("#first-study .exceeds").count(), 0);
  await act();
  await phase("ready");
  await act();
  await phase("failed");
  assert.equal(await page.locator("#first-study tr[data-result=pass]").count(), 0);
  await act();
  await phase("ready");
  await act();
  await phase("complete");
  const dialog = page.locator("#first-study");
  assert.equal(await dialog.locator("tr[data-result=pass]").count(), 6);
  assert.equal(await dialog.locator("tbody tr:nth-child(3) .exceeds").textContent(), "> 1");
  assert.equal(await dialog.locator(".exceeds").count(), 1);
  assert.match(await dialog.locator("#study-path").textContent(), /cantilever-review\.kyuubiki\.json$/);
  assert.deepEqual(await dialog.locator("tbody td:nth-child(3)").allTextContents(),
    ["-0.429415", "-0.858830", "-1.717660", "-0.181159", "-0.362319", "-0.724638"]);
  if (process.env.KYUUBIKI_STUDY_SCREENSHOT) {
    await dialog.screenshot({ path: process.env.KYUUBIKI_STUDY_SCREENSHOT });
  }
  for (const width of [1080, 390]) {
    await page.setViewportSize({ width, height: 680 });
    assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1));
  }
  await field("edit").click();
  await phase("ready");
  assert.equal(await dialog.locator("table").isVisible(), false);
  assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1));
  await page.setViewportSize({ width: 1280, height: 800 });
  const p = custom.parameters;
  for (const [id, value] of Object.entries({ span: p.span_mm, width: p.width_mm, ta: p.thickness_mm[0],
    tb: p.thickness_mm[1], ea: p.youngs_gpa[0], eb: p.youngs_gpa[1],
    f1: p.loads_n[0], f2: p.loads_n[1], f3: p.loads_n[2] })) {
    await field(id).fill(String(value));
  }
  if (process.env.KYUUBIKI_STUDY_INPUT_SCREENSHOT) {
    await dialog.screenshot({ path: process.env.KYUUBIKI_STUDY_INPUT_SCREENSHOT });
  }
  await act();
  await phase("complete");
  assert.deepEqual(await page.evaluate(() => window.submitted), p);
  assert.deepEqual(await dialog.locator("tbody td:first-child").allTextContents(), ["A", "A", "A", "B", "B", "B"]);
  assert.deepEqual(await dialog.locator("tbody td:nth-child(3)").allTextContents(),
    custom.rows.map(r => (r.check.tip_uy_m * 1000).toFixed(6)));
  if (process.env.KYUUBIKI_STUDY_CUSTOM_SCREENSHOT) {
    await dialog.screenshot({ path: process.env.KYUUBIKI_STUDY_CUSTOM_SCREENSHOT });
  }
  await field("compare").click();
  assert.equal(await field("comparison").locator("tbody").count(), 2);
  assert.ok(await field("recent").getAttribute("aria-pressed") === "true");
  await field("compare").click();
  assert.equal(await dialog.locator("tr[data-result=pass]").count(), 6);
  await field("edit").click();
  await phase("ready");
  assert.equal(await field("eb").inputValue(), String(p.youngs_gpa[1]));
  await act();
  await phase("failed");
  assert.equal(await dialog.locator("tr[data-result=pass]").count(), 0);
  await page.locator("#study-close").click();
  await page.locator(".viewer__back-button").click();
  await page.locator("#open-study").click();
  await phase("ready");
  assert.equal(await page.evaluate(() => window.runs), 6);
  await field("compare").click();
  assert.equal(await field("comparison").locator("tbody").count(), 2);
  assert.ok(await page.evaluate(() => !window.__mockInvocations.some(i => i.command === "guarded_mutation_action")));
});

// Exercise the same load at different positions without requiring an online Agent in CI.
// Native integration supplies the same three study definitions and their exact solver readings.
function offlineHistory(sweep = null) {
  const make = (id, t, e, loads_n, nominal = false) => {
    const run_id = "beam-" + id;
    const span_mm = nominal ? 200 : 250, width_mm = nominal ? 20 : 25;
    const metric = (unit, value) => ({ unit, value, analytic: value, passed: true });
    const rows = t.flatMap((thickness_mm, i) => loads_n.map((force, j) => {
      const key = (nominal ? "T" + thickness_mm : "AB"[i]) + "-F" + (j + 1);
      const tip = -4 * force * span_mm ** 3 / (e[i] * 1000 * width_mm * thickness_mm ** 3) / 1000;
      const moment = force * span_mm;
      return { agent_id: "fixture", case: key, job_id: run_id + "-" + key, thickness_mm,
        downward_force_n: force, check: { passed: true, tip_uy_m: tip, analytic_tip_uy_m: tip,
          abs_error_m: 0, within_nominal_tip_limit: Math.abs(tip) <= 0.001,
          mechanics: { max_moment: metric("N m", moment / 1000),
            max_stress: metric("Pa", 6e6 * moment / (width_mm * thickness_mm ** 2)),
            total_strain_energy: metric("J", -tip * force / 2) } } };
    }));
    return { directory: "Kyuubiki-beam-" + id, run_id, rows,
      parameters: { span_mm, width_mm, thickness_mm: t, youngs_gpa: e, loads_n } };
  };
  if (sweep) {
    const runs = sweep.candidates.filter(c => c.material === "A").map((c, i) =>
      make(i + 1, [c.thickness_mm, c.thickness_mm], sweep.plan.youngs_gpa, sweep.plan.loads_n));
    return { sweep: true, total: runs.length, skipped: 0, runs: runs.reverse() };
  }
  return { total: 4, skipped: 1, runs: [
    make(3, [4, 4], [69, 200], [1, 3, 4.5]),
    make(2, [3.5, 3.5], [69, 200], [0.75, 1.5, 3]),
    make(1, [3, 4], [69, 69], [0.5, 1, 2], true),
  ] };
}

async function checkScreening(page, field, snapshot) {
  const selected = [snapshot.runs[0].rows[1], snapshot.runs[0].rows[4],
    snapshot.runs[1].rows[2], snapshot.runs[1].rows[5]];
  const result = process.env.KYUUBIKI_STUDY_SCREENING
    ? JSON.parse(readFileSync(process.env.KYUUBIKI_STUDY_SCREENING, "utf8"))
    : selected.map((r, i) => ({ job_id: r.job_id, over_tip: i % 2 === 0,
      over_stress: false, lightest: i === 3, mass_g: [67.5, 195, 59.0625, 170.625][i] }));
  await page.evaluate(reply => {
    const core = window.__TAURI__.core, invoke = core.invoke;
    window.screens = [];
    core.invoke = async (cmd, args) => {
      if (cmd !== "screen_studies") return invoke(cmd, args);
      window.screens.push(structuredClone(args));
      if (window.screens.length === 1) return reply.map((v, i) => ({
        ...v, lightest: false, mass_g: i === 3 ? null : v.mass_g,
      }));
      if (window.screens.length === 3) return reply.slice().reverse();
      if (window.screens.length === 4) return new Promise(resolve => {
        window.finishScreen = () => resolve(reply);
      });
      return reply;
    };
  }, result);
  const rows = page.locator(".study-candidate"), winner = page.locator(".study-candidate[data-result=best]");
  const densities = rows.locator("input");
  await field("screen").click();
  assert.equal(await rows.count(), 4);
  assert.ok(await field("rank").isDisabled());
  await field("screen-stress").fill("15");
  await densities.first().fill("0");
  assert.ok(await field("rank").isDisabled());
  for (const [i, rho] of [2700, 7800, 2700].entries()) await densities.nth(i).fill(String(rho));
  await field("rank").click();
  assert.match(await field("screen-status").textContent(), /待补密度/);
  assert.equal(await winner.count(), 0);
  await densities.last().fill("7800");
  await field("rank").click();
  await winner.waitFor();
  assert.equal(await winner.getAttribute("data-job"), selected[3].job_id);
  assert.match(await winner.textContent(), /170\.625 g/);
  assert.equal(await page.locator(".study-candidate[data-result=over]").count(), 2);
  const request = await page.evaluate(() => window.screens[1]);
  assert.deepEqual(request.limits, { force_n: 3, span_mm: 250, max_tip_mm: 1, max_stress_mpa: 15 });
  assert.deepEqual(request.pairs.flatMap(p => p.samples), selected.map((r, i) => ({
    job_id: r.job_id, tip_m: r.check.tip_uy_m, max_stress_pa: r.check.mechanics.max_stress.value,
    density_kg_m3: i % 2 ? 7800 : 2700,
  })));
  const dialog = page.locator("#first-study");
  if (process.env.KYUUBIKI_STUDY_SCREENSHOT_RANK) {
    await dialog.screenshot({ path: process.env.KYUUBIKI_STUDY_SCREENSHOT_RANK });
  }
  await page.setViewportSize({ width: 390, height: 680 });
  assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1));
  if (process.env.KYUUBIKI_STUDY_SCREENSHOT_RANK_MOBILE) {
    await dialog.screenshot({ path: process.env.KYUUBIKI_STUDY_SCREENSHOT_RANK_MOBILE });
  }
  await field("screen-status").getByRole("button", { name: "#2 B" }).click();
  assert.ok(await winner.evaluate(el => document.activeElement === el));
  await field("rank").click();
  assert.match(await field("screen-status").textContent(), /无法复核/);
  assert.equal(await winner.count(), 0);
  await field("rank").click();
  await page.waitForFunction(() => !!window.finishScreen);
  await field("screen-tip").fill("0.7");
  await page.evaluate(() => window.finishScreen());
  assert.equal(await winner.count(), 0);
  assert.ok(await field("rank").isEnabled());
  await field("force").selectOption("1");
  assert.equal(await rows.count(), 2);
  assert.equal(await densities.first().inputValue(), "2700");
  await field("screen-span").selectOption("200");
  assert.equal(await rows.count(), 2);
  assert.equal(await densities.first().inputValue(), "");
  await field("screen").click();
  await field("force").selectOption("3");
  await page.setViewportSize({ width: 1280, height: 900 });
}

test("offline study comparison aligns forces, validates mechanics and reuses inputs without dispatch",
  { timeout: 45000 }, async t => {
    const snapshot = process.env.KYUUBIKI_STUDY_HISTORY
      ? JSON.parse(readFileSync(process.env.KYUUBIKI_STUDY_HISTORY, "utf8")) : offlineHistory();
    const desktop = await createWorkbenchRegressionEnvironment();
    t.after(() => desktop.cleanup());
    const browser = await launchIntegrationBrowser(chromium);
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.setDefaultTimeout(5000);
    await page.goto(desktop.workbenchUrl, { waitUntil: "networkidle" });
    await page.evaluate(data => {
      const core = window.__TAURI__.core, invoke = core.invoke;
      window.picks = 0;
      window.submits = 0;
      core.invoke = async (command, payload) => {
        if (command === "study_agent") throw new Error("offline");
        if (command === "run_study") window.submits++;
        if (command !== "study_history") return invoke(command, payload);
        const copy = structuredClone(data);
        switch (++window.picks) {
          case 2: return null;
          case 3: copy.runs[0].rows[1].check.mechanics.max_stress.unit = "MPa"; break;
          case 4: throw new Error("unreadable");
          case 5: return { total: 0, skipped: 0, runs: [] };
          case 6: return new Promise(resolve => { window.resolveOld = () => resolve(copy); });
          case 7: copy.runs[0].rows[0].check.mechanics.total_strain_energy.value = 0; break;
        }
        return copy;
      };
    }, snapshot);
    const field = id => page.locator("#study-" + id);
    const dialog = page.locator("#first-study");
    if (await page.locator(".viewer__back-button").isVisible()) await page.locator(".viewer__back-button").click();
    await page.locator("#desktop-settings-open").click();
    await page.locator("#shell-language-select").selectOption("zh");
    await page.locator("#desktop-settings > button").click();
    await page.locator("#study-compare", { hasText: "多轮对比" })
      .waitFor({ state: "attached" });
    await page.locator("#open-study").click();
    await page.locator("#first-study[data-phase=unavailable]").waitFor();
    await field("compare").click();
    const table = field("comparison");
    const groups = table.locator("tbody");
    const pick = async () => {
      await field("folder").click();
      await page.locator("#study-folder:enabled").waitFor();
    };
    assert.equal(await page.evaluate(() => window.picks), 0);
    await pick();
    assert.equal(await field("force").inputValue(), "3");
    assert.equal(await groups.count(), 3);
    assert.match(await field("history-status").textContent(), /3 \/ 4.+1/);
    assert.equal(await field("history").locator("output").textContent(), "2 / 3");
    assert.match(await groups.last().textContent(), /未计算此载荷/);
    async function checkRow(group, design, position) {
      const check = snapshot.runs[group].rows[3 * design + position].check;
      const cells = await groups.nth(group).locator("tr").nth(design + 1).locator("td").allTextContents();
      const actual = cells.slice(-3).map(Number);
      const expected = [check.tip_uy_m * 1000, check.mechanics.max_stress.value / 1e6,
        check.mechanics.total_strain_energy.value * 1000];
      assert.equal(actual.length, 3);
      expected.forEach((value, i) => assert.ok(Math.abs(actual[i] - value) <= 1e-6 * Math.abs(value)));
    }
    await checkRow(0, 0, 1);
    await checkRow(1, 1, 2);
    if (process.env.KYUUBIKI_STUDY_HISTORY_SCREENSHOT) {
      await dialog.screenshot({ path: process.env.KYUUBIKI_STUDY_HISTORY_SCREENSHOT });
    }
    await checkScreening(page, field, snapshot);
    await page.setViewportSize({ width: 390, height: 680 });
    assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1));
    if (process.env.KYUUBIKI_STUDY_MOBILE_SCREENSHOT) {
      await dialog.screenshot({ path: process.env.KYUUBIKI_STUDY_MOBILE_SCREENSHOT });
    }
    await field("force").selectOption("1");
    await checkRow(0, 1, 0);
    await checkRow(2, 0, 1);
    assert.equal(await groups.nth(1).locator("td").count(), 1);
    await pick();
    assert.equal(await field("force").inputValue(), "1");
    await pick();
    assert.ok(await field("history-error").isVisible());
    assert.equal(await groups.count(), 0);
    await pick();
    assert.ok(await field("history-error").isVisible());
    await pick();
    assert.ok(await field("history-error").isHidden());
    assert.ok(await field("force").isHidden());
    await field("folder").click();
    await page.waitForFunction(() => !!window.resolveOld);
    await field("close").click();
    await page.locator("#open-study").click();
    await field("compare").click();
    await page.evaluate(() => window.resolveOld());
    assert.equal(await groups.count(), 0);
    await pick();
    assert.ok(await field("history-error").isVisible());
    await pick();
    await groups.first().getByRole("button").click();
    await field("parameters").waitFor();
    assert.equal(await field("span").inputValue(), "250");
    assert.equal(await field("f3").inputValue(), "4.5");
    assert.equal(await field("eb").inputValue(), "200");
    assert.equal(await page.evaluate(() => window.submits), 0);
    assert.deepEqual(await page.evaluate(() => window.__mockErrors), []);
  });

function sweepFixture(adaptive = false, tol = 0) {
  const plan = { span_mm: 250, width_mm: 25, min_mm: 3, max_mm: 4, step_mm: 0.25,
    youngs_gpa: [69, 200], density_kg_m3: [2700, 7800], loads_n: [0.75, 1.5, 3],
    max_tip_mm: 1, max_stress_mpa: 15 };
  const steps = [3, 3.25, 3.5, 3.75, 4];
  const points = Array.from({length: 9}, (_, i) => 3275 + i * 25);
  if (adaptive) steps.push(...points.map(t => t / 1000));
  const physical = [...new Set(steps.flatMap(t => [t, +(t - tol).toFixed(3)]))];
  const id = t => "beam-" + (physical.indexOf(t) + 1);
  const candidates = steps.flatMap(t => ["A", "B"].map((material, m) => {
    const tip = x => 4 * 3 * 250 ** 3 / (plan.youngs_gpa[m] * 1000 * 25 * x ** 3);
    const stress = x => 6 * 3 * 250 / (25 * x ** 2);
    const mass = x => x * 25 * 250 * plan.density_kg_m3[m] / 1e6;
    const lower = +(t - tol).toFixed(3);
    const envelope = { lower_run_id: id(lower), lower_mm: lower, nominal_tip_mm: tip(t),
      nominal_stress_mpa: stress(t), max_mass_g: mass(t + tol) };
    return { run_id: id(t), material, thickness_mm: t, peak_tip_mm: tip(lower), peak_stress_mpa: stress(lower),
      mass_g: mass(t), over_tip: tip(lower) > 1, ...(tol ? {envelope} : {}),
      over_stress: stress(lower) > 15, lightest: t === (adaptive && !tol ? 3.475 : 3.5) && m === 1 };
  }));
  return { state: "complete", directory: "Kyuubiki-sweep-01", completed: physical.length * 6,
    nondominated: candidates.map((_, i) => i),
    summary: { plan, agent_id: "local-review-run", candidates, ...(adaptive ? {refinement_um: points} : {}),
      ...(tol ? {tolerance_mm: tol} : {}), run_sha256: physical.map((_, i) => i.toString(16).padStart(64, "0")) } };
}

test("thickness sweep never publishes on interruption or mixed replies, and reopens offline",
  { timeout: 45000 }, async t => {
    const sweep = process.env.KYUUBIKI_STUDY_SWEEP
      ? JSON.parse(readFileSync(process.env.KYUUBIKI_STUDY_SWEEP, "utf8")) : sweepFixture();
    sweep.directory = "Kyuubiki-sweep-01";
    const desktop = await createWorkbenchRegressionEnvironment();
    t.after(() => desktop.cleanup());
    const browser = await launchIntegrationBrowser(chromium);
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1280, height: 960 } });
    page.setDefaultTimeout(5000);
    await page.goto(desktop.workbenchUrl, { waitUntil: "networkidle" });
    await page.evaluate(snapshot => {
      const core = window.__TAURI__.core, invoke = core.invoke;
      core.Channel = class {};
      let stop;
      window.plans = [];
      window.offline = false;
      core.invoke = async (command, args) => {
        if (command === "study_agent") {
          if (window.offline) throw new Error("offline");
          return snapshot.summary.agent_id;
        }
        if (command === "run_study_sweep") {
          window.plans.push(args.search.plan);
          if (window.plans.length === 1) return null;
          if (window.plans.length === 2) {
            args.progress.onmessage(7);
            return new Promise(resolve => {
              stop = id => {
                if (id !== args.id) return false;
                resolve({ state: "stopped", completed: 7, directory: "Kyuubiki-sweep-00", summary: null });
                return true;
              };
            });
          }
          args.progress.onmessage(30);
          const result = structuredClone(snapshot);
          if (window.plans.length === 3) result.summary.candidates.pop();
          if (window.plans.length === 4) result.summary.plan.max_tip_mm = 0.95;
          return result;
        }
        if (command === "stop_study") return stop(args.id);
        if (command === "open_study_sweep") return snapshot;
        return invoke(command, args);
      };
    }, sweep);
    if (await page.locator(".viewer__back-button").isVisible()) await page.locator(".viewer__back-button").click();
    await page.locator("#desktop-settings-open").click();
    await page.locator("#shell-language-select").selectOption("zh");
    await page.locator("#desktop-settings > button").click();
    const field = id => page.locator("#sweep-" + id);
    const phase = value => page.locator('#sweep-view[data-phase="' + value + '"]').waitFor();
    const act = () => field("action").click();
    const dialog = page.locator("#first-study");
    const open = async () => {
      await page.locator("#open-study").click();
      await page.locator("#study-sweep").click();
      await phase("edit");
    };
    await open();
    assert.match(await field("status").textContent(), /30/);
    for (const [id, v] of [["step", "0.3"], ["step", "0.01"], ["step", "0"], ["min", "1"],
      ["ea", "200"], ["ra", "0"], ["max", "3"], ["f1", "2"], ["tip", ""]]) {
      const input = field(id), before = await input.inputValue();
      await input.fill(v);
      assert.ok(await field("action").isDisabled(), id);
      await input.fill(before);
    }
    assert.deepEqual(await page.evaluate(() => window.plans), []);
    if (process.env.KYUUBIKI_SWEEP_PLAN_IMAGE) await dialog.screenshot({ path: process.env.KYUUBIKI_SWEEP_PLAN_IMAGE });
    await act();
    await phase("edit");
    await act();
    await phase("running");
    assert.equal(await field("progress").getAttribute("value"), "7");
    assert.ok(await page.locator("#study-sweep").isDisabled());
    await page.keyboard.press("Escape");
    assert.ok(await dialog.isVisible());
    await act();
    await phase("stopped");
    assert.match(await field("status").textContent(), /7 \/ 30/);
    assert.equal(await field("result").textContent(), "");
    for (const next of ["failed", "failed", "complete"]) {
      await act();
      await phase("edit");
      await act();
      await phase(next);
      if (next === "failed") assert.equal(await field("result").textContent(), "");
    }
    assert.deepEqual(await page.evaluate(() => window.plans), Array(5).fill(sweep.summary.plan));
    assert.equal(await field("result").locator("tbody tr").count(), 10);
    assert.match(await field("status").textContent(), /3 \/ 10/);
    assert.match(await field("result").locator("strong").textContent(), /B · 3.5 mm · 170.625 g/);
    if (process.env.KYUUBIKI_SWEEP_RESULT_IMAGE) await dialog.screenshot({ path: process.env.KYUUBIKI_SWEEP_RESULT_IMAGE });
    await page.setViewportSize({ width: 390, height: 680 });
    assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1));
    if (process.env.KYUUBIKI_SWEEP_NARROW_IMAGE) await dialog.screenshot({ path: process.env.KYUUBIKI_SWEEP_NARROW_IMAGE });
    await page.locator("#study-close").click();
    await page.evaluate(() => { window.offline = true; });
    await open();
    assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1));
    await field("open").click();
    await phase("complete");
    assert.equal(await field("result").locator("[data-sweep-result=best]").count(), 1);
    await act();
    assert.equal(await field("step").inputValue(), "0.25");
    assert.equal(await page.evaluate(() => window.plans.length), 5);
    assert.deepEqual(await page.evaluate(() => window.__mockErrors), []);
  });

test("adaptive sweep is opt-in, stops during refinement and checks the complete grid on reopen",
  { timeout: 45000 }, async t => {
    const report = process.env.KYUUBIKI_STUDY_ADAPTIVE
      ? JSON.parse(readFileSync(process.env.KYUUBIKI_STUDY_ADAPTIVE, "utf8")) : sweepFixture(true);
    report.directory = "Kyuubiki-sweep-02";
    const desktop = await createWorkbenchRegressionEnvironment();
    t.after(() => desktop.cleanup());
    const browser = await launchIntegrationBrowser(chromium);
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1280, height: 960 } });
    page.setDefaultTimeout(5000);
    await page.goto(desktop.workbenchUrl, { waitUntil: "networkidle" });
    await page.evaluate(([snapshot, coarse, history]) => {
      const core = window.__TAURI__.core, invoke = core.invoke;
      core.Channel = class {};
      let stop;
      window.modes = [];
      core.invoke = async (command, args) => {
        if (command === "study_agent") {
          if (window.offline) throw new Error("offline");
          return snapshot.summary.agent_id;
        }
        if (command === "run_study_sweep") {
          window.modes.push(args.search.adaptive);
          args.progress.onmessage([30, null]);
          if (window.modes.length === 1) return coarse;
          args.progress.onmessage([31, 84]);
          if (window.modes.length === 2) return new Promise(resolve => {
            stop = id => {
              if (id !== args.id) return false;
              resolve({ state: "stopped", completed: 31, directory: "Kyuubiki-sweep-00", summary: null });
              return true;
            };
          });
          const result = structuredClone(snapshot);
          if (window.modes.length === 3) {
            result.summary.refinement_um[0] = 3276;
            result.summary.candidates[10].thickness_mm = result.summary.candidates[11].thickness_mm = 3.276;
          }
          return result;
        }
        if (command === "stop_study") return stop(args.id);
        if (command === "open_study_sweep") return snapshot;
        if (command === "study_history") return history;
        return invoke(command, args);
      };
    }, [report, sweepFixture(), offlineHistory(report.summary)]);
    if (await page.locator(".viewer__back-button").isVisible()) await page.locator(".viewer__back-button").click();
    await page.locator("#desktop-settings-open").click();
    await page.locator("#shell-language-select").selectOption("zh");
    await page.locator("#desktop-settings > button").click();
    const dialog = page.locator("#first-study");
    const field = id => page.locator("#sweep-" + id);
    const phase = value => page.locator('#sweep-view[data-phase="' + value + '"]').waitFor();
    const act = () => field("action").click();
    const open = async () => {
      await page.locator("#open-study").click();
      await page.locator("#study-sweep").click();
      await phase("edit");
    };
    await open();
    assert.equal(await field("adaptive").isChecked(), false);
    await field("adaptive").check();
    assert.match(await field("status").textContent(), /30.*138/);
    for (const next of ["failed", "running", "failed", "complete"]) {
      await act();
      await phase(next);
      if (next === "running") {
        assert.match(await field("status").textContent(), /31 \/ 84/);
        assert.ok(await field("action").isEnabled());
        await act();
        await phase("stopped");
        assert.match(await field("status").textContent(), /31 \/ 84/);
      }
      if (next !== "complete") {
        assert.equal(await field("result").textContent(), "");
        await act();
        await phase("edit");
      }
    }
    assert.match(await field("status").textContent(), /84 \/ 84.*54.*4 \/ 28/);
    const table = field("result").locator("tbody");
    const visible = table.locator("tr:visible");
    assert.equal(await visible.count(), 4);
    assert.match(await table.locator('tr[data-sweep-result=best]').innerText(), /3\.475.*169\.406/);
    assert.match(await table.innerText(), /3\.45\s+B.*σ↑/);
    if (process.env.KYUUBIKI_ADAPTIVE_IMAGE) await dialog.screenshot({path: process.env.KYUUBIKI_ADAPTIVE_IMAGE});
    await dialog.getByRole("button", {name: "全部候选"}).click();
    assert.equal(await visible.count(), 28);
    await dialog.getByRole("button", {name: "边界对比"}).click();
    await act();
    await field("adaptive").uncheck();
    await page.locator("#study-close").click();
    await page.evaluate(() => { window.offline = true; });
    await page.setViewportSize({width: 390, height: 680});
    await open();
    await field("open").click();
    await phase("complete");
    assert.equal(await visible.count(), 4);
    assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1));
    if (process.env.KYUUBIKI_ADAPTIVE_NARROW) await dialog.screenshot({path: process.env.KYUUBIKI_ADAPTIVE_NARROW});
    await act();
    assert.ok(await field("adaptive").isChecked());
    await page.locator("#study-sweep").click();
    await page.locator("#study-compare").click();
    await page.locator("#study-folder").click();
    await page.locator("#study-folder:enabled").waitFor();
    assert.match(await page.locator("#study-history-status").textContent(), /14 \/ 14/);
    const studies = page.locator("#study-comparison tbody");
    assert.equal(await studies.count(), 14);
    assert.match(await studies.first().innerText(), /3\.475/);
    assert.match(await studies.nth(1).innerText(), /3\.45/);
    assert.match(await studies.last().innerText(), /3\s+69/);
    assert.deepEqual(await page.evaluate(() => window.modes), [true, true, true, true]);
    assert.deepEqual(await page.evaluate(() => window.__mockErrors), []);
  });

test("tolerance sweep requires both endpoints, counts actual solves and separates nominal history",
  { timeout: 45000 }, async t => {
    const input = process.env.KYUUBIKI_TOLERANCE_DIR;
    const report = input ? JSON.parse(readFileSync(input + "/tolerance.json", "utf8")) : sweepFixture(true, 0.025);
    report.directory = "Kyuubiki-sweep-03";
    const history = input ? JSON.parse(readFileSync(input + "/tolerance-history.json", "utf8"))
      : {...offlineHistory(report.summary), tolerance_mm: 0.025};
    const desktop = await createWorkbenchRegressionEnvironment();
    t.after(() => desktop.cleanup());
    const browser = await launchIntegrationBrowser(chromium);
    t.after(() => browser.close());
    const page = await browser.newPage({viewport: {width: 1280, height: 960}});
    page.setDefaultTimeout(5000);
    await page.goto(desktop.workbenchUrl, {waitUntil: "networkidle"});
    await page.evaluate(([report, history]) => {
      const core = window.__TAURI__.core, invoke = core.invoke;
      core.Channel = class {};
      window.submits = [];
      core.invoke = async (command, args) => {
        if (command === "study_agent") return report.summary.agent_id;
        if (command === "study_history") return history;
        if (command === "open_study_sweep") return report;
        if (command !== "run_study_sweep") return invoke(command, args);
        window.submits.push(args.search.tolerance_mm);
        const result = structuredClone(report);
        const last = result.summary.candidates.at(-1);
        if (window.submits.length === 1) result.summary.tolerance_mm = 0;
        if (window.submits.length === 2) last.envelope.lower_run_id = last.run_id;
        if (window.submits.length === 3) last.envelope.max_mass_g = last.mass_g;
        args.progress.onmessage([61, 108]);
        return result;
      };
    }, [report, history]);
    if (await page.locator(".viewer__back-button").isVisible()) await page.locator(".viewer__back-button").click();
    await page.locator("#desktop-settings-open").click();
    await page.locator("#shell-language-select").selectOption("zh");
    await page.locator("#desktop-settings > button").click();
    await page.locator("#open-study").click();
    await page.locator("#study-sweep").click();
    const field = id => page.locator("#sweep-" + id);
    const act = () => field("action").click();
    const phase = p => page.locator('#sweep-view[data-phase="' + p + '"]').waitFor();
    for (const v of ["-1", "0.0005", "2", "3", ""]) {
      await field("tolerance").fill(v);
      assert.ok(await field("action").isDisabled());
    }
    await field("tolerance").fill("0.025");
    assert.match(await field("status").textContent(), /60/);
    await field("adaptive").check();
    for (const state of ["failed", "failed", "failed", "complete"]) {
      await act();
      await phase(state);
      if (state === "failed") {
        assert.equal(await field("result").textContent(), "");
        await act();
      }
    }
    assert.match(await field("status").textContent(), /108 \/ 108.*48.*3 \/ 28/);
    const dialog = page.locator("#first-study");
    assert.match(await field("result").locator("strong").textContent(), /B · 3\.5 mm.*171\.844/);
    const stress = field("result").locator("tr:visible td:nth-child(4)").first();
    assert.match(await stress.innerText(), /14\.9061\s+15\.1229/);
    assert.equal(await stress.locator(".sweep-over").textContent(), "15.1229");
    if (process.env.KYUUBIKI_TOLERANCE_IMAGE) await dialog.screenshot({path: process.env.KYUUBIKI_TOLERANCE_IMAGE});
    await act();
    await field("tolerance").fill("0");
    await page.setViewportSize({width: 390, height: 680});
    await field("open").click();
    await phase("complete");
    assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1));
    if (process.env.KYUUBIKI_TOLERANCE_NARROW) await dialog.screenshot({path: process.env.KYUUBIKI_TOLERANCE_NARROW});
    await act();
    assert.equal(await field("tolerance").inputValue(), "0.025");
    await page.locator("#study-sweep").click();
    await page.locator("#study-compare").click();
    await page.locator("#study-folder").click();
    await page.locator("#study-folder:enabled").waitFor();
    assert.match(await page.locator("#study-history-status").textContent(), /14 \/ 14.*名义值.*0\.025/);
    assert.deepEqual(await page.evaluate(() => window.submits), Array(4).fill(0.025));
  });
