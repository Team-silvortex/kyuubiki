import { validModelPair } from "./hub-lese-planners.js";
import { missionLabels } from "./hub-research-copy.js";
import { studyPlan } from "./hub-study-plan.js";
import { describeLese, leseLabels } from "./hub-lese-form.js";
import { describeTruss } from "./hub-truss-form.js";
import { describeHarness } from "./hub-harness-panel.js";
import { leseBeam } from "./shared/beam-mission.js";
import { guidedCopy } from "./shared/beam-guided-copy.js";
import { trussCopy } from "./shared/truss-study-copy.js";
import { fieldMission } from "./shared/field-mission.js";
import { standMission, standSpec } from "./shared/stand-mission.js";

export function renderStudyMeter(usage, row, running) {
  usage.hidden = !row;
  usage.toggleAttribute("data-handoff", !!row?.models);
  usage.textContent = "";
  if (usage.hidden) return;
  const { tokens, ms, status } = row;
  const service = row.protocol === "ollama" ? "Ollama" : "API";
  usage.textContent = [row.count ? service + " × " + row.count : service, status && "HTTP " + status,
    Number.isFinite(ms) && (ms / 1000).toFixed(2) + " s",
    tokens ? "↑ " + tokens.input + " ↓ " + tokens.output + " tokens" : "tokens: ?",
  ].filter(Boolean).join(" · ");
  if (!running && row.models) {
    const trace = document.createElement("span");
    trace.textContent = row.models;
    usage.prepend(trace);
    if (trace.scrollHeight > trace.clientHeight) trace.tabIndex = 0;
  }
}

function renderDestination(byId, {model, protocol, origin, path, provider, partner}, t) {
  const paired = validModelPair(model, partner);
  const route = byId("route");
  route.hidden = !origin;
  route.textContent = !origin ? "" : path ? t.route + " · POST " + origin + path : t.wrongProtocol;
  // Show the selected wire route even while connection settings are collapsed.
  const routeHint = provider?.protocols.length === 1 ? "" : path;
  const summary = byId("provider");
  summary.textContent = origin && model
    ? [t.connection, provider?.label ?? origin, routeHint, !paired && model].filter(Boolean).join(" · ") : t.setup;
  if (paired) {
    const pair = document.createElement("bdi");
    pair.textContent = model + " ↔ " + partner;
    pair.dir = "ltr";
    summary.append(pair);
  }
  byId("key-note").textContent = protocol === "responses"
    ? t.chatOnly + " " + t["key-note"] : t["key-note"];
}

// Only public route information is passed in, not the gateway prefix, grant or credentials.
export function renderStudyPreview({byId, route, language, destination, standInputs, fieldGoal,
  live, needsConnection}) {
  const {mode, lese, procedure, family, fields} = route;
  const t = missionLabels(language), labels = leseLabels(language);
  const free = family === "harness";
  renderDestination(byId, destination, t);

  const rounds = Number(byId("rounds").value);
  const boot = byId("start-local");
  byId("compact-field").hidden = family !== "batch" || rounds < 2;
  boot.parentElement.hidden = !!lese;
  const budget = byId("stand-budget");
  budget.hidden = true;
  byId("author-field").hidden = !free;
  if (free) return describeHarness(byId, language, live, needsConnection);
  if (lese === "rack") return describeLese(byId, language, trussCopy(language));
  if (procedure === "truss") return describeTruss(byId, language, t);

  if (fields.includes("force")) byId("spec").textContent =
    "200 × 12 × 4 mm · 69 GPa · " + (byId("force").value || "?") + " N · |Uy| ≤ 1 mm · σ ≤ 15 MPa · Δh = 0.1 mm";
  if (lese) {
    const counts = trussCopy(language);
    const mission = {stand: standMission, field: fieldMission, beam: leseBeam}[lese];
    byId("kicker").textContent = "Hub / Installer / Workbench";
    byId("title").textContent = labels[lese + "Title"];
    byId("intro").textContent = labels[lese + "Intro"];
    byId("bind-label").textContent = labels.bind;
    let plan;
    if (lese === "stand") {
      const {brief, goal, error} = standInputs().render(language);
      byId("spec").textContent = error || standSpec(brief);
      if (error) {
        byId("scope").textContent = error;
        return;
      }
      plan = studyPlan(mode, {goal});
      if (!byId("brief").hidden) {
        budget.hidden = false;
        budget.textContent = counts.calls + " ≤ " + plan.calls +
          " · FEM " + brief.designs + " × " + brief.loadsN.length + " = " + plan.jobs;
      }
    } else if (lese === "field") {
      plan = studyPlan(mode, {goal: fieldGoal});
      byId("spec").textContent = byId("fixed").checked ? "E → T · 4/4" : "E → T → σ · 2/3";
      byId("fixed-label").textContent = labels.fixed;
    } else {
      plan = studyPlan(mode);
    }
    const scope = lese === "beam" ? labels.beamScope : labels.fieldScope;
    const parts = [scope, counts.calls + " ≤ " + plan.calls, counts.jobs + " ≤ " + plan.jobs, labels.check];
    if (byId("bind").checked) parts.push(labels.archive + " × " + mission.programs.length);
    byId("scope").textContent = parts.join(" · ");
    return;
  }
  if (fields.includes("force")) {
    byId("scope").textContent = guidedCopy(language).scope + (boot.checked ? " · " + t["start-label"] : "");
    return;
  }
  try {
    const plan = studyPlan(mode, {rounds, boot:boot.checked});
    byId("scope").textContent = t.scope(plan.calls, plan.jobs, plan.allowStart) +
      (byId("bands").checked ? " " + t.bands : "") + (rounds > 1 && byId("compact").checked ? " " + t.compact : "");
  } catch { byId("scope").textContent = t.invalid; }
}
