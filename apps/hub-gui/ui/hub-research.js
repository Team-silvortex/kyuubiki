import { beamMission, beamApprovalActive, validRounds, guidedBeam, leseBeam, isGuidedLoad } from "./shared/beam-mission.js";
import { startResearchSession } from "./hub-research-session.js";
import { confirmHub } from "./hub-confirmation.js";
import { createBeamAdvisor } from "./hub-beam-advisor.js";
import { prepareResearchRuntime } from "./hub-study-runtime.js";
import { missionLabels } from "./hub-research-copy.js";
import { modelProtocol, modelRequestUrl, modelRoutePreview } from "./hub-model-protocol.js";
import { studyFailureText } from "./shared/beam-study-diagnostics.js";
import { fieldMission, fieldPlan, fieldStepTitle } from "./shared/field-mission.js";
import { instrumentStand, standMission, standTitle, standButtons } from "./shared/stand-mission.js";
import { guidedCopy } from "./shared/beam-guided-copy.js";
import { trussCopy } from "./shared/truss-study-copy.js";
import { describeTruss, readTrussBrief } from "./hub-truss-form.js";
import { startTrussSession } from "./hub-truss-session.js";
import { createTrussAdvisor } from "./hub-truss-advisor.js";
import { startGuidedSession } from "./hub-guided-beam.js";
import { instrumentRack, trussLeseStudy } from "./shared/truss-study.js";
import { describeLese, leseLabels, leseIssue, preflightIssue, scriptCorrection } from "./hub-lese-form.js";

