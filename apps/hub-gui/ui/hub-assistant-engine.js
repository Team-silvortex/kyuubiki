import { explicitApproval } from "./hub-confirmation.js";
import { requestModelContent } from "./hub-model-protocol.js";

export function assistantTrustHostOrigin(baseUrl) {
  try {
    return new URL(baseUrl).origin.toLowerCase();
  } catch {
    return "";
  }
}

export function assistantHostRequiresTrust(baseUrl) {
  try {
    const parsed = new URL(baseUrl);
    const hostname = parsed.hostname.toLowerCase();
    const isLoopback =
      hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname === "[::1]";
    return !isLoopback;
  } catch {
    return false;
  }
}

export async function ensureAssistantHostTrust(baseUrl, apiKey, options) {
  if (!assistantHostRequiresTrust(baseUrl)) {
    return true;
  }

  const origin = assistantTrustHostOrigin(baseUrl);
  if (!origin) {
    return false;
  }
  if (options.trustedHosts.has(origin)) {
    return true;
  }

  const approved = await explicitApproval(options.confirm,
    `This assistant request will send${apiKey ? " your API key and" : ""} the prompt directly to ${origin}.\n\nOnly continue if you trust this host.`,
  );
  if (!approved || options.signal?.aborted) {
    return false;
  }

  options.trustedHosts.add(origin);
  options.persistTrustedHosts(options.trustedHosts);
  return true;
}

export async function ensureRemoteHostTrust(baseUrl, label, options) {
  if (!assistantHostRequiresTrust(baseUrl)) {
    return true;
  }

  const origin = assistantTrustHostOrigin(baseUrl);
  if (!origin) {
    return false;
  }
  if (options.trustedHosts.has(origin)) {
    return true;
  }

  const approved = await explicitApproval(options.confirm,
    options.trustNotice
      ? `${label}\n${origin}\n\n${options.trustNotice}`
      : `${label} will contact ${origin} directly.\n\nOnly continue if you trust this remote host.`,
  );
  if (!approved || options.signal?.aborted) {
    return false;
  }

  options.trustedHosts.add(origin);
  options.persistTrustedHosts(options.trustedHosts);
  return true;
}

export async function requestHubAssistantPlan(options) {
  const baseUrl = options.assistantBaseUrl?.value?.trim() || "";
  const model = options.assistantModelName?.value?.trim() || "";
  const prompt = options.assistantPrompt?.value?.trim() || "";
  const apiKey = options.assistantApiKey?.value?.trim() || "";
  const baseUrlValidation = options.validateAssistantBaseUrl(baseUrl);

  if (!baseUrlValidation.ok || !model) {
    throw new Error(baseUrlValidation.reason || "Fill in the assistant base URL and model before requesting a plan.");
  }
  if (!prompt) throw new Error("Describe a task before requesting a plan.");

  if (!await ensureAssistantHostTrust(baseUrlValidation.normalized, apiKey || options.savedRevision, {
    trustedHosts: options.assistantTrustedHosts,
    persistTrustedHosts: options.persistAssistantTrustedHosts,
    confirm: options.confirm, signal: options.signal,
  })) {
    throw new Error("assistant request cancelled before contacting the configured host");
  }

  if (options.signal?.aborted || baseUrl !== (options.assistantBaseUrl?.value?.trim() || "") ||
      model !== (options.assistantModelName?.value?.trim() || "") ||
      prompt !== (options.assistantPrompt?.value?.trim() || "") ||
      apiKey !== (options.assistantApiKey?.value?.trim() || "") ||
      (options.getProtocol && options.getProtocol() !== options.protocol)) {
    throw new Error("assistant request cancelled after connection or task changed");
  }
  const snapshot = options.currentAssistantSnapshot();
  const content = await requestModelContent({
      baseUrl: baseUrlValidation.normalized, protocol: options.protocol, model, apiKey,
      savedRevision: options.savedRevision, completeSaved: options.completeSaved, signal: options.signal,
      messages: [
        {
          role: "system",
          content:
            "Return JSON with summary, rationale, and suggested_actions (at most 16 objects with action, payload, reason). Use only the supplied Kyuubiki actions. Prefer installer/showServices and workbench/selectProject over launch-only actions. Never guess a project ID or path. If the target is unclear ask in summary and return no actions.",
        },
        {
          role: "user",
          content: JSON.stringify(
            {
              prompt,
              snapshot: { activeSection: snapshot.activeSection, runtimeReady: snapshot.runtimeReady },
              action_catalog: options.assistantActions,
            },
            null,
            2,
          ),
        },
      ],
  });
  let parsed;
  try { parsed = JSON.parse(options.extractAssistantJsonBlock(content)); }
  catch { throw new Error("Invalid model plan; no actions were run."); }
  const allowed = new Set(options.assistantActions.map(item => item.id));
  const validText = value => value === undefined || (typeof value === "string" && value.length <= 8000);
  if (!Array.isArray(parsed?.suggested_actions) || parsed.suggested_actions.length > 16 ||
    !validText(parsed.summary) || !validText(parsed.rationale) ||
    parsed.suggested_actions.some(entry => !allowed.has(entry?.action) || !validText(entry.reason) ||
      !validActionPayload(entry.action, entry.payload === undefined ? {} : entry.payload)))
    throw new Error("Invalid model plan; no actions were run.");
  return {
    summary: String(parsed?.summary || ""),
    rationale: String(parsed?.rationale || ""),
    suggested_actions: Array.isArray(parsed?.suggested_actions)
      ? parsed.suggested_actions.map((entry) => ({
          action: String(entry?.action || ""),
          payload: entry && typeof entry.payload === "object" && entry.payload ? entry.payload : {},
          reason: String(entry?.reason || ""),
        }))
      : [],
  };
}

