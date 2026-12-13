import assert from "node:assert/strict";

// Rounded synthetic readings from two known elastic moduli. Native replay
// substitutes Workbench reports based on the Agent's six independent solves.
export function calibrationFixtures(observation) {
  return [0, 1].flatMap(i => [0, 8].map(offset => {
    const sample = {source: "simulation", target_nm: i ? 3728000 : 3701000,
      thickness_mm: i ? 3.724 : 3.704, force_error_n: 0.0001, loads_n: [0.7501, 1.4998, 3.0005],
      tips_um: i ? [179.8, 359.4, 719 + offset] : [188.3, 376.4, 753.1 + offset]};
    return {input: {sample, observation}, original_gpa: 200,
      original_um: i ? [181.552, 363.006, 726.231] : [184.508, 368.918, 738.058],
      fit: {effective_gpa: i ? 201.995 : 196.014, change_pct: i ? 1.0 : -1.99,
        bounds_gpa: i ? [201.271,202.747] : [195.334,196.719], predicted_um: i ? 719.057 : 753.066,
        holdout_um: i ? [715.943,722.088] : [749.95,756.102], consistent: offset === 0}};
  }));
}

export async function checkCalibration(page, dialog, view, narrow) {
  const field = id => view.locator("#cal-" + id);
  const result = view.locator("[aria-live]");
  const enter = view.locator("#observe-calibrate");
  async function fill(t, ...tips) {
    const values = [t, 0.0001, 0.7501, 1.4998, 3.0005, ...tips];
    for (const [i, id] of ["thickness", "meter", "f0", "f1", "f2", "u0", "u1", "u2"].entries()) {
      await field(id).fill(String(values[i]));
    }
  }
  await enter.click();
  assert.equal(await field("source").inputValue(), "simulation");
  assert.equal(await field("thickness").inputValue(), "");
  await fill(3.704, 188.3, 376.4, 753.1);
  assert.match(await result.innerText(), /196\.014.*738\.06.*753\.07.*第三档相符/s);
  assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1));
  assert.ok(await dialog.evaluate(d => d.querySelector("#sweep-manufacturing [data-assured]").getBoundingClientRect().bottom
    <= d.querySelector("footer").getBoundingClientRect().top));
  const image = narrow ? process.env.KYUUBIKI_CAL_NARROW : process.env.KYUUBIKI_CAL_IMAGE;
  if (image) await dialog.screenshot({path: image});
  if (!narrow) {
    await field("source").selectOption("manual");
    assert.equal(await field("u0").inputValue(), "");
    assert.equal(await result.innerText(), "");
    await field("source").selectOption("simulation");
    await field("thickness").fill("3.724");
    assert.match(await result.innerText(), /请核对/);
    await field("thickness").fill("3.704");
    await page.evaluate(() => { window.delayFit = true; });
    await field("u2").fill("761.1");
    await page.waitForFunction(() => window.releaseFit);
    await field("target").selectOption("3728000");
    assert.equal(await field("u2").inputValue(), "");
    await fill(3.724, 179.8, 359.4, 719);
    await page.evaluate(() => window.releaseFit());
    assert.match(await result.innerText(), /201\.995.*第三档相符/s);
    await field("target").selectOption("3701000");
    assert.equal(await field("u2").inputValue(), "761.1");
    assert.match(await result.innerText(), /196\.014.*第三档不符/s);
    await field("f0").fill("0.751");
    assert.match(await result.innerText(), /无法复核/);
    await page.evaluate(() => { window.falsePass = true; });
    await field("f0").fill("0.7501");
    assert.match(await result.innerText(), /无法复核/);
    await page.evaluate(() => { window.falsePass = false; });
  }
  await field("back").click();
  assert.ok(await enter.evaluate(el => document.activeElement === el));
}
