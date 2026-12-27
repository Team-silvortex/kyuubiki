import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import test from "node:test";
import type { JobEnvelope, JobState } from "../../src/lib/api/fem-shared.ts";
import type { WorkflowGraphDefinition as Graph, WorkflowGraphJobResult as Result } from "../../src/lib/api/workflow-types.ts";
import { createWorkflowBackendService, type WorkbenchWorkflowBackendTransport as Transport }
  from "../../src/lib/workbench/workflow-backend-service-core.ts";
import { previewMigration } from "../../src/components/workbench/workflow/subgraph/asset-storage.ts";
import { definitionOf, linkMatchingGroup, type Asset } from "../../src/components/workbench/workflow/subgraph/definition.ts";
import { initialRules } from "../../src/components/workbench/workflow/subgraph/migration-rules.ts";
import { prepareGroup, saveGroup } from "../../src/components/workbench/workflow/subgraph/operations.ts";
import { compareRegression } from "../../src/components/workbench/workflow/subgraph/regression.ts";
import { checkProgram, evaluateGate, regressionSuite, type GateProgram } from "../../src/lib/workbench/workflow-regression.ts";
import { workflowGateControls } from "../../src/lib/scripting/leselang-workflow-gate.ts";
import { gatePassed, runGate, type GateRow } from "../../src/components/workbench/workflow/subgraph/gate-run.ts";
import { convertedReference, runTrial, type Trial } from "../../src/components/workbench/workflow/subgraph/trial.ts";

const fixture = JSON.parse(readFileSync(new URL("../../../../sdks/rust/fixtures/load-ramp.workflow.json", import.meta.url), "utf8"));
const inputs = fixture.input_artifacts;
const current = () => true;
const ignore = () => {};

function preview(id: "B" | "C", factor?: string) {
  const base: Graph = structuredClone(fixture.graph);
  base.id = id;
  const group = prepareGroup(base, ["narrow", "thin"], "Thin");
  group.inputs[0].name = "Load";
  group.outputs[0].name = "Displacement";
  group.parameters = [{ name: "Area", node: "narrow", path: ["rules", "0", "scale"] }];
  const graph = saveGroup(base, group);
  const revision = (graph: Graph, n: number) => ({ graph: definitionOf(graph, group.id), key: String(n).repeat(32) });
  const asset: Asset = { id: "asset_1", versions: [revision(graph, 1)] };
  const b = structuredClone(graph), c = structuredClone(graph);
  b.editor_subgraphs![0].outputs[0].name = "Old tip";
  const narrow = (g: Graph) => g.nodes.find((node) => node.id === "narrow")!;
  const setScale = (g: Graph, scale: unknown) => { narrow(g).config!.rules = [{ source: "area", scale }]; };
  setScale(c, "0.5");
  asset.versions.push(revision(b, 2));
  const pinnedB = linkMatchingGroup(b, group.id, asset);
  asset.versions.push(revision(c, 3));
  const pinnedC = linkMatchingGroup(c, group.id, asset);
  setScale(graph, 0.75);
  const adjust = structuredClone(narrow(graph));
  adjust.id = "adjust";
  adjust.config!.rules = [{ source: "tip_force", scale: 1.1 }];
  graph.nodes.push(adjust);
  graph.editor_subgraphs![0].members.push(adjust.id);
  const edge = graph.edges!.find((e) => e.from.node === "narrow" && e.to.node === "thin")!;
  graph.edges!.push({ ...edge, id: "extra", from: { node: adjust.id, port: "model" } });
  edge.to = { node: adjust.id, port: "model" };
  asset.versions.push(revision(graph, 4));
  const from = id === "B" ? 2 : 3;
  const rules = initialRules(asset.versions[from - 1].graph, asset.versions[3].graph);
  if (id === "B") rules.outputs.set("Old tip", "Displacement");
  else rules.parameters.get("Area")!.mode = "convert";
  if (factor) rules.parameters.set("Area", { mode: "scale", factor, target: "Area" });
  return previewMigration(id === "B" ? pinnedB : pinnedC, asset, new Map([[from, rules]]), id);
}

