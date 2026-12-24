import assert from "node:assert/strict";

import { attach } from "./hub-lese-carrier.shared.mjs";
import { describeLeselang } from "./leselang-version.shared.mjs";

// Default browser CI has no native shell. Exercise the actual registry with
// fixed effect sequences only; the opt-in version runs the pinned Lese VM.
function installPlanTransport(useFixture) {
  const core=window.__TAURI__.core, previous=core.invoke;
  if (useFixture) core.Channel=class {};
  let reply;
  async function fixture({scope,effects,source}) {
    let serial=0;
    async function call(operation,args={}) {
      reply=null;
      await effects.onmessage({...scope,transport_version:1,request_id:++serial,budget_ms:500,
        operation:"gui."+operation,arguments:args});
      if (reply?.status!=="ok") throw Error("Unexpected test bridge response");
      return reply.value;
    }
    const targets={};
    const read=name=>call("observe",{target:targets[name]});
    for (const name of await call("list")) {
      targets[name]=await call("find",{name});
      await read(name);
    }
    if (source.includes("gui.click")) {
      const [,name]=source.match(/gui\.find\(name: "([a-z_]+)"\)/);
      const target=await call("find",{name});
      await call("click",{target,expected_revision:(await read(name)).revision});
    }
    const target=await call("find",{name:"receipt"});
    const {value}=await call("observe",{target});
    for (const name of Object.keys(targets)) await read(name);
    return JSON.stringify({result:{type:"string",value}});
  }
  window.planVisits=[];
  core.invoke=async(command,data)=>{
    if (useFixture && command==="lese_reply") { reply=data.reply; return; }
    if (command!=="lese_execute") return previous(command,data);
    const phase=data.source.includes("gui.click")?"request":"receipt";
    window.planVisits.push(phase);
    const raw=useFixture ? await fixture(data) : await previous(command,data);
    if (window.losePlanVisit===phase && --window.visitCountdown===0) {
      window.losePlanVisit=null;
      return JSON.stringify({result:{type:"string",value:"stale"}});
    }
    return raw;
  };
}

export async function verifyVisibleModelRun(options) {
  const {hub}=options,root=process.env.KYUUBIKI_LESELANG_ROOT;
  const trace=[];
  if (root) await describeLeselang(root);
  const close=root ? await attach(hub,root,["hub"],[],null,trace) : null;
  try {
    await hub.evaluate(installPlanTransport,!root);
    await verifyPlan(options).catch(error=>{
      if (root) console.info("Lese trace:",JSON.stringify(trace));
      throw error;
    });
    const visits=await hub.evaluate(()=>window.planVisits);
    if (root) {
      assert.equal(trace.length,visits.length);
      assert.ok(trace.every(v=>v.window==="hub" && v.effects>0 && !v.error));
    }
    console.info("Hub plan: %s, %d visits",root?"pinned Lese VM":"test transport",visits.length);
  } finally {await close?.();}
}

