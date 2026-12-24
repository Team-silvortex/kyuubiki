import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { launchStudyBrowser, missionBrowser } from "./hub-research.shared.mjs";
import { credentialCopy } from "../../apps/hub-gui/ui/hub-credential-copy.js";
import { trussCopy } from "../../apps/hub-gui/ui/shared/truss-study-copy.js";

const json = async path => JSON.parse(await readFile(new URL("../../" + path, import.meta.url), "utf8"));
const { builtins, localeSource } = await json("config/localization/ui-copy-modules.json");
const languages = [...builtins, ...(await json(localeSource)).locales.map(row => row.language)];
const { minWidth: width, minHeight: height } = (await json("apps/hub-gui/src-tauri/tauri.conf.json")).app.windows[0];

test("Hub stand: bounds, case count and consent follow the actual draft", {timeout:45_000}, async t=>{
  const browser=await launchStudyBrowser();
  t.after(()=>browser.close());
  const run=await missionBrowser(browser,{width:440,height:680,language:"zh"});
  t.after(()=>run.context.close());
  const {page}=run;
  const stand=id=>page.locator("#mission-stand-"+id);
  const scope=()=>page.locator("#mission-scope").innerText();
  await run.open();
  await page.locator("#mission-lese").click();
  await page.locator("#mission-lese-stand").click();
  assert.match(await scope(),/≤ 9\b/);
  await stand("summary").click();
  await stand("widthMm").fill("318.5");
  await stand("stock").fill("8, 12, 12");
  await run.start();
  assert.equal(await page.evaluate(()=>document.activeElement.id),"mission-stand-stock");
  await stand("stock").fill("8，12，16，32");
  await stand("add").click();
  assert.ok(await stand("add").isDisabled());
  await run.start();
  assert.equal(await page.evaluate(()=>document.activeElement.id),"mission-stand-4-Fz");
  await stand("4-Fz").fill("0");
  assert.match(await scope(),/1 N/);
  await stand("4-Fz").fill("-180");
  assert.match(await scope(),/重复/);
  await stand("4-Fx").fill("5001");
  assert.match(await scope(),/5000/);
  await stand("4-Fx").fill("90");
  await stand("4-Fy").fill("75");
  assert.match(await scope(),/≤ 12\b.*≤ 12\b/);
  assert.match(await stand("budget").innerText(),/FEM 3 × 4 = 12/);
  await visibleControls(page,["mission-stand-widthMm","mission-stand-stock","mission-stand-4-Fz",
    "mission-stand-reset","mission-stand-budget","mission-start"],"stand compact");
  await page.locator("#mission-lese-beam").click();
  assert.ok(await stand("form").isHidden());
  assert.ok(await stand("budget").isHidden());
  await page.locator("#mission-lese-stand").click();
  assert.equal(await stand("widthMm").inputValue(),"318.5");
  assert.equal(await stand("4-Fy").inputValue(),"75");
  const remove=stand("loads").getByRole("button");
  await remove.nth(1).click();
  assert.equal(await stand("3-Fx").inputValue(),"90");
  await remove.last().click();
  await remove.last().click();
  assert.ok(await remove.first().isDisabled());
  assert.match(await scope(),/≤ 3\b/);
  assert.match(await stand("budget").innerText(),/FEM 3 × 1 = 3/);
  await stand("reset").click();
  assert.match(await scope(),/≤ 9\b/);
  assert.equal(await stand("widthMm").inputValue(),"240");
  assert.equal(await stand("2-Fx").inputValue(),"65");
  await run.configure();
  // Change one force while the host confirmation is outstanding. The editor
  // must not start and no request, even a read-only pool check, is approved.
  await page.evaluate(()=>{
    const original=window.confirm;
    window.confirm=(...args)=>{
      document.getElementById("mission-stand-2-Fx").value="99";
      return original(...args);
    };
  });
  await run.start();
  await page.locator('#mission-room[data-tone="stopped"]').waitFor({timeout:4000});
  assert.equal(await stand("2-Fx").inputValue(),"99");
  assert.equal(await page.evaluate(()=>window.__mockInvocations.some(x=>x.command==="check_study_pool")),false);
  assert.deepEqual(run.requests,[]);
  assert.deepEqual(run.submissions,[]);
  assert.deepEqual(run.errors,[]);
});

