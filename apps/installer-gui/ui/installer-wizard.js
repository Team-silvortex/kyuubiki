import { installerOverviewCopy } from "./installer-overview-copy.js";
import { installerWizardCopy } from "./installer-wizard-copy.js";

const steps = ["profile", "environment", "workspace", "services"];
const primaryStage = {
  "write-env": "draft",
  "validate-env": "saved",
  bootstrap: "validated",
  "wizard-start-active": "prepared",
};
const profiles = {
  local: ["sqliteWorkstation", "localHelp", "localServiceHelp"],
  cloud: ["postgresDeployment", "cloudHelp", "cloudServiceHelp"],
  distributed: ["distributedOrchestrator", "distributedHelp", "distributedServiceHelp"],
};

// Only native receipts advance the workflow. Viewing a step is never proof of completion.
export function createSetupProgress() {
  let stage = "loading";
  let revision = 0;
  let pending;
  return {
    get stage() { return stage; },
    get busy() { return Boolean(pending); },
    get validated() { return ["validated", "prepared", "started"].includes(stage); },
    get prepared() { return stage === "prepared" || stage === "started"; },
    edit() {
      revision++;
      stage = "draft";
    },
    read(form, hydrate, initial = false) {
      if (initial ? stage !== "loading" : revision !== pending?.revision) return false;
      stage = form ? "saved" : "draft";
      if (form) hydrate(form);
      return true;
    },
    action(action, status) {
      if (status === "running") {
        pending = { action, revision };
        if (["write-env", "init-env", "reload-env"].includes(action)) stage = "draft";
        if (action === "validate-env" && this.validated) stage = "saved";
        if (action === "bootstrap" && this.prepared) stage = "validated";
        return;
      }
      if (pending?.action !== action || !["failed", "completed"].includes(status)) return;
      const current = pending.revision === revision;
      pending = null;
      if (!current || status === "failed") return;
      if (/^use-(local|cloud|distributed)-mode$/.test(action)) this.edit();
      if (action === "validate-env" && stage === "saved") stage = "validated";
      if (action === "bootstrap" && stage === "validated") stage = "prepared";
      if (action === "wizard-start-active" && stage === "prepared") stage = "started";
      if (action.startsWith("service-") && action !== "service-status" && stage === "started") stage = "prepared";
    },
  };
}

