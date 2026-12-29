import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { pendingStep } from "./playwright-browser.shared.mjs";
import { validateCheckpointIntent, validateCheckpointReservation } from "../../apps/desktop-shared/ui/checkpoint-recovery-bridge.js";

// Only replace native process launch and Tauri channels. The second page loads
// the same shell, grant checks, VM adapter and editor as the desktop program.
const root = path.join(ROOT, "apps/workbench-gui/ui");
const origin = "http://tauri.localhost";

function mockPipe() {
  if (typeof window.studyPipe !== "function") return;
  const core = (window.__TAURI__ ??= { core: {} }).core;
  const original = core.invoke;
  let events, visit;
  core.Channel = class {};
  window.receiveVisit = data => events.onmessage(data);
  core.invoke = async (name, args = {}) => {
    if (name === "open_study_window" || name === "attach_study_visit") events = args.events;
    if (name === "attach_study_visit") {
      visit = await window.studyPipe(name);
      return visit;
    }
    if (name === "study_checkpoint" && visit) return window.studyPipe(name, visit, args.request);
    if (["open_study_window","write_study_window","close_study_visit",
      "focus_study_visit","write_study_visit"].includes(name))
      return window.studyPipe(name, args.id, args.data);
    return original(name, args);
  };
}

export const pipeScript = "\n(" + mockPipe.toString() + ")();";

// Stand in for the native visit journal, not the editor's bridge or HTTP writes.
function studyJournal() {
  const pending = new Map(), completed = [];
  function invoke(visit, { action, payload, key, requestId, digest }) {
    if (action === "list_checkpoint_intents")
      return [...pending.values()].filter(row => row.visit === visit).map(row => row.intent);
    if (action === "reserve_checkpoint_intent") {
      const intent = validateCheckpointIntent(payload);
      const previous = pending.get(intent.key);
      if (previous && previous.visit !== visit) throw new Error("checkpoint:journal_busy");
      const result = validateCheckpointReservation({ intent: previous?.intent ?? intent, isNew: !previous }, intent);
      if (!previous) pending.set(intent.key, { visit, intent });
      return result;
    }
    if (action === "bind_checkpoint_receipt") {
      const intent = validateCheckpointIntent(payload);
      const row = pending.get(intent.key);
      assert.equal(row?.visit, visit);
      assert.deepEqual(intent, row.intent);
      assert.match(digest, /^[a-f0-9]{64}$/);
      if (row.digest && row.digest !== digest) throw new Error("checkpoint:receipt_changed");
      row.digest = digest;
      return null;
    }
    assert.equal(action, "remove_checkpoint_intent");
    const row = pending.get(key);
    assert.equal(row?.visit, visit);
    assert.equal(row.intent.requestId, requestId);
    completed.push(row.intent);
    pending.delete(key);
    return null;
  }
  return { invoke, pending, completed };
}

export async function studyWindows(page, errors) {
  const workbench = await page.context().newPage();
  const state = { opened: 0, beforeOpen: undefined, beforeAttach: undefined, beforeSettle: undefined,
    departures: 0, journal: studyJournal() };
  let owner, attachment, attachedVisit;
  const config = JSON.parse(await readFile(path.join(root, "../src-tauri/tauri.conf.json"), "utf8"));
  workbench.setDefaultTimeout(16_000);
  workbench.on("pageerror", error => errors.push("Workbench: " + error.message.slice(0, 160)));
  await workbench.route(origin + "/**", async route => {
    const req = route.request(), url = new URL(req.url());
    assert.equal(req.method(), "GET");
    assert.equal(req.headers().authorization, undefined);
    if (url.pathname === "/mock-pipe.js") return route.fulfill({ contentType:"text/javascript", body:pipeScript });
    const file = path.resolve(root, "." + decodeURIComponent(url.pathname));
    assert.ok(file.startsWith(root + path.sep));
    if (url.pathname === "/study.html") {
      const body = (await readFile(file,"utf8")).replace('<script type="module"',
        '<script src="./mock-pipe.js"></script><script type="module"');
      return route.fulfill({contentType:"text/html", body, headers:{"Content-Security-Policy":config.app.security.csp}});
    }
    return route.fulfill({path:file});
  });
  await workbench.exposeBinding("studyPipe", async ({ frame }, name, id, data) => {
    assert.equal(frame, workbench.mainFrame());
    // Native study_checkpoint belongs to the attached Workbench window, not
    // Hub's automation pipe. The operator can still save after close_study_visit.
    if (name === "study_checkpoint") {
      assert.ok(attachedVisit);
      assert.equal(id, attachedVisit);
      return state.journal.invoke(id, data);
    }
    assert.ok(owner);
    if (name === "attach_study_visit") {
      const visit = owner, ready = attachment;
      assert.ok(ready, "expected one attachment for the current study");
      attachment = undefined;
      if (state.beforeAttach) await state.beforeAttach(workbench);
      assert.equal(owner, visit);
      attachedVisit = visit;
      ready.resolve(visit);
      return visit;
    }
    if (name === "focus_study_visit") return workbench.bringToFront();
    assert.equal(name, "write_study_visit");
    assert.equal(id, owner);
    if (data.type === "leave") state.departures++;
    return page.evaluate(value => window.receiveVisit(value), data);
  });
  await page.exposeBinding("studyPipe", async ({ frame }, name, id, data) => {
    assert.equal(frame, page.mainFrame());
    assert.match(id, /^[a-f0-9]{32}$/);
    if (name === "open_study_window") {
      assert.ok(!owner);
      attachedVisit = undefined;
      owner = id;
      const ready = pendingStep();
      attachment = ready;
      await state.beforeOpen?.(workbench);
      await workbench.goto(origin + "/study.html");
      // Navigation can finish before the shell's asynchronous IPC attachment.
      assert.equal(await ready.wait("Workbench study attachment"), id);
      return ++state.opened;
    }
    assert.equal(id, owner);
    if (name === "close_study_visit") { owner = undefined; return; }
    assert.equal(name, "write_study_window");
    assert.ok(!JSON.stringify(data).includes("test-session-only"));
    if (data.type === "settled") await state.beforeSettle?.(data.phase);
    return workbench.evaluate(value => window.receiveVisit(value), data);
  });
  await page.bringToFront();
  return { workbench, windows:state, frame:workbench.frameLocator("#workbench-frame") };
}