function result(id = "B", displacement = 0): Result {
  return { workflow_id: id, completed_nodes: ["thin", "reached"],
    skipped_nodes: ["thick", "thick__r2", "thin__r2", "thin__r3", "thick__r3", "exhausted"],
    artifacts: { "thin.result": { displacement, nodes: [{ d: -1 }, { d: displacement * 4 }] },
      "reached.pair": { tip: 3.81e-7 } } };
}
const job = (job_id: string, status: JobState["status"]): JobState =>
  ({ job_id, status, worker_id: null, progress: status === "queued" ? 0 : 1 });

function service(reply: (id: string) => JobEnvelope<Result>) {
  const calls: Graph[] = [];
  const transport: Transport = {
    fetchCatalog: () => assert.fail(), fetchOperators: () => assert.fail(), submitCatalogJob: () => assert.fail(),
    async submitGraphJob(graph, input, options) {
      assert.equal(graph.editor_subgraphs, undefined);
      assert.deepEqual(input, inputs);
      assert.equal(options?.include_artifacts, true);
      input.start = null; // Must not mutate the other half or original inputs.
      calls.push(graph);
      return { job: job(String(calls.length), "queued") };
    },
    async fetchJob<T>(id: string) { return reply(id) as JobEnvelope<T>; },
  };
  return { calls, backend: createWorkflowBackendService(transport) };
}

test("identical exits do not hide first-round changes; arrays keep the worst index and zero has no relative error", async () => {
  const pair = preview("B");
  const { calls, backend } = service((id) => ({ job: job(id, "completed"), result: result("B", Number(id) - 1) }));
  const trial = await runTrial(backend, pair, inputs, current, ignore);
  assert.deepEqual(calls.map((g) => g.nodes.length), [27, 28]);
  const diff = trial.comparison!;
  assert.equal(diff.incomplete, false);
  assert.equal(diff.reports.find((r) => r.scope === "output")!.changed, 0);
  const solve = diff.reports.find((r) => r.scope === "solve")!;
  assert.equal(solve.changed, 2);
  assert.deepEqual(solve.metrics.find((m) => m.path === "nodes[1].d"),
    { path: "nodes[1].d", before: 0, after: 4, delta: 4, percent: null });
});

test("old C stays invalid; converted diagnostic only changes the explicit parameter, never the saved graph", async () => {
  const item = preview("C"), original = structuredClone(item);
  const { calls, backend } = service((id) => id === "1" ? { job: job(id, "failed") }
    : { job: job(id, "completed"), result: result("C", 1) });
  const primary = await runTrial(backend, item, inputs, current, ignore);
  assert.deepEqual(primary.receipts.map((r) => r.status), ["failed", "completed"]);
  assert.equal(primary.comparison, undefined);
  const reference = await runTrial(backend, item, inputs, current, ignore, { reference: true });
  assert.equal(reference.reference, true);
  assert.equal(reference.receipts[0].side, "reference");
  assert.deepEqual(convertedReference(item).changes, ['narrow.rules.0.scale: "0.5" → 0.5']);
  assert.deepEqual(calls[1], calls[3]);
  assert.deepEqual(calls[0].edges, calls[2].edges);
  assert.deepEqual(item, original);
});

