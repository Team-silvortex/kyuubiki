import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { launchStudyBrowser, missionBrowser } from "./hub-research.shared.mjs";
import { credentialCopy } from "../../apps/hub-gui/ui/hub-credential-copy.js";
import { trussCopy } from "../../apps/hub-gui/ui/shared/truss-study-copy.js";
import { studyComposerCopy } from "../../apps/hub-gui/ui/hub-study-composer-copy.js";

const json = async path => JSON.parse(await readFile(new URL("../../" + path, import.meta.url), "utf8"));
const { builtins, localeSource } = await json("config/localization/ui-copy-modules.json");
const languages = [...builtins, ...(await json(localeSource)).locales.map(row => row.language)];
const { minWidth: width, minHeight: height } = (await json("apps/hub-gui/src-tauri/tauri.conf.json")).app.windows[0];

test("Hub: previewing research limits updates the budget without reading the key field", async t => {
  const browser = await launchStudyBrowser();
  t.after(() => browser.close());
  const run = await missionBrowser(browser, {width:980, height:800, language:"en"});
  t.after(() => run.context.close());
  await run.open();
  const {scope, reads} = await run.page.evaluate(() => {
    const key = document.getElementById("assistant-api-key");
    const rounds = document.getElementById("mission-rounds");
    const scope = document.getElementById("mission-scope");
    let reads = 0;
    Object.defineProperty(key, "value", {configurable:true, get() { reads++; return ""; }});
    try {
      const budgets = ["1", "2"].map(value => {
        rounds.value = value;
        rounds.dispatchEvent(new Event("input", {bubbles:true}));
        return scope.textContent;
      });
      return {scope:budgets, reads};
    } finally {
      delete key.value;
    }
  });
  assert.notEqual(scope[0], scope[1]);
  assert.equal(reads, 0);
  assert.deepEqual(run.requests, []);
  assert.deepEqual(run.submissions, []);
  assert.deepEqual(run.errors, []);
});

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

test("Hub Lese: a partner survives reload only on its connection and cannot be changed during consent", {timeout:45_000}, async t=>{
  const browser=await launchStudyBrowser();
  t.after(()=>browser.close());
  const run=await missionBrowser(browser,{width:440,height:680,language:"zh"});
  t.after(()=>run.context.close());
  const {page}=run;
  const field=id=>page.locator("#"+id);
  const pair=field("mission-partner"), name=field("mission-partner-name");
  const open=async()=>{
    await run.open();
    assert.equal(await pair.isVisible(),false);
    await field("mission-lese").click();
    await field("mission-lese-beam").click();
    if (!await field("mission-connection").evaluate(el=>el.open)) await field("mission-provider").click();
  };
  await open();
  await field("assistant-provider").selectOption("openai");
  const picker=field("assistant-model-picker");
  await picker.selectOption("gpt-6.3-astra");
  assert.equal(await pair.locator('option[value="gpt-6.3-astra"]').count(),0);
  await picker.selectOption(":custom");
  const custom=field("assistant-model-name");
  await custom.fill("unlisted-project-model");
  assert.equal(await custom.inputValue(),"unlisted-project-model");
  await picker.selectOption("gpt-4.1-mini");
  assert.equal(await custom.inputValue(),"gpt-4.1-mini");
  assert.equal(await pair.inputValue(),"");
  assert.equal(await pair.locator('option[value="gpt-4.1-mini"]').count(),0);
  await pair.selectOption("gpt-4.1");
  await visibleControls(page,["mission-partner","mission-partner-note","mission-start"],"partner on compact screen");
  await open();
  assert.equal(await pair.inputValue(),"gpt-4.1");
  assert.equal(await field("assistant-api-key").inputValue(),"");
  assert.equal(await field("mission-provider").locator("bdi").innerText(),"gpt-4.1-mini ↔ gpt-4.1");
  await field("mission-follow").click();
  assert.equal(await pair.isVisible(),false);
  await field("mission-lese").click();
  await field("mission-lese-stand").click();
  assert.equal(await pair.inputValue(),"gpt-4.1");
  await field("assistant-model-picker").selectOption("gpt-4.1-nano");
  assert.equal(await pair.inputValue(),"");
  await pair.selectOption("gpt-4.1-mini");
  await field("assistant-provider").selectOption("mistral");
  assert.equal(await pair.inputValue(),"");
  assert.equal(await pair.locator('option[value="gpt-4.1-mini"]').count(),0);
  await field("assistant-model-picker").selectOption("mistral-small-latest");
  assert.deepEqual(await pair.locator("option").evaluateAll(rows=>rows.map(el=>el.value)),
    ["","mistral-large-latest",":custom"]);
  await run.configure();
  await pair.selectOption(":custom");
  await name.fill("design-model");
  await run.start();
  assert.equal(await name.getAttribute("aria-invalid"),"true");
  assert.equal(await page.evaluate(()=>document.activeElement.id),"mission-partner-name");
  assert.equal(run.confirmations.length,0);
  await name.fill("https://another.test/v1");
  await run.start();
  assert.equal(await name.getAttribute("aria-invalid"),"true");
  assert.equal(run.confirmations.length,0);
  await name.fill("b".repeat(127)+"Z");
  await visibleControls(page,["mission-partner","mission-partner-name","mission-start"],"custom model");
  await name.fill("stand-reviewer");
  await name.blur();
  await open();
  assert.equal(await pair.inputValue(),":custom");
  assert.equal(await name.inputValue(),"stand-reviewer");
  await field("assistant-api-key").fill("test-session-only");
  await page.evaluate(()=>{
    const original=window.confirm;
    window.confirm=(...args)=>{
      document.getElementById("mission-partner-name").value="unapproved-model";
      return original(...args);
    };
  });
  await run.start();
  await page.locator('#mission-room[data-tone="stopped"]').waitFor({timeout:4000});
  assert.equal(run.confirmations.length,1);
  assert.equal(await page.evaluate(()=>window.__mockInvocations.some(x=>x.command==="check_study_pool")),false);
  assert.deepEqual(run.requests,[]);
  assert.deepEqual(run.submissions,[]);
  assert.deepEqual(run.errors,[]);
});