async function providerGrid(page, language) {
  const fields = await page.locator("#assistant-connection").evaluate(el => {
    const rect = el.getBoundingClientRect();
    return [...el.querySelectorAll("label:not([hidden])")].map(label => {
      const field = label.querySelector("input,select").getBoundingClientRect();
      return { width: field.width, column: label.getBoundingClientRect().width, total: rect.width,
        contained: field.left >= rect.left-1 && field.right <= rect.right+1 };
    });
  });
  assert.ok(fields.length >= 2 && fields.every(f => f.width > 0 && f.contained &&
    Math.abs(f.width - f.column) <= 1), language+" field clipped or inset");
  assert.ok(Math.abs(fields[0].width - fields[1].width) <= 1, language+" uneven columns");
  if (fields.length % 2) assert.ok(Math.abs(fields.at(-1).width - fields[0].total) <= 1,language+" orphan field");
}

async function visibleControls(page, ids, label) {
  const issues = await page.evaluate(async ids => {
    await document.fonts.ready;
    const box = document.getElementById("mission-room");
    const errors = [];
    for (const el of [box, document.getElementById("mission-brief")]) {
      if (el.scrollWidth > el.clientWidth + 1) errors.push([el.id, "overflow", el.scrollWidth - el.clientWidth]);
    }
    for (const id of ids) {
      const el = document.getElementById(id);
      el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
      const b = el.getBoundingClientRect();
      if (b.width <= 0 || b.height <= 0 || b.x < -1 || b.right > innerWidth + 1 ||
          b.y < -1 || b.bottom > innerHeight + 1) errors.push([id, "clipped"]);
      const front = document.elementFromPoint(b.x + b.width/2, b.y + b.height/2);
      if (!front || !el.contains(front)) errors.push([id, "covered", front?.id]);
      if (el.tagName === "BUTTON" && (el.scrollWidth > el.clientWidth + 1 ||
          el.scrollHeight > el.clientHeight + 1)) errors.push([id, "text"]);
    }
    return errors;
  }, ids);
  assert.deepEqual(issues, [], label);
}

test("Hub keeps localized project inputs and device key actions reachable before approval", {timeout: 180000}, async t => {
  const browser = await launchStudyBrowser();
  const failures = [];
  try {
    for (const language of languages) {
      const { page, open, configure, requests, errors, submissions, context } =
        await missionBrowser(browser, { language, width, height });
      try {
        await open(async () => {
          await page.locator("#model-control-open").click({ timeout: 3000 });
          await providerGrid(page,language+" model control");
          await page.locator("#hub-assistant-close").click({ timeout: 3000 });
          await page.locator("#hub-mission-open").click({ timeout: 3000 });
        });
        await page.locator("#mission-truss").click();
        await page.locator("#mission-goal").fill("Small stand");
        const study = trussCopy(language), device = credentialCopy(language);
        assert.equal(await page.locator("#mission-truss").innerText(), study.open);
        assert.equal(await page.locator("#mission-title").textContent(), study.title);
        const provider = page.locator("#mission-provider");
        if (!await page.locator("#mission-connection").evaluate(el => el.open)) await provider.click();
        await page.locator("#assistant-provider").selectOption("mistral");
        await visibleControls(page, ["assistant-provider","assistant-model-picker","assistant-api-key"], language + " provider");
        await providerGrid(page,language+" preset");
        await configure();
        await providerGrid(page,language+" custom");
        assert.equal(await page.locator("#model-credential-save").textContent(), device.save);
        assert.equal(await page.locator("#model-credential-check").textContent(), device.check);
        for (const id of ["point","forces"]) assert.equal(
          await page.locator("#mission-truss-" + id).evaluate(el => getComputedStyle(el).direction), "ltr");
        const controls = ["mission-truss","mission-goal","mission-truss-forces","mission-truss-point",
          "model-credential-save","model-credential-check","mission-start","mission-hide"];
        await visibleControls(page,controls,language);
        if (["de","ar","ta","zh-TW"].includes(language)) {
          await page.setViewportSize({width: 720, height: 540});
          await providerGrid(page,language+" compact");
          await visibleControls(page,controls,language + " compact");
        }
        assert.equal(requests.length,0);
        assert.equal(submissions.length,0);
        assert.deepEqual(errors,[]);
      } catch (error) {
        failures.push([language,error.message.slice(0,300)]);
      } finally { await context.close(); }
    }
    t.diagnostic(languages.length + " locales; isolated controls only");
    assert.deepEqual(failures,[]);
  } finally { await browser.close(); }
});