test("incompatible channels, shape changes and diverging branches are not a clean regression", () => {
  const { before, after: shared } = preview("B");
  const after = structuredClone(shared);
  const a = result(), b = result();
  b.artifacts!["thin.result"] = { nodes: [{ d: 0 }], displacement: 0 };
  b.branch_decisions = [{ node_id: "gate", predicate_result: true, chosen_output: "yes" }];
  after.nodes.find((n) => n.id === "reached")!.inputs![0].artifact_type = "changed";
  const diff = compareRegression(before, after, a, b);
  assert.ok(diff.incomplete && diff.branchChanged);
  assert.deepEqual(diff.branches, [{ id: "gate", before: undefined, after: "yes (true)" }]);
  assert.deepEqual(diff.unmatched, ["reached.pair"]);
  assert.deepEqual(diff.reports[0].differences, ["nodes.length"]);
  assert.ok(compareRegression(before, before, a, { ...a, artifacts: {} }).incomplete);
});

test("missing, nonfinite and incompatible inputs fail before submission", async () => {
  const { calls, backend } = service(assert.fail);
  const item = preview("B");
  for (const values of [{}, { start: null }, { start: { force: Infinity } }, { ...inputs, extra: 0 }])
    await assert.rejects(runTrial(backend, item, values, current, ignore), /inputs/);
  item.after = structuredClone(item.after);
  item.after.nodes.find((n) => n.id === "start")!.outputs![0].artifact_type = "wrong";
  await assert.rejects(runTrial(backend, item, inputs, current, ignore), /inputs/);
  assert.equal(calls.length, 0);
});

test("unexpected receipts, cancellation, timeout and lost authority stop subsequent jobs", async () => {
  for (const mode of ["wrong job", "wrong graph", "cancelled", "timeout", "switched"]) {
    let live = true;
    const { calls, backend } = service((id) => {
      live = mode !== "switched";
      return { job: job(mode === "wrong job" ? "wrong" : id, mode === "cancelled" ? "cancelled" : "completed"),
        result: result(mode === "wrong graph" ? "wrong" : "B") };
    });
    const updates: Trial[] = [];
    await assert.rejects(runTrial(backend, preview("B"), inputs, () => live, (t) => updates.push(t),
      { timeoutMs: mode === "timeout" ? 0 : 500 }));
    assert.equal(calls.length, 1);
    assert.equal(updates.at(-1)?.receipts[0].id, "1");
    assert.equal(updates.at(-1)?.comparison, undefined);
  }
});

test("a foreign or recycled submission id stops at that receipt before any new poll or paired write", async () => {
  for (const bad of ["first", "bad/id", " ", "x".repeat(257)]) {
    const submitted: string[] = [], polled: string[] = [], rows: GateRow[] = [];
    const items = [preview("B")], policy = limits();
    let reports = 0;
    await assert.rejects(runGate({
      async submitWorkflow() {
        const id = ["first", "paired", bad, "must-not-submit"][submitted.length] ?? "unexpected";
        submitted.push(id);
        return { job: job(id, "queued") };
      },
      async fetchJob<T>(id: string) {
        polled.push(id);
        return { job: job(id, "completed"), result: result() } as JobEnvelope<T>;
      },
    }, items, policy, current, (row) => rows.push(row), 1, () => { reports++; }), /receipt/);
    assert.deepEqual(submitted, ["first", "paired", bad]);
    assert.deepEqual(polled, ["first", "paired"]);
    assert.equal(rows.at(-1)?.state, "stopped");
    assert.equal(rows.at(-1)?.receipts.length, 1);
    assert.equal(rows.at(-1)?.receipts[0].status, "unconfirmed");
    assert.equal(reports, 0);
    assert.equal(gatePassed(items, policy), false);
  }
});

test("a takeover during the pending notification cancels the write before it leaves Workbench", async () => {
  const { backend, calls } = service(assert.fail);
  let live = true;
  await assert.rejects(runTrial(backend, preview("B"), inputs, () => live, () => { live = false; }), /interrupted/);
  assert.equal(calls.length, 0);
});

function limits(): GateProgram {
  return checkProgram(JSON.parse(readFileSync(new URL("../../../../sdks/rust/fixtures/load-ramp.gate.json", import.meta.url), "utf8")));
}

