import assert from "node:assert/strict";
import { pipeScript, studyWindows } from "./hub-study-window.shared.mjs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { hubMockSource } from "./desktop-shell-regression-fixtures.mjs";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { launchIntegrationBrowser } from "./playwright-browser.shared.mjs";

export function launchStudyBrowser() {
  const { chromium, webkit } = createRequire(path.join(ROOT, "apps/frontend/package.json"))("playwright");
  return process.env.KYUUBIKI_STUDY_WEBKIT === "1" ? webkit.launch({ headless: true }) : launchIntegrationBrowser(chromium);
}

// Use the exact browser origins accepted by the shipping bridge. Never resolve
// the desktop loopback URLs on the developer's machine.
const hub = "http://tauri.localhost";
const editor = "http://127.0.0.1:3000";
const ui = path.join(ROOT, "apps/hub-gui/ui");
const dummyKey = "test-session-only";
export const initial = {
  a: { width_um: 12839, thickness_um: 5000 }, b: { width_um: 12002, thickness_um: 4720 },
  inside: { width_um: 13034, thickness_um: 4975 }, control: { width_um: 12000, thickness_um: 3000 },
};

export function studyShellMock(language, boot = "running", servicesView = "services") {
  return hubMockSource() + `
    window.__studyBoot = ${JSON.stringify(boot)};
    const original = window.__TAURI__.core.invoke;
    window.__TAURI__.core.invoke = async (command, payload) => {
      if (command === "model_credential" && payload?.action?.action === "status") return { revision: null };
      if (command === "get_global_language_preference") return { language: ${JSON.stringify(language)} };
      if (command === "launch_installer_gui") {
        window.__installerVisits = [...(window.__installerVisits || []), payload];
        return ${JSON.stringify(servicesView)};
      }
      if (command === "save_study_document") {
        if (window.__saveResult === "cancel") return false;
        if (window.__saveResult === "fail") throw Error("test write failure");
        const { kind, content } = payload.payload;
        if (Object.keys(payload.payload).length !== 2 || !["page", "report", "design"].includes(kind)) throw Error("scope");
        window.__studySaves = [...(window.__studySaves || []), { kind, content }];
        return true;
      }
      if (command === "service_status") {
        const report = await original(command, payload);
        const state = window.__studyBoot;
        const running = state === "running";
        report.summary.frontend_status = state;
        report.summary.orchestrator_status = state;
        report.summary.agents = ["agent-1", "agent-2"].map(label => ({ label, status: state }));
        report.summary.active_agent_count = running ? 2 : 0;
        report.summary.agent_count = 2;
        return report;
      }
      if (command === "guarded_mutation_action" && payload.payload.action === "service_start") {
        window.__studyBoot = "running";
      }
      return original(command, payload);
    };
  ` + pipeScript;
}

// Narrow browser stand-in: no OS credential or network request.
export async function mockModelCommands(page,handle) {
  await page.exposeFunction("modelCommand",handle);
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
}

