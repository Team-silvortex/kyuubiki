import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { biasCopy, biasKeys } from "../../apps/workbench-gui/ui/first-research-bias-copy.js";
import { repeatCopy } from "../../apps/workbench-gui/ui/first-research-repeat-copy.js";
import { studyCopy } from "../../apps/workbench-gui/ui/first-research-copy.js";

// Only the browser harness uses fixed responses. Native replay replaces these
// with SDK calculations and solver-backed inputs.
export function repeatFixtures(fits) {
  const path = new URL("../../sdks/rust/examples/cantilever_lab/synthetic-mounts.json", import.meta.url);
  const {input} = JSON.parse(readFileSync(path, "utf8"));
  const singles = input.mounts.map(({sample}, i) => ({...fits[i < 3 ? 0 : 2], input: {observation: input.observation, sample}}));
  const empty = {zero_um:null, span_delta_mm:null, fixture_um_per_n:null, modulus_gpa:null};
  const thin = {next_check:"measure_span_and_fixture", ranges:{...empty,
    span_delta_mm:[1.594,1.791], fixture_um_per_n:[4.739,5.321], modulus_gpa:[195.762,196.223]}};
  const thick = {next_check:"measure_span", ranges:{...empty,
    span_delta_mm:[-0.925,-0.728], modulus_gpa:[201.758,202.237]}};
  const reports = Array.from({length: 7}, (_, k) => {
    const mounts = structuredClone(input.mounts.slice(0, k+1));
    if (k === 6) mounts[0].sample.tips_um[2] = 761.1;
    const specimens = [3701000, 3728000].map((target_nm, i) => {
      const bad = k === 6 && !i;
      const rows = mounts.filter(m => m.sample.target_nm === target_nm).map(({id}) => ({
        id, effective_gpa: [196,202][i], review: bad && id === 1, holdout_ok: !(bad && id === 1),
        cross: (i ? k >= 2 && k < 6 : k >= 5) ? {consistent:false, predicted_um:i ? [737,744] : [727,734]} : null,
      }));
      const bias = rows.length < 3 ? null : bad ? {next_check:"check_mounts", ranges:empty} : i ? thick : thin;
      return {target_nm, rows, bias, common_gpa: rows.length === 3 && !bad ? (i ? [201,203] : [195,197]) : null,
        dispersion: rows.length ? {count:rows.length, mean_gpa:i ? 202 : 196, sample_sd_gpa: rows.length > 1 ? 0.19 : null,
          cv_pct: rows.length > 1 ? (i ? 0.095 : 0.096) : null} : null};
    });
    return {input:{...input, mounts}, specimens, shared_bias:k >= 5 ? empty : null};
  });
  return {reports, singles};
}