test("portable suite contains executable pairs, not editor groups or a diagnostic repair", () => {
  const suite = regressionSuite([preview("B"), preview("C")], limits());
  assert.equal(suite.schema_version, "kyuubiki.workflow-regression-suite/v1");
  assert.ok(!JSON.stringify(suite).includes("editor_subgraphs"));
  assert.deepEqual(suite.workflows.map(({ before, after }) => [before.id, after.id, before.nodes.length, after.nodes.length]),
    [["B", "B", 27, 28], ["C", "C", 27, 28]]);
  assert.deepEqual(suite.workflows[1].before.nodes.find((n) => n.id === "narrow")!.config!.rules,
    [{ source: "area", scale: "0.5" }]);
  const bad = preview("B");
  bad.after.id = "unrelated";
  assert.throws(() => regressionSuite([bad], limits()), /gateInputs/);
});

test("Leselang grant runs only once, chunks Unicode exactly and expires with the preview", async () => {
  const report = { name: "工况".repeat(4097) };
  let valid = true, count = 0;
  const grant = workflowGateControls(() => valid, async () => { count++; return report; });
  const ctx = { commit: (fn: () => void) => fn() };
  grant.gate_start.click(ctx);
  assert.throws(() => grant.gate_start.click(ctx));
  await Promise.resolve();
  const manifest = JSON.parse(grant.gate_report.read().value);
  let value = "";
  for (let i = 0; i < manifest.parts; i++) {
    if (i) grant.gate_next.click(ctx);
    const chunk = grant.gate_part.read().value;
    assert.ok(Buffer.byteLength(chunk) <= 4096);
    value += chunk;
  }
  assert.equal(Buffer.byteLength(value), manifest.bytes);
  assert.deepEqual(JSON.parse(value), report);
  assert.throws(() => grant.gate_next.click(ctx));
  assert.equal(count, 1);
  valid = false;
  assert.throws(() => grant.gate_report.read());
  assert.throws(() => grant.gate_part.read());
});

test("gate programs reject typos, ambiguous names and invalid limits before submission", async () => {
  const program = limits();
  const metric = program.metrics[0], first = program.cases[0];
  for (const patch of [
    { unknown: true }, { cases: [] }, { cases: [first, first] }, { metrics: [] }, { metrics: [metric, metric] },
    { allowBranchChanges: ["*"] }, { metrics: [{ ...metric, absolute: NaN }] },
    { metrics: [{ ...metric, relativePercent: -1 }] }, { metrics: [{ ...metric, path: "bad" }] },
  ]) assert.throws(() => checkProgram({ ...program, ...patch }));
  const { backend, calls } = service(assert.fail);
  for (const patch of [
    { cases: [first, { name: "wrong", inputs: {} }] }, { metrics: [{ ...metric, artifact: "missing" }] },
    { allowBranchChanges: ["typo"] },
  ]) await assert.rejects(runGate(backend, [preview("B")], { ...program, ...patch }, current, ignore));
  assert.equal(calls.length, 0);
});

test("gate checks every numeric element, not just the largest absolute drift, and rejects incomplete data", () => {
  const item = preview("B"), program = limits();
  program.metrics = [{ artifact: "thin.result", path: "/nodes/*/d", absolute: 0.125, relativePercent: 1 }];
  const check = (values: unknown) => {
    const [a, b] = [result(), result()];
    a.artifacts!["thin.result"] = { nodes: [{ d: -1000 }, { d: 0 }] };
    b.artifacts!["thin.result"] = { nodes: values };
    a.skipped_nodes!.push("target", "target__r2", "target__r3");
    b.skipped_nodes = a.skipped_nodes;
    return evaluateGate(program, item.before, item.after, a, b).find((r) => r.field === "thin.result/nodes/*/d")!;
  };
  const exceeded = check([{ d: -995 }, { d: 0.25 }]);
  assert.equal(exceeded.path, "/nodes/1/d");
  assert.equal(exceeded.pass, false);
  assert.equal(exceeded.allowed, 0.125);
  assert.ok(check([{ d: -990 }, { d: 0.125 }]).pass);
  for (const bad of [[], [{ d: -1000 }], [{ d: 0 }, {}], [{ d: -1000 }, { d: Infinity }], null])
    assert.equal(check(bad).pass, false);
});

