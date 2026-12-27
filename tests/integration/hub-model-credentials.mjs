// Real Hub controls, synthetic native store and completion. Never uses an OS credential.
import assert from "node:assert/strict";
import { launchStudyBrowser, missionBrowser, mockModelCommands } from "./hub-research.shared.mjs";

const browser = await launchStudyBrowser();
const endpoint = "https://model.example/v1/chat/completions";
const first = "synthetic-session-one", second = "synthetic-session-two";

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

try {
  const { page, open, errors, requests, context } = await missionBrowser(browser, { width: 1100, height: 760 });
  let locked = false, record, writes = 0;
  const slow = deferred(), started = deferred();
  const completions = [], lookups = [];
  await mockModelCommands(page, async (command, { binding, action, revision, body, resume }) => {
    if (action?.action === "status") lookups.push(resume === true);
    else assert.equal(resume, undefined);
    if (locked) return {failure:locked};
    if (binding?.endpoint === "https://api.mistral.ai/v1/chat/completions") {
      assert.deepEqual(action, {action:"status"});
      started.resolve();
      return slow.promise;
    }
    if (binding?.endpoint === "https://api.deepseek.com/chat/completions") {
      assert.deepEqual(action, {action:"status"});
      return {revision:null};
    }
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
  const at = id => page.locator("#" + id);
  const key = at("assistant-api-key"), url = at("assistant-base-url"), model = at("assistant-model-name");
  const check = at("model-credential-check"), save = at("model-credential-save");
  const list = at("assistant-provider"), remove = at("model-credential-delete");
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
  assert.equal(await list.inputValue(),"");
  assert.equal(await url.isVisible(),false);
  assert.equal(await key.isVisible(),false);
  assert.equal(await page.locator("#assistant-api-key").count(),1);
  assert.equal(await list.locator('option[value="mistral"]').count(),1);
  await list.selectOption("mistral");
  await started.promise;
  await at("assistant-model-picker").selectOption("mistral-small-latest");
  await key.fill(first);
  await list.selectOption("deepseek");
  await status("No saved key");
  slow.resolve({revision:"d".repeat(32)});
  await page.waitForTimeout(80);
  assert.equal(await key.inputValue(),"");
  assert.equal(await model.inputValue(),"");
  assert.equal(await list.inputValue(),"deepseek");
  assert.equal(await remove.isVisible(),false);
  assert.equal(await list.locator("optgroup").count(),0);
  assert.equal(await at("assistant-model-preset").isVisible(),false);
  assert.equal(await url.isVisible(),false);
  assert.equal(await url.inputValue(),"https://api.deepseek.com");
  assert.equal(await model.isVisible(),false);
  await at("assistant-model-picker").selectOption(":custom");
  assert.equal(await model.isVisible(),true);
  await noSecrets();
  assert.deepEqual(completions,[]);
  await list.selectOption("custom");
  await model.fill("first-model");
  await url.fill("https://model.example/v1");
  await key.fill(first);
  await save.click();
  await status("Using the saved key");
  assert.equal(record.token,first);
  assert.equal(await key.inputValue(),"");
  await noSecrets();
  // Restoring a connection preference must not unlock a device for non-AI work.
  const beforeRestart = lookups.length;
  await page.reload({ waitUntil: "networkidle" });
  assert.equal(await model.inputValue(), "first-model");
  assert.equal(lookups.length, beforeRestart, "opening the Hub home page never reads the keychain");
  await at("hub-assistant-fab").click();
  assert.equal(await at("assistant-mode-local").getAttribute("aria-pressed"), "true");
  assert.equal(lookups.length, beforeRestart, "local guidance does not need an API key");
  await at("assistant-mode-llm").click();
  await status("Using the saved key");
  assert.equal(lookups.length, beforeRestart + 1, "opening an AI surface resolves the saved connection once");
  await at("hub-assistant-close").click();
  await page.reload({ waitUntil: "networkidle" });
  assert.equal(lookups.length, beforeRestart + 1, "restoring the last AI mode does not unlock a hidden panel");
  await at("model-control-open").click();
  await status("Using the saved key");
  assert.equal(lookups.length, beforeRestart + 2, "direct model control also resolves a saved connection");
  await noSecrets();
  await page.evaluate(() => localStorage.removeItem("kyuubiki.hub.model-connections.v1"));
  await open();
  await openSettings();
  await status("Using the saved key");
  assert.equal(await key.inputValue(),"");
  assert.equal(lookups.at(-1),true,"automatic status can resume the native unlock");
  await check.click();
  await status("Using the saved key");
  assert.equal(lookups.at(-1),false,"the check button always revalidates the store");
  await model.fill("second-model");
  assert.doesNotMatch(await list.locator("option:checked").innerText(),/first-model/);
  const afterCheck = lookups.length;
  await at("mission-hide").click();
  await at("model-control-open").click();
  assert.equal(lookups.length, afterCheck, "switching AI surfaces reuses the connection");
  await at("assistant-prompt").fill("Show my plan");
  await at("assistant-request-plan").click();
  await at("model-run-status").filter({hasText:"Review complete"}).waitFor({timeout:3500});
  assert.deepEqual(completions,["second-model"]);
  await status("Last API reply: second-model");
  await at("assistant-model-preset").selectOption("responses");
  assert.equal(await list.inputValue(), "custom");
  await model.fill("unrelated-model");
  await list.selectOption("saved:0");
  await status("Last API reply: second-model");
  assert.equal(await model.inputValue(),"second-model");
  assert.deepEqual(completions,["second-model"]);
  await key.fill(second);
  await status("typed key");
  await save.click();
  await status("Using the saved key");
  assert.equal(record.token,second);
  assert.ok(!(await note.textContent()).includes("Last API reply"));
  await noSecrets();
  await at("assistant-model-preset").selectOption("responses");
  assert.ok(!await remove.isVisible());
  await url.fill("https://model.example/different");
  assert.equal(await list.inputValue(), "custom");
  await url.blur();
  assert.ok(!await remove.isVisible());
  await list.selectOption("saved:0");
  await status("Using the saved key");
  for (const [issue,hint] of [
    ["credential_unavailable","BYOK:DEVICE"],["unknown:do-not-echo","BYOK:BRIDGE"],["credential_denied","Access denied"],
    ["credential_interaction","foreground"],["credential_record","Not overwritten"],
    ["credential_inaccessible","Unlock device storage"],["credential_no_store","No default keychain"],
  ]) {
    locked = issue;
    await check.click();
    await status(hint);
    if (issue === "credential_denied") {
      const denied = lookups.length;
      await at("hub-assistant-close").click();
      await at("model-control-open").click();
      assert.equal(lookups.length, denied, "reopening after denial cannot trigger another unlock");
      await status(hint);
    }
    assert.ok(!(await note.textContent()).includes("do-not-echo"));
    await at("assistant-request-plan").click();
    assert.deepEqual(completions,["second-model"]);
    await noSecrets();
  }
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
  assert.ok(!await remove.isVisible());
  assert.equal(await list.locator("optgroup").count(),0);
  assert.deepEqual(requests,[]);
  assert.deepEqual(errors,[]);
  await context.close();
  console.log("Hub BYOK UI: save, lazy unlock, local guide, shared assistant, denial, rotation, scope, deletion passed");
} finally {
  await browser.close();
}