test("Hub Lese: long planner traces never push take over or export off a compact screen", {timeout:30_000}, async t=>{
  const browser=await launchStudyBrowser();
  t.after(()=>browser.close());
  const run=await missionBrowser(browser,{width:390,height:620,language:"en"});
  t.after(()=>run.context.close());
  await run.open();
  const {page}=run;
  await page.locator("#mission-lese").click();
  await page.locator("#mission-lese-beam").click();
  for (const running of [true,false]) {
    const result=await page.evaluate(async running=>{
      const {renderStudyMeter}=await import("./hub-study-view.js");
      const {plannerTrace}=await import("./hub-study-usage.js");
      const el=id=>document.getElementById("mission-"+id);
      const calls=Array.from({length:13},(_,i)=>({model:(i%2?"partner-":"primary-")+"W".repeat(120)}));
      const models=plannerTrace(calls);
      el("brief").hidden=el("start").hidden=true;
      el("stage").hidden=false;
      el("stop").hidden=el("clock").hidden=!running;
      el("save").hidden=el("new").hidden=running;
      el("status").textContent=running?"Change depth · Lese 13/13 · Handed off to "+calls.at(-1).model+" · FEM ✓ 1":"FEM ✓ 2/2";
      const usage=el("usage");
      renderStudyMeter(usage,{protocol:"chat",models, count:13,ms:9400,status:200,
        tokens:{input:16384,output:1024}},running);
      await document.fonts.ready;
      const room=el("room"), bounds=room.getBoundingClientRect();
      const buttons=(running?["stop"]:["new","report","format"]).map(el);
      const reachable=buttons.every(btn=>{
        const rect=btn.getBoundingClientRect();
        return rect.width>0 && rect.height>0 && rect.y>=bounds.top && rect.bottom<=bounds.bottom &&
          btn.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2));
      });
      return {reachable, fit:room.scrollHeight<=room.clientHeight+1 && room.scrollWidth<=room.clientWidth+1,
        totals:usage.innerText.includes("API × 13"),trace:usage.innerText.includes(models)};
    },running);
    assert.deepEqual(result,{reachable:true,fit:true,totals:true,trace:!running});
    if (!running) {
      const trace=page.locator("#mission-usage > span");
      assert.equal(await trace.getAttribute("tabindex"),"0");
      assert.ok(await trace.evaluate(el=>{
        el.scrollTop=el.scrollHeight;
        return el.scrollTop>0 && el.scrollWidth<=el.clientWidth+1;
      }));
    }
  }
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

