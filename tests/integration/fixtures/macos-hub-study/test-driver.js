// Only loaded in the isolated test WKWebView, never in the product.
const post = report => window.webkit.messageHandlers.studyReceipt.postMessage(report);
const element = id => document.getElementById(id);
const history = [];
const receive = [];
const local = /*LOCAL*/null;
const wait = async (check, label, ms = 7000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw Error(label);
    await new Promise(resolve => setTimeout(resolve, 80));
  }
};
const set = (id, value) => {
  element(id).value = value;
  for (const type of ["input", "change"]) element(id).dispatchEvent(new Event(type, { bubbles: true }));
};
window.addEventListener("message", event => {
  if (event.data?.operation === "ready") receive.push(event.origin);
});

async function checkLoopback(read) {
  if (local.viewOnly) {
    const wasHidden = document.hidden;
    const until = Date.now() + 15500;
    while (document.hidden && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 300));
    await new Promise(resolve => setTimeout(resolve, 2400));
    return post({ before: wasHidden, after: document.hidden, state: read() });
  }
  set("assistant-provider", "custom");
  set("assistant-model-preset", "ollama");
  set("assistant-base-url", local.origin);
  set("assistant-model-name", local.model);
  element("mission-settings").click();
  if (element("assistant-api-key").value) throw Error("Unexpected credential");
  if (local.editor) {
    element("mission-follow").click();
    set("mission-force", String(local.forceN));
    if (!element("mission-goal").hidden || !element("mission-spec").textContent.includes(local.forceN + " N"))
      throw Error("Unexpected editor configuration");
  } else {
    set("mission-rounds", String(local.rounds));
    if (!element("mission-bands").checked) element("mission-bands").click();
    const compact = local.goal === "cards" || local.goal === "margin";
    if (local.note) set("mission-goal", local.note);
    if (element("mission-compact").checked !== compact) element("mission-compact").click();
    if (!element("mission-bands").checked || element("mission-compact").checked !== compact ||
        element("mission-goal").value !== local.note) throw Error("Unexpected configuration");
  }
  const approved = Date.now();
  element("mission-start").click();
  // Observe only. No commands to the editor or GUI until Hub is terminal.
  await wait(() => {
    const state = read();
    const last = history.at(-1);
    const label = local.editor ? element("mission-status").textContent : undefined;
    if (state.phase !== last?.phase || state.jobs !== last?.jobs || state.round !== last?.round ||
        label !== last?.label || document.hidden !== last?.hidden) {
      history.push({ ms: Date.now() - approved, ...state, hidden: document.hidden, ...(label && { label }) });
    }
    return !element("mission-new").hidden || (local.probe && receive.length && Date.now() - approved >= 9000);
  }, "Local study timeout", 80000);
  if (local.probe) {
    const before = read();
    element("mission-stop").click();
    await wait(() => !element("mission-new").hidden, "Stop an occluded editor");
    post({ history, receive, before, state: read(), hidden: document.hidden, documents: [] });
    return;
  }
  const state = read(), elapsedMs = Date.now() - approved;
  if (state.phase === "done" && state.feasible) {
    if (local.editor && !element("mission-design").hidden) throw Error("Unexpected batch export");
    for (const [i, kind] of ["report", local.editor ? "report" : "design"].entries()) {
      if (local.editor && i === 1) set("mission-format", "report");
      const button = element("mission-" + kind);
      if (!button.getClientRects().length || button.disabled) throw Error("Missing export control");
      button.click();
      await wait(() => !button.disabled && window.__studySaves?.length === i + 1, "Missing export");
    }
  }
  post({ state, history, receive, elapsedMs, meter: element("mission-usage").textContent, documents: window.__studySaves ?? [] });
}

async function checkFixtures(controls, read) {
  set("assistant-provider", "custom");
  set("assistant-model-preset", "chat");
  set("assistant-base-url", "__FIXTURE__/v1");
  const failures = [];
  for (const [model, message] of [
    ["fixture-no-readable-response", "Delivery unknown"],
    ["fixture-denied", "HTTP 403"],
    ["fixture-model-missing", "model_not_found"],
    ["fixture-route-missing", "endpoint_not_found"],
    ["fixture-invalid-section", "Repeated dimensions"],
  ]) {
    set("assistant-model-name", model);
    element("mission-start").click();
    await wait(() => !element("mission-new").hidden, "Diagnostic: " + model);
    const snapshot = read();
    const status = element("mission-status").textContent;
    if (snapshot.phase !== "failed" || snapshot.jobs !== 0 || !status.includes(message) ||
        status.includes("private") || !element("mission-design").hidden) throw Error("Unexpected " + model);
    if ((model === "fixture-denied") !== element("mission-request-id").textContent.includes("req_01234567")) {
      throw Error("Missing or stale request ID");
    }
    failures.push(snapshot.failure);
    element("mission-new").click();
    if (read().phase !== "connection") throw Error("Should require new approval");
  }
  set("assistant-model-name", "local-beam-fixture");
  element("mission-start").click();
  let background = false;
  await wait(() => {
    const state = read();
    if (!background && state.phase === "solving" && state.jobs > 0) {
      element("mission-hide").click();
      background = true;
    }
    if (state.phase !== history.at(-1)?.phase) history.push(state);
    return !element("mission-new").hidden;
  }, "Terminal receipt", 76000);
  const state = read();
  if (state.phase !== "done" || state.jobs !== 192 || state.feasible !== true) throw Error("Study not verified");
  if (state.visible || !background) throw Error("No background run");
  if (controls.open_study.read().enabled) throw Error("Hidden study restored observer authority");
  element("hub-mission-open").click();
  if (!read().visible) throw Error("Could not restore study");
  for (const [index, kind] of ["report", "design"].entries()) {
    const button = element("mission-" + kind);
    if (!button.getClientRects().length || button.disabled) throw Error("Missing export button");
    button.click();
    await wait(() => !button.disabled && window.__studySaves?.length === index + 1, "Save " + kind);
  }
  if (window.__studySaves[0].kind !== "page") throw Error("Expected human-readable export");
  const [report, design] = window.__studySaves.map(doc => JSON.parse(doc.content));
  post({ state, history, receive, failures, winner: report.winners[0], workers: report.progress.workers,
    kind: design.kind, loadCases: design.load_cases.entries.length, turns: report.modelCalls.length });
}

try {
  const app = await import("./app.js");
  await wait(() => window.__kyuubikiHubAppReadyAt, "Hub bootstrap");
  element("home-study-route").value = "";
  element("home-study-route").dispatchEvent(new Event("change"));
  element("hub-mission-open").click();
  await wait(() => element("mission-room").open, "Hub visibility");
  const controls = app.createHubLeselangSessionControls("study-read");
  if (controls.open_study.click || controls.open_study.read().enabled) throw Error("Unexpected observer authority");
  const read = () => JSON.parse(controls.study_progress.read().value);
  if (element("assistant-api-key").value !== "") throw Error("Expected empty temporary store");
  if (local) await checkLoopback(read);
  else await checkFixtures(controls, read);
} catch (error) {
  post({ error: String(error?.message).slice(0, 120), history, receive,
    status: element("mission-status")?.textContent?.slice(0, 100) ?? "" });
}