export function mountInstallerWizard({ navigation, currentMode, hydrateEnv }) {
  const get = id => document.getElementById(id);
  const panel = document.querySelector('[data-panel="wizard"]');
  const form = document.querySelector('[data-panel="setup"] .form-shell');
  const actions = [...panel.querySelectorAll("[data-action]")];
  const tabs = [...panel.querySelectorAll("[data-wizard-to]")];
  const back = get("wizard-back");
  const next = get("wizard-next");
  const resume = get("wizard-return");
  const progress = createSetupProgress();
  const receipts = new Map();
  let step = "profile";
  let beforeRelease = step;
  let serviceSummary;
  let labels, shared, shell;

  function renderServices(summary) {
    serviceSummary = summary;
    const fallback = summary === undefined ? shared.loading : shared.unavailable;
    for (const key of ["frontend", "orchestrator"]) {
      const status = summary?.[key + "_status"];
      const node = get("wizard-" + key);
      node.textContent = status === "running" ? shared.running : status || fallback;
      node.dataset.status = status || "unknown";
    }
    const active = summary?.active_agent_count;
    const count = summary?.agent_count;
    get("wizard-agents").textContent = Number.isInteger(active) && Number.isInteger(count)
      ? `${shared.running} · ${active} / ${count}` : fallback;
  }

  function render() {
    const { stage, busy, validated, prepared } = progress;
    const index = steps.indexOf(step);
    const mode = currentMode();
    const [name, help, service] = profiles[mode] ?? profiles.local;
    const copy = shell.setup;
    const badge = validated ? labels.validated : stage === "loading" ? shared.loading : labels[stage];
    panel.dataset.wizardStep = step;
    panel.dataset.wizardStage = stage;
    const done = { profile: stage !== "loading", environment: validated, workspace: prepared, services: stage === "started" };
    for (const tab of tabs) {
      const key = tab.dataset.wizardTo;
      if (key === step) tab.setAttribute("aria-current", "step");
      else tab.removeAttribute("aria-current");
      tab.classList.toggle("is-done", Boolean(done[key]) && key !== step);
      get("wizard-" + key).hidden = key !== step;
    }
    for (const button of actions) {
      const action = button.dataset.action;
      const profile = action.match(/^use-(.+)-mode$/)?.[1];
      if (profile) button.setAttribute("aria-pressed", String(profile === mode));
      if (Object.hasOwn(primaryStage, action)) {
        const primary = primaryStage[action] === stage;
        button.classList.toggle("primary", primary);
        button.classList.toggle("desktop-shell-button-primary", primary);
      }
      button.disabled = busy || (stage === "loading" && step !== "release")
        || (action === "validate-env" && stage === "draft")
        || (action === "bootstrap" && !validated)
        || (action === "wizard-start-active" && stage !== "prepared");
    }
    get("wizard-profile-name").textContent = copy[name];
    get("wizard-profile-help").textContent = copy[help];
    get("wizard-service-help").dataset.installerSetupCopy = service;
    get("wizard-service-help").textContent = copy[service];
    get("wizard-workspace-path").textContent = get("workspace-label").textContent;
    for (const [target, id] of [["mode", "deployment-mode"], ["discovery", "agent-discovery"], ["storage", "storage-mode"]]) {
      get("wizard-" + target).textContent = get(id).selectedOptions[0]?.textContent || "--";
    }
    const state = get("wizard-state");
    state.textContent = step === "release"
      ? [get("release-platform").value, get("release-target").value || get("release-target").placeholder].join(" · ")
      : `${get("wizard-mode").textContent} · .env.local · ${badge}`;
    const feedback = get("wizard-receipt");
    const receipt = receipts.get(step);
    feedback.dataset.status = receipt?.status ?? "";
    feedback.textContent = receipt ? `${receipt.button.textContent} · ${shared[receipt.status]}` : "";
    const missing = index >= 2 && !validated ? "environment" : index === 3 && !prepared ? "workspace" : null;
    back.hidden = index === 0;
    back.textContent = labels.back;
    next.disabled = !missing && index >= 0 && index < 3 && !done[step];
    next.classList.toggle("primary", !next.disabled && (index !== 3 || stage === "started" || Boolean(missing)));
    next.textContent = index === -1 ? shell.tabs[6] : index === 3 ? shared.overview : labels.next;
    if (missing) next.textContent = `${steps.indexOf(missing) + 1} · ${get("wizard-" + missing).querySelector("h3").textContent}`;
    next.dataset.destination = missing ?? steps[index + 1] ?? "overview";
  }

  function showStep(key) {
    if (key === "release" && step !== key) beforeRelease = step;
    step = key;
    render();
    panel.scrollTop = 0;
    const heading = get("wizard-" + step).querySelector("h3");
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    // On a compact shell the outer page, not just the panel, can still be scrolled to Setup.
    heading.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  function openPage(page) {
    navigation.navigate(page);
    if (page === "setup") {
      resume.hidden = false;
      resume.focus();
      form.scrollIntoView({ block: "start" });
    } else {
      document.querySelector(`.sidebar-tab[data-tab="${page}"]`).focus();
    }
  }

  tabs.forEach(tab => tab.addEventListener("click", () => showStep(tab.dataset.wizardTo)));
  back.addEventListener("click", () => showStep(step === "release" ? beforeRelease : steps[steps.indexOf(step) - 1]));
  next.addEventListener("click", () => {
    if (step === "release") openPage("release");
    else if (next.dataset.destination === "overview") openPage("overview");
    else showStep(next.dataset.destination);
  });
  panel.querySelectorAll("[data-wizard-page]").forEach(button =>
    button.addEventListener("click", () => openPage(button.dataset.wizardPage)));
  resume.addEventListener("click", () => {
    resume.hidden = true;
    navigation.navigate("wizard");
    showStep("environment");
  });

  function invalidate() {
    progress.edit();
    receipts.clear();
    render();
  }
  form.addEventListener("input", invalidate);
  form.addEventListener("change", invalidate);
  get("release-target").addEventListener("input", render);
  get("release-platform").addEventListener("change", render);
  document.addEventListener("kyuubiki:installer-action", ({ detail: { action, status } }) => {
    if (!["running", "completed", "failed"].includes(status)) return;
    const button = actions.find(item => item.dataset.action === action);
    progress.action(action, status);
    if (status === "running") {
      if (action.startsWith("use-") || ["reload-env", "init-env", "write-env"].includes(action)) receipts.clear();
      if (action === "validate-env") receipts.delete("workspace");
      if (["validate-env", "bootstrap", "service-stop"].includes(action)) receipts.delete("services");
    }
    if (button && !action.startsWith("use-")) {
      const owner = button.closest(".wizard-step").id.slice("wizard-".length);
      if (status === "running" || receipts.get(owner)?.button === button) receipts.set(owner, { button, status });
    }
    render();
  });

  return {
    renderServices,
    refreshSummary: render,
    localize(language, languagePack) {
      shell = languagePack;
      labels = installerWizardCopy(language);
      shared = installerOverviewCopy(language);
      panel.querySelector('[data-wizard-to="release"]').textContent = `${shell.tabs[6]} · ${labels.optional}`;
      resume.textContent = shell.tabs[0];
      for (const [key, i] of [["setup", 1], ["services", 4], ["output", 7]]) {
        panel.querySelector(`[data-wizard-page="${key}"]`).textContent = shell.tabs[i];
      }
      renderServices(serviceSummary);
      render();
    },
    hydrateEnv(form, initial = false) {
      const accepted = progress.read(form, hydrateEnv, initial);
      render();
      return accepted;
    },
  };
}
