import test from "node:test";
import assert from "node:assert/strict";
import { loadSweepVisit, type SweepGrant } from "../../src/lib/scripting/leselang-load-sweep.ts";
import { createCaseSeries } from "../../src/lib/workbench/load-case-series.ts";
import { editLoadCases } from "../../src/lib/workbench/load-cases.ts";

const ctx = { signal: new AbortController().signal, commit: <T>(action: () => T) => action() };
function harness() {
  const model = {
    nodes: [0, 1].map(i => ({ id: "p" + i, x: i, load_y: -2*i, moment_z: i*0.125, fix_rz: !i, fix_y: !i })),
    elements: [{ id: "b", node_i: 0, node_j: 1, youngs_modulus: 69e9, moment_of_inertia: 1e-6,
      section_modulus: 1e-4, distributed_load_y: -4 }],
  };
  const first = editLoadCases("beam_1d", model, { op: "create", name: "existing" });
  let series = createCaseSeries("beam_1d", first);
  const initial = series;
  initial.attach();
  const log: string[] = [];
  let fresh = true, project = "p", fault = "";
  const host = {
    surface: "workbench" as const,
    state: () => ({ studyKind: series.kind, selectedProjectId: project, selectedModelId: "m", selectedVersionId: "v",
      loadCaseBatch: series.summary() }),
    async invoke(action: string, payload: Record<string, unknown>) {
      log.push(action);
      series.assertScope(payload);
      if (action === "state/listLoadCases") return {
        cases: series.entries.map(e => ({ name: e.name, missing: e.missing, count: e.conditions.length,
          loadedMembers: fault === "missing" ? 0 : e.member_loads?.length })),
        progress: series.getSnapshot(),
      };
      assert.equal(action, "state/createLoadSweep");
      assert.deepEqual(payload, { contextId: initial.summary().contextId, runId: null, name: "Motion", factors: [-1,0,1] });
      const edited = editLoadCases("beam_1d", first, { op: "sweep", name: "Motion", factors: payload.factors });
      if (fault === "changed") edited.elements = model.elements.slice();
      series = createCaseSeries("beam_1d", edited);
      series.attach();
      const names = series.entries.slice(1).map(e => e.name);
      if (fault === "drift") series.entries[1].conditions[1].moment_z = 0;
      if (fault === "lost") throw Error("reply lost");
      if (fault === "interrupt") fresh = false;
      return { changed: true, names: fault === "names" ? names.reverse() : names };
    },
  };
  const allowed = [-1,0,1,2];
  const grant = { prefix: "Motion", count: 3, allowed, required: [0,1], contextId: initial.summary().contextId };
  return {
    initial, log, grant, series: () => series, fresh: () => { fresh = false; },
    visit: (patch?: Partial<SweepGrant>) => loadSweepVisit(host, () => series, { ...grant, ...patch }, () => fresh),
    drift: () => { project = "other"; },
    change: () => { series = createCaseSeries("beam_1d", first); series.attach(); },
    fault: (name: string) => { fault = name; },
  };
}

function propose(visit: ReturnType<typeof loadSweepVisit>, text = "[-1,0,1]") {
  const step = visit.open();
  const { factors, propose_sweep, receipt } = step.controls;
  factors.setText!(text, ctx);
  propose_sweep.click!(ctx);
  return { step, value: receipt.read().value };
}

test("A sweep preview never edits; confirming once preserves the working load, supports and existing case", async () => {
  const t = harness(), v = t.visit();
  t.grant.allowed[0] = 3;
  const { step, value } = propose(v);
  assert.deepEqual(step.card().allowed, [-1,0,1,2]);
  assert.deepEqual(Object.keys(step.controls).sort(), ["factors","propose_sweep","receipt"]);
  assert.deepEqual(JSON.parse(value).added, ["Motion ×-1","Motion ×0","Motion ×1"]);
  assert.throws(() => v.observe(), /unconfirmed/);
  await assert.rejects(step.confirm(value+" "), /receipt/);
  assert.deepEqual(t.log, []);
  const commit = step.confirm(value);
  await assert.rejects(step.confirm(value), /expired/);
  const received = await commit;
  assert.equal(v.observe().receipt.read().value, received);
  assert.deepEqual(t.log, ["state/createLoadSweep","state/listLoadCases"]);
  assert.equal(t.series().entries[0], t.initial.entries[0]);
  assert.equal(t.series().entries[1].conditions[1].moment_z, -0.125);
  assert.equal(t.series().entries[1].member_loads![0].distributed_load_y, 4);
  assert.equal(t.series().entries[2].conditions.length, 1);
  assert.equal(t.series().entries[2].conditions[0].fix_rz, true);
  const observe = v.observe();
  t.change();
  assert.throws(() => observe.receipt.read(), /expired/);
});

test("Sweep cannot overwrite names, escape the initial grant or submit an old preview after repair", async () => {
  const t = harness();
  for (const patch of [{ count: 4.1 }, { count: 25 }, { allowed: [1,1,2] }, { required: [4] },
    { allowed: [0,1,Infinity] }, { prefix: " " }, { contextId: "other" }]) {
    assert.throws(() => t.visit(patch), /sweep:/);
  }
  for (const text of ["[3,0,1]", "[-1,0,0,1]", "[-1,0,0]", "[0,1,3]", "[0,1,-1]", "[-1,1,2]", "oops", "[-1,0,\"1\"]"]) {
    const t1 = t.visit(), first = propose(t1, text);
    assert.equal(JSON.parse(first.value).phase, "rejected");
    await assert.rejects(first.step.confirm(first.value), /receipt/);
    const ok = propose(t1);
    await assert.rejects(first.step.confirm(ok.value), /expired/);
    assert.equal(JSON.parse(ok.value).phase, "prepared");
    t1.close();
  }
  assert.deepEqual(t.log, []);
});

test("Sweep stops before dispatch on manual takeover, model reselection, project change or closure", async () => {
  for (const event of ["fresh", "change", "drift", "close"] as const) {
    const t = harness(), visit = t.visit(), { step, value } = propose(visit);
    if (event === "close") visit.close();
    else t[event]();
    await assert.rejects(step.confirm(value), /sweep:/);
    assert.deepEqual(t.log, []);
  }
});

test("Post-dispatch interruption, altered boundary, ambiguous reply or missing members never authorize a retry", async () => {
  for (const issue of ["lost","interrupt","names","drift","changed","missing"]) {
    const t = harness(), visit = t.visit(), { step, value } = propose(visit);
    t.fault(issue);
    await assert.rejects(step.confirm(value), /unconfirmed_check_cases/);
    await assert.rejects(step.confirm(value), /expired/);
    assert.throws(() => visit.observe(), /unconfirmed/);
    assert.throws(() => visit.open(), /closed/);
    assert.equal(t.log.filter(a => a === "state/createLoadSweep").length, 1);
  }
});

test("Stale proposals, exhausted repair budgets and duplicate case names are refused", async () => {
  const t = harness(), visit = t.visit();
  const first = propose(visit);
  propose(visit);
  const last = propose(visit);
  assert.throws(() => visit.open(), /closed/);
  await assert.rejects(first.step.confirm(first.value), /expired/);
  await last.step.confirm(last.value);
  const fresh = t.visit({ contextId: t.series().summary().contextId });
  assert.throws(() => propose(fresh), /duplicate_name/);
  assert.equal(t.log.length, 2);
});