test("a named branch exception does not waive missing or duplicate receipts or other branches", () => {
  const item = preview("B"), program = limits();
  program.metrics = [{ artifact: "thin.result", path: "/displacement", absolute: 0, relativePercent: 0 }];
  const [a, b] = [result(), result()];
  for (const r of [a, b]) {
    r.completed_nodes.push("target");
    r.skipped_nodes!.push("target__r2", "target__r3");
    r.branch_decisions = [{ node_id: "target", chosen_output: r === a ? "if_true" : "if_false", predicate_result: r === a }];
  }
  const pass = () => evaluateGate(program, item.before, item.after, a, b).every((c) => c.pass);
  assert.equal(pass(), false);
  program.allowBranchChanges = ["target__r2"];
  assert.equal(pass(), false);
  program.allowBranchChanges = ["target"];
  assert.ok(pass());
  b.branch_decisions![0].chosen_output = "if_true";
  assert.equal(pass(), false, "a false predicate cannot select the true port, even with a waiver");
  b.branch_decisions![0].chosen_output = "if_false";
  b.branch_decisions!.push(b.branch_decisions![0]);
  assert.equal(pass(), false);
  b.branch_decisions = [];
  assert.equal(pass(), false);
});

// Explicit opt-in only: use the ephemeral port printed by headless_live_server.exs (real_agent).
const port = process.env.KYUUBIKI_TRIAL_LIVE_PORT;
function liveBackend(runtimePort = port) {
  return import("../../src/lib/api/runtime-client.ts").then(({ createRuntimeApiClient }) => {
    assert.match(runtimePort!, /^\d{1,5}$/);
    const client = createRuntimeApiClient(async <T>(path: string, init?: RequestInit) => {
      const response = await fetch("http://127.0.0.1:" + runtimePort + path,
        { ...init, redirect: "error", signal: AbortSignal.timeout(10000) });
      assert.ok(response.ok, path + " " + response.status);
      return await response.json() as T;
    });
    return createWorkflowBackendService({
      fetchCatalog: client.fetchWorkflowCatalog, fetchOperators: client.fetchWorkflowOperators,
      submitCatalogJob: () => assert.fail(), submitGraphJob: client.submitWorkflowGraphJob, fetchJob: client.fetchJobStatus,
    });
  });
}

