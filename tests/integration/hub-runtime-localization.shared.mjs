import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assertLanguageChange, assertNoPageErrors } from "./desktop-shell-regression.shared.mjs";
import { HUB_I18N } from "../../apps/hub-gui/ui/hub-i18n-core.js";
import { hubRuntimeLabels } from "../../apps/hub-gui/ui/hub-runtime-cards.js";
import { assistantRuntimeCopy, runtimeLabels } from "../../apps/hub-gui/ui/shared/runtime-status-copy.js";

const pack = language => HUB_I18N[language] ?? JSON.parse(readFileSync(
  new URL("../../language-packs/hub/" + language.toLowerCase() + ".json", import.meta.url), "utf8",
)).overrides;

async function change(page, language) {
  await assertLanguageChange(page, language);
  await page.waitForFunction(lang => document.documentElement.lang === lang, language);
}

async function assertLabels(page, language) {
  const copy = pack(language);
  assert.deepEqual(runtimeLabels(language), hubRuntimeLabels(copy), language + ": shared service labels");
  const { deploy, tools, runtimes, observe, status } = copy.panels;
  const expected = {
    "#model-control-open": copy.dynamic.modelControl,
    "#runtime-local-agents-label": runtimes.local.agents,
    "#runtime-hot-note": runtimes.hot.note,
    "#registry-count-label": runtimes.targets.active,
    "#registry-mesh-label": runtimes.targets.mesh,
    "#registry-managed-label": runtimes.targets.managed,
    "#deploy-bootstrap-stage": deploy.bootstrap.stage,
    "#deploy-release-title": deploy.release.title,
    '[data-density-panel="deploy-suggested-flow"] [data-action="run-doctor"]': deploy.bootstrap.doctor,
    '[data-density-panel="deploy-suggested-flow"] li:first-child strong': deploy.modes.title,
    "#observe-health-active-label": observe.health.active,
    "#observe-health-stalled-label": observe.health.stalled,
    "#observe-health-timeout-label": observe.health.timedOut,
    "#observe-runtime-open": observe.runtime.open,
    "#tools-packages-benchmark": tools.packages.benchmark,
    '#release-platform option[value="all"]': tools.packages.all,
    "#tools-output-title": tools.output.title,
  };
  const rtl = ["ar", "fa", "he", "ur"].includes(language);
  const issues = await page.evaluate(({ expected, rtl, tabs, status }) => {
    const issues = [];
    const matches = (el, text, key) => {
      if (!el || el.textContent.trim() !== text) issues.push([key, el?.textContent, text]);
    };
    for (const [selector, text] of Object.entries(expected)) matches(document.querySelector(selector), text, selector);
    for (const [group, labels] of Object.entries(tabs)) {
      const panel = document.getElementById(group + "-panel");
      if (panel.dir !== (rtl ? "rtl" : "ltr")) issues.push([group, panel.dir]);
      const buttons = panel.querySelectorAll("[data-panel-page-group]");
      labels.forEach((label, i) => matches(buttons[i], label, group + "/" + i));
    }
    for (const button of document.querySelectorAll("[data-runtime-refresh]")) {
      matches(button, status.refresh, button.dataset.runtimeRefresh);
    }
    for (const button of document.querySelectorAll("[data-density-toggle]")) {
      matches(button, button.getAttribute("aria-expanded") === "false" ? status.expand : status.collapse, button.dataset.densityToggle);
    }
    return issues;
  }, { expected, rtl, tabs: { deploy: deploy.tabs, tools: tools.tabs, runtimes: runtimes.tabs, observe: observe.tabs }, status });
  assert.deepEqual(issues, [], language + ": " + JSON.stringify(issues));
}

