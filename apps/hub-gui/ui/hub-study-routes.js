const tasks = {
    "lese-stand": { procedure: "stand", fields: ["stand", "bind"] },
    "lese-beam": { procedure: "beam", fields: ["bind", "force"] },
    "lese": { procedure: "rack", fields: ["reverse", "bind", "goal"] },
    "lese-field": { procedure: "field", fields: ["fixed", "bind"] },
    truss: { procedure: "truss", fields: ["goal", "truss"] },
    batch: { procedure: "batch", fields: ["goal", "batch"] },
    follow: { procedure: "follow", fields: ["force"] },
};
export const routes = Object.freeze(Object.keys(tasks));
const actions = {
    stand: "workbench/standStudy", field: "workbench/fieldTransfer",
    beam: "workbench/beamMission", truss: "workbench/trussStudy",
};
function describe(mode) {
    const { procedure, fields } = tasks[mode];
    const lese = procedure === "batch" || procedure === "follow" || procedure === "truss"
        ? undefined : procedure;
    const solver = procedure === "rack" ? "truss" :
        procedure === "batch" || procedure === "follow" ? "beam" : procedure;
    return Object.freeze({
        mode, procedure, fields: Object.freeze(fields), lese,
        button: lese ? "lese-" + lese : mode,
        family: solver === "truss" ? "truss" : procedure === "batch" ? "batch" : "steps",
        pool: lese ? solver : undefined,
        action: actions[solver],
    });
}
const inventory = new Map(routes.map(mode => [mode, describe(mode)]));
// Free-form research is a session, not an eighth template or keyword target.
const harnessSession = Object.freeze({
    mode: "harness", procedure: "harness", family: "harness", fields: Object.freeze([]),
    lese: "harness", pool: "harness", action: "workbench/harness", button: "harness",
});
export function studyRoute(mode) {
    if (mode === "harness")
        return harnessSession;
    const route = inventory.get(mode);
    if (!route)
        throw Error("study:unknown_route");
    return route;
}
