// Only loaded in the isolated test WKWebView, never in the product.
const post = report => window.webkit.messageHandlers.studyReceipt.postMessage(report);
const element = id => document.getElementById(id);
const history = [];
const receive = [];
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

try {
  const app = await import("./app.js");
  await wait(() => window.__kyuubikiHubAppReadyAt, "Hub bootstrap");
  element("hub-mission-open").click();
  await wait(() => element("mission-room").open, "Hub visibility");
  set("assistant-model-preset", "chat");
  set("assistant-base-url", "__FIXTURE__/v1");
  const controls = app.createHubLeselangSessionControls("study-read");
  if (controls.open_study.click || controls.open_study.read().enabled) throw Error("Unexpected observer authority");
  const read = () => JSON.parse(controls.study_progress.read().value);
  if (element("assistant-api-key").value !== "") throw Error("Expected empty temporary store");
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
  element("mission-return").click();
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
} catch (error) {
  post({ error: String(error?.message).slice(0, 120), history, receive,
    status: element("mission-status")?.textContent?.slice(0, 100) ?? "" });
}