export function bindResearch({ e, state, vault, setAssistantPanelOpen, syncAssistantSettingsFromInputs,
  show, active, start, finish, stops, validateAssistantBaseUrl, ensureAssistantHostTrust,
  assistantHostRequiresTrust, invokeTauri, runActionWithOptions, rememberHubAssistantAudit }) {
  const byId = id => document.getElementById("mission-" + id);
  const openStudy = document.getElementById("hub-mission-open");
  const room = byId("room"), stage = byId("stage"), brief = byId("brief");
  const goal = byId("goal"), limit = byId("rounds"), boot = byId("start-local");
  const force = byId("force");
  const nominalLoads = beamMission.nominalForcesN.join(" / ") + " N";
  const bands = byId("bands");
  const compact = byId("compact");
  bands.addEventListener("change", context);
  compact.addEventListener("change", context);
  for (const n of guidedBeam.forcesN) force.add(new Option(n + " N", String(n)));
  force.value = String(guidedBeam.defaultForceN);
  force.addEventListener("change", context);
  const settings = byId("connection");
  const inputs = [e.assistantModelPreset, e.assistantModelName, e.assistantBaseUrl, e.assistantApiKey];
  const labels = [...inputs.map(input => input.closest("label")), vault.panel];
  const anchor = e.assistantPrompt.closest("label");
  let session, receipt, saving = false;
  let mode = "batch";
  const following = () => mode !== "batch";
  const truss = () => mode === "truss";
  const authored = () => mode === "lese";
  const beamScript = () => mode === "lese-beam";
  const fieldScript = () => mode === "lese-field";
  const standScript = () => mode === "lese-stand";
  const stand=instrumentStand(), standJobs=stand.loadsN.length*stand.designs;
  const bounded = () => fieldScript() || standScript();
  const scripted = () => authored() || beamScript() || bounded();
  const fixed=byId("fixed");
  const fieldGoal=()=>fixed.checked ? "prescribed_potentials" : "free_potential";
  fixed.addEventListener("change",context);
  const modes = ["batch","follow","truss","lese","lese-beam","lese-field","lese-stand"];
  const lc = () => leseLabels(state.language);
  const editor = () => mode === "follow" || beamScript();
  const actionTitle = name => (standScript() && Object.hasOwn(standButtons,name) &&
    standTitle(name,state.language.startsWith("zh"))) || (fieldScript() && fieldMission.programs.includes(name) &&
    !["inspect","read"].includes(name) && fieldStepTitle(name,state.language.startsWith("zh"))) ||
    (beamScript() && guided()[name]) || lc()[name] || "Lese";
  const tc = () => trussCopy(state.language);
  byId("truss-form").addEventListener("input",context);
  const reverse=byId("reverse");
  reverse.addEventListener("change",context);
  const bind=byId("bind");
  bind.addEventListener("change",context);
  const guided = () => guidedCopy(state.language);
  function diagnosis(failure) {
    if (!failure) return;
    const detail = studyFailureText(failure, state.language, receipt?.modelReceipt?.review);
    if (!editor() || !["proposal_shape", "proposal_size", "proposal_json", "dimensions", "decision"].includes(failure.code)) {
      return detail;
    }
    return { ...detail, field: "model", title: guided().decision, action: guided().rejected };
  }
  function meter() {
    const row = session?.modelReceipt ?? receipt?.modelReceipt;
    const usage = byId("usage");
    usage.hidden = !row;
    usage.textContent = "";
    if (usage.hidden) return;
    const { tokens, ms, status } = row;
    const service = row.protocol === "ollama" ? "Ollama" : "API";
    usage.textContent = [row.count ? service + " × " + row.count : service, status && "HTTP " + status,
      Number.isFinite(ms) && (ms / 1000).toFixed(2) + " s",
      tokens ? "↑ " + tokens.input + " ↓ " + tokens.output + " tokens" : "tokens: ?",
    ].filter(Boolean).join(" · ");
  }
  let visit = 0;
  const copy = () => missionLabels(state.language);
  const connection = () => ({
    protocol: e.assistantModelPreset.value,
    model: e.assistantModelName.value.trim(),
    baseUrl: validateAssistantBaseUrl(e.assistantBaseUrl.value).normalized,
    apiKey: e.assistantApiKey.value.trim(),
    ...vault.connection(),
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
        const phase = receipt?.phase ?? (session?.controller.signal.aborted ? "draining" :
          session?.waitingVisibility ? "waiting_visibility" : session?.paused ? "paused" : session?.phase) ??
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
    byId("compact-field").hidden = following() || rounds < 2;
    boot.parentElement.hidden = scripted();
    if (standScript()) {
      byId("kicker").textContent="Hub / Installer / Workbench";
      byId("title").textContent=lc().standTitle;
      byId("intro").textContent=lc().standIntro;
      byId("spec").textContent=[stand.widthMm+" × "+stand.depthMm+" × "+stand.heightMm+" mm",
        "E = "+stand.modulusGPa+" GPa","|u| ≤ "+stand.limitMm+" mm","|σ| ≤ "+stand.limitMPa+" MPa"].join(" · ");
      byId("bind-label").textContent=lc().bind;
      byId("scope").textContent=[lc().fieldScope,tc().calls+" ≤ "+standMission.modelLimit,
        tc().jobs+" ≤ "+standJobs,lc().check,...(bind.checked?[lc().archive+" × "+standMission.programs.length]:[])].join(" · ");
      return;
    }
    if (fieldScript()) {
      const plan=fieldPlan(fieldGoal());
      byId("kicker").textContent="Hub / Installer / Workbench";
      byId("title").textContent=lc().fieldTitle;
      byId("intro").textContent=lc().fieldIntro;
      byId("spec").textContent=fixed.checked ? "E → T · 4/4" : "E → T → σ · 2/3";
      byId("fixed-label").textContent=lc().fixed;
      byId("bind-label").textContent=lc().bind;
      byId("scope").textContent=[lc().fieldScope,tc().calls+" ≤ "+fieldMission.modelLimit,
        tc().jobs+" ≤ "+plan.maxJobs,lc().check,...(bind.checked?[lc().archive+" × "+fieldMission.programs.length]:[])].join(" · ");
      return;
    }
    if (authored()) return describeLese(byId,state.language,tc());
    if (truss()) return describeTruss(byId,state.language,t);
    if (editor()) byId("spec").textContent =
      "200 × 12 × 4 mm · 69 GPa · " + force.value + " N · |Uy| ≤ 1 mm · σ ≤ 15 MPa · Δh = 0.1 mm";
    if (beamScript()) {
      byId("kicker").textContent = "Hub / Installer / Workbench";
      byId("title").textContent = lc().beamTitle;
      byId("intro").textContent = lc().beamIntro;
      byId("bind-label").textContent = lc().bind;
      byId("scope").textContent = [lc().beamScope, tc().calls+" ≤ "+leseBeam.modelLimit,
        tc().jobs+" ≤ 2", lc().check, ...(bind.checked ? [lc().archive+" × "+leseBeam.programs.length] : [])].join(" · ");
      return;
    }
    byId("scope").textContent = editor() ? guided().scope + (boot.checked ? " · " + t["start-label"] : "") :
      t.scope(rounds, rounds * beamMission.jobsPerRound, boot.checked) + (bands.checked ? " " + t.bands : "") +
      (rounds > 1 && compact.checked ? " " + t.compact : "");
  }
  function caption() {
    const t = copy();
    openStudy.textContent = session || receipt ? t.return : t.open;
    for (const key of ["title", "kicker", "intro", "goal-label", "key-note", "settings", "spec",
      "rounds-label", "start-label", "start", "new", "return", "stop", "quick", "local", "report", "design"]) byId(key).textContent = t[key];
    const g = guided();
    byId("batch").textContent = g.batch;
    byId("follow").textContent = g.follow;
    byId("truss").textContent = tc().open;
    byId("lese").textContent = lc().open;
    byId("lese-kinds").hidden = !scripted();
    byId("lese-rack").textContent = lc().rack;
    byId("lese-beam").textContent = lc().beam;
    byId("lese-field").textContent = lc().field;
    byId("lese-stand").textContent = lc().stand;
    byId("fixed-field").hidden = !fieldScript();
    byId("lese-rack").setAttribute("aria-pressed",String(authored()));
    for (const item of modes) byId(item).setAttribute("aria-pressed",String(item==="lese" ? scripted() : item===mode));
    room.toggleAttribute("data-editor", following());
    byId("force-field").hidden = !editor();
    byId("truss-form").hidden = !truss();
    byId("reverse-field").hidden = !authored();
    byId("bind-field").hidden = !scripted();
    byId("force-label").textContent = g.load;
    byId("design").title = t.design + " · " + nominalLoads;
    byId("bands-label").textContent = t.bands;
    byId("compact-label").textContent = t.compact;
    byId("bands-field").hidden = following();
    limit.parentElement.hidden = following();
    for (const field of [goal, byId("goal-label")]) field.hidden = editor() || bounded();
    if (following()) byId("stop").textContent = g.take;
    if (editor()) {
      byId("title").textContent = g.follow;
      byId("intro").textContent = g.intro;
      byId("report").textContent = g.save + " V1 / V2";
    }
    if (needsConnection()) byId("new").textContent = receipt?.failure?.status < 300 ? t.review : t.edit;
    if (receipt?.reason === "runtime") byId("new").textContent = t.retry;
    byId("services").textContent = t.services;
    byId("hide").textContent = !session ? t.hide : session.paused ? g.stayPaused : t.background;
    goal.placeholder = t.hint;
    context();
  }
  function feedback(message, tone = "", broadcast = true) {
    if (receipt && tone === receipt.phase) receipt.summary = message;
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
    vault.render();
    const { model, baseUrl, apiKey, savedRevision } = connection();
    settings.open = !model || !baseUrl || (!apiKey && !savedRevision && assistantHostRequiresTrust(baseUrl));
    byId("start").disabled = busy;
    feedback(busy ? copy().busy : copy().ready, "", false);
  }
  function layout() {
    const live = !!session || !!receipt;
    meter();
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
  const goals = {};
  openStudy.addEventListener("click", open);
  for (const button of [...modes,"lese-rack"]) byId(button).addEventListener("click", () => {
    if (session || receipt || !room.open) return;
    if (button==="lese" && scripted()) return;
    const id = button==="lese-rack" ? "lese" : button;
    if (id === mode) return;
    goals[mode] = goal.value;
    mode = id;
    goal.value = goals[mode] ?? "";
    goal.removeAttribute("aria-invalid");
    feedback(copy().ready,"",false);
    caption();
  });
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
    // File I/O and study acceptance are independent. In particular a saved
    // failure report must not replace the reason or the recovery instruction.
    const notice = text => {
      const outcome = receipt.phase !== "done" && receipt.summary;
      status.textContent = outcome ? outcome + " · " + text : text;
    };
    try {
      const saved = await invokeTauri("save_study_document", { payload: { kind, content } });
      if (saved === false) return;
      if (saved !== true) throw Error("study:no_receipt");
      status.removeAttribute("data-save-error");
      notice(id === "report" ? copy().saved : copy().exported + " · " + nominalLoads);
    } catch {
      status.setAttribute("data-save-error", "");
      notice(copy().notSaved);
    } finally {
      saving = false;
      layout();
    }
  });
  byId("new").addEventListener("click", async () => {
    if (session || saving || !receipt || !room.open) return;
    if (following() && !stage.hidden) {
      const previous = receipt, request = visit;
      if (!await confirmHub(guided().discard) || session || saving || receipt !== previous ||
          !room.open || visit !== request) return;
    }
    const edit = needsConnection();
    const hint = diagnosis(receipt?.failure);
    receipt = null;
    stage.replaceChildren();
    stage.hidden = true;
    if (!active() && !byId("return").hidden) document.getElementById("model-run-strip").hidden = true;
    open();
    if (edit) {
      settings.open = true;
      const fields = { key: e.assistantApiKey, protocol: e.assistantModelPreset,
        address: e.assistantBaseUrl, model: e.assistantModelName };
      (fields[hint?.field] ?? e.assistantModelName).focus();
      if (hint) feedback(hint.action, "", false);
    }
  });
  for (const field of [...inputs, limit, boot]) field.addEventListener("input", context);
  for (const field of [...inputs, goal]) field.addEventListener("input", () => {
    field.removeAttribute("aria-invalid");
    if (room.open && !session && !receipt && !active()) feedback(copy().ready, "", false);
  });
  new MutationObserver(caption).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
  caption();

  async function stop() {
    if (!session || session.controller.signal.aborted) return;
    if (session.dispatched && !following()) {
      const task = session;
      if (!await confirmHub(copy().warning) || task !== session || task.controller.signal.aborted) return;
    }
    session.controller.abort();
    byId("stop").disabled = true;
    for (const button of stops) button.disabled = true;
    feedback(copy().draining, "stopped");
  }
  byId("stop").addEventListener("click", stop);
  const audit = (status, note) => rememberHubAssistantAudit({
    action: standScript() ? "workbench/standStudy" : fieldScript() ? "workbench/fieldTransfer" : truss() || authored() ? "workbench/trussStudy" : "workbench/beamMission", source: "hub", risk: "sensitive", status, note, sync: false,
  });
  function complete(outcome) {
    clearInterval(session.clock);
    // Drop any pending provider fetch if the Workbench disappeared first.
    session.controller.abort();
    if (["disconnected", "expired"].includes(outcome.reason) && !following()) {
      stage.replaceChildren();
      stage.hidden = true;
    }
    receipt = { ...outcome, round: session.round, modelReceipt: session.modelReceipt };
    session = null;
    finish();
    layout();
    const t = copy();
    const reason = ["runtime", "disconnected", "expired", "credentials", "proposal", "mismatch", "unconfirmed"].includes(outcome.reason)
      ? outcome.reason : "unconfirmed";
    const hint = diagnosis(outcome.failure);
    const trussStatus = outcome.reason === "rejected" ? tc().rejected + " · " + outcome.rejected :
      outcome.phase === "done" ? (outcome.duplicateSkipped ? tc().unchanged : tc().complete) + " · FEM " + outcome.jobs + " · " +
        (outcome.best ? tc().best + " #" + outcome.best : tc().noPass) +
        (outcome.savedScripts ? " · "+lc().bound+" × "+outcome.savedScripts : "") : "";
    const editorStatus = !following() || outcome.reason === "runtime" ? "" : outcome.reason === "disconnected" ? t.disconnected :
      outcome.reason === "superseded" ? guided().superseded :
      outcome.phase === "done" ? (standScript() ? "FEM ✓ "+outcome.jobs+"/"+standJobs : fieldScript() ? (outcome.jobs===2 ? lc().held : lc().fieldDone)+" · FEM ✓ "+outcome.jobs+"/"+outcome.jobs : "FEM ✓ 2/2")+(outcome.savedScripts ? " · "+lc().bound+" × "+outcome.savedScripts : "") :
      outcome.phase === "stopped" ? guided().manual : guided().failed;
    const issue = scripted() && outcome.leseIssue ?
      (outcome.leseIssue==="rejected" ? [actionTitle(outcome.leseStage),outcome.refusal].filter(Boolean).join(" · ")+" · " : "")+
        leseIssue(state.language,outcome.leseIssue,outcome.code) :
      scripted() && outcome.leseStage && !hint
      ? actionTitle(outcome.leseStage) + " · " + lc().unavailable : "";
    feedback((truss() || authored()) && trussStatus ? trussStatus : reason === "expired" ? guided().expired : hint ? [hint.evidence, hint.title, hint.action].join(" · ") : issue || editorStatus ||
      (outcome.phase === "done" ? t.done(outcome.jobs, outcome.feasible) :
        outcome.phase === "stopped" ? t.stopped : t[reason]), outcome.phase);
    audit(outcome.phase === "done" ? "completed" : outcome.phase,
      hint ? [reason, outcome.failure.code, outcome.failure.status].filter(Boolean).join(":") :
        outcome.phase === "failed" ? reason : "checked=" + outcome.jobs);
  }
  byId("start").addEventListener("click", async () => {
    if (session || receipt || active() || !room.open) return;
    const t = copy(), config = connection(), note = standScript() ? "minimum_volume" : fieldScript() ? fieldGoal() : editor() ? "" : goal.value.trim();
    const mirrored = authored() && reverse.checked;
    const bindScripts = scripted() && bind.checked;
    const study = authored() ? instrumentRack(mirrored) : truss() && readTrussBrief(byId);
    if (truss() && (!study || !note)) {
      if (!note) goal.focus();
      return feedback(study ? tc().invalid : byId("scope").textContent,"failed",false);
    }
    const rounds = standScript() ? standMission.modelLimit : fieldScript() ? fieldMission.modelLimit : beamScript() ? leseBeam.modelLimit : authored() ? trussLeseStudy.modelLimit(study.calls) :
      study ? study.calls : editor() ? 1 : Number(limit.value);
    const allowStart = !scripted() && boot.checked, language = state.language;
    const forceN = editor() ? Number(force.value) : undefined;
    const stratified = !following() && bands.checked;
    const compactReview = !following() && rounds > 1 && compact.checked;
    if (editor() && !isGuidedLoad(forceN)) return feedback(t.invalid, "failed", false);
    if (state.isBusy) return feedback(t.busy, "", false);
    resetFields();
    if (!config.model) return invalid(e.assistantModelName, t.missingModel);
    if (!config.baseUrl) return invalid(e.assistantBaseUrl, t.missingServer);
    try { modelRequestUrl(config.protocol, config.baseUrl); }
    catch { return invalid(e.assistantBaseUrl, t.wrongProtocol); }
    const origin = new URL(config.baseUrl).origin;
    if (vault.blocked()) return invalid(e.assistantApiKey, vault.blocked());
    const hasKey = !!(config.apiKey || config.savedRevision);
    if (origin === "https://api.openai.com" && !hasKey) return invalid(e.assistantApiKey, t.missingKey);
    if ((!following() && !validRounds(rounds)) || note.length > 1000 || !modelProtocol(config.protocol)) return feedback(t.invalid, "failed", false);
    const request = visit, scenario = mode;
    const unchanged = () => {
      const now = connection();
      return scenario === mode && Object.keys(config).every(key => config[key] === now[key]) &&
        (standScript() ? note==="minimum_volume" : fieldScript() ? fieldGoal()===note : editor() ? Number(force.value) === forceN : goal.value.trim() === note) &&
        (scripted() ? (!authored() || reverse.checked === mirrored) && bind.checked === bindScripts : boot.checked === allowStart) &&
        (!truss() || JSON.stringify(readTrussBrief(byId)) === JSON.stringify(study)) &&
        (following() || (bands.checked === stratified && Number(limit.value) === rounds &&
          (rounds > 1 && compact.checked) === compactReview));
    };
    const trusted = await ensureAssistantHostTrust(config.baseUrl, hasKey, t.trustNotice(origin, hasKey));
    if (request !== visit || !room.open || session || receipt || active() || state.isBusy || vault.blocked()) return;
    if (trusted !== true || !unchanged()) {
      return feedback(t.trust, "stopped", false);
    }
    const approvedAt = Date.now();
    syncAssistantSettingsFromInputs();
    restore();
    const task = session = start();
    task.phase = "checking";
    const startedAt = performance.now();
    const tick = () => {
      const seconds = task.paused ? Math.max(0, Math.ceil((task.expires - Date.now()) / 1000)) :
        Math.floor((performance.now() - startedAt) / 1000);
      byId("clock").textContent = (task.paused ? guided().expiresIn + " " : "") +
        Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
      if (!task.controller.signal.aborted && !task.paused && task.phase === "planning" &&
          performance.now() - task.waitingAt >= 8000 && !task.explained) {
        task.explained = true;
        feedback(task.round === 1 ? copy().waiting : copy().reviewing);
      }
    };
    tick();
    task.clock = setInterval(tick, 1000);
    const signal = task.controller.signal;
    const current = () => task === active() && !signal.aborted && unchanged() &&
      (!assistantHostRequiresTrust(config.baseUrl) || state.assistantTrustedHosts.has(new URL(config.baseUrl).origin));
    layout();
    feedback(t.checking);
    let outcome, boundary="flow";
    try {
      audit("approved", "calls≤" + rounds + "; local-start=" + allowStart +
        (bounded() ? "; new-project; "+note+"; solves≤"+(standScript()?standJobs:fieldPlan(note).maxJobs)+(bindScripts ? "; bind-scripts" : "") :
          study ? "; new-project; solves≤" + study.calls * study.forcesN.length + (bindScripts ? "; bind-scripts" : "") :
          editor() ? "; new-project; solves≤2; load=" + forceN + "N" + (bindScripts ? "; bind-scripts" : "") : ""));
      // Lese never starts services. Inspect actual solver capability rather
      // than trusting local process counts, including for a forwarded peer.
      boundary="preflight";
      const pool = scripted() ? await invokeTauri("check_study_pool",{kind:standScript() ? "stand" : fieldScript() ? "field" : beamScript() ? "beam" : "truss"}) : null;
      boundary="approval";
      const ready = scripted() ? !!pool?.members?.length : await prepareResearchRuntime({ signal, allowStart,
        approved: () => current() && beamApprovalActive(approvedAt),
        read: () => invokeTauri("service_status"),
        start: () => {
          if (!current() || !allowStart) return;
          task.dispatched = true;
          task.phase = "starting";
          feedback(t.starting);
          return runActionWithOptions("start-local", { skipConfirmation: true });
        },
      });
      if (!current()) {
        if (scripted() && !signal.aborted) outcome={phase:"failed",reason:"unconfirmed",jobs:0,leseIssue:"approval"};
        return;
      }
      if (!beamApprovalActive(approvedAt)) {
        outcome = { phase: "failed", reason: "expired", jobs: 0 };
        return;
      }
      if (!ready) {
        if (scripted()) outcome={phase:"failed",reason:"runtime",jobs:0,leseIssue:"contract"};
        return;
      }
      boundary="editor";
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
      function record(entry) {
        usage.push(entry);
        if (task !== session || signal.aborted) return;
        const sum = key => usage.reduce((n, call) => n + call.tokens?.[key], 0);
        const input = sum("input"), output = sum("output");
        task.modelReceipt = {
          protocol: config.protocol, count: usage.length, status: entry.status,
          review: compactReview && entry.round > 1,
          ms: usage.reduce((n, call) => n + call.ms, 0),
          // Missing provider usage isn't zero; never show a partial total.
          tokens: [input, output].every(Number.isSafeInteger) ? { input, output } : undefined,
        };
        meter();
      }
      if (study) {
        let stepLabel = t.loading;
        const announce = () => feedback(task.waitingVisibility ? guided().hidden :
          (task.paused ? guided().paused + " · " : "") + stepLabel,task.paused ? "paused" : "");
        const run = authored() ? (await import("./hub-lese-session.js")).startLeseStudy : startTrussSession;
        if (!current()) return;
        boundary="unknown";
        outcome = await run({
          frame, language, brief:study, signal, current, usage, approvedAt, bindScripts,
          model:config.model, protocol:config.protocol,
          connection:config,goal:note,invoke:invokeTauri,record,pool,
          status(name) { stepLabel=lc()[name]; announce(); },
          onAttempt(round,name,repair) {
            Object.assign(task,{phase:"planning",round,explained:true,dispatched:false});
            stepLabel=(repair ? lc().repair+" · " : "")+lc()[name]+" · Lese "+round+"/"+rounds;
            announce();
          },
          decide:authored() ? undefined : createTrussAdvisor({connection:config, goal:note, brief:study, signal, current, record,
            onAttempt(round,name) {
              Object.assign(task,{phase:"planning",round,explained:true});
              stepLabel = tc()[name] + " · " + tc().calls + " " + round + "/" + rounds;
              announce();
            },
          }),
          onPause(paused,expires,waitingVisibility) {
            Object.assign(task,{paused,expires,waitingVisibility});
            byId("hide").textContent = paused ? guided().stayPaused : copy().background;
            announce();
            tick();
          },
          progress({name,confirmed,jobs,trial,caseIndex}) {
            Object.assign(task,{phase:"solving",jobs,dispatched:!confirmed});
            stepLabel = tc().round + " " + trial + " · " + tc().load + " " + (caseIndex + 1) + "/" +
              study.forcesN.length + " · " + tc()[name] + (confirmed ? " ✓" : "…") + " · FEM " + jobs;
            announce();
          },
        });
        return;
      }
      if (editor() || bounded()) {
        let stepLabel = t.loading, inFlight = false;
        const announce = () => {
          const pause = inFlight ? guided().pausing : guided().paused;
          const message = task.waitingVisibility ? guided().hidden : task.paused ? pause + " · " + stepLabel : stepLabel;
          feedback(message, task.paused ? "paused" : "");
        };
        const label = name=>bounded() ? actionTitle(name) : (guided()[name] || lc()[name]);
        const run = standScript() ? (await import("./hub-lese-stand.js")).startLeseStand :
          fieldScript() ? (await import("./hub-lese-field.js")).startLeseField : beamScript() ? (await import("./hub-lese-beam.js")).startLeseBeam : startGuidedSession;
        if (!current()) return;
        boundary="unknown";
        outcome = await run({
          frame, language, forceN, signal, current, usage, approvedAt, goal:note,
          bindScripts, pool, invoke:invokeTauri, connection:config, record,
          status(name) { stepLabel=lc()[name]; announce(); },
          onAttempt(round,name,repair,issue) {
            Object.assign(task,{phase:"planning",round,explained:true,dispatched:false});
            inFlight=false;
            stepLabel=(repair ? scriptCorrection(state.language,issue)+" · " : "")+label(name)+" · Lese "+round+"/"+rounds;
            announce();
          },
          decide: scripted() ? undefined : createBeamAdvisor({ connection: config, rounds, editor: true, forceN, signal, isCurrent: current,
            record }),
          onPause: (paused, expires, waitingVisibility) => {
            task.paused = paused;
            task.expires = expires;
            task.waitingVisibility = waitingVisibility;
            byId("hide").textContent = paused ? guided().stayPaused : copy().background;
            announce();
            tick();
          },
          progress: ({ step, name, jobs, confirmed }) => {
            const planning = !scripted() && name === "decision" && !confirmed;
            if (planning) {
              task.waitingAt = performance.now();
              task.explained = false;
              task.modelReceipt = { protocol: config.protocol };
              meter();
            }
            Object.assign(task, { phase: planning ? "planning" : "solving", round: scripted() ? usage.length : Number(step >= 8), jobs });
            inFlight = !confirmed;
            stepLabel = label(name) + (confirmed ? " ✓" : "…") + " · FEM " + jobs + "/" + (standScript() ? standJobs : fieldScript() ? fieldPlan(note).maxJobs : 2);
            announce();
          },
        });
        return;
      }
      outcome = await startResearchSession({
        frame, language, rounds, signal, usage, stratified, compactReview, approvedAt,
        decide: createBeamAdvisor({ connection: config, rounds, goal: note, signal, isCurrent: current, stratified, compactReview,
          record }),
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
    } catch (error) {
      // Never echo native errors, provider responses or connection details into status or audit.
      if (scripted() && !signal.aborted) outcome={phase:"failed",reason:"unconfirmed",jobs:task.jobs||0,
        ...(boundary==="preflight" ? preflightIssue(error) : {leseIssue:boundary})};
    } finally {
      complete(outcome ?? { phase: signal.aborted ? "stopped" : "failed", jobs: 0,
        reason: stage.hidden ? "runtime" : "disconnected" });
    }
  });
  return { stop, open, controls };
}
