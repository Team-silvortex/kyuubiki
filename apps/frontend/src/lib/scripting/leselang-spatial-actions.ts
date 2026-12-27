import type { ViewPreset } from "../workbench/spatial-observation";

const planes = { front: "XZ", right: "YZ", top: "XY", iso: "isometric" } as const;
const groups = { loads: "nodes with an applied load", supports: "nodes with a restrained axis" } as const;

// Grants come from the host. These names are Lese controls, never arbitrary GUI commands.
export const spatialAtoms = {
  open_truss_3d: { step: "study", label: "Open the 3D truss in the blank workspace." },
  select_loads: { step: "select", label: groups.loads, group: "loads" },
  select_supports: { step: "select", label: groups.supports, group: "supports" },
  view_front: { step: "view", label: planes.front, preset: "front" },
  view_right: { step: "view", label: planes.right, preset: "right" },
  view_top: { step: "view", label: planes.top, preset: "top" },
  view_iso: { step: "view", label: planes.iso, preset: "iso" },
  focus: { step: "focus", label: "Center the selected nodes." },
  reset: { step: "reset", label: "Restore the overview." },
  prepare_headless: { step: "handoff", label: "Prepare this unsaved truss as a JobRequest. Do not submit." },
} as const;

export type SpatialAction = keyof typeof spatialAtoms;
export type SpatialGrant =
  | { target: keyof typeof groups; view: ViewPreset }
  | { target: "overview" }
  | { actions: readonly SpatialAction[]; maxSteps: number };

export type SpatialFacts = {
  blank: boolean;
  loads: number;
  supports: number;
  selected: number;
  orthographic: boolean;
  canHandoff: boolean;
};

const names = Object.keys(spatialAtoms) as SpatialAction[];
function requireGrant(value: unknown): asserts value {
  if (!value) throw Error("spatial:grant");
}

export function spatialScope(grant: SpatialGrant) {
  requireGrant(grant && typeof grant === "object" && !Array.isArray(grant));
  const keys = Object.keys(grant);
  if ("actions" in grant) {
    const { actions, maxSteps } = grant;
    requireGrant(keys.length === 2 && keys.includes("actions") && keys.includes("maxSteps") &&
      Array.isArray(actions) && actions.length > 0 && actions.length <= names.length &&
      Number.isSafeInteger(maxSteps) && maxSteps > 0 && maxSteps <= 16);
    const allowed = new Set<SpatialAction>(actions);
    requireGrant(allowed.size === actions.length && [...allowed].every(id => names.includes(id)));
    return { allowed, maxSteps, route: null, mission: "Inspect the 3D truss using only the currently offered controls." };
  }
  // Preserve the narrow, ordered inspection grant, using the very same atomic commits.
  requireGrant(keys.includes("target"));
  const route: SpatialAction[] = [];
  let mission: string;
  if (grant.target === "overview") {
    requireGrant(keys.length === 1);
    route.push("reset");
    mission = "Return to the isometric overview without changing selection.";
  } else {
    const { target, view } = grant;
    requireGrant(keys.length === 2 && keys.includes("view") &&
      (target === "loads" || target === "supports") && typeof view === "string" && Object.hasOwn(planes, view));
    route.push(`select_${target}`, `view_${view}`, "focus");
    mission = "Inspect " + groups[target] + " in the " + planes[view] + " view.";
  }
  return { allowed: new Set(route), maxSteps: route.length, route, mission };
}
export type SpatialScope = ReturnType<typeof spatialScope>;

function available(id: SpatialAction, facts: SpatialFacts) {
  const atom = spatialAtoms[id];
  if (facts.blank || atom.step === "study") return facts.blank && atom.step === "study";
  if (atom.step === "handoff") return facts.canHandoff;
  if (atom.step === "select") return facts[atom.group] > 0 && facts[atom.group] <= 256;
  if (atom.step === "focus") return facts.selected > 0 && facts.selected <= 256 && facts.orthographic;
  return true;
}

export function spatialCard(scope: SpatialScope, completed: number, facts: SpatialFacts) {
  const remaining = scope.maxSteps - completed;
  if (remaining <= 0) throw Error(scope.route ? "spatial:closed" : "spatial:step_limit");
  const expected = scope.route?.[completed];
  if (expected && !available(expected, facts)) throw Error("spatial:unavailable");
  // An ordered visit still allows a wrong *proposal* so a model can correct it.
  // An open-ended visit must not offer any action outside the host's grant.
  const choices = names.filter(id => expected ? spatialAtoms[id].step === spatialAtoms[expected].step :
    scope.allowed.has(id) && available(id, facts));
  if (!choices.length) throw Error("spatial:unreachable");
  const step = expected ? spatialAtoms[expected].step : facts.blank ? "study" : "inspect";
  const task = step === "select" ? "Choose the requested group of nodes." :
    step === "view" ? "Choose the requested orthographic view. The view to select is not determined by the current camera." :
    expected ? spatialAtoms[expected].label : "Choose one available action for your task.";
  const options: Record<string,string> = Object.fromEntries(choices.map(id => [id, spatialAtoms[id].label]));
  return { mission: scope.mission, step, remaining, task: task + ' Propose one button. Then read "receipt".', options };
}
