import { beamMission, beamApprovalActive, guidedBeam, isGuidedLoad } from "./shared/beam-mission.js";
import { studyPlan } from "./hub-study-plan.js";
import { confirmHub } from "./hub-confirmation.js";
import { createBeamAdvisor } from "./hub-beam-advisor.js";
import { prepareResearchRuntime } from "./hub-study-runtime.js";
import { bindStudyComposer } from "./hub-study-composer.js";
import { bindHarnessContinuation, harnessBookmarks } from "./hub-harness-continuation.js";
import { bindStudyForms } from "./hub-study-forms.js";
import { studyRoute } from "./hub-study-routes.js";
import { missionLabels } from "./hub-research-copy.js";
import { modelProtocol, modelProvider, modelRequestUrl, modelRoutePreview, studyConnection } from "./hub-model-protocol.js";
import { studyFailureText } from "./shared/beam-study-diagnostics.js";
import { fieldMission, fieldStepTitle } from "./shared/field-mission.js";
import { standTitle, standButtons } from "./shared/stand-mission.js";
import { standForm } from "./hub-stand-form.js";
import { guidedCopy } from "./shared/beam-guided-copy.js";
import { trussCopy } from "./shared/truss-study-copy.js";
import { readTrussBrief } from "./hub-truss-form.js";
import { createTrussAdvisor } from "./hub-truss-advisor.js";
import { instrumentRack } from "./shared/truss-study.js";
import { leseLabels, leseIssue, preflightIssue, scriptCorrection } from "./hub-lese-form.js";
import { workbenchVisit } from "./hub-study-window.js";
import { bindPlannerChoice } from "./hub-lese-choice.js";
import { validModelPair } from "./hub-lese-planners.js";
import { studyMeterRow } from "./hub-study-usage.js";
import { harnessPanel, harnessStatus, reviewProjectId } from "./hub-harness-panel.js";
import { renderStudyMeter, renderStudyPreview } from "./hub-study-view.js";

// Resolve only a known mode, never a module name or entry point from the model.
export async function loadStudyRunner(mode) {
  switch (studyRoute(mode).procedure) {
    case "harness": return (await import("./hub-harness.js")).runHarness;
    case "stand": return (await import("./hub-lese-stand.js")).startLeseStand;
    case "field": return (await import("./hub-lese-field.js")).startLeseField;
    case "beam": return (await import("./hub-lese-beam.js")).startLeseBeam;
    case "rack": return (await import("./hub-lese-session.js")).startLeseStudy;
    case "truss": return (await import("./hub-truss-session.js")).startTrussSession;
    case "follow": return (await import("./hub-guided-beam.js")).startGuidedSession;
    case "batch": return (await import("./hub-research-session.js")).startResearchSession;
    default: throw Error("study:unknown_route");
  }
}

