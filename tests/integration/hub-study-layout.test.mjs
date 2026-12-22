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
        await open();
        await page.locator("#mission-truss").click();
        await page.locator("#mission-goal").fill("Small stand");
        const study = trussCopy(language), device = credentialCopy(language);
        assert.equal(await page.locator("#mission-truss").innerText(), study.open);
        assert.equal(await page.locator("#mission-title").textContent(), study.title);
        const provider = page.locator("#mission-provider");
        if (!await page.locator("#mission-connection").evaluate(el => el.open)) await provider.click();
        await configure();
        assert.equal(await page.locator("#model-credential-save").textContent(), device.save);
        assert.equal(await page.locator("#model-credential-check").textContent(), device.check);
        for (const id of ["point","forces"]) assert.equal(
          await page.locator("#mission-truss-" + id).evaluate(el => getComputedStyle(el).direction), "ltr");
        const controls = ["mission-truss","mission-goal","mission-truss-forces","mission-truss-point",
          "model-credential-save","model-credential-check","mission-start","mission-hide"];
        await visibleControls(page,controls,language);
        if (["de","ar","ta","zh-TW"].includes(language)) {
          await page.setViewportSize({width: 720, height: 540});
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