export async function assertHubRuntimeLocalization(page, url) {
  page.setDefaultTimeout(6500);
  await page.goto(url, { waitUntil: "networkidle", timeout: 60_000 });
  await page.waitForFunction(() => document.querySelector("#hot-runtime-status").dataset.runtimeCode === "idle");
  // Intercept the same two interfaces used by the real shell. Do not contact a local installation.
  await page.evaluate(() => {
    const invoke = window.__TAURI__.core.invoke;
    const fetch = window.fetch.bind(window);
    window.fixture = { local: true, plane: true, logs: true, writes: 0 };
    window.fetch = async (input, init) => {
      if (!String(input).endsWith("/api/health")) return fetch(input, init);
      if (!window.fixture.plane) return new Response(null, { status: 503 });
      return Response.json({
        remote_solver_registry: { active_agents: 3, total_agents: 4, control_modes: { orch_managed: 3, offline_mesh: 1 } },
        solver_agents: [{ id: "lab-probe", host: "probe.example", port: 5001, control_mode: "offline_mesh",
          session_state: "running", last_failure_reason: "original reason", consecutive_failures: 0 }],
        watchdog: { available: true, last_scan: { available: true }, watchdog_state: "watch",
          active_jobs: 8, stalled_jobs: 1, timed_out_jobs: 0 },
      });
    };
    window.__TAURI__.core.invoke = async (command, args) => {
      if (command === "guarded_mutation_action") window.fixture.writes++;
      if (command === "service_status") {
        if (!window.fixture.local) throw Error("offline");
        if (window.fixture.empty) return { summary: {} };
        return { rendered: "LOCAL STATUS", summary: {
          frontend_status: "running", orchestrator_status: "running", agent_count: 2,
          active_agent_count: window.fixture.conflict ? 2 : 1,
          agents: [{ label: "agent[5001]", status: "running" }, { label: "agent[5002]", status: "stopped" }],
        } };
      }
      if (command === "hot_service_status") return { rendered: "hot-loop: running\ndeployment-mode: distributed" };
      if (command === "read_runtime_log") {
        if (!window.fixture.logs) throw Error("offline");
        return { service: args.payload.service, rendered: "LOG " + args.payload.service };
      }
      if (command === "set_global_language_preference" && window.fixture.rejectLanguage) throw Error("offline");
      return invoke(command, args);
    };
  });
  const read = selector => page.locator(selector).textContent();
  const click = selector => page.locator(selector).click();
  const refresh = async scope => {
    const selector = '[data-runtime-refresh="' + scope + '"]';
    await click(selector);
    await page.waitForFunction(s => !document.querySelector(s).disabled, selector);
  };
  await click("#nav-runtimes");
  await refresh("local");
  assert.equal(await read("#local-agent-count"), "1 / 2");
  await click('[data-runtime-detail="runtime:orchestrator"]');
  const detailCount = () => page.locator("#runtime-status-plane .desktop-runtime-detail__value").last().textContent();
  assert.equal(await detailCount(), "1 / 2");
  await page.evaluate(() => { window.fixture.conflict = true; });
  await refresh("local");
  const unknown = assistantRuntimeCopy(await page.locator("html").getAttribute("lang")).unknown;
  assert.equal(await read("#local-agent-count"), unknown);
  assert.equal(await read("#local-runtime-status"), unknown);
  assert.equal(await detailCount(), unknown);
  const severity = () => page.locator("#hub-event-bar").getAttribute("data-severity");
  assert.equal(await severity(), "warning");
  await page.evaluate(() => { window.fixture.conflict = false; window.fixture.empty = true; });
  await refresh("local");
  assert.equal(await severity(), "error");
  assert.equal(await read("#registry-count"), "3 / 4");
  await page.evaluate(() => { window.fixture.empty = false; });
  await refresh("local");
  assert.equal(await severity(), "normal");
  await click('[data-runtime-detail="runtime:orchestrator"]');
  assert.equal(await detailCount(), "1 / 2");
  const remoteCard = page.locator('[data-runtime-detail="runtime:mesh:lab-probe"]');
  await remoteCard.press("Enter");
  const current = () => read("#runtime-status-plane .desktop-runtime-detail__title");
  assert.equal(await current(), "lab-probe");
  await click('[data-runtime-filter="offline-mesh"]');
  await refresh("local");
  assert.equal(await current(), "lab-probe");
  assert.equal(await page.locator("#runtime-status-plane .desktop-runtime-plane__card").count(), 1);
  await click('[data-panel-page="targets"]');
  const toggle = '[data-density-toggle="runtimes-remote-targets"]';
  assert.ok(await page.locator("#registry-count").isVisible());
  assert.equal(await read("#registry-count"), "3 / 4");
  assert.equal(await read("#registry-managed"), "3");
  assert.equal(await read("#registry-mesh"), "1");
  await click(toggle);
  const locales = await page.locator("#shell-language-select option").evaluateAll(options => options.map(o => o.value));
  assert.equal(new Set(locales).size, 34);
  for (const language of locales) {
    if (await page.locator("html").getAttribute("lang") !== language) await change(page, language);
    await assertLabels(page, language);
    const labels = pack(language).panels.runtimes;
    assert.equal(await current(), "lab-probe", language);
    assert.equal(await read('[data-runtime-filter="offline-mesh"]'), labels.targets.mesh, language);
    assert.equal(await remoteCard.locator(".desktop-runtime-plane__value").textContent(), assistantRuntimeCopy(language).running);
    const fields = await page.locator(".desktop-runtime-detail__label").allTextContents();
    assert.ok(fields.includes(labels.fields.endpoint) && fields.includes(labels.fields.lastFailure), language);
    assert.ok((await read(".desktop-runtime-detail")).includes("original reason"));
    assert.equal(await read("#local-runtime-status"), pack(language).panels.status.partial, language);
    assert.equal(await read("#watchdog-status"), pack(language).panels.status.watch, language);
    assert.equal(await read("#registry-count"), "3 / 4", language);
    assert.ok(!await page.locator("#registry-count").isVisible(), language + ": collapsed state lost");
  }

  await change(page, "de");
  await click(toggle);
  await click("#nav-observe");
  const de = pack("de");
  assert.equal(await read("#active-jobs"), "8");
  assert.equal(await read("#stalled-jobs"), "1");
  assert.equal(await read("#timed-out-jobs"), "0");
  assert.equal(await page.locator("#watchdog-status").getAttribute("data-desktop-state-resolved"), "warning");
  await page.evaluate(() => { window.fixture.plane = false; });
  await refresh("watchdog");
  assert.equal(await read("#watchdog-status"), assistantRuntimeCopy("de").unavailable);
  assert.equal(await remoteCard.count(), 0);
  const noSelection = async () => {
    assert.equal(await page.locator("#runtime-status-plane .desktop-runtime-detail").count(), 0);
    assert.equal(await page.locator('#runtime-status-plane [data-runtime-detail][aria-current="true"]').count(), 0);
  };
  await noSelection();
  assert.equal(await read("#timed-out-jobs"), assistantRuntimeCopy("de").unknown);
  assert.equal(await read("#registry-count"), assistantRuntimeCopy("de").unknown);
  assert.equal(await read("#local-agent-count"), "1 / 2");
  assert.equal(await page.locator("#hub-event-bar").getAttribute("data-severity"), "error");
  await page.evaluate(() => { window.fixture.plane = true; window.fixture.local = false; });
  await refresh("watchdog");
  assert.equal(await remoteCard.count(), 1);
  await noSelection();
  assert.equal(await read("#watchdog-status"), de.panels.status.watch);
  assert.equal(await read("#local-runtime-status"), assistantRuntimeCopy("de").unavailable);
  assert.equal(await read("#registry-count"), "3 / 4");
  await page.evaluate(() => { window.fixture.local = true; });
  await refresh("watchdog");

  await click("#nav-runtimes");
  await click('[data-panel-page="hot"]');
  await click("#runtime-hot-action-refresh");
  await page.waitForFunction(() => window.__kyuubikiHubLastCompletedAction === "hot-refresh-status");
  assert.equal(await read("#hot-runtime-status"), assistantRuntimeCopy("de").running);
  assert.equal(await read("#hot-runtime-mode"), de.panels.status.distributed);
  assert.match(await read("#observe-runtime-status-output"), /LOCAL STATUS/);
  assert.doesNotMatch(await read("#observe-runtime-status-output"), /hot-loop/);
  const original = await read("#hub-operation-output");
  assert.equal(original, de.dynamic.hotStatusRefreshed);
  await click("#nav-tools");
  await click('[data-panel-page="output"]');
  assert.ok(await page.locator("#hub-operation-output").isVisible());
  assert.equal(await read("#hub-operation-output"), original);
  await change(page, "ar");
  assert.equal(await read("#hub-operation-output"), original);
  assert.equal(await page.locator("#hub-operation-output").evaluate(el => getComputedStyle(el).direction), "ltr");

  await click("#nav-observe");
  await click('[data-panel-page="stack"]');
  await page.evaluate(() => { window.fixture.logs = false; });
  await click("#observe-stack-refresh");
  await page.waitForFunction(() => window.__kyuubikiHubActionStatus === "failed");
  assert.match(await read("#hub-event-message"), new RegExp(pack("ar").panels.status.failed));
  await click("#nav-tools");
  assert.equal(await page.locator("#hub-event-bar").getAttribute("data-severity"), "error");
  assert.equal(await read("#hub-event-message"), await read("#hub-operation-output"));
  assert.equal(await page.evaluate(() => window.fixture.writes), 0);

  const failedOutput = await read("#hub-operation-output");
  await change(page, "de");
  assert.equal(await read("#hub-action-state"), de.panels.status.failed);
  assert.equal(await page.locator("#hub-action-state").getAttribute("data-desktop-state-resolved"), "danger");
  assert.equal(await read("#hub-operation-output"), failedOutput);
  await change(page, "ar");
  assert.equal(await read("#hub-action-state"), pack("ar").panels.status.failed);

  await page.evaluate(() => { window.fixture.rejectLanguage = true; });
  await click("#desktop-settings-open");
  await page.locator("#shell-language-select").selectOption("fr");
  await page.waitForFunction(() => document.querySelector("#hub-event-bar").dataset.eventCode === "language:failed");
  assert.equal(await page.locator("#shell-language-select").inputValue(), "ar");
  assert.equal(await page.locator("html").getAttribute("lang"), "ar");
  await assertNoPageErrors(page);
}