export function bindResearch({ e, state, vault, picker, showStudyHome, setAssistantPanelOpen, syncAssistantSettingsFromInputs,
  show, active, start, finish, stops, clearStudyStatus, validateAssistantBaseUrl, ensureAssistantHostTrust,
  assistantHostRequiresTrust, invokeTauri, runActionWithOptions, rememberHubAssistantAudit, hubDynamic }) {
  const byId = id => document.getElementById("mission-" + id);
  const room = byId("room"), stage = byId("stage"), brief = byId("brief");
  const goal = byId("goal"), limit = byId("rounds"), boot = byId("start-local");
  const forms = bindStudyForms(guidedBeam, selectMode, () => standInputs());
  const force = byId("force");
  const nominalLoads = beamMission.nominalForcesN.join(" / ") + " N";
  const bands = byId("bands");
  const compact = byId("compact");
  bands.addEventListener("change", context);
  compact.addEventListener("change", context);
  force.addEventListener("change", context);
  const settings = byId("connection");
  const inputs = [e.assistantModelPreset, e.assistantModelName, e.assistantBaseUrl, e.assistantApiKey];
  const { form } = picker;
  const anchor = e.assistantPrompt.closest("label");
  let session, receipt, saving = false;
  let mode = "batch";
  const route = () => studyRoute(mode);
  const following = () => route().family !== "batch";
  const free = () => mode==="harness";
  const authoredMode = () => free() && byId("author").checked;
  const truss = () => route().procedure === "truss";
  const authored = () => route().lese === "rack";
  const beamScript = () => route().lese === "beam";
  const fieldScript = () => route().lese === "field";
  const standScript = () => route().lese === "stand";
  let standEditor;
  const standInputs=()=>standEditor??=standForm(byId,()=>{
    composer.invalidate();
    context();
    if (room.open && !session && !receipt && !active()) feedback(copy().ready,"",false);
  });
  const bounded = () => fieldScript() || standScript();
  const scripted = () => !!route().lese;
  const planners = bindPlannerChoice(() => {
    context();
    if (room.open && !session && !receipt && !active()) feedback(copy().ready, "", false);
  }, () => !!active() || !!receipt);
  const fixed=byId("fixed");
  const fieldGoal=()=>fixed.checked ? "prescribed_potentials" : "free_potential";
  fixed.addEventListener("change",context);
  const modes = forms.routes.map(studyRoute);
  const lc = () => leseLabels(state.language);
  const editor = () => route().fields.includes("force");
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
    renderStudyMeter(byId("usage"), session?.modelReceipt ?? receipt?.modelReceipt, !!session);
  }
  let visit = 0;
  const copy = () => missionLabels(state.language);
  const destination = () => ({
    protocol: e.assistantModelPreset.value,
    model: e.assistantModelName.value.trim(),
    baseUrl: validateAssistantBaseUrl(e.assistantBaseUrl.value).normalized,
  });
  const connection = () => ({
    ...destination(),
    apiKey: e.assistantApiKey.value.trim(),
    ...vault.connection(),
  });
  const blank = () => !state.assistantApiKey && !inputs.slice(1).some(field => field.value);
  function fill({ protocol, baseUrl, model }) {
    if (!blank() || active() || receipt) return;
    e.assistantModelPreset.value = protocol;
    e.assistantBaseUrl.value = baseUrl;
    e.assistantModelName.value = model;
    resetFields();
    picker.restore();
    e.assistantBaseUrl.dispatchEvent(new Event("input"));
    e.assistantModelPreset.dispatchEvent(new Event("change"));
  }
  function controls(profile) {
    const draft = profile === undefined ? undefined : studyConnection(profile, validateAssistantBaseUrl);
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
        openManual();
      },
      read() {
        const visible = room.open;
        const phase = receipt?.phase ?? (session?.controller.signal.aborted ? "draining" :
          session?.waitingVisibility ? "waiting_visibility" : session?.paused ? "paused" : session?.phase) ??
          (!visible ? "idle" : settings.open ? "connection" : "review");
        return { visible, phase, round: receipt?.round ?? session?.round ?? 0,
          jobs: receipt?.jobs ?? session?.jobs ?? 0, feasible: phase === "done" ? receipt.feasible ?? null : null,
          handoff: receipt?.handoff ?? session?.handoff,
          failure: receipt?.failure };
      },
    };
  }
  function context() {
    const profile = destination();
    const {model, protocol, baseUrl} = profile;
    const provider = modelProvider(protocol, baseUrl);
    planners.render(scripted() && !free(), profile, provider?.models ?? [], lc());
    const origin = baseUrl && new URL(baseUrl).origin;
    let path = "";
    if (origin) {
      try { path = modelRoutePreview(protocol, baseUrl); }
      catch { /* The form shows a protocol mismatch instead of a guessed URL. */ }
    }
    renderStudyPreview({
      byId, route: route(), language: state.language, standInputs,
      destination: {model, protocol, origin, path, provider, partner: planners.value()},
      fieldGoal: fieldGoal(), live: !!session || !!receipt, needsConnection: needsConnection(),
    });
    continuation.preview(free());
  }
  function caption() {
    const t = copy();
    for (const key of ["title", "kicker", "intro", "goal-label", "key-note", "settings", "spec",
      "rounds-label", "start-label", "start", "new", "stop", "report", "design"]) byId(key).textContent = t[key];
    const g = guided();
    byId("batch").textContent = g.batch;
    byId("follow").textContent = g.follow;
    byId("truss").textContent = tc().open;
    byId("lese").textContent = lc().open;
    room.toggleAttribute("data-harness",free());
    byId("lese-kinds").hidden = !scripted() || free();
    byId("lese").setAttribute("aria-pressed",String(scripted()));
    for (const item of modes) {
      if (item.lese) byId(item.button).textContent = lc()[item.lese];
      byId(item.button).setAttribute("aria-pressed",String(item.mode === mode));
    }
    forms.show(mode);
    room.toggleAttribute("data-editor", following());
    byId("force-label").textContent = g.load;
    byId("design").title = t.design + " · " + nominalLoads;
    byId("bands-label").textContent = t.bands;
    byId("compact-label").textContent = t.compact;
    if (following()) byId("stop").textContent = g.take;
    if (editor()) {
      byId("title").textContent = g.follow;
      byId("intro").textContent = g.intro;
      byId("report").textContent = g.save + " V1 / V2";
    }
    if (needsConnection()) byId("new").textContent = receipt?.failure?.status < 300 ? t.review : t.edit;
    if (receipt?.reason === "runtime") byId("new").textContent = t.retry;
    byId("services").textContent = t.services;
    byId("project").textContent = byId("project").disabled ? t.openingProject : hubDynamic("handoffLaunch");
    byId("hide").textContent = !session ? t.hide : session.paused ? g.stayPaused : t.background;
    goal.placeholder = t.hint;
    context();
    composer.refresh(session || receipt ? t.return : t.open);
    continuation.refresh();
  }
  function feedback(message, tone = "", broadcast = true) {
    if (receipt && tone === receipt.phase) receipt.summary = message;
    byId("status").removeAttribute("data-save-error");
    byId("status").textContent = message;
    room.dataset.tone = tone;
    if (broadcast) show(message);
  }
  function needsConnection() {
    return receipt?.phase === "failed" && ["credentials", "proposal"].includes(receipt.reason) &&
      (!free() || (receipt.jobs === 0 && !receipt.history?.length));
  }
  function invalid(field, message) {
    settings.open = true;
    field = picker.visible(field);
    field.setAttribute("aria-invalid", "true");
    field.focus();
    feedback(message, "failed", false);
  }
  function resetFields() {
    for (const input of [...inputs, ...picker.fields]) input.removeAttribute("aria-invalid");
  }
  // Move the existing controls, not their values. There is only one secret field.
  function restore() {
    resetFields();
    if (byId("credentials").contains(form)) anchor.before(form);
  }
  function setup() {
    const busy = !!active();
    byId("credentials").append(form);
    vault.activate();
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
    byId("project").hidden = !free() || !reviewProjectId(receipt);
    if (byId("project").hidden) byId("project-note").textContent = "";
    byId("clock").hidden = !session;
    byId("stop").hidden = !session;
    byId("stop").disabled = !!session?.controller.signal.aborted;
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
  function openManual() {
    if (!room.open && !session && !receipt) composer.reset();
    open();
  }
  room.addEventListener("close", () => { if (!room.open) restore(); });
  const goals = {};
  function selectMode(id) {
    if (id === mode) return;
    goals[mode] = goal.value;
    mode = id;
    goal.value = goals[mode] ?? "";
    goal.removeAttribute("aria-invalid");
  }
  const composer=bindStudyComposer({
    language:()=>state.language, live:()=>!!session || !!receipt, busy:()=>!!active(),
    forms, open, showStudyHome, free:value=>selectMode(value?"harness":"batch"),
  });
  const continuation=bindHarnessContinuation({byId,composer,context,language:()=>state.language,
    index:harnessBookmarks(()=>localStorage),
    busy:()=>!!active() || !!session || !!receipt});
  // "Lese" is a group toggle. Its default child is the rack, not another task.
  for (const {button,mode:id} of [...modes,{button:"lese",mode:"lese"}]) byId(button).addEventListener("click", () => {
    if (session || receipt || !room.open || room.hasAttribute("data-request")) return;
    if (button==="lese" && scripted()) return;
    if (id === mode) return;
    selectMode(id);
    feedback(copy().ready,"",false);
    caption();
  });
  byId("hide").addEventListener("click", () => room.close());
  byId("project").addEventListener("click", async () => {
    const current = receipt, button = byId("project");
    const id = free() && reviewProjectId(current);
    if (!id || !room.open || session || active() || saving || state.isBusy || button.disabled) return;
    button.disabled = true;
    button.textContent = copy().openingProject;
    const notice = byId("project-note");
    notice.textContent = "";
    // Selection confirms neither a result nor delivery of the interrupted call.
    // Keep the original warning intact, including across repeated checks.
    try {
      let reply;
      try {
        reply = await runActionWithOptions("open-workbench", { existingProjectId: id });
      } catch { /* No verified selection. */ }
      if (receipt !== current || reply?.status === "cancelled") return;
      const selected = reply?.action === "open-workbench" && reply.status === "completed" && reply.selectedProjectId === id;
      notice.toggleAttribute("data-confirmed", selected);
      notice.textContent = selected ? hubDynamic("handoffSelected", { id }) + " " + copy().projectReview :
        reply?.reason === "handoff:project_not_found" ? copy().projectMissing(id) :
        reply?.reason === "handoff:catalog_unavailable" ? hubDynamic("handoffLibraryUnavailable", { id }) :
        copy().projectUnconfirmed(id);
    } finally {
      button.disabled = false;
      button.textContent = hubDynamic("handoffLaunch");
    }
  });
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
  byId("new").addEventListener("click", () => {
    if (session || saving || !receipt || !room.open) return;
    const edit = needsConnection();
    if (free()) {
      stage.replaceChildren();
      stage.hidden=true;
      if (!edit) {
        receipt=null;
        clearStudyStatus();
        composer.reset();
        layout();
        room.close();
        composer.focus();
        return;
      }
    }
    const hint = diagnosis(receipt?.failure);
    const editPartner = hint?.field === "model" && receipt.modelReceipt?.partner;
    if (!edit && receipt.reason!=="runtime") composer.reset();
    receipt = null;
    clearStudyStatus();
    open();
    if (edit) {
      settings.open = true;
      const fields = { key: e.assistantApiKey, protocol: e.assistantModelPreset,
        address: e.assistantBaseUrl, model: e.assistantModelName };
      if (editPartner) planners.selected().focus();
      else picker.visible(fields[hint?.field] ?? e.assistantModelName).focus();
      if (hint) feedback(hint.action, "", false);
    }
  });
  for (const field of [...inputs, limit, boot, byId("author")]) field.addEventListener("input", context);
  for (const field of [...inputs, ...picker.fields, goal]) field.addEventListener("input", () => {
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
    action: route().action, source: "hub", risk: "sensitive", status, note, sync: false,
  });
  function complete(outcome,standJobs) {
    const lastStage=session.phase;
    clearInterval(session.clock);
    // Drop any pending provider fetch if the Workbench disappeared first.
    session.controller.abort();
    if (free() && session.panel) session.panel.complete(outcome);
    else { stage.replaceChildren(); stage.hidden = true; }
    receipt = { ...outcome, round: session.round, modelReceipt: session.modelReceipt, handoff: session.handoff };
    session = null;
    finish();
    layout();
    const t = copy();
    const reason = ["runtime", "disconnected", "expired", "credentials", "proposal", "mismatch", "unconfirmed"].includes(outcome.reason)
      ? outcome.reason : "unconfirmed";
    const hint = diagnosis(outcome.failure);
    if (free()) {
      feedback(harnessStatus(state.language,outcome,{hint,stage:lastStage,attempts:receipt.modelReceipt?.count}),outcome.phase);
      audit(outcome.phase==="done" ? "completed" : outcome.phase, "checked="+outcome.jobs);
      return;
    }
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
    const progress = scripted() && outcome.phase !== "done" && outcome.jobs > 0 ?
      "FEM " + outcome.jobs + (standScript() ? "/" + standJobs : "") + " · " : "";
    const diagnosisText = hint && [hint.field === "model" && receipt.modelReceipt?.partner && lc().partner,
      hint.evidence, hint.title, hint.action].filter(Boolean).join(" · ");
    const message = (truss() || authored()) && trussStatus ? trussStatus : reason === "expired" ? guided().expired : diagnosisText || issue || editorStatus ||
      (outcome.phase === "done" ? t.done(outcome.jobs, outcome.feasible) :
        outcome.phase === "stopped" ? t.stopped : t[reason]);
    feedback(progress + message, outcome.phase);
    audit(outcome.phase === "done" ? "completed" : outcome.phase,
      hint ? [reason, outcome.failure.code, outcome.failure.status].filter(Boolean).join(":") :
        outcome.phase === "failed" ? reason : "checked=" + outcome.jobs);
  }
  byId("start").addEventListener("click", async () => {
    if (session || receipt || active() || !room.open || !composer.canStart()) return;
    const stand=standScript()?standInputs().render(state.language):null;
    if (stand?.error) {
      standInputs().focus(stand.field);
      return feedback(stand.error,"failed",false);
    }
    const t = copy(), config = connection(), note = free() ? composer.goal :
      stand?.goal ?? (fieldScript() ? fieldGoal() : editor() ? "" : goal.value.trim());
    const mirrored = authored() && reverse.checked, authoredLese = authoredMode();
    const handoff=free() ? continuation.choice() : undefined;
    if (handoff) {
      try { continuation.checkIndex(); }
      catch (error) {
        const issue=error.message==="harness:decision_budget" ? "decision_budget" :
          error.message==="harness:attempts_changed" ? "attempts_changed" : "checkpoint_index";
        if (issue==="decision_budget") byId("attempts").focus();
        return feedback(harnessStatus(state.language,{issue}),"failed",false);
      }
    }
    const bindScripts = scripted() && !free() && bind.checked;
    const partner = scripted() && !free() ? planners.value() : undefined;
    const study = authored() ? instrumentRack(mirrored) : truss() && readTrussBrief(byId);
    if (truss() && (!study || !note)) {
      if (!note) goal.focus();
      return feedback(study ? tc().invalid : byId("scope").textContent,"failed",false);
    }
    let plan;
    try { plan = studyPlan(mode, {brief:study, goal:note, rounds:Number(limit.value), boot:boot.checked}); }
    catch { return feedback(t.invalid, "failed", false); }
    const { calls:rounds, allowStart } = plan, language = state.language;
    const forceN = editor() ? Number(force.value) : undefined, stratified = !following() && bands.checked;
    const compactReview = !following() && rounds > 1 && compact.checked;
    if (editor() && !isGuidedLoad(forceN)) return feedback(t.invalid, "failed", false);
    if (state.isBusy) return feedback(t.busy, "", false);
    resetFields();
    if (!config.model || config.model.includes("://")) return invalid(e.assistantModelName, t.missingModel);
    if (!config.baseUrl) return invalid(e.assistantBaseUrl, t.missingServer);
    if (partner !== undefined && !validModelPair(config.model,partner)) {
      settings.open = true;
      planners.selected().setAttribute("aria-invalid", "true");
      planners.selected().focus();
      return feedback(lc().invalidPartner,"failed",false);
    }
    try { modelRequestUrl(config.protocol, config.baseUrl); }
    catch { return invalid(e.assistantBaseUrl, t.wrongProtocol); }
    const origin = new URL(config.baseUrl).origin;
    if (vault.blocked()) return invalid(e.assistantApiKey, vault.blocked());
    const hasKey = !!(config.apiKey || config.savedRevision);
    if (modelProvider(config.protocol, config.baseUrl)?.base.startsWith("https:") && !hasKey)
      return invalid(e.assistantApiKey, t.missingKey);
    if ((typeof note==="string" && note.length > 1000) || !modelProtocol(config.protocol)) return feedback(t.invalid, "failed", false);
    const request = visit, scenario = mode;
    const unchanged = () => {
      const now = connection();
      return composer.canStart() && scenario === mode && authoredLese === authoredMode() &&
        Object.keys(config).every(key => config[key] === now[key]) &&
        (!free() || JSON.stringify(continuation.choice())===JSON.stringify(handoff)) &&
        (free() ? composer.goal===note : stand ? stand.unchanged() : fieldScript() ? fieldGoal()===note : editor() ? Number(force.value) === forceN : goal.value.trim() === note) &&
        (free() || (scripted() ? (!authored() || reverse.checked === mirrored) && bind.checked === bindScripts &&
          planners.value() === partner : boot.checked === allowStart)) &&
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
      audit("approved", (handoff?.finish ? "calls≤1; final-only; prior="+handoff.finish.priorAttempts+
        "; total≤"+handoff.finish.ceiling : "calls≤"+rounds) + "; local-start=" + allowStart +
        (partner ? "; models=2" : "") +
        (plan.route.family === "batch" ? "" : (handoff?.resume?"; resume-project":"; new-project") +
          (bounded() ? "; "+(stand?"minimum_volume; loads="+stand.brief.loadsN.length:note) : "") +
          "; solves≤"+(handoff?.finish?0:plan.jobs) + (editor() ? "; load="+forceN+"N" : "") + (bindScripts ? "; bind-scripts" : "")));
      // Inspect actual solver capability rather than trusting process counts.
      boundary="preflight";
      const pool = plan.route.pool ? await invokeTauri("check_study_pool",{kind:plan.route.pool}) : null;
      boundary="approval";
      const ready = plan.route.pool ? !!pool?.members?.length : await prepareResearchRuntime({ signal, allowStart,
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
      const frame = workbenchVisit(invokeTauri);
      const focus = document.createElement("button");
      focus.type = "button";
      focus.textContent = "Workbench ↗";
      focus.onclick = () => void frame.focus().catch(() => {});
      stage.replaceChildren(focus);
      stage.hidden = false;
      layout();
      task.phase = "loading";
      feedback(t.loading);
      const usage = [];
      function planning(round, model) {
        Object.assign(task,{phase:"planning",round,explained:true,dispatched:false});
        if (!partner) return "";
        const lastPlanner = model === partner ? "partner" : "primary";
        const previous = task.handoff;
        const changed = previous && previous.lastPlanner !== lastPlanner;
        task.handoff = {lastPlanner, remainingCalls:rounds-round,
          transfers:(previous?.transfers ?? 0) + (changed ? 1 : 0)};
        return changed ? " · "+lc().handedTo+" "+model+" · FEM ✓ "+(task.jobs ?? 0) : " · "+model;
      }
      function record(entry) {
        usage.push(entry);
        if (task !== session || signal.aborted) return;
        task.modelReceipt = studyMeterRow(usage, {protocol: config.protocol, partner, compactReview});
        meter();
      }
      const run = await loadStudyRunner(plan.route.mode);
      if (!current()) return;
      if (!beamApprovalActive(approvedAt)) {
        outcome = { phase: "failed", reason:"expired", jobs:0 };
        return;
      }
      if (free()) {
        task.expires=approvedAt+beamMission.lifetimeMs;
        task.panel=harnessPanel({stage,language,task,feedback,goal:note,jobLabel:copy().projectJob});
        await task.panel.load();
        if (!current()) return;
        outcome=await run({pool,frame,language,signal,approvedAt,current,invoke:frame.invokeStudy,goal:note,
          precharge:handoff?.resume ? round=>continuation.precharge(handoff.resume,round) : undefined,
          connection:config,authoredLese,handoff,record,notify:task.panel.notify});
        try { continuation.settle(outcome,handoff?.resume); }
        catch { outcome.issue="checkpoint_index"; }
        if (usage.length) outcome.requestId=usage.at(-1).requestId;
        if (outcome.phase==="done") {
          try {
            const {harnessDocument}=await import("./hub-harness-report.js");
            outcome.documents={report:harnessDocument(outcome,usage,language,pool.members.map(m=>m.id),note)};
          } catch { outcome.exportUnavailable=true; }
        }
        return;
      }
      if (plan.route.family === "truss") {
        let stepLabel = t.loading;
        const announce = () => feedback(task.waitingVisibility ? guided().hidden :
          (task.paused ? guided().paused + " · " : "") + stepLabel,task.paused ? "paused" : "");
        boundary="unknown";
        outcome = await run({
          frame, language, brief:study, signal, current, usage, approvedAt, bindScripts,
          model:config.model, protocol:config.protocol,
          connection:config,partner,goal:note,invoke:frame.invokeStudy,record,pool,
          status(name) { stepLabel=lc()[name]; announce(); },
          onAttempt(round,name,repair,issue,model) {
            const routeLabel=planning(round,model);
            stepLabel=(repair ? lc().repair+" · " : "")+lc()[name]+" · Lese "+round+"/"+rounds+routeLabel;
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
      if (plan.route.family === "steps") {
        let stepLabel = t.loading, inFlight = false;
        const announce = () => {
          const pause = inFlight ? guided().pausing : guided().paused;
          const message = task.waitingVisibility ? guided().hidden : task.paused ? pause + " · " + stepLabel : stepLabel;
          feedback(message, task.paused ? "paused" : "");
        };
        const label = name=>bounded() ? actionTitle(name) : (guided()[name] || lc()[name]);
        boundary="unknown";
        outcome = await run({
          frame, language, forceN, signal, current, usage, approvedAt, goal:note,
          bindScripts, pool, invoke:frame.invokeStudy, connection:config, partner, record,
          status(name) { stepLabel=lc()[name]; announce(); },
          onAttempt(round,name,repair,issue,model) {
            const routeLabel=planning(round,model);
            inFlight=false;
            stepLabel=(repair ? scriptCorrection(state.language,issue)+" · " : "")+label(name)+" · Lese "+round+"/"+rounds+
              routeLabel;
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
            stepLabel = label(name) + (confirmed ? " ✓" : "…") + " · FEM " + jobs + "/" + plan.jobs;
            announce();
          },
        });
        return;
      }
      if (plan.route.family !== "batch") throw Error("study:unknown_family");
      outcome = await run({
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
        reason: stage.hidden ? "runtime" : "disconnected" },plan.jobs);
    }
  });
  return { stop, open:composer.focus, controls };
}
