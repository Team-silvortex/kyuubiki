import { suggestStudy, type StandHint, type StudyHint } from "./hub-study-intent.js";
import { routes, studyRoute, type Route, type StudyField } from "./hub-study-routes.js";
import type { studyComposerCopy } from "./hub-study-composer-copy.js";

type StandEditor = { prefill(hint?: StandHint): string; leavePreview(): void };
type Beam = { forcesN: readonly number[]; defaultForceN: number };
type Review = {
  text: string; mode: Route; check: boolean;
  priorGoal?: string;
  load?: { prior: string; proposed: string };
};

const field = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById("mission-" + id) as T;
const parameters = ["fixed", "reverse", "bind", "force"] as const;

// Only the host creates controls. Keep one stable element per logical input
// across mode switches, so observers and partially typed values survive.
function mountParameters(beam: Beam) {
  const container = field("parameters");
  const force = document.createElement("select");
  force.dir = "ltr";
  for (const n of beam.forcesN) force.add(new Option(n + " N", String(n)));
  force.value = String(beam.defaultForceN);
  for (const name of parameters) {
    const input = name === "force" ? force : document.createElement("input");
    if (input instanceof HTMLInputElement) input.type = "checkbox";
    const row = document.createElement("label");
    const label = document.createElement("span");
    row.hidden = true;
    row.id = "mission-" + name + "-field";
    input.id = row.htmlFor = "mission-" + name;
    label.id = input.id + "-label";
    if (input === force) row.append(label, input);
    else row.append(input, label);
    container.append(row);
  }
  return force;
}

export function bindStudyForms(beam: Beam, select: (id: Route) => void, stand: () => StandEditor) {
  const force = mountParameters(beam);
  const goal = field<HTMLTextAreaElement>("goal");
  const groups = {
    stand: [field("stand-form")], truss: [field("truss-form")],
    goal: [field("goal-label"), goal],
    batch: [field("rounds").parentElement!, field("bands-field")],
    fixed: [field("fixed-field")], bind: [field("bind-field")],
    force: [field("force-field")], reverse: [field("reverse-field")],
  } satisfies Record<StudyField, HTMLElement[]>;
  let draft: Review | undefined;

  function label(mode: Route, t: ReturnType<typeof studyComposerCopy>) {
    const { lese } = studyRoute(mode);
    return lese ? "Lese · " + t[lese] : field(mode).textContent || mode;
  }

  function show(mode: Route) {
    const {fields} = studyRoute(mode);
    for (const name of Object.keys(groups) as StudyField[]) {
      for (const element of groups[name]) element.hidden = !fields.includes(name);
    }
  }

  function reset(keepStand = false) {
    if (!draft) return;
    if (draft.priorGoal !== undefined) goal.value = draft.priorGoal;
    if (draft.load) force.value = draft.load.prior;
    if (!keepStand && studyRoute(draft.mode).fields.includes("stand")) stand().leavePreview();
    force.removeAttribute("aria-invalid");
    draft = undefined;
  }

  function preview(text: string, match: StudyHint) {
    if (text === draft?.text && match.mode === draft.mode) return "";
    const {fields} = studyRoute(match.mode);
    // Validate first: rejecting a request must not discard the last editable draft.
    if (fields.includes("stand")) {
      const error = stand().prefill(match.stand);
      if (error) return error;
    }
    const retainLoad = draft?.mode === match.mode && draft.load &&
      draft.load.proposed === String(match.force ?? "") ? force.value : undefined;
    reset(fields.includes("stand"));
    select(match.mode);
    draft = { text, mode: match.mode, check: match.check };
    if (fields.includes("goal")) {
      draft.priorGoal = goal.value;
      goal.value = text;
    }
    if (fields.includes("force")) {
      const prior = force.value;
      // A missing or out-of-list load must never silently select the example.
      const proposed = String(match.force ?? "");
      force.value = retainLoad ?? proposed;
      draft.load = { prior, proposed };
      if (!force.value || force.value !== proposed) draft.check = true;
      field<HTMLDetailsElement>("options").open = true;
    }
    return "";
  }

  function missing() {
    return !!draft?.load && !force.value;
  }
  function guidance() {
    if (!draft?.load) return "";
    force.setAttribute("aria-invalid", String(missing()));
    return missing() ? field("force-label").textContent + ": " + Array.from(force.options, o=>o.text).join(" / ") : "";
  }

  return {
    routes, label, suggest: suggestStudy, select, show, preview, reset, missing, guidance,
    get draft() { return draft; },
  };
}
export type StudyForms = ReturnType<typeof bindStudyForms>;