export async function missionBrowser(browser, { frontend, language = "en", width = 1280, height = 800,
  advise = async round => round === 1 ? initial : { finish: true }, intercept, boot = "running",
  confirm = () => true, provider, servicesView = "services", openAISetup = false, recordVideo } = {}) {
  const origin = provider || openAISetup ? "https://api.openai.com" : "https://model.example";
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: "block", acceptDownloads: true, recordVideo });
  const errors = [], requests = [], submissions = [], reads = [], confirmations = [];
  const hubConfig = JSON.parse(await readFile(path.join(ui, "../src-tauri/tauri.conf.json"), "utf8"));
  if (frontend) {
    const base = new URL(frontend);
    assert.match(frontend, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.ok(+base.port > 1024 && ![3000, 4000, 5001, 5002].includes(+base.port));
  }
  await context.routeWebSocket("**/*", socket => socket.close());
  const mock = studyShellMock(language, boot, servicesView);
  const page = await context.newPage();
  page.setDefaultTimeout(16_000);
  page.on("pageerror", error => errors.push(error.message.slice(0, 160)));
  page.on("dialog", dialog => {
    confirmations.push(dialog.type());
    return confirm(dialog.message()) ? dialog.accept() : dialog.dismiss();
  });
  await context.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url());
    const auth = req.headers().authorization;
    try {
      if (url.origin === origin) {
        const headers = { "access-control-allow-origin": hub, "access-control-allow-methods": "POST",
          "access-control-allow-headers": "authorization, content-type" };
        assert.ok(["/v1/chat/completions", "/api/chat", "/v1/responses"].includes(url.pathname));
        if (req.method() === "OPTIONS") return await route.fulfill({ status: 204, headers });
        assert.equal(req.method(), "POST");
        assert.equal(auth, "Bearer " + dummyKey);
        assert.doesNotMatch(req.postData(), /test-session-only|job_id|worker_id|model_version_id/);
        const body = req.postDataJSON();
        const responses = url.pathname === "/v1/responses";
        if (openAISetup && !provider && body.model === "gpt-5" && !responses) {
          assert.equal(req.url(), "https://api.openai.com/v1/chat/completions");
          assert.equal(body.response_format.type, "json_object");
        }
        const messages = responses ? body.input : body.messages;
        if (responses) assert.equal(body.store, false);
        assert.equal(messages.length, 2);
        const note = JSON.parse(messages[1].content);
        requests.push(note);
        assert.equal(note.round, requests.length);
        const live = provider && await provider(requests.length, body);
        const decision = live ? live.choice : await advise(requests.length, note, body);
        if (!provider && decision?.transportFailure) return await route.abort("connectionfailed");
        if (!provider && decision?.requestId) {
          headers["access-control-expose-headers"] = "x-request-id";
          headers["x-request-id"] = decision.requestId;
        }
        if (decision?.status && decision.json) return await route.fulfill({ headers, status: decision.status, json: decision.json });
        if (decision?.status) return await route.fulfill({ headers, status: decision.status,
          body: decision.body ?? "private-test-response" });
        const message = { role: "assistant", content: JSON.stringify(decision) };
        return await route.fulfill({ headers, json: responses
          ? { status: "completed", usage: live?.usage, output: [{ type: "message", role: "assistant",
            content: [{ type: "output_text", text: message.content }] }] }
          : url.pathname === "/api/chat" ? { message, done: true } : { choices: [{ message, finish_reason: "stop" }] } });
      }
      assert.equal(auth, undefined);
      assert.ok(!req.postData()?.includes(dummyKey));
      if (url.origin === hub) {
        const file = path.resolve(ui, "." + decodeURIComponent(url.pathname));
        if (url.pathname === "/mock-tauri.js") return await route.fulfill({ contentType: "text/javascript", body: mock });
        if (url.pathname === "/") {
          const body = (await readFile(path.join(ui, "index.html"), "utf8")).replace(
            '<script type="module" src="./app.js">', '<script src="./mock-tauri.js"></script><script type="module" src="./app.js">');
          return await route.fulfill({ contentType: "text/html", body, headers: {
            "Content-Security-Policy": hubConfig.app.security.csp,
          } });
        }
        if (file.startsWith(ui + path.sep)) return await route.fulfill({ path: file });
      }
      if (url.origin === editor) {
        if (req.method() === "POST") {
          assert.equal(url.pathname, "/api/v1/fem/beam-1d/jobs");
          const input = req.postDataJSON();
          assert.match(input.project_id, /^beam-study-[0-9a-f-]{36}$/);
          assert.ok(!input.model_version_id);
          submissions.push(input);
        } else {
          assert.equal(req.method(), "GET");
          if (url.pathname.startsWith("/api/")) {
            assert.match(url.pathname, /^\/api\/(health|v1\/jobs\/[A-Za-z\d_-]+)$/);
            reads.push(url.pathname);
          }
        }
        if (intercept && await intercept({ route, req, url, submissions })) return;
        if (frontend) {
          const response = await route.fetch({ url: frontend + url.pathname + url.search, maxRedirects: 0 });
          try { return await route.fulfill({ response }); } finally { await response.dispose(); }
        }
      }
      errors.push("unexpected route: " + url.origin + url.pathname);
    } catch (e) {
      if (context.pages().length && !/closed|aborted/i.test(e.message)) errors.push(url.pathname + " " + e.message.slice(0, 180));
    }
    await route.abort().catch(() => {});
  });
  const open = async (activate) => {
    await page.goto(hub, { waitUntil: "domcontentloaded" });
    await page.locator('html[data-hub-ready="true"]').waitFor({ state: "attached" });
    if (activate) await activate(page);
    else {
      // Existing guided-study suites explicitly opt into the presets.
      await page.locator("#home-study-settings").click();
      await page.locator("#home-study-route").selectOption("");
      await page.locator("#home-study-settings").click();
      await page.locator("#hub-mission-open").click();
    }
    await page.locator("#mission-room[open]").waitFor();
  };
  const configure = async (protocol = "chat") => {
    if (provider) {
      await page.locator("#assistant-provider").selectOption("openai");
      await page.locator("#assistant-model-preset").selectOption("responses");
      await page.locator("#assistant-model-picker").selectOption(":custom");
      await page.locator("#assistant-model-name").fill("gpt-6.1-sol");
      await page.locator("#assistant-api-key").fill(dummyKey);
      return;
    }
    await page.locator("#assistant-provider").selectOption("custom");
    await page.locator("#assistant-model-preset").selectOption(protocol);
    await page.locator("#assistant-model-name").fill("design-model");
    await page.locator("#assistant-base-url").fill(protocol === "ollama" ? origin : origin + "/v1");
    await page.locator("#assistant-api-key").fill(dummyKey);
  };
  const start = async () => page.locator("#mission-start").click();
  const visit = await studyWindows(page, errors);
  return { context, page, ...visit, requests, submissions, reads, errors, confirmations, open, configure, start };
}
