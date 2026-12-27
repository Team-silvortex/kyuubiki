import { bindModelCredentials } from "./hub-model-credentials.js";
import { bindModelPicker } from "./hub-model-picker.js";
import { bindResearch } from "./hub-research.js";

// Hub owns the queue. Other apps receive typed navigation requests, never provider credentials.
export function bindModelControl({ elements: e, state, research, hubDynamic: t, setAssistantPanelOpen, setAssistantMode,
  syncAssistantSettingsFromInputs, setAssistantOutput, renderHubAssistantPlan, requestHubAssistantPlan,
  executeHubAssistantPlan, formatHubOperatorError }) {
  const strip = document.getElementById("model-run-strip");
  const status = document.getElementById("model-run-status");
  const dismiss = document.getElementById("model-run-dismiss");
  const stops = [...document.querySelectorAll("[data-model-stop]")];
  let run = null;
  function refreshApproval() {
    const ready = !run && !!state.assistantPlan?.suggested_actions.length;
    e.assistantApprovePlan.disabled = !ready;
    e.assistantExecutePlan.disabled = !ready || !e.assistantApprovePlan.checked;
    for (const button of e.assistantPlanActions.querySelectorAll("[data-model-index]"))
      button.disabled = e.assistantExecutePlan.disabled;
  }
  e.assistantApprovePlan.addEventListener("change", refreshApproval);
  refreshApproval();
  const fields = [e.assistantBaseUrl, e.assistantModelPreset, e.assistantModelName, e.assistantApiKey, e.assistantPrompt];
  function invalidate() {
    e.assistantApprovePlan.checked = false;
    if (state.assistantPlan) { state.assistantPlan = null; renderHubAssistantPlan(); }
    refreshApproval();
    if (!run) strip.hidden = true;
  }
  for (const field of fields) field.addEventListener("input", invalidate);
  const show = message => { status.textContent = message; setAssistantOutput(message); };
  const vault = bindModelCredentials({ e, state, invokeTauri: research.invokeTauri,
    active: () => !!run, invalidate, syncAssistantSettingsFromInputs });
  const picker = bindModelPicker({ e, state, profiles: vault.profiles, active: () => !!run });
  function lock(active) {
    vault.render();
    picker.lock();
    for (const el of [...fields, e.assistantRequestPlan]) el.disabled = active;
    refreshApproval();
    e.assistantPlanActions.inert = active;
    strip.hidden = false;
    dismiss.hidden = active;
    dismiss.setAttribute("aria-label", e.assistantClose.textContent || "Close");
    for (const stop of stops) { stop.hidden = !active; stop.disabled = false; }
  }
  const begin = (mission = false) => {
    run = { controller: new AbortController(), dispatched: false, mission };
    strip.dataset.owner = mission ? "study" : "plan";
    lock(true);
    return run;
  };
  const finish = () => { run = null; lock(false); };
  const study = bindResearch({ ...research, e, state, vault, picker, setAssistantPanelOpen, syncAssistantSettingsFromInputs,
    show, active: () => run, start: () => { invalidate(); return begin(true); }, finish, stops,
    clearStudyStatus: () => { if (!run && strip.dataset.owner === "study") strip.hidden = true; } });
  dismiss.onclick = () => { strip.hidden = true; };
  for (const stop of stops) stop.addEventListener("click", () => {
    if (!run || run.controller.signal.aborted) return;
    if (run.mission) return study.stop();
    run.controller.abort();
    for (const button of stops) button.disabled = true;
    const message = t(run.dispatched ? "modelBoundary" : "modelStopped");
    show(message);
    if (run.dispatched) window.alert(message);
  });
  function openModelControl() {
    setAssistantPanelOpen(true); setAssistantMode("llm");
    vault.activate();
    (run ? stops.at(-1) : !e.assistantBaseUrl.value ? picker.visible(e.assistantBaseUrl)
      : !e.assistantModelName.value ? picker.visible(e.assistantModelName) : e.assistantPrompt).focus();
  }
  document.getElementById("model-control-open").addEventListener("click", openModelControl);
  e.assistantRequestPlan.addEventListener("click", async () => {
    if (run) return;
    if (vault.blocked()) return show(vault.blocked());
    invalidate();
    const { controller } = begin();
    const timer = setTimeout(() => controller.abort("timeout"), 60_000);
    try {
      show(t("modelPlanning")); syncAssistantSettingsFromInputs();
      const plan = await requestHubAssistantPlan(controller.signal, vault.connection());
      if (controller.signal.aborted) return;
      state.assistantPlan = plan; renderHubAssistantPlan();
      show(plan.summary || t("modelPlanTitle"));
      e.assistantPlanActions.scrollIntoView({ block: "nearest" });
    } catch (error) {
      if (!controller.signal.aborted || controller.signal.reason === "timeout")
        show(formatHubOperatorError(controller.signal.aborted ? Error("Model request timed out") : error, { actionLabel: t("modelPlanning") }));
    } finally { clearTimeout(timer); finish(); }
  });
  e.assistantExecutePlan.addEventListener("click", () => void execute());
  e.assistantPlanActions.addEventListener("click", event => {
    const button = event.target.closest("[data-model-index]");
    if (button && !button.disabled) void execute(Number(button.dataset.modelIndex));
  });
  async function execute(singleIndex) {
    if (run) return;
    if (!state.assistantPlan?.suggested_actions.length || !e.assistantApprovePlan.checked) {
      setAssistantOutput(t(state.assistantPlan?.suggested_actions.length ? "assistantReviewFirst" : "assistantNoPlanToExecute"));
      return;
    }
    const count = singleIndex === undefined ? state.assistantPlan.suggested_actions.length : 1;
    const active = begin();
    setAssistantPanelOpen(false);
    stops[0].focus();
    try {
      const result = await executeHubAssistantPlan({
        singleIndex,
        signal: active.controller.signal,
        invokeTauri: research.invokeTauri,
        onDispatch() { active.dispatched = true; },
        async beforeStep(action, index, count) {
          active.dispatched = false;
          show(`${index}/${count} · ${action}`);
          await new Promise(resolve => setTimeout(resolve, 450));
        },
      });
      show(active.controller.signal.aborted || result === "cancelled" ? t("modelStopped") :
        t("assistantExecuteCount", { count }));
    } catch (error) {
      show(error?.message === "lese:unconfirmed" ? t("modelUnconfirmed") :
        error?.message === "lese:not-started" ? t("modelNotStarted") :
        formatHubOperatorError(error, { actionLabel: t("modelControl") }));
    } finally {
      e.assistantApprovePlan.checked = false; finish();
    }
  }
  return { openModelControl, study, resumeModelConnection: vault.activate };
}
