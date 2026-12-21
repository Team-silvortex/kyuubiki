import { beamMission, validRounds } from "./shared/beam-mission.js";
import { prepareResearchRuntime, startResearchSession, createBeamAdvisor } from "./hub-research-session.js";
import { missionLabels } from "./hub-research-copy.js";
import { modelProtocol, modelRequestUrl, modelRoutePreview } from "./hub-model-protocol.js";
import { studyFailureText } from "./shared/beam-study-diagnostics.js";

export function bindResearch({ e, state, setAssistantPanelOpen, syncAssistantSettingsFromInputs,
  show, active, start, finish, stops, validateAssistantBaseUrl, ensureAssistantHostTrust,
  assistantHostRequiresTrust, invokeTauri, runActionWithOptions, rememberHubAssistantAudit }) {
  const byId = id => document.getElementById("mission-" + id);
  const openStudy = document.getElementById("hub-mission-open");
  const room = byId("room"), stage = byId("stage"), brief = byId("brief");
  const goal = byId("goal"), limit = byId("rounds"), boot = byId("start-local");
  const settings = byId("connection");
  const inputs = [e.assistantModelPreset, e.assistantModelName, e.assistantBaseUrl, e.assistantApiKey];
  const labels = inputs.map(input => input.closest("label"));
  const anchor = e.assistantPrompt.closest("label");
  let session, receipt, saving = false;
  let visit = 0;
  const copy = () => missionLabels(state.language);
  const connection = () => ({
    protocol: e.assistantModelPreset.value,
    model: e.assistantModelName.value.trim(),
    baseUrl: validateAssistantBaseUrl(e.assistantBaseUrl.value).normalized,
    apiKey: e.assistantApiKey.value.trim(),
  });
  const blank = () => !state.assistantApiKey && !inputs.slice(1).some(field => field.value);
  function fill({ protocol, baseUrl, model }) {
    if (!blank() || active() || receipt) return;
    e.assistantModelPreset.value = protocol;
    e.assistantBaseUrl.value = baseUrl;
    e.assistantModelName.value = model;
    for (const input of inputs) input.removeAttribute("aria-invalid");
    e.assistantBaseUrl.dispatchEvent(new Event("input"));
    e.assistantModelPreset.dispatchEvent(new Event("change"));
  }
  function controls(profile) {
    let draft;
    if (profile !== undefined) {
      const { protocol, baseUrl, model } = profile ?? {};
      if (!profile || Object.keys(profile).sort().join(",") !== "baseUrl,model,protocol" ||
          !modelProtocol(protocol) || typeof model !== "string" ||
          !/^[a-zA-Z0-9][a-zA-Z0-9_./:@+-]{0,255}$/.test(model) || typeof baseUrl !== "string" ||
          baseUrl.length > 512 || /[\s?#@\\]/.test(baseUrl) || !validateAssistantBaseUrl(baseUrl).ok) {
        throw Error("Invalid non-secret model profile");
      }
      draft = { protocol, baseUrl, model };
    }
    // A person may open and close the dialog between two VM observations.
    // Returning to "closed" must not revive a request from a previous visit.
    const grantedVisit = room.open ? null : visit;
    const canOpen = () => grantedVisit === visit && !room.open && !document.querySelector("dialog[open]") &&
      (!draft || (!active() && !receipt && blank()));
    return {
      canOpen,
      open() {
        if (!canOpen()) throw Error("Study not available");
        if (draft) fill(draft);
        open();
      },
      read() {
        const visible = room.open;
        const phase = receipt?.phase ?? (session?.controller.signal.aborted ? "draining" : session?.phase) ??
          (!visible ? "idle" : settings.open ? "connection" : "review");
        return { visible, phase, round: receipt?.round ?? session?.round ?? 0,
          jobs: receipt?.jobs ?? session?.jobs ?? 0, feasible: phase === "done" ? receipt.feasible : null,
          failure: receipt?.failure };
      },
    };
  }
  function context() {
    const t = copy(), { model, baseUrl, protocol } = connection();
    const origin = baseUrl && new URL(baseUrl).origin;
    byId("presets").hidden = !blank() || !!active();
    const route = byId("route");
    route.hidden = !origin;
    let path = "";
    if (origin) {
      try {
        path = modelRoutePreview(protocol, baseUrl);
        route.textContent = t.route + " · POST " + path;
      } catch { route.textContent = t.wrongProtocol; }
    }
    byId("provider").textContent = origin && model ? [t.connection, model, origin + path].join(" · ") : t.setup;
    byId("key-note").textContent = origin === "https://api.openai.com" && protocol === "responses"
      ? t.chatOnly + " " + t["key-note"] : t["key-note"];
    const rounds = Number(limit.value);
    byId("scope").textContent = t.scope(rounds, rounds * beamMission.jobsPerRound, boot.checked);
  }
  function caption() {
    const t = copy();
    openStudy.textContent = session || receipt ? t.return : t.open;
    for (const key of ["title", "kicker", "intro", "goal-label", "key-note", "settings", "spec",
      "rounds-label", "start-label", "start", "new", "return", "stop", "quick", "local", "report", "design"]) byId(key).textContent = t[key];
    if (needsConnection()) byId("new").textContent = receipt?.failure?.status < 300 ? t.review : t.edit;
    if (receipt?.reason === "runtime") byId("new").textContent = t.retry;
    byId("services").textContent = t.services;
    byId("hide").textContent = session ? t.background : t.hide;
    goal.placeholder = t.hint;
    context();
  }
  function feedback(message, tone = "", broadcast = true) {
    byId("status").removeAttribute("data-save-error");
    byId("status").textContent = message;
    room.dataset.tone = tone;
    if (broadcast) show(message);
  }
  function needsConnection() {
    return receipt?.phase === "failed" && ["credentials", "proposal"].includes(receipt.reason);
  }
  function invalid(field, message) {
    settings.open = true;
    field.setAttribute("aria-invalid", "true");
    field.focus();
    feedback(message, "failed", false);
  }
  function resetFields() {
    for (const input of inputs) input.removeAttribute("aria-invalid");
  }
  // Move the existing controls, not their values. There is only one secret field.
  function restore() {
    resetFields();
    if (byId("credentials").contains(labels[0])) anchor.before(...labels);
  }
  function setup() {
    const busy = !!active();
    byId("credentials").append(...labels);
    const { model, baseUrl, apiKey } = connection();
    settings.open = !model || !baseUrl || (!apiKey && assistantHostRequiresTrust(baseUrl));
    byId("start").disabled = busy;
    feedback(busy ? copy().busy : copy().ready, "", false);
  }
  function layout() {
    const live = !!session || !!receipt;
    brief.hidden = live;
    byId("start").hidden = live;
    byId("new").hidden = !receipt;
    byId("request-id").hidden = !receipt?.requestId;
    byId("request-id").textContent = receipt?.requestId ? "x-request-id: " + receipt.requestId : "";
    byId("save").hidden = !receipt?.documents?.report;
    byId("design").hidden = !receipt?.documents?.design;
    for (const id of ["new", "report", "design", "format"]) byId(id).disabled = saving;
    byId("services").hidden = receipt?.reason !== "runtime";
    byId("clock").hidden = !session;
    byId("stop").hidden = !session;
    byId("stop").disabled = !!session?.controller.signal.aborted;
    room.toggleAttribute("data-running", !stage.hidden);
    caption();
  }
  function open() {
    setAssistantPanelOpen(false);
    if (!session && !receipt) setup();
    layout();
    if (!room.open) {
      visit++;
      room.showModal();
    }
  }
  room.addEventListener("close", () => { if (!room.open) restore(); });
  openStudy.addEventListener("click", open);
  byId("return").addEventListener("click", open);
  byId("hide").addEventListener("click", () => room.close());
  byId("services").addEventListener("click", async () => {
    if (receipt?.reason !== "runtime" || active() || state.isBusy) return;
    const current = receipt;
    byId("services").disabled = true;
    try {
      const reply = await runActionWithOptions("open-installer", { installerView: "services" });
      if (receipt !== current || reply?.status === "cancelled") return;
      if (reply?.status !== "completed" || reply.shownView !== "services") throw Error("study:missing_view");
      feedback(copy().opened, "", false);
    } catch {
      if (receipt === current) feedback(copy().missingView, "failed", false);
    } finally {
      byId("services").disabled = false;
    }
  });
  byId("chat").addEventListener("click", () => {
    fill({ protocol: "chat", baseUrl: "https://api.openai.com/v1", model: "" });
    e.assistantModelName.focus();
  });
  byId("responses").addEventListener("click", () => {
    fill({ protocol: "responses", baseUrl: "https://api.openai.com/v1", model: "gpt-6.1-sol" });
    e.assistantApiKey.focus();
  });
  byId("local").addEventListener("click", () => {
    fill({ protocol: "ollama", baseUrl: "http://127.0.0.1:11434", model: "" });
    e.assistantModelName.focus();
  });
  for (const id of ["report", "design"]) byId(id).addEventListener("click", async () => {
    const content = receipt?.documents?.[id];
    const kind = id === "design" ? id : byId("format").value;
    if (!room.open || !content || saving || session) return;
    saving = true;
    layout();
    const status = byId("status");
    try {
      const saved = await invokeTauri("save_study_document", { payload: { kind, content } });
      if (saved === false) return;
      if (saved !== true) throw Error("study:no_receipt");
      status.removeAttribute("data-save-error");
      status.textContent = id === "report" ? copy().saved : copy().exported;
    } catch {
      status.setAttribute("data-save-error", "");
      status.textContent = copy().notSaved;
    } finally {
      saving = false;
      layout();
    }
  });
  byId("new").addEventListener("click", () => {
    if (session || saving) return;
    const edit = needsConnection();
    const diagnosis = receipt?.failure && studyFailureText(receipt.failure, state.language);
    receipt = null;
    stage.replaceChildren();
    stage.hidden = true;
    if (!active() && !byId("return").hidden) document.getElementById("model-run-strip").hidden = true;
    open();
    if (edit) {
      settings.open = true;
      const fields = { key: e.assistantApiKey, protocol: e.assistantModelPreset,
        address: e.assistantBaseUrl, model: e.assistantModelName };
      (fields[diagnosis?.field] ?? e.assistantModelName).focus();
      if (diagnosis) feedback(diagnosis.action, "", false);
    }
  });
  for (const field of [...inputs, limit, boot]) field.addEventListener("input", context);
  for (const field of [...inputs, goal]) field.addEventListener("input", () => {
    field.removeAttribute("aria-invalid");
    if (room.open && !session && !receipt && !active()) feedback(copy().ready, "", false);
  });
  new MutationObserver(caption).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
  caption();

  function stop() {
    if (!session || session.controller.signal.aborted) return;
    if (session.dispatched && !window.confirm(copy().warning)) return;
    session.controller.abort();
    byId("stop").disabled = true;
    for (const button of stops) button.disabled = true;
    feedback(copy().draining, "stopped");
  }
  byId("stop").addEventListener("click", stop);
  const audit = (status, note) => rememberHubAssistantAudit({
    action: "workbench/beamMission", source: "hub", risk: "sensitive", status, note, sync: false,
  });
  function complete(outcome) {
    clearInterval(session.clock);
    // Drop any pending provider fetch if the Workbench disappeared first.
    session.controller.abort();
    if (outcome.reason === "disconnected") {
      stage.replaceChildren();
      stage.hidden = true;
    }
    receipt = { ...outcome, round: session.round };
    session = null;
    finish();
    layout();
    const t = copy();
    const reason = ["runtime", "disconnected", "credentials", "proposal", "mismatch", "unconfirmed"].includes(outcome.reason)
      ? outcome.reason : "unconfirmed";
    const diagnosis = outcome.failure && studyFailureText(outcome.failure, state.language);
    feedback(diagnosis ? [diagnosis.evidence, diagnosis.title, diagnosis.action].join(" · ") :
      outcome.phase === "done" ? t.done(outcome.jobs, outcome.feasible) :
      outcome.phase === "stopped" ? t.stopped : t[reason], outcome.phase);
    audit(outcome.phase === "done" ? "completed" : outcome.phase,
      diagnosis ? [reason, outcome.failure.code, outcome.failure.status].filter(Boolean).join(":") :
        outcome.phase === "failed" ? reason : "checked=" + outcome.jobs);
  }
  byId("start").addEventListener("click", async () => {
    if (session || receipt || active() || !room.open) return;
    const t = copy(), config = connection(), rounds = Number(limit.value), note = goal.value.trim();
    const allowStart = boot.checked, language = state.language;
    if (state.isBusy) return feedback(t.busy, "", false);
    resetFields();
    if (!config.model) return invalid(e.assistantModelName, t.missingModel);
    if (!config.baseUrl) return invalid(e.assistantBaseUrl, t.missingServer);
    try { modelRequestUrl(config.protocol, config.baseUrl); }
    catch { return invalid(e.assistantBaseUrl, t.wrongProtocol); }
    const origin = new URL(config.baseUrl).origin;
    if (origin === "https://api.openai.com" && !config.apiKey) return invalid(e.assistantApiKey, t.missingKey);
    if (!validRounds(rounds) || note.length > 1000 || !modelProtocol(config.protocol)) return feedback(t.invalid, "failed", false);
    if (!ensureAssistantHostTrust(config.baseUrl, config.apiKey, t.trustNotice(origin, !!config.apiKey))) {
      return feedback(t.trust, "stopped", false);
    }
    syncAssistantSettingsFromInputs();
    restore();
    const task = session = start();
    task.phase = "checking";
    const startedAt = performance.now();
    const tick = () => {
      const seconds = Math.floor((performance.now() - startedAt) / 1000);
      byId("clock").textContent = Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
      if (!task.controller.signal.aborted && task.phase === "planning" &&
          performance.now() - task.waitingAt >= 8000 && !task.explained) {
        task.explained = true;
        feedback(task.round === 1 ? copy().waiting : copy().reviewing);
      }
    };
    tick();
    task.clock = setInterval(tick, 1000);
    const signal = task.controller.signal;
    const current = () => {
      const now = connection();
      return task === active() && !signal.aborted && Object.keys(config).every(key => config[key] === now[key]) &&
        (!assistantHostRequiresTrust(config.baseUrl) || state.assistantTrustedHosts.has(new URL(config.baseUrl).origin));
    };
    layout();
    feedback(t.checking);
    let outcome;
    try {
      audit("approved", "calls≤" + rounds + "; local-start=" + allowStart);
      const ready = await prepareResearchRuntime({ signal, allowStart,
        read: () => invokeTauri("service_status"),
        start: () => {
          if (!current() || !allowStart) return;
          task.dispatched = true;
          task.phase = "starting";
          feedback(t.starting);
          return runActionWithOptions("start-local", { skipConfirmation: true });
        },
      });
      if (!current() || !ready) return;
      task.dispatched = false;
      const frame = document.createElement("iframe");
      frame.title = "Workbench · " + t.title;
      frame.referrerPolicy = "no-referrer";
      frame.sandbox = "allow-scripts allow-same-origin";
      stage.replaceChildren(frame);
      stage.hidden = false;
      layout();
      task.phase = "loading";
      feedback(t.loading);
      const usage = [];
      outcome = await startResearchSession({
        frame, language, rounds, signal, usage,
        decide: createBeamAdvisor({ connection: config, rounds, goal: note, signal, isCurrent: current,
          record: entry => usage.push(entry) }),
        progress: ({ phase, round, completed, total, jobs }) => {
          if (phase === "planning") {
            task.waitingAt = performance.now();
            task.explained = false;
          }
          Object.assign(task, { phase, round, jobs });
          task.dispatched = phase !== "planning";
          feedback(phase === "planning" ? copy().planning(round) :
            phase === "solving" ? copy().solving(round, completed, total) : copy().draining);
        },
      });
    } catch {
      // Never echo native errors, provider responses or connection details into status or audit.
    } finally {
      complete(outcome ?? { phase: signal.aborted ? "stopped" : "failed", jobs: 0,
        reason: stage.hidden ? "runtime" : "disconnected" });
    }
  });
  return { stop, open, controls };
}
