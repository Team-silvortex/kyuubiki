// Real Hub controls, synthetic native store and completion. Never uses an OS credential.
import assert from "node:assert/strict";
import { launchStudyBrowser, missionBrowser, studyShellMock } from "./hub-research.shared.mjs";

const browser = await launchStudyBrowser();
const endpoint = "https://model.example/v1/chat/completions";
const first = "synthetic-session-one", second = "synthetic-session-two";

try {
  const { page, open, errors, requests, context } = await missionBrowser(browser, { width: 1100, height: 760 });
  let locked = false, record, writes = 0;
  const completions = [];
  await page.exposeFunction("modelCommand", async (command, { binding, action, revision, body }) => {
    if (locked) return {failure:"credential_unavailable"};
    assert.deepEqual(binding, { protocol:"chat", endpoint });
    if (command === "model_completion") {
      assert.ok(record);
      assert.equal(revision,record.revision);
      assert.ok(!body.includes(record.token));
      completions.push(JSON.parse(body).model);
      const plan = { summary:"Review complete", suggested_actions:[] };
      return { status:200, body:{ choices:[{ message:{content:JSON.stringify(plan)} }] } };
    }
    assert.equal(command,"model_credential");
    if (action.action !== "status") {
      if (action.expected !== (record?.revision ?? null)) return {failure:"credential_changed"};
      if (action.action === "save") record = {revision:String(++writes).padStart(32,"0"),token:action.token};
      else { assert.equal(action.action,"delete"); record = undefined; }
    }
    return {revision:record?.revision ?? null};
  });
  await page.route("**/mock-tauri.js", route => route.fulfill({
    contentType:"text/javascript", body: studyShellMock("en") + `
    const previousCall = window.__TAURI__.core.invoke;
    window.__TAURI__.core.invoke = async (command, payload) => {
      if (command !== "model_credential" && command !== "model_completion") return previousCall(command, payload);
      const value = await window.modelCommand(command, payload);
      if (value.failure) throw value.failure;
      return value;
    };
  ` }));
  const at = id => page.locator("#" + id);
  const key = at("assistant-api-key"), url = at("assistant-base-url"), model = at("assistant-model-name");
  const check = at("model-credential-check"), save = at("model-credential-save");
  const list = at("model-credential-list"), remove = at("model-credential-delete");
  const note = at("model-credential-note");
  const status = async s => note.filter({hasText:s}).waitFor({state:"attached",timeout:3500});
  const openSettings = async () => {
    if (!await at("mission-connection").evaluate(d => d.open)) await page.locator("#mission-connection summary").click();
  };
  async function noSecrets() {
    const stored = await page.evaluate(() => JSON.stringify([localStorage,sessionStorage,document.body.innerText]));
    for (const value of [first,second,record?.revision].filter(Boolean)) assert.ok(!stored.includes(value));
  }
  await open();
  await openSettings();
  await model.fill("first-model");
  await url.fill("https://model.example/v1");
  await key.fill(first);
  await save.click();
  await status("Using the saved key");
  assert.equal(record.token,first);
  assert.equal(await key.inputValue(),"");
  await noSecrets();
  await open();
  await openSettings();
  await status("Using the saved key");
  assert.equal(await key.inputValue(),"");
  await model.fill("second-model");
  await at("mission-hide").click();
  await at("model-control-open").click();
  await at("assistant-prompt").fill("Show my plan");
  await at("assistant-request-plan").click();
  await at("model-run-status").filter({hasText:"Review complete"}).waitFor({timeout:3500});
  assert.deepEqual(completions,["second-model"]);
  await key.fill(second);
  await status("typed key");
  await save.click();
  await status("Using the saved key");
  assert.equal(record.token,second);
  await noSecrets();
  await at("assistant-model-preset").selectOption("responses");
  assert.ok(!await remove.isVisible());
  await url.fill("https://model.example/different");
  await url.blur();
  assert.ok(!await remove.isVisible());
  await list.selectOption("0");
  await status("Using the saved key");
  locked = true;
  await check.click();
  await status("storage unavailable");
  await at("assistant-request-plan").click();
  assert.deepEqual(completions,["second-model"]);
  locked = false;
  await check.click();
  await status("Using the saved key");
  await remove.click();
  await status("No saved key");
  assert.equal(record,undefined);
  assert.equal(await key.inputValue(),"");
  await noSecrets();
  await open();
  await openSettings();
  assert.ok(!await remove.isVisible() && !await list.isVisible());
  assert.deepEqual(requests,[]);
  assert.deepEqual(errors,[]);
  await context.close();
  console.log("Hub BYOK UI: save, reload, shared assistant, override, rotation, scope, lock, deletion passed");
} finally {
  await browser.close();
}