async function verifyPlan({ hub, installer, workbench, editor, id, attempts, original, bundle }) {
  const steps = [
    { action: "hub/focusSection", payload: { section: "observe" } },
    { action: "installer/showServices", payload: {} },
    { action: "workbench/selectProject", payload: { projectId: id } },
  ];
  const plan = { summary: "Review services and open the beam", suggested_actions: steps };
  let calls = 0;
  const provider = "https://model.example";
  for (const [protocol, suffix] of [["chat", "/v1/chat/completions"], ["ollama", "/api/chat"]]) {
    await hub.route(provider + suffix, async route => {
      assert.equal(route.request().method(), "POST");
      const body = route.request().postDataJSON();
      assert.equal(body.model, "lab-model");
      assert.equal(route.request().headers().authorization, "Bearer fixture-only");
      assert.equal(body.messages[0].role, "system");
      assert.ok(body.messages[1].content.includes("installer/showServices"));
      assert.ok(!body.messages[1].content.includes("fixture-only"));
      const content = JSON.stringify(plan);
      calls++;
      await route.fulfill({ json: protocol === "chat" ? { choices: [{ message: { content } }] } : { message: { content } } });
    });
  }
  async function prepare(protocol, prompt = "Open services, then project " + id) {
    await hub.bringToFront();
    await hub.locator("#model-control-open").click();
    if (!calls && process.env.KYUUBIKI_MODEL_CONTROL_SCREENSHOT) {
      await hub.locator("#assistant-llm-panel .hub-assistant-form").screenshot({ path: process.env.KYUUBIKI_MODEL_CONTROL_SCREENSHOT });
    }
    await hub.locator("#assistant-provider").selectOption("custom");
    await hub.locator("#assistant-model-preset").selectOption(protocol);
    await hub.locator("#assistant-base-url").fill(provider + (protocol === "chat" ? "/v1" : ""));
    assert.equal(await hub.locator("#assistant-api-key").inputValue(), "");
    await hub.locator("#assistant-api-key").fill("fixture-only");
    await hub.locator("#assistant-model-name").fill("lab-model");
    await hub.locator("#assistant-prompt").fill(prompt);
    await hub.locator("#assistant-request-plan").click();
    await hub.locator("#assistant-plan-actions").getByText(plan.summary, { exact: true }).waitFor();
    const buttons=hub.locator("#assistant-plan-actions button");
    assert.equal(await buttons.count(),plan.suggested_actions.length>1 ? plan.suggested_actions.length : 0);
    if (await buttons.count()) assert.ok(await buttons.first().isDisabled());
    assert.ok(await hub.locator("#assistant-execute-plan").isDisabled());
    await hub.locator("#assistant-approve-plan").check();
  }
  const run = () => hub.locator("#assistant-execute-plan").click();
  await prepare("chat");
  await hub.evaluate(() => { window.holdReceipt = "installer"; window.releaseReceipt = null; });
  let before = attempts.length;
  await run();
  await hub.waitForFunction(() => typeof window.releaseReceipt === "function" ||
    !document.getElementById("model-run-dismiss").hidden);
  const boundary=await hub.evaluate(()=>({
    waiting:typeof window.releaseReceipt==="function",
    status:document.getElementById("model-run-status").textContent,
    page:window.__kyuubikiGui.state().page,
    visits:window.planVisits,
  }));
  assert.ok(boundary.waiting,JSON.stringify(boundary));
  assert.equal(await installer.evaluate(() => window.__kyuubikiGui.state().page), "services");
  assert.equal(await hub.evaluate(() => window.__kyuubikiGui.state().page), "observe");
  await hub.bringToFront();
  const [alert] = await Promise.all([
    hub.waitForEvent("dialog", { predicate: dialog => dialog.type() === "alert" }),
    hub.locator("#model-run-strip [data-model-stop]").click(),
  ]);
  assert.match(alert.message(), /already dispatched/i);
  await hub.evaluate(() => window.releaseReceipt());
  await hub.locator("#model-run-status").filter({ hasText: /No further steps/i }).waitFor();
  assert.deepEqual(attempts.slice(before), ["installer"]);
  assert.equal(await editor.selected(), original);
  const stopIn = async (peer, index) => {
    const strip = peer.locator(".desktop-model-step");
    await strip.filter({ hasText: index + "/3" }).getByRole("button").click();
    await strip.waitFor({ state: "detached" });
    await hub.locator("#model-run-status").filter({ hasText: /No further steps/i }).waitFor();
  };
  await prepare("chat");
  before = attempts.length;
  await run();
  await stopIn(installer, 2);
  assert.deepEqual(attempts.slice(before), ["installer"]);
  assert.equal(await editor.selected(), original);
  plan.suggested_actions = [steps[0], steps[2], { action: "hub/focusSection", payload: { section: "tools" } }];
  await prepare("chat");
  before = attempts.length;
  await run();
  await editor.frame.waitForFunction(expected => window.__kyuubikiPwdt.state().selectedProjectId === expected, id);
  await stopIn(workbench, 2);
  assert.deepEqual(attempts.slice(before), ["workbench"]);
  assert.equal(await editor.selected(), id);
  assert.equal(await hub.evaluate(() => window.__kyuubikiGui.state().page), "observe");
  await editor.handoff(original, "return-to-original");
  assert.equal(await editor.selected(), original);
  await prepare("chat");
  await run();
  await editor.frame.waitForFunction(expected => window.__kyuubikiPwdt.state().selectedProjectId === expected, id);
  await editor.frame.evaluate(projectId => window.__kyuubikiPwdt.invoke("project/select", { projectId }), original);
  await hub.locator("#model-run-status").filter({ hasText: /did not complete/ }).waitFor();
  assert.equal(await editor.selected(), original, "late verification must not select the project again");
  assert.equal(await hub.evaluate(() => window.__kyuubikiGui.state().page), "observe");
  plan.suggested_actions = steps;
  await prepare("ollama");
  before = attempts.length;
  await run();
  await hub.locator("#model-run-status").filter({ hasText: /Executed 3/i }).waitFor();
  assert.deepEqual(attempts.slice(before), ["installer", "workbench"]);
  assert.equal(await editor.selected(), id);
  assert.equal(calls, 5);
  const statuses=await hub.locator("#assistant-audit-list article").evaluateAll(items=>
    items.slice(0,5).map(entry=>[entry.querySelector("strong").textContent,entry.querySelectorAll("span")[1].textContent]));
  assert.deepEqual(statuses.reverse(),[
    ["hub/focusSection","completed"],["installer/showServices","completed"],
    ["workbench/selectProject","prompted"],["workbench/selectProject","confirmed"],
    ["workbench/selectProject","completed"],
  ]);
  assert.deepEqual(await hub.evaluate(()=>window.planVisits.slice(-6)),["request","receipt","request","receipt","request","receipt"]);
  // A failed claim cannot launch Installer. A lost receipt cannot open the
  // next destination or automatically resend the same handoff.
  for (const phase of ["request","receipt"]) {
    plan.suggested_actions=phase==="request"?[steps[1]]:steps;
    await prepare(phase==="request"?"chat":"ollama");
    before=attempts.length;
    await hub.evaluate(value=>{window.losePlanVisit=value;window.visitCountdown=value==="request"?1:2;},phase);
    await run();
    await hub.locator("#model-run-status").filter({hasText:phase==="request"?/not sent/i:/not confirmed/i}).waitFor();
    assert.deepEqual(attempts.slice(before),phase==="request"?[]:["installer"]);
    const record = await hub.locator("#assistant-audit-list article").first().textContent();
    assert.ok(record.includes("installer/showServices") && record.includes("failed"));
    assert.ok(record.includes(phase==="request"?"lese:not-started":"lese:unconfirmed"));
    assert.ok(!await hub.locator("#assistant-approve-plan").isChecked());
  }
  assert.equal(calls,7);
  // The inspection output must become visible in Hub, not just appear in its audit.
  assert.equal(await hub.evaluate(() => window.__kyuubikiGui.state().page), "observe");
  plan.summary = "Inspect the project bundle";
  plan.suggested_actions = [{ action: "hub/projectInspect", payload: { path: bundle } }];
  before = attempts.length;
  await prepare("ollama", "Inspect " + bundle);
  await run();
  await hub.locator("#model-run-status").filter({ hasText: /Executed 1/i }).waitFor({ timeout: 8_000 });
  const tools = hub.locator('[data-projects-pane="bundles"]:visible');
  assert.ok(await tools.locator("#project-bundle-path").isVisible());
  assert.equal(await tools.locator("#project-bundle-path").inputValue(), bundle);
  const output = tools.locator("#project-bundle-output");
  assert.ok(await output.isVisible());
  assert.equal(JSON.parse(await output.textContent()).project_id, id);
  assert.deepEqual(attempts.slice(before), []);
  assert.equal(calls, 8);
  await hub.bringToFront();
  await hub.locator("#model-control-open").click();
  await hub.locator("#assistant-approve-plan").check();
  await hub.locator("#assistant-prompt").fill("New request");
  assert.equal(await hub.locator("#assistant-plan-actions button").count(), 0);
  assert.ok(!await hub.locator("#assistant-approve-plan").isChecked());
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  await hub.route(provider + "/api/chat", async route => {
    await pending;
    await route.fulfill({ json: { message: { content: JSON.stringify(plan) } } }).catch(() => {});
  });
  const requested = hub.waitForRequest(provider + "/api/chat");
  await hub.locator("#assistant-request-plan").click();
  await requested;
  try {
    await hub.locator("#hub-assistant-panel [data-model-stop]").click();
    await hub.locator("#assistant-request-plan:enabled").waitFor();
    assert.ok(await hub.locator("#assistant-execute-plan").isDisabled());
  } finally { release(); }
  await hub.evaluate(() => new Promise(requestAnimationFrame));
  assert.equal(await hub.locator("#assistant-plan-actions button").count(), 0);
  await hub.locator("#assistant-base-url").fill("https://other.example/v1");
  assert.equal(await hub.locator("#assistant-api-key").inputValue(), "");
  assert.ok(!(await hub.evaluate(() => JSON.stringify(localStorage))).includes("fixture-only"));
}