function validActionPayload(action, payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  if (action === "installer/showServices") return !Object.keys(payload).length;
  if (action === "workbench/selectProject") return Object.keys(payload).length === 1 &&
    typeof payload.projectId === "string" && payload.projectId.length > 0 && payload.projectId.length <= 256 &&
    payload.projectId.trim() === payload.projectId && !/[\u0000-\u001f\u007f]/u.test(payload.projectId);
  if (action === "hub/focusSection") return Object.keys(payload).length === 1 &&
    ["projects", "runtimes", "tools", "observe", "deploy"].includes(payload.section);
  if (action === "hub/setBundleContext" || HUB_ASSISTANT_DESKTOP_ROUTES[action]?.[2]) {
    const keys = action === "hub/projectDiff" ? ["leftPath", "rightPath", "path", "comparePath"]
      : action === "hub/setBundleContext" ? ["path", "comparePath", "out"]
      : ["hub/projectPack", "hub/projectUnpack", "hub/projectNormalize"].includes(action) ? ["path", "out"] : ["path"];
    return !(("path" in payload && "leftPath" in payload) || ("comparePath" in payload && "rightPath" in payload)) &&
      Object.entries(payload).every(([key, value]) => keys.includes(key) &&
        typeof value === "string" && value.length <= 4096 && !/[\u0000-\u001f\u007f]/u.test(value));
  }
  return Object.keys(payload).length === 0;
}

export function renderHubAssistantPlan(options) {
  if (!options.assistantPlanActions) {
    return;
  }

  const plan = options.assistantPlan;
  options.assistantPlanActions.innerHTML = "";
  if (!plan) {
    options.renderEmptyHistoryState(options.assistantPlanActions, options.hubDynamic("assistantNoPlan"));
    return;
  }

  const summaryCard = document.createElement("article");
  summaryCard.className = "hub-list__card";
  options.appendAssistantCardHeader(
    summaryCard,
    plan.summary || options.hubDynamic("modelPlanTitle"),
    `${plan.suggested_actions.length} actions`,
  );
  options.appendTextElement(
    summaryCard,
    "p",
    plan.rationale || options.hubDynamic("noRationale"),
    "desktop-shell-note",
  );
  options.assistantPlanActions.appendChild(summaryCard);

  if (!plan.suggested_actions.length) {
    options.renderEmptyHistoryState(options.assistantPlanActions, options.hubDynamic("assistantNoExecutable"));
    return;
  }

  plan.suggested_actions.forEach((entry, index) => {
    const article = document.createElement("article");
    article.className = "hub-list__card";
    const risk = options.assistantRiskLevel(entry.action);
    options.appendAssistantCardHeader(
      article,
      entry.action,
      risk,
      options.assistantRiskStateClass(risk),
    );
    options.appendTextElement(article, "p", entry.reason || options.hubDynamic("noRationale"), "desktop-shell-note");
    options.appendTextElement(article, "code", JSON.stringify(entry.payload || {}, null, 2));
    const row = document.createElement("div");
    row.className = "desktop-shell-action-row";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "desktop-shell-button-ghost";
    button.textContent = options.hubDynamic("actionRun");
    button.dataset.modelIndex = String(index);
    button.disabled = true;
    row.appendChild(button);
    article.appendChild(row);
    options.assistantPlanActions.appendChild(article);
  });
}