export async function checkRepeats(page, dialog, view, repeat, narrow) {
  for (const language of Object.keys(repeatCopy)) {
    const copy = studyCopy(language);
    assert.equal(biasCopy[language].length, biasKeys.length);
    assert.deepEqual(biasKeys.map(k => copy[k]), biasCopy[language]);
  }
  const cal = id => view.locator("#cal-" + id);
  const button = id => view.locator("#mount-" + id);
  const summary = button("review");
  const mounts = repeat.reports[5].input.mounts;
  await view.locator("#observe-calibrate").click();
  if (!narrow) {
    await button("history").click();
    assert.equal(await summary.count(), 0);
    for (const [i, {sample:s}] of mounts.entries()) {
      if (i === 3) await cal("target").selectOption(String(s.target_nm));
      const values = [s.thickness_mm, s.force_error_n, ...s.loads_n, ...s.tips_um];
      for (const [j, id] of ["thickness","meter","f0","f1","f2","u0","u1","u2"].entries()) {
        await cal(id).fill(String(values[j]));
      }
      if (i === 0) {
        await page.evaluate(() => { window.badMount = true; });
        await button("record").click();
        assert.match(await view.innerText(), /无法复核/);
        assert.equal(await cal("u2").inputValue(), "753.1");
        await page.evaluate(() => { window.badMount = false; });
        await cal("u2").fill("753.10");
      }
      await button("record").click();
      assert.equal(await cal("u2").inputValue(), "");
      if (i === 1) {
        await button("history").click();
        assert.match(await summary.innerText(), /至少需三轮/);
        assert.ok(await button("bias").isDisabled());
        await button("back").click();
      }
      if (i === 2) {
        await button("history").click();
        await button("bias").click();
        assert.equal(await button("bands").locator("thead th").count(), 2);
        await button("back").click();
      }
    }
  } else {
    // A fresh panel can reopen the saved inputs, never under a different source.
    await cal("source").selectOption("manual");
    await button("history").click();
    assert.equal(await summary.count(), 0);
    assert.match(await view.innerText(), /无法复核/);
    await cal("source").selectOption("simulation");
  }
  await button("history").click();
  await button("target").selectOption("3701000");
  assert.match(await summary.innerText(), /共同模量.*CV = 0\.096%/s);
  assert.equal(await summary.locator("td[data-match=true]").count(), 3);
  assert.equal(await summary.locator("td[data-match=false]").count(), 3);
  assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1));
  assert.ok(await dialog.evaluate(d => d.querySelector("#mount-review table").getBoundingClientRect().bottom
    <= d.querySelector("footer").getBoundingClientRect().top));
  const path = narrow ? process.env.KYUUBIKI_REPEATS_NARROW : process.env.KYUUBIKI_REPEATS_IMAGE;
  if (path) await dialog.screenshot({path});
  await button("bias").click();
  const bands = button("bands");
  assert.match(await summary.innerText(), /夹具位移/);
  assert.match(await bands.innerText(), /1\.594 … 1\.791/);
  assert.match(await bands.innerText(), /4\.739 … 5\.321/);
  assert.equal(await bands.locator("td:last-child[data-match=false]").count(), 4);
  assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1));
  assert.ok(await dialog.evaluate(d => d.querySelector("#mount-bands").getBoundingClientRect().bottom
    <= d.querySelector("footer").getBoundingClientRect().top));
  const biasPath = narrow ? process.env.KYUUBIKI_BIAS_NARROW : process.env.KYUUBIKI_BIAS_IMAGE;
  if (biasPath) await dialog.screenshot({path:biasPath});
  await button("target").selectOption("3728000");
  assert.doesNotMatch(await summary.innerText(), /夹具位移/);
  assert.match(await bands.innerText(), /-0\.925 … -0\.728/);
  assert.equal(await bands.locator("tbody tr").nth(2).locator("[data-match=false]").count(), 2);
  await button("target").selectOption("3701000");
  await button("bias").click();
  assert.equal(await bands.count(), 0);
  if (!narrow) {
    await button("save").click();
    assert.match(await view.innerText(), /Kyuubiki-mounts-01.json/);
    assert.deepEqual(await page.evaluate(() => window.savedMounts.mounts), mounts);
    await button("edit-1").click();
    assert.match(await button("record").innerText(), /更新装夹 #1/);
    await cal("u2").fill("761.1");
    await button("record").click();
    assert.match(await summary.innerText(), /待复查/);
    assert.equal(await summary.locator("tbody tr").count(), 3);
    assert.match(await summary.locator("tbody tr").first().innerText(), /待复查.*第三档不符/s);
    await button("bias").click();
    assert.match(await summary.innerText(), /待复查/);
    assert.equal(await bands.locator("td[data-match=false]").count(), 8);
    await button("bias").click();
    await button("target").selectOption("3728000");
    assert.equal(await summary.locator("td:last-child[data-match]").count(), 0);
    assert.match(await summary.innerText(), /CV = 0\.095%/);
  }
  await button("back").click();
  await cal("back").click();
}