async function visibleControls(page, ids, label, containers=["mission-room","mission-brief"]) {
  const issues = await page.evaluate(async ({ids,containers}) => {
    await document.fonts.ready;
    const errors = [];
    for (const el of containers.map(id=>document.getElementById(id))) {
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
  }, {ids,containers});
  assert.deepEqual(issues, [], label);
}

test("Hub: a portable reference selects only its study and still needs approval on a narrow screen", async t => {
  const browser = await launchStudyBrowser();
  t.after(() => browser.close());
  const key = "kyuubiki.hub.harness-bookmarks.v1";
  const items = ["a","b"].map(id => ({projectId:"study-"+id, digest:id.repeat(64)}));
  for (const language of ["en", "zh"]) {
    const run = await missionBrowser(browser, {width:440, height:680, language});
    try {
      await run.page.addInitScript(([key,items]) => localStorage.setItem(key, JSON.stringify(items)), [key,items]);
      await run.open(async page => {
        const note=page.locator("#home-study-reference-note");
        assert.ok(await note.isHidden(),"ordinary drafts need no reference instructions");
        await page.locator("#home-study-settings").click();
        const field = page.locator("#home-study-reference");
        const button = page.locator("#home-study-resume");
        await page.locator("#home-study-checkpoints").selectOption(items[1].digest);
        assert.equal(await field.inputValue(), "study-b#"+items[1].digest);
        await field.fill("study-b#" + "c".repeat(64));
        assert.ok(await note.isVisible());
        assert.match(await note.innerText(),
          language === "en" ? /different local bookmark/ : /不同的存档/);
        assert.ok(await button.isDisabled());
        await field.press("Enter");
        assert.ok(await page.locator("#mission-room").isHidden());
        await field.fill("study-c#" + "c".repeat(64));
        await visibleControls(page, ["home-study-reference","home-study-reference-note","home-study-resume"],
          language + " study reference", ["home-study","home-study-advanced"]);
        assert.ok(await page.locator("#hub-mission-open").isHidden());
        await field.press("Enter");
      });
      const text = await run.page.locator("#mission-request-text").innerText();
      assert.match(text, /study-c · c{12}/);
      assert.doesNotMatch(text, /study-[ab]/);
      assert.deepEqual(await run.page.evaluate(k => JSON.parse(localStorage.getItem(k)), key), items);
      assert.deepEqual([...run.errors,...run.requests,...run.submissions,...run.confirmations], []);
      assert.equal(run.windows.opened, 0);
    } finally {
      await run.context.close();
    }
  }
});

test("Hub keeps localized project inputs and device key actions reachable before approval", {timeout: 180000}, async t => {
  const browser = await launchStudyBrowser();
  const failures = [];
  try {
    for (const language of languages) {
      const { page, open, configure, requests, errors, submissions, context } =
        await missionBrowser(browser, { language, width, height });
      try {
        await open(async () => {
          const draft=page.locator("#home-study-request");
          const t=studyComposerCopy(language);
          assert.equal(await draft.getAttribute("placeholder"),t.prompt);
          await draft.fill(t.example);
          assert.equal(await page.locator("#home-study-hint").innerText(),"Harness · Lese");
          await page.locator("#home-study-settings").click({timeout:3000});
          await page.locator("#home-study-route").selectOption("");
          assert.equal(await draft.getAttribute("placeholder"),t.example);
          assert.equal(await page.locator("#home-study-hint").innerText(),"Lese · "+t.beam);
          await visibleControls(page,["home-study-request","home-study-settings","home-study-route","hub-mission-open"],
            language+" home",["home-study","home-study-advanced"]);
          await page.locator("#home-study-settings").click({timeout:3000});
          await draft.fill("");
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