export async function confirmHubAssistantAction(action, source = "assistant", options) {
  const risk = options.assistantRiskLevel(action);
  if (risk === "low") {
    return true;
  }

  const note = source === "plan" ? "model plan action" : "assistant action";
  options.rememberHubAssistantAudit({ action, risk, status: "prompted", source, note });
  const message =
    risk === "high"
      ? `High-risk ${note}: ${action}\n\nThis may launch builds or rewrite bundle outputs.\n\nContinue?`
      : `Sensitive ${note}: ${action}\n\nPlease confirm before the Hub continues.\n\nContinue?`;
  const approved = await explicitApproval(options.confirm, options.targetLabel ? message + "\n\n" + options.targetLabel : message);
  options.rememberHubAssistantAudit({
    action,
    risk,
    status: approved ? "confirmed" : "cancelled",
    source,
    note,
  });
  return approved;
}

export function applyAssistantBundlePayload(payload, options) {
  if (typeof (payload?.path ?? payload?.leftPath) === "string") {
    options.projectBundlePath.value = payload.path ?? payload.leftPath;
  }
  if (typeof payload?.comparePath === "string" || typeof payload?.rightPath === "string") {
    options.projectBundleComparePath.value = String(payload.comparePath ?? payload.rightPath ?? "");
  }
  if (typeof payload?.out === "string") {
    options.projectBundleOutPath.value = payload.out;
  }
}

const HUB_ASSISTANT_DESKTOP_ROUTES = Object.freeze({
  "hub/openWorkbench": ["open-workbench", "opened Workbench shell"],
  "hub/openInstaller": ["open-installer", "opened Installer shell"],
  "hub/openDocsIndex": ["open-docs-index", "opened docs index"],
  "hub/openCurrentLineDoc": ["open-current-line-doc", "opened current-line document"],
  "hub/openOperationsDoc": ["open-operations-doc", "opened operations guide"],
  "hub/openTroubleshootingDoc": ["open-troubleshooting-doc", "opened troubleshooting guide"],
  "hub/startLocal": ["start-local", "started local stack"],
  "hub/validateEnv": ["validate-env", "validated environment"],
  "hub/desktopStage": ["open-installer", "opened Installer for desktop staging work"],
  "hub/desktopBuildHost": ["open-installer", "opened Installer for host-bundle build work"],
  "hub/desktopVerify": ["open-installer", "opened Installer for desktop verification work"],
  "hub/projectCreate": ["project-create", "created project bundle and activated its path", true],
  "hub/projectInspect": ["project-inspect", "inspected project bundle", true],
  "hub/projectValidate": ["project-validate", "validated project bundle", true],
  "hub/projectNormalize": ["project-normalize", "normalized project bundle", true],
  "hub/projectUnpack": ["project-unpack", "unpacked project bundle", true],
  "hub/projectPack": ["project-pack", "packed project bundle", true],
  "hub/projectDiff": ["project-diff", "diffed project bundles", true],
});

const HUB_ACTION_TERMINAL_STATUSES = new Set([
  "completed",
  "blocked",
  "cancelled",
  "failed",
  "missing",
]);

function normalizeHubActionOutcome(action, outcome) {
  const status = String(outcome?.status || "failed");
  return {
    action,
    status: HUB_ACTION_TERMINAL_STATUSES.has(status) ? status : "failed",
  };
}

async function executeHubAssistantDesktopRoute(action, payload, source, risk, route, options) {
  const [desktopAction, completedNote, appliesBundlePayload = false] = route;
  if (appliesBundlePayload) {
    applyAssistantBundlePayload(payload, options);
  }

  const outcome = normalizeHubActionOutcome(
    action,
    await options.runActionWithOptions(desktopAction, { skipConfirmation: true }),
  );
  options.rememberHubAssistantAudit({
    action,
    risk,
    status: outcome.status,
    source,
    note: outcome.status === "completed" ? completedNote : `${desktopAction} ended as ${outcome.status}`,
  });
  return outcome;
}

