import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { WORKBENCH_SCRIPT_ACTIONS } from "../../src/lib/scripting/workbench-script-runtime-catalog.ts";

// A static upper bound, never a runtime pass count. Includes the actions used
// behind a scoped lease. Macros, DOM buttons and actions in other windows are
// deliberately not added to this denominator.
const scripting = new URL("../../src/lib/scripting/", import.meta.url);
const adapters = [
  ...readdirSync(scripting).filter(name => /^lese(lang)?-.*\.ts$/.test(name)),
  "beam-authoring-session.ts", "truss-study-run.ts", "guided-beam-port.ts", "study-script-archive.ts",
];
const invoked = new Map<string, Set<string>>();
const unknown: string[] = [];

for (const name of adapters) {
  const tree = ts.createSourceFile(name, readFileSync(new URL(name, scripting), "utf8"),
    ts.ScriptTarget.ESNext, true);
  const commands = new Map<string, ts.Expression>();
  function record(expr: ts.Expression, seen = new Set<string>()) {
    if (ts.isStringLiteralLike(expr)) {
      const files = invoked.get(expr.text) ?? new Set<string>();
      files.add(name);
      invoked.set(expr.text, files);
    } else if (ts.isParenthesizedExpression(expr)) record(expr.expression, seen);
    else if (ts.isConditionalExpression(expr)) {
      record(expr.whenTrue, seen);
      record(expr.whenFalse, seen);
    } else if (ts.isIdentifier(expr) && commands.has(expr.text) && !seen.has(expr.text)) {
      record(commands.get(expr.text)!, new Set([...seen,expr.text]));
    } else unknown.push(name + ": " + expr.getText());
  }
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer)
      commands.set(node.name.text,node.initializer);
    if (ts.isCallExpression(node) && node.arguments.length) {
      const target=node.expression;
      const action=node.arguments[0];
      // These guarded wrappers delegate the first parameter to host.invoke;
      // inspect their call sites, not the parameter identifier itself.
      if (ts.isIdentifier(target) && target.text==="invoke") record(action);
      if (ts.isPropertyAccessExpression(target) && target.name.text==="invoke") {
        if (!(ts.isIdentifier(action) && ((["truss-study-run.ts","guided-beam-port.ts"].includes(name) && action.text==="id") ||
            (name==="beam-authoring-session.ts" && action.text==="action")))) record(action);
      }
    }
    ts.forEachChild(node,visit);
  }
  visit(tree);
}

test("Workbench Lese: distinguish adapter references, gaps and separate-approval actions", t => {
  const catalog = new Map(WORKBENCH_SCRIPT_ACTIONS.map(action=>[action.id,action]));
  assert.equal(catalog.size,WORKBENCH_SCRIPT_ACTIONS.length);
  assert.deepEqual(unknown, [], "classify the dispatch before exposing it");
  for (const [id, files] of invoked) {
    const def = catalog.get(id);
    assert.ok(def, id+" is not a declared host operation: "+[...files].join(","));
    assert.ok(!def.requiresConfirmation && def.risk==="normal", id+" needs an independent grant review");
  }
  const groups = {adapter: [] as string[], unbound: [] as string[], separate: [] as string[]};
  for (const [id,def] of catalog) {
    const key=invoked.has(id) ? "adapter" : def.requiresConfirmation || def.risk!=="normal" ? "separate" : "unbound";
    groups[key].push(id);
  }
  t.diagnostic("Source references only. Not model, VM, desktop or physical coverage.");
  for (const [key,ids] of Object.entries(groups)) t.diagnostic(key+" "+ids.length+"/"+catalog.size+": "+ids.sort().join(" "));
  assert.ok(!invoked.has("macro/run"),"a nested arbitrary dispatcher is not a scoped action");
  assert.ok(invoked.get("nav/setStudyKind")?.has("leselang-spatial.ts"),
    "3D inspection must not depend on a human or another adapter opening the viewport");
  for (const id of ["nav/setStudyKind","project/create","project/listScripts","job/run","model/save","model/readSolidStudy","model/inspectPanelEdge",
      "state/replaceTruss2dModel","state/replaceTruss3dModel","state/replaceBeamModel","selection/inspectSet","state/planBeamDesignSweep",
      "state/inspectModelBatch","selection/query3d","viewport/set3dView","viewport/focus3d","viewport/reset3d",
      "state/createLoadSweep","state/applyLoadCase","history/undo","state/loadCaseReport","state/previewLoadCase","state/beamDesignReport","state/projectElectrostaticToHeat","state/projectHeatToThermo"]) {
    assert.ok(invoked.has(id), "lost scoped adapter for "+id);
  }
});