test("portable regression live: Workbench and public Rust SDK compare every outcome on two Agents",
  { skip: process.env.KYUUBIKI_GATE_PARITY !== "1", timeout: 150000 }, async () => {
    const service = await liveBackend();
    const executable = fileURLToPath(new URL("../../../../sdks/rust/target/debug/examples/workflow_gate", import.meta.url));
    const policy = limits(), jobs = new Set<string>(), extraJobs = new Set<string>();
    const extended = process.env.KYUUBIKI_GATE_SDK_PARITY === "1"
      ? await import("../support/portable-gate-receipts.ts") : null;
    const sdk = (suite: unknown, code: number) => {
      const call = spawnSync(executable, ["http://127.0.0.1:" + port, "-"],
        { input: JSON.stringify(suite), encoding: "utf8", timeout: 60000 });
      assert.ifError(call.error);
      assert.equal(call.status, code, call.stderr);
      return call.stdout;
    };
    const normalize = (value: unknown) => JSON.parse(JSON.stringify(value, (key, value) => {
      if (key !== "id") return value;
      assert.ok(value && !jobs.has(value), "expected distinct receipts");
      jobs.add(value);
      return undefined;
    }));
    const run = async (items: ReturnType<typeof preview>[], pass: boolean) => {
      const suite = regressionSuite(items, policy);
      let report: import("../../src/components/workbench/workflow/subgraph/gate-run.ts").RegressionReport | undefined;
      assert.equal(await runGate(service, items, policy, current, ignore, 100, (r) => { report = r; }), pass);
      assert.ok(report);
      assert.equal(report.passed, pass);
      const native = JSON.parse(sdk(suite, pass ? 0 : 2));
      assert.deepEqual(normalize(native), normalize(report));
      if (extended) await extended.compareSavedJobs(port!, suite, report, native, extraJobs);
      return report;
    };
    const blocked = await run([preview("B"), preview("C")], false);
    assert.deepEqual(blocked.rows.map((r) => r.state), ["passed", "passed", "blocked", "blocked", "blocked", "blocked"]);
    const changes = blocked.rows[2].checks.filter((r) => !r.pass);
    assert.deepEqual(changes.map((c) => c.field),
      ["reached.pair/thin_tip_displacement", "reached.pair/thin_max_stress", "target", "target__r2"]);
    assert.deepEqual([changes[1].before, changes[1].after], [64000, 128000]);
    for (const row of blocked.rows.slice(3)) {
      assert.deepEqual(row.receipts.map((r) => r.status), ["failed", "completed"]);
      assert.deepEqual(row.checks, []);
    }
    const passed = await run([preview("B", "1.1")], true);
    assert.ok(passed.rows.every((r) => r.state === "passed"));
    assert.equal(jobs.size, 36);
    if (extended) {
      assert.equal(extraJobs.size, 36);
      const unique = new Set([...jobs, ...extraJobs]);
      assert.equal(unique.size, 72);
      const items = [preview("B")], suite = regressionSuite(items, policy);
      const previous = blocked.rows[0].receipts[0].id!;
      for (const language of ["workbench", "rust", "python", "elixir"] as const) {
        const probe = await extended.staleReceipt(port!, suite, previous, async (testPort) => {
          if (language !== "workbench") {
            await extended.invokeSdk(language, suite, testPort, 1);
            return;
          }
          const rows: GateRow[] = [];
          await assert.rejects(runGate(await liveBackend(testPort), items, policy, current,
            row => rows.push(row), 10, () => assert.fail("indeterminate gate must not publish")), /receipt/);
          assert.equal(rows.at(-1)?.state, "stopped");
          assert.equal(rows.at(-1)?.receipts[0].status, "unconfirmed");
          assert.equal(gatePassed(items, policy), false);
        });
        assert.ok(!unique.has(probe.id));
        unique.add(probe.id);
        console.log("portable-stale " + JSON.stringify({ language, ...probe }));
      }
      assert.equal(unique.size, 76);
    }
    const invalid = regressionSuite([preview("B")], policy);
    invalid.program.metrics[0].absolute = -1;
    assert.equal(sdk(invalid, 1), "");
  });