export async function executeHubAssistantAction(action, payload = {}, source = "assistant", options) {
  if (!validActionPayload(action, payload)) return { action, status: "failed" };
  const risk = options.assistantRiskLevel(action);
  payload = { ...payload };
  if (options.signal?.aborted || !await confirmHubAssistantAction(action, source, action === "workbench/selectProject"
    ? { ...options, targetLabel: `Workbench · ${payload.projectId}` } : options) || options.signal?.aborted) {
    options.setAssistantOutput(options.hubDynamic("assistantCancelled", { action }));
    return { action, status: "cancelled" };
  }

  if (action === "installer/showServices" || action === "workbench/selectProject") {
    const installer = action === "installer/showServices";
    const launch = { skipConfirmation: true, modelStep: options.modelStep };
    const result = installer
      ? await options.runActionWithOptions("open-installer", { installerView: "services", ...launch })
      : await options.runActionWithOptions("open-workbench", { existingProjectId: payload.projectId, ...launch });
    const outcome = normalizeHubActionOutcome(action, result);
    if (outcome.status === "completed" && !(installer ? result.shownView === "services" : result.selectedProjectId === payload.projectId))
      outcome.status = "failed";
    options.rememberHubAssistantAudit({ action, risk, source, status: outcome.status, note: "visible destination handoff" });
    return outcome;
  }
  const desktopRoute = Object.hasOwn(HUB_ASSISTANT_DESKTOP_ROUTES, action) && HUB_ASSISTANT_DESKTOP_ROUTES[action];
  if (desktopRoute) {
    if (desktopRoute[2]) options.setProjectsPage?.("bundles");
    return executeHubAssistantDesktopRoute(action, payload, source, risk, desktopRoute, options);
  }

  switch (action) {
    case "hub/focusSection":
      options.setSection(typeof payload.section === "string" ? payload.section : "projects");
      options.setAssistantOutput(
        options.hubDynamic("assistantFocusedSection", {
          section: typeof payload.section === "string" ? payload.section : "projects",
        }),
      );
      options.rememberHubAssistantAudit({ action, risk, status: "completed", source, note: "focused Hub section" });
      return { action, status: "completed" };
    case "hub/setBundleContext":
      options.setProjectsPage?.("bundles");
      applyAssistantBundlePayload(payload, options);
      options.renderAssistantContext();
      options.setAssistantOutput(options.hubDynamic("assistantUpdatedBundle"));
      options.rememberHubAssistantAudit({ action, risk, status: "completed", source, note: "updated bundle inputs" });
      return { action, status: "completed" };
    default:
      options.rememberHubAssistantAudit({ action, risk, status: "failed", source, note: "unknown assistant action" });
      return { action, status: "failed" };
  }
}

export async function executeHubAssistantPlan(options) {
  if (!options.assistantPlan?.suggested_actions?.length) {
    options.setAssistantOutput(options.hubDynamic("assistantNoPlanToExecute"));
    return;
  }

  if (!options.assistantApprovePlan?.checked) {
    options.setAssistantOutput(options.hubDynamic("assistantReviewFirst"));
    return;
  }

  const actions = options.assistantPlan.suggested_actions;
  const steps = options.singleIndex === undefined ? actions : [actions[options.singleIndex]];
  for (const [index, entry] of steps.entries()) {
    if (options.signal?.aborted) return;
    await options.beforeStep?.(entry.action, index + 1, steps.length);
    if (options.signal?.aborted) return;
    let outcome;
    try {
      outcome = await options.executeHubAssistantAction(entry.action, entry.payload || {}, "plan", [index + 1, steps.length], options.signal);
    } catch (error) {
      options.rememberHubAssistantAudit({
        action: entry.action,
        risk: options.assistantRiskLevel(entry.action),
        status: "failed",
        source: "plan",
        note: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
    if (outcome?.status === "cancelled") return "cancelled";
    if (outcome?.status !== "completed") {
      throw new Error(`Assistant action ${entry.action} did not complete (${outcome?.status || "failed"}).`);
    }
  }

  if (options.signal?.aborted) return;
  options.setAssistantOutput(
    options.hubDynamic("assistantExecuteCount", {
      count: steps.length,
    }),
  );
}
