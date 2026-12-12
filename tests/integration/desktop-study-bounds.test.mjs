import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { chromium } from "./desktop-shell-regression.shared.mjs";
import { createWorkbenchRegressionEnvironment } from "./workbench-shell-regression.shared.mjs";
import { launchIntegrationBrowser } from "./playwright-browser.shared.mjs";

const bands = { youngs_pct: [3, 5], density_pct: [1, 2], load_pct: 10 };

// Independent rectangular beam fixture for CI. Native acceptance can replace
// it with the exact solver receipts produced by first_research::live_check.
function fixture(variation, tolerance = 0) {
  const plan = { span_mm: 250, width_mm: 25, min_mm: 3, max_mm: 4, step_mm: 0.25,
    youngs_gpa: [69, 200], density_kg_m3: [2700, 7800], loads_n: [0.75, 1.5, 3],
    max_tip_mm: 1, max_stress_mpa: 15 };
  const refinement = Array.from({length: 9}, (_, i) => 3525 + 25 * i);
  const points = [3, 3.25, 3.5, 3.75, 4];
  if (tolerance) points.push(...refinement.map(n => n / 1000));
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
      peak_stress_mpa: w.stress, over_tip: w.tip > 1, over_stress: w.stress > 15,
      lightest: material === "B" && t === (tolerance ? 3.675 : 3.5) };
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
    summary: { plan, candidates, agent_id: "local-review-run", variation,
      ...(tolerance ? {tolerance_mm: tolerance, refinement_um: refinement} : {}),
      run_sha256: Array.from({ length: runs.size }, (_, i) => (i + 1).toString(16).padStart(64, "0")) } };
}

test("bounded study checks inputs, load-case identity, upper mass and offline settings",
  { timeout: 45000 }, async t => {
    const dir = process.env.KYUUBIKI_BOUNDED_DIR;
    const report = dir ? JSON.parse(readFileSync(dir + "/bounded.json", "utf8")) : fixture(bands, 0.025);
    report.directory = "Kyuubiki-sweep-04";
    const history = dir ? JSON.parse(readFileSync(dir + "/bounded-history.json", "utf8")) : null;
    const density = { youngs_pct: [0, 0], density_pct: [1, 2], load_pct: 0 };
    const desktop = await createWorkbenchRegressionEnvironment();
    t.after(() => desktop.cleanup());
    const browser = await launchIntegrationBrowser(chromium);
    t.after(() => browser.close());
    const page = await browser.newPage({viewport: {width: 1280, height: 960}});
    page.setDefaultTimeout(5000);
    await page.goto(desktop.workbenchUrl, {waitUntil: "networkidle"});
    await page.evaluate(([bounded, densityOnly, plain, history]) => {
      const core = window.__TAURI__.core, invoke = core.invoke;
      core.Channel = class {};
      window.submits = [];
      let opened = 0;
      core.invoke = async (command, args) => {
        if (command === "study_agent") return bounded.summary.agent_id;
        if (command === "open_study_sweep") return opened++ === 0 ? plain : bounded;
        if (command === "study_history") return history;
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
        }
        args.progress.onmessage([61, 168]);
        return result;
      };
    }, [report, fixture(density), fixture(undefined), history]);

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
    for (const expected of [...Array(6).fill("failed"), "complete"]) {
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
    await field("open").click();
    await phase("complete");
    assert.equal(await effects.count(), 0);
    await act();
    assert.equal(await field("eb-pct").inputValue(), "0");
    assert.equal(await field("tolerance").inputValue(), "0");
    assert.equal(await field("variation").evaluate(e => e.open), false);
    await page.setViewportSize({width: 390, height: 680});
    await field("open").click();
    await phase("complete");
    assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1));
    if (process.env.KYUUBIKI_BOUNDS_NARROW) await dialog.screenshot({path: process.env.KYUUBIKI_BOUNDS_NARROW});
    await viewEffects();
    assert.equal(await select.locator("option:checked").textContent(), "B · 3.675 mm");
    assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1));
    assert.ok(await dialog.evaluate(d =>
      d.querySelector("#sweep-sensitivity tfoot").getBoundingClientRect().bottom <=
      d.querySelector("footer").getBoundingClientRect().top));
    if (process.env.KYUUBIKI_SENSITIVITY_NARROW) await dialog.screenshot({path: process.env.KYUUBIKI_SENSITIVITY_NARROW});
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
    assert.deepEqual(await page.evaluate(() => window.submits), [density, ...Array(7).fill(bands)]);
    assert.deepEqual(await page.evaluate(() => window.__mockErrors), []);
  });