test("real Orchestra + Agent: both migrated bars agree with axial solutions, including the failed C baseline",
  { skip: !port, timeout: 90000 }, async () => {
    const backend = await liveBackend();
    const ids = new Set<string>();
    async function run(id: "B" | "C", reference = false, force = 100) {
      const trial = await runTrial(backend, preview(id), { start: { ...inputs.start, tip_force: force } },
        current, ignore, { reference, pollMs: 100, timeoutMs: 10000 });
      for (const r of trial.receipts) {
        assert.ok(r.id && !ids.has(r.id));
        ids.add(r.id);
      }
      console.log(id, trial.receipts.map((r) => [r.side, r.id, r.status]));
      return trial;
    }
    const b = await run("B"), c = await run("C");
    assert.equal(c.comparison, undefined);
    assert.match(c.receipts[0].message!, /scale must be a finite number/);
    assert.equal(c.receipts[1].status, "completed");
    const diagnostic = await run("C", true);
    function close(actual: number, expected: number) {
      assert.ok(Math.abs(actual / expected - 1) < 1e-10, actual + " vs " + expected);
    }
    for (const [trial, area] of [[b, 0.0075], [diagnostic, 0.005]] as const) {
      const diff = trial.comparison!;
      assert.ok(!diff.incomplete && !diff.branchChanged);
      const changed = diff.reports.filter((r) => r.changed);
      assert.deepEqual(changed.map((r) => r.artifact), ["thin.result"]);
      const metric = (name: string) => changed[0].metrics.find((m) => m.path === name)!;
      for (const side of ["before", "after"] as const) {
        const force = side === "before" ? 200 : 220;
        const stress = force / (side === "before" ? 0.005 : area);
        const displacement = stress / 210e9; // L = 1 m
        close(metric("tip_displacement")[side], displacement);
        close(metric("max_stress")[side], stress);
        close(metric("reaction_force")[side], -force);
        close(metric("total_strain_energy")[side], force * displacement / 2);
      }
      const exit = diff.reports.find((r) => r.artifact === "reached.pair")!;
      close(exit.metrics.find((m) => m.path === "thin_tip_displacement")!.after, 400 / (210e9 * 0.005));
      console.log("tip displacement change (%)", metric("tip_displacement").percent, "exit", exit.changed, "/", exit.compared);
    }
    for (const [id, seed, from, to] of [["B", 160, 320, 640], ["C", 150, 600, 330]] as const) {
      const diff = (await run(id, id === "C", seed)).comparison!;
      assert.ok(diff.branchChanged && diff.incomplete);
      assert.deepEqual(diff.branches.map((branch) => branch.id).sort(), ["target", "target__r2"]);
      assert.deepEqual(diff.unmatched.sort(), ["thick__r2.result", "thin__r2.result"]);
      const exit = diff.reports.find((r) => r.artifact === "reached.pair")!;
      for (const [side, force] of [["before", from], ["after", to]] as const) {
        const tip = force / (210e9 * 0.005);
        close(exit.metrics.find((m) => m.path === "thin_tip_displacement")![side], tip);
        close(exit.metrics.find((m) => m.path === "thin_max_stress")![side], force / 0.005);
        close(exit.metrics.find((m) => m.path === "thin_total_strain_energy")![side], force * tip / 2);
      }
    }
    const policy = limits(), rows: GateRow[] = [];
    const both = [preview("B"), preview("C")];
    assert.equal(await runGate(backend, both, policy, current, (row) => {
      if (row.state !== "pending") rows.push(row);
    }, 100), false);
    assert.equal(gatePassed(both, policy), false);
    assert.deepEqual(rows.map((r) => r.state), ["passed", "passed", "blocked", "blocked", "blocked", "blocked"]);
    assert.deepEqual(rows[2].checks.filter((r) => !r.pass).map((r) => r.field).sort(),
      ["reached.pair/thin_max_stress", "reached.pair/thin_tip_displacement", "target", "target__r2"]);
    for (const row of rows.slice(3)) {
      assert.match(row.receipts[0].message!, /scale must be a finite number/);
      assert.equal(row.receipts[1].status, "completed");
      assert.deepEqual(row.checks, []);
    }
    const revised = [preview("B", "1.1")];
    assert.ok(await runGate(backend, revised, policy, current, ignore, 100));
    assert.ok(gatePassed(revised, policy));
    policy.metrics.push({ artifact: "thin.result", path: "/total_strain_energy", absolute: 1e-12, relativePercent: 1 });
    assert.equal(gatePassed(revised, policy), false);
    const violations: string[] = [];
    assert.equal(await runGate(backend, revised, policy, current, (row) => {
      if (row.state === "blocked") violations.push(...row.checks.filter((r) => !r.pass).map((r) => r.field));
    }, 100), false);
    assert.deepEqual(violations, Array(3).fill("thin.result/total_strain_energy"));
  });
