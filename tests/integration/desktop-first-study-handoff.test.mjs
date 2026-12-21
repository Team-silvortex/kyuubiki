import assert from "node:assert/strict";
import test from "node:test";
import { chromium, createDesktopShellRegressionEnvironment } from "./desktop-shell-regression.shared.mjs";
import { createWorkbenchRegressionEnvironment } from "./workbench-shell-regression.shared.mjs";
import { launchIntegrationBrowser } from "./playwright-browser.shared.mjs";

async function fixture(t, surface) {
  const desktop = await (surface === "hub" ? createDesktopShellRegressionEnvironment() : createWorkbenchRegressionEnvironment());
  t.after(() => desktop.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1180, height: 780 } });
  page.setDefaultTimeout(6000);
  await page.goto(desktop[surface + "Url"], { waitUntil: "networkidle" });
  return page;
}

async function snapshot(page, name) {
  if (process.env.KYUUBIKI_STUDY_GUIDE_DIR) {
    await page.screenshot({ path: process.env.KYUUBIKI_STUDY_GUIDE_DIR + "/" + name + ".png" });
  }
}

test("Hub distinguishes a live process from study capability and points to a real next step", { timeout: 45000 }, async t => {
  const page = await fixture(t, "hub");
  await page.evaluate(() => {
    const core = window.__TAURI__.core;
    const invoke = core.invoke;
    window.attempts = [];
    core.invoke = async (cmd, payload) => {
      if (cmd !== "launch_workbench_gui") return invoke(cmd, payload);
      window.attempts.push(payload);
      return new Promise((resolve, reject) => { window.answer = code => code ? reject(code) : resolve("first-research"); });
    };
  });
  const entry = page.locator("#home-first-research");
  const status = page.locator("#home-project-feedback [data-study]");
  const respond = async code => {
    await entry.click();
    await page.locator('#home-project-feedback [data-study="checking"]').waitFor();
    assert.match(await status.innerText(), /Switch to Workbench/);
    assert.ok(await entry.isDisabled());
    await page.evaluate(value => window.answer(value), code);
    await page.locator('#home-first-research:enabled').waitFor();
  };
  await respond("study:identity");
  assert.match(await status.innerText(), /ID missing.*Deploy.*Restart local.*First study/);
  const action = page.locator("#home-project-feedback button");
  assert.match(await action.innerText(), /Deploy/);
  await snapshot(page, "hub-identity");
  await action.click();
  await page.locator("#deploy-action-restart + #runtime-first-study").waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), "deploy-action-restart");
  await page.locator("#runtime-first-study").click();
  await page.locator('#home-project-feedback [data-study="checking"]').waitFor();
  await page.evaluate(() => window.answer("study:busy"));
  await page.locator('#home-first-research:enabled').waitFor();
  assert.match(await status.innerText(), /busy/);
  assert.ok(await action.isHidden());
  for (const [code, expected] of [["busy", /busy/], ["capability", /Installer/],
    ["configuration", /Installer/], ["unverified", /Check again/], ["blocked", /Check again/]]) {
    await respond("study:" + code);
    assert.match(await status.innerText(), expected);
  }
  await respond("study:unreachable");
  assert.match(await status.innerText(), /Cannot reach.*Start local.*First study/);
  await snapshot(page, "hub-offline");
  await action.click();
  await page.locator("#hero-start-local + #runtime-first-study").waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), "hero-start-local");
  await page.locator("#runtime-first-study").click();
  await page.locator('#home-project-feedback [data-study="checking"]').waitFor();
  await page.evaluate(() => window.answer(null));
  await page.locator('#home-first-research:enabled').waitFor();
  assert.match(await status.innerText(), /Workbench.*Choose folder and run/);
  await snapshot(page, "hub-ready");
  const { attempts, mutations } = await page.evaluate(() => ({
    attempts: window.attempts, mutations: window.__mockInvocations.filter(item => item.command === "guarded_mutation_action"),
  }));
  assert.deepEqual(attempts, Array(9).fill({ view: "first-research" }));
  assert.deepEqual(mutations, []);
});

test("Workbench waits for Agent ID; a new visit rechecks the open form without losing edits or submitting", {
  timeout: 45000,
}, async t => {
  const page = await fixture(t, "workbench");
  await page.evaluate(() => {
    const core = window.__TAURI__.core;
    const invoke = core.invoke;
    let ticket, response;
    window.replies = [];
    window.actions = [];
    window.visit = id => {
      ticket = { view: "first-research", expires: Date.now() + 20000, id };
      window.dispatchEvent(new Event("focus"));
    };
    window.agentReply = (id, problem) => response(id, problem);
    core.Channel = class {};
    core.invoke = async (cmd, args) => {
      if (cmd === "claim_project_handoff") {
        const next = ticket;
        ticket = null;
        if (next) window.actions.push([next.id, !!args?.researchOnly]);
        return next;
      }
      if (cmd === "finish_first_research") return window.replies.push(args);
      if (cmd === "study_agent") return new Promise((ok, fail) => {
        response = (id, problem) => problem ? fail(problem) : ok(id);
      });
      if (["run_study", "guarded_mutation_action", "run_study_sweep"].includes(cmd)) {
        window.actions.push(cmd);
        throw Error("unexpected operation");
      }
      return invoke(cmd, args);
    };
    window.visit("first");
  });
  const phase = name => page.locator('#first-study[open][data-phase="' + name + '"]').waitFor();
  const reply = (id, problem = null) => page.evaluate(([value, reason]) => window.agentReply(value, reason), [id, problem]);
  const width = page.locator("#study-width");
  await phase("checking");
  assert.deepEqual(await page.evaluate(() => window.replies), []);
  await reply(null, "study:identity");
  await phase("unavailable");
  assert.match(await page.locator("#study-status").innerText(), /ID missing.*Restart local/);
  await snapshot(page, "workbench-identity");
  await width.fill("26");
  await page.locator("#study-action").click();
  await phase("checking");
  await reply(null, "study:busy");
  await phase("unavailable");
  assert.match(await page.locator("#study-status").innerText(), /busy/);
  await page.evaluate(() => window.visit("second"));
  await phase("checking");
  await reply("127.0.0.1:5001");
  await phase("ready");
  await page.waitForFunction(() => window.replies.length === 2);
  assert.equal(await width.inputValue(), "26");
  assert.equal(await page.locator("#study-action").innerText(), "Choose folder and run");
  assert.ok(await page.locator("#study-endpoint").isHidden());
  await snapshot(page, "workbench-ready");
  await page.evaluate(() => window.visit("third"));
  await phase("checking");
  await page.locator("#study-close").click();
  await reply("old-agent");
  await page.waitForFunction(() => window.replies.length === 3);
  await page.evaluate(() => window.visit("fourth"));
  await phase("checking");
  await reply(null, "study:unreachable");
  await phase("unavailable");
  await page.locator("#study-control").click();
  assert.equal(await page.evaluate(() => document.activeElement.dataset.action), "start-local");
  assert.deepEqual(await page.evaluate(() => window.replies), [
    { id: "first", visible: true, agent: null },
    { id: "second", visible: true, agent: "127.0.0.1:5001" },
    { id: "third", visible: false, agent: null },
    { id: "fourth", visible: true, agent: null },
  ]);
  assert.deepEqual(await page.evaluate(() => window.actions), [["first", false], ["second", true], ["third", true], ["fourth", false]]);
});
