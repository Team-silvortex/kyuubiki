import type { WorkflowGraphDefinition as Graph, WorkflowGraphJobResult as Result } from "@/lib/api/workflow-types";

export type Metric = {
  path: string; before: number; after: number; delta: number; percent: number | null;
};
export type Scope = "output" | "solve";
export type ComparisonResult = {
  scope: Scope; artifact: string; metrics: Metric[]; compared: number; changed: number;
  differences: string[]; incomplete: boolean;
};

function compareValues(scope: Scope, artifact: string, a: unknown, b: unknown): ComparisonResult {
  const report: ComparisonResult = { scope, artifact, metrics: [], compared: 0, changed: 0, differences: [], incomplete: false };
  // Keep one largest absolute difference per array field, not a row for every mesh node.
  const rows = new Map<string, Metric>();
  let visited = 0;
  function mismatch(path: string) {
    report.incomplete = true;
    if (report.differences.length < 8) report.differences.push(path || "$");
  }
  function visit(x: unknown, y: unknown, path: string, field: string, depth: number) {
    if (++visited > 2_000_000 || depth > 48) return mismatch(path);
    if (typeof x === "number" && typeof y === "number") {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return mismatch(path);
      report.compared++;
      if (x !== y) report.changed++;
      const delta = y - x;
      const previous = rows.get(field);
      if (previous && Math.abs(previous.delta) >= Math.abs(delta)) return;
      if (!previous && rows.size >= 256) return mismatch(path);
      const percent = x === 0 ? null : (Number.isFinite(delta)
        ? delta / Math.abs(x) : y / Math.abs(x) - Math.sign(x)) * 100;
      rows.set(field, { path: path || "$", before: x, after: y, delta, percent });
      return;
    }
    if (Array.isArray(x) && Array.isArray(y)) {
      if (x.length !== y.length) return mismatch(path + ".length");
      for (let i = 0; i < x.length && visited <= 2_000_000; i++)
        visit(x[i], y[i], path + "[" + i + "]", field + "[]", depth + 1);
      return;
    }
    if (x && y && typeof x === "object" && typeof y === "object" && !Array.isArray(x) && !Array.isArray(y)) {
      for (const key of new Set([...Object.keys(x), ...Object.keys(y)])) {
        if (visited > 2_000_000) break;
        const next = path ? path + "." + key : key;
        if (!Object.hasOwn(x, key) || !Object.hasOwn(y, key)) mismatch(next);
        else visit((x as Record<string, unknown>)[key], (y as Record<string, unknown>)[key],
          next, field + "/" + JSON.stringify(key), depth + 1);
      }
      return;
    }
    if (x !== y || x === undefined) mismatch(path);
  }
  visit(a, b, "", "", 0);
  report.metrics = [...rows.values()].sort((l, r) => Number(r.delta !== 0) - Number(l.delta !== 0)
    || Number(l.path.includes("[")) - Number(r.path.includes("[")) || l.path.localeCompare(r.path));
  return report;
}

function channels(graph: Graph, result: Result) {
  const values = new Map<string, { scope: Scope; contract: string; value: unknown }>();
  const skipped = new Set(result.skipped_nodes);
  const completed = new Set(result.completed_nodes);
  const artifacts = result.artifacts ?? {};
  for (const node of graph.nodes) {
    if (node.kind !== "output" && node.kind !== "solve") continue;
    const ports = node.kind === "output" ? node.inputs : node.outputs;
    if (!ports?.length) {
      values.set(node.id, { scope: node.kind, contract: "", value: undefined });
      continue;
    }
    for (const port of ports) {
      const id = node.id + "." + port.id;
      if (skipped.has(node.id) && !completed.has(node.id) && !Object.hasOwn(artifacts, id)) continue;
      const contract = JSON.stringify([node.id, node.kind, node.operator_id, port.id, port.artifact_type, port.dataset_value]);
      const value = completed.has(node.id) && !skipped.has(node.id) && Object.hasOwn(artifacts, id)
        ? artifacts[id] : undefined;
      values.set(id, { scope: node.kind, contract, value });
    }
  }
  return values;
}

export function compareRegression(before: Graph, after: Graph, a: Result, b: Result) {
  const left = channels(before, a), right = channels(after, b);
  const reports: ComparisonResult[] = [];
  const unmatched: string[] = [];
  for (const id of new Set([...left.keys(), ...right.keys()])) {
    const x = left.get(id), y = right.get(id);
    if (!x || !y || x.contract !== y.contract || x.value == null || y.value == null) {
      unmatched.push(id);
      continue;
    }
    reports.push(compareValues(x.scope, id, x.value, y.value));
  }
  // Completion order can differ across Agents. Compare the decision at each
  // graph node, including the iteration suffix on an unrolled branch.
  const decisions = (result: Result) => new Map((result.branch_decisions ?? [])
    .map((d) => [d.node_id, d.chosen_output + " (" + d.predicate_result + ")"]));
  const from = decisions(a), to = decisions(b);
  const branches = [...new Set([...from.keys(), ...to.keys()])].flatMap((id) =>
    from.get(id) === to.get(id) ? [] : [{ id, before: from.get(id), after: to.get(id) }]);
  const branchChanged = branches.length > 0;
  const incomplete = unmatched.length > 0 || !reports.length || reports.some((r) => r.incomplete || !r.compared)
    || [a, b].some((result, i) => [before, after][i].nodes.some((node) => node.kind === "condition"
      && result.completed_nodes.includes(node.id) && !(i ? to : from).has(node.id)))
    || ([before, after].some((g) => g.nodes.some((n) => n.kind === "output")) && !reports.some((r) => r.scope === "output"));
  return { reports, unmatched, branchChanged, branches, incomplete };
}
