// Trusted host inventory. A request, imported panel or Lese program can
// suggest an existing route, never supply a URL, selector, runner or grant.
export type StudyField = "stand" | "bind" | "force" | "goal" | "reverse" | "fixed" | "truss" | "batch";
type Script = "stand" | "beam" | "rack" | "field";
type Procedure = Script | "truss" | "follow" | "batch";
type RouteSpec = {
  procedure: Procedure;
  fields: readonly StudyField[];
};

const tasks = {
  "lese-stand": { procedure: "stand", fields: ["stand", "bind"] },
  "lese-beam":  { procedure: "beam", fields: ["bind", "force"] },
  "lese":       { procedure: "rack", fields: ["reverse", "bind", "goal"] },
  "lese-field": { procedure: "field", fields: ["fixed", "bind"] },
  truss:        { procedure: "truss", fields: ["goal", "truss"] },
  batch:        { procedure: "batch", fields: ["goal", "batch"] },
  follow:       { procedure: "follow", fields: ["force"] },
} as const satisfies Record<string, RouteSpec>;
export type Route = keyof typeof tasks;
export const routes = Object.freeze(Object.keys(tasks) as Route[]);

const actions = {
  stand: "workbench/standStudy", field: "workbench/fieldTransfer",
  beam: "workbench/beamMission", truss: "workbench/trussStudy",
} as const;

function describe(mode: Route) {
  const { procedure, fields }: RouteSpec = tasks[mode];
  const lese: Script | undefined = procedure === "batch" || procedure === "follow" || procedure === "truss"
    ? undefined : procedure;
  const solver = procedure === "rack" ? "truss" :
    procedure === "batch" || procedure === "follow" ? "beam" : procedure;
  return Object.freeze({
    mode, procedure, fields: Object.freeze(fields), lese,
    button: lese ? "lese-" + lese : mode,
    family: solver === "truss" ? "truss" : procedure === "batch" ? "batch" : "steps",
    pool: lese ? solver : undefined,
    action: actions[solver],
  } as const);
}

const inventory = new Map(routes.map(mode => [mode, describe(mode)]));
// Free-form research is a session, not an eighth template or keyword target.
const harnessSession = Object.freeze({
  mode: "harness", procedure: "harness", family: "harness", fields: Object.freeze([] as StudyField[]),
  lese:"harness", pool:"harness", action:"workbench/harness", button:"harness",
} as const);
export function studyRoute(mode: Route): ReturnType<typeof describe>;
export function studyRoute(mode: "harness"): typeof harnessSession;
export function studyRoute(mode: Route | "harness") {
  if (mode==="harness") return harnessSession;
  const route = inventory.get(mode);
  if (!route) throw Error("study:unknown_route");
  return route;
}
