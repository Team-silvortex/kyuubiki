import assert from "node:assert/strict";
import test from "node:test";
import { defaultFrame2d, defaultThermalFrame2d } from "../../src/components/workbench/workbench-defaults.ts";
import { equalAxisBounds, toSvgPoint } from "../../src/components/workbench/workbench-viewport-core.ts";
import { buildStudyModelPayload, exportProjectBundle } from "../../src/lib/models/modeler-export.ts";
import { parsePlaygroundModel } from "../../src/lib/models/model-import.ts";
import { exportProjectBundleZip, parseProjectBundleFile } from "../../src/lib/projects/project-format.ts";
import { resolveFrame2dJobInput } from "../../src/lib/api/fem-2d-line.ts";
import { ensureFrameModelMaterials } from "../../src/lib/workbench/material-commands.ts";
import { editLoadCases, loadCases, savedLoadCases, restoreLoadCases } from "../../src/lib/workbench/load-cases.ts";
import { createCaseSeries } from "../../src/lib/workbench/load-case-series.ts";
import { measureCaseDifference, packCaseFields } from "../../src/lib/workbench/load-case-fields.ts";
import { applyModelBatch } from "../../src/lib/workbench/model-batch-commands.ts";
import { editSelectionSets, resolveSelectionSet } from "../../src/lib/workbench/selection-sets.ts";
import { modelingFixture } from "../support/modeling-fixtures.ts";

function named() {
  const mesh = modelingFixture(5);
  mesh.nodes[2].load_z = -120;
  return editLoadCases("truss_3d", mesh, { op: "create", name: "Tip" });
}

function solved(model: ReturnType<typeof named>) {
  return {
    max_displacement: 0.003, max_stress: 500,
    nodes: model.nodes.map((node, index) => ({ ...node, index, ux: 0, uy: 0, uz: index === 2 ? -0.003 : 0 })),
    elements: model.elements.map((member, index) => ({ ...member, index, stress: index === 1 ? -500 : 100,
      strain: -1e-6, axial_force: -5 })),
  };
}

test("load case preview: horizontal and vertical members preserve the direction of diagonal displacements", () => {
  for (const [x, y] of [[10, 0], [0, 10], [10, 1]]) {
    const bounds = equalAxisBounds(0, x, 0, y, 1);
    const start = toSvgPoint({ x, y }, bounds);
    const tip = toSvgPoint({ x: x + 0.5, y: y - 0.5 }, bounds);
    assert.ok(tip.x > start.x && tip.y > start.y);
    assert.ok(Math.abs((tip.x - start.x) - (tip.y - start.y)) < 1e-10);
  }
});

test("load case fields: keep signed data only for complete, matching, in-budget plots", () => {
  const model = named(), raw = solved(model);
  const bytes = 8 * (3 * model.nodes.length + 3 * model.elements.length);
  const pack = (value: unknown) => packCaseFields("truss_3d", model, value, bytes);
  assert.equal(packCaseFields("truss_3d", model, raw, bytes - 1), null);
  const packed = pack(raw);
  assert.equal(packed?.displacement[8], -0.003);
  assert.equal(packed?.stress[1], -500);
  assert.equal(packed?.spatial?.force[1], -5);
  const node = raw.nodes[1], member = raw.elements[1];
  for (const invalid of [
    null, { ...raw, max_displacement: 0 }, { ...raw, max_stress: 499 }, { ...raw, max_stress: Infinity },
    { ...raw, nodes: raw.nodes.slice(1) }, { ...raw, elements: raw.elements.slice(1) },
    ...[{ index: 0 }, { x: 0.01 }, { uz: undefined }, { uy: NaN }].map(patch =>
      ({ ...raw, nodes: raw.nodes.map(item => item === node ? { ...node, ...patch } : item) })),
    ...[{ index: 0 }, { node_i: 0 }, { stress: NaN }, { strain: Infinity }, { axial_force: undefined }].map(patch =>
      ({ ...raw, elements: raw.elements.map(item => item === member ? { ...member, ...patch } : item) })),
  ]) assert.equal(pack(invalid), null);
  raw.nodes[1].x += Number.EPSILON;
  assert.ok(pack(raw));
});

test("load case fields: frame colors use nonnegative member maxima rather than signed axial stress", () => {
  const frame = defaultFrame2d;
  const raw = { max_displacement: 0, max_stress: 81,
    nodes: frame.nodes.map((node, index) => ({ ...node, index, ux: 0, uy: 0 })),
    elements: frame.elements.map((elem, index) => ({ ...elem, index, stress: -12, max_combined_stress: 81 })) };
  assert.equal(packCaseFields("frame_2d", frame, raw, 4096)?.stress[0], 81);
  raw.elements[0].max_combined_stress = -81;
  assert.equal(packCaseFields("frame_2d", frame, raw, 4096), null);
});

test("load case difference: subtract each vector and member before finding signed extrema", () => {
  const model = named();
  const a = packCaseFields("truss_3d", model, solved(model), 4096)!;
  const b = structuredClone(a);
  // Equal peak magnitudes, but a change of direction at n2 and a complete reversal on e1.
  b.displacement[8] = 0;
  b.displacement[6] = 0.003;
  b.stress[1] = 500;
  const delta = measureCaseDifference(model, a, b);
  assert.equal(delta.node, "n2");
  assert.equal(delta.member, "e1");
  assert.equal(delta.stress, 1000);
  assert.ok(Math.abs(delta.displacement - Math.SQRT2 * 0.003) < 1e-15);
  assert.deepEqual(measureCaseDifference(model, b, a), { ...delta, stress: -1000 });
  assert.deepEqual(measureCaseDifference(model, a, a), { displacement: 0, node: null, stress: 0, member: null });
  assert.throws(() => measureCaseDifference(model, a, { ...b, stress: b.stress.slice(1) }), /field_mismatch/);
  a.stress[0] = -Number.MAX_VALUE;
  b.stress[0] = Number.MAX_VALUE;
  assert.throws(() => measureCaseDifference(model, a, b), /delta_out_of_range/);
});

test("load case comparison: reject missing fields without dropping the last confirmed view", async () => {
  const model = editLoadCases("truss_3d", named(), { op: "create", name: "Next" });
  const session = createCaseSeries("truss_3d", model);
  const detach = session.attach();
  let id = 0;
  await session.compare(async (_, run) => run(async () => ({
    jobId: String(++id), displacement: 0.003, stress: 500,
    readFields: budget => id === 1 ? packCaseFields("truss_3d", model, solved(model), budget) : null,
  })));
  const single = session.preview("Tip", "deformation");
  for (const mode of ["split", "difference"] as const) {
    assert.throws(() => session.preview("Tip", "stress", { name: "Tip", mode }), /same_case/);
    assert.throws(() => session.preview("Tip", "stress", { name: "Next", mode }), /preview_unavailable/);
    assert.equal(session.getSnapshot().preview, single);
  }
  detach();
});

test("load case preview: isolate buffers, preserve only confirmed rows and invalidate old fields before reruns", async () => {
  const model = editLoadCases("truss_3d", named(), { op: "create", name: "Next" });
  const series = createCaseSeries("truss_3d", model);
  const detach = series.attach();
  const first = { jobId: "1", displacement: 0.003, stress: 500 };
  await assert.rejects(series.compare(async (_, run) => run(async () => {
    assert.throws(() => series.preview("Tip"), /busy/);
    if (series.getSnapshot().rows.length) throw new Error("second solve failed");
    return { ...first, readFields: budget => packCaseFields("truss_3d", model, solved(model), budget) };
  })), /second solve failed/);
  assert.deepEqual(structuredClone(series.getSnapshot()).rows, [{ name: "Tip", ...first, previewable: true }]);
  assert.throws(() => series.preview("Next"), /preview_unavailable/);
  assert.deepEqual(series.preview("Tip", "stress"), { name: "Tip", field: "stress", jobId: "1" });
  assert.equal(series.fieldsFor("1")?.stress[1], -500);
  await series.compare(async (_, run) => run(async () => {
    assert.equal(series.fieldsFor("1"), undefined);
    assert.equal(series.getSnapshot().preview, null);
    series.stop();
    return first;
  }));
  assert.equal(series.getSnapshot().status, "stopped");
  assert.equal(series.getSnapshot().rows[0].previewable, false);
  assert.throws(() => series.preview("Tip"), /preview_unavailable/);
  detach();
  assert.throws(() => series.preview("Tip"), /stale_model/);
});

test("load cases: sparse replacement clears other forces and restraints by stable node ID without restoring old geometry", () => {
  const start = named();
  assert.equal(loadCases(start)[0].conditions.length, 2);
  const nodes = start.nodes.map(node => ({ ...node, x: node.x + 4, load_z: 60, fix_y: true })).reverse();
  const changed = { ...start, nodes };
  const applied = editLoadCases("truss_3d", changed, { op: "apply", name: " tip " });
  assert.deepEqual(applied.nodes, start.nodes.map(node => ({ ...node, x: node.x + 4 })).reverse());
  assert.equal(applied.elements, start.elements);
  assert.equal(editLoadCases("truss_3d", applied, { op: "apply", name: "Tip" }), applied);
  assert.equal(changed.nodes[2].load_z, 60);
  assert.throws(() => editLoadCases("truss_3d", start, { op: "create", name: " TIP " }), /duplicate_name/);
  assert.throws(() => editLoadCases("truss_3d", start, { op: "replace", name: "Other" }), /not_found/);
  const removed = editLoadCases("truss_3d", start, { op: "delete", name: "Tip" });
  assert.equal(removed.nodes, start.nodes);
  assert.deepEqual(savedLoadCases(removed), {});
});

test("load cases: deleted support and load IDs never resurrect; an incomplete series submits no jobs", async () => {
  const before = named();
  const deleted = applyModelBatch(before, {
    query: { kind: "indices", indices: [0, 2] }, operation: { kind: "delete", confirmDelete: true },
  }).model;
  assert.equal(loadCases(deleted)[0].missing, 2);
  const reused = modelingFixture(5);
  restoreLoadCases("truss_3d", reused, JSON.parse(JSON.stringify(savedLoadCases(deleted))).load_cases);
  assert.throws(() => editLoadCases("truss_3d", reused, { op: "apply", name: "Tip" }), /incomplete/);
  const session = createCaseSeries("truss_3d", reused);
  const detach = session.attach();
  await assert.rejects(session.compare(async () => assert.fail("submitted an incomplete case")), /incomplete/);
  detach();
  const repaired = editLoadCases("truss_3d", reused, { op: "replace", name: "Tip" });
  assert.equal(loadCases(repaired)[0].missing, 0);
  assert.equal(loadCases(before)[0].conditions.length, 2);
});

test("load cases: reject partial or ambiguous archives without applying a valid prefix", () => {
  const dest = modelingFixture(5);
  const first = loadCases(named())[0];
  const bc = first.conditions[0];
  for (const invalid of [{ name: "tip" }, { missing: -1 }, { conditions: [bc, bc] }, { conditions: [{ ...bc, id: "x" }] },
    { conditions: [{ ...bc, load_x: NaN }] }, { conditions: [{ ...bc, x: 123 }] }, { conditions: [{ ...bc, fix_z: 1 }] }]) {
    assert.throws(() => restoreLoadCases("truss_3d", dest, {
      schema_version: 1, entries: [first, { ...first, name: "second", ...invalid }],
    }), /load_case:/);
    assert.deepEqual(loadCases(dest), []);
  }
});

test("load cases: a frame archive keeps named sets, moments and rotation supports separate from the active draft", async () => {
  const frame = editSelectionSets(defaultFrame2d, { op: "create", target: { kind: "node", indices: [1, 2] }, name: "Top" });
  const nodes = frame.nodes.map((node, i) => i === 1 ? { ...node, moment_z: -123, fix_rz: true } : node);
  const first = editLoadCases("frame_2d", { ...frame, nodes }, { op: "create", name: "A" });
  const working = editLoadCases("frame_2d", { ...first, nodes: frame.nodes }, { op: "create", name: "B" });
  const serialize = (model: typeof working) => buildStudyModelPayload("frame_2d",
    { name: "Portal", material: "210", youngsModulusGpa: 210, frame: model });
  const time = "2026-12-12T00:00:00.000Z";
  const project = { name: "Portal", project_id: "p", inserted_at: time, updated_at: time };
  const payload = serialize(first);
  const model = { ...project, model_id: "m", kind: "frame_2d", payload, model_schema_version: String(payload.model_schema_version) };
  const archive = exportProjectBundle({ project, models: [model], activeModelId: "m", activeVersionId: "v",
    modelVersions: [{ ...model, version_id: "v", version_number: 1 }], workspaceSnapshot: serialize(working) });
  const file = new File([await exportProjectBundleZip(archive)], "loads.kyuubiki");
  const zip = await parseProjectBundleFile(file);
  for (const [data, expected] of [[zip.workspace_snapshot, 2], [zip.model_versions[0].payload, 1]] as const) {
    const parsed = parsePlaygroundModel(JSON.stringify(data));
    assert.ok(parsed.kind === "frame_2d");
    assert.equal(loadCases(parsed.model).length, expected);
    const applied = editLoadCases("frame_2d", parsed.model, { op: "apply", name: "A" });
    assert.deepEqual(resolveSelectionSet(applied, "Top").indices, [1, 2]);
    assert.equal(applied.nodes[1].moment_z, -123);
    assert.equal(applied.nodes[1].fix_rz, true);
    assert.doesNotMatch(JSON.stringify(resolveFrame2dJobInput(applied)), /selection_sets|load_cases|Top/);
    if (expected === 2) {
      const restored = editLoadCases("frame_2d", applied, { op: "apply", name: "B" });
      assert.equal(restored.nodes[1].moment_z, 0);
      assert.equal(restored.nodes[1].fix_rz, false);
    }
  }
});

test("frame material import: unbound members retain their modulus and explicit links resolve from the library", () => {
  for (const kind of ["frame_2d", "thermal_frame_2d"] as const) {
    const base = kind === "frame_2d" ? defaultFrame2d : defaultThermalFrame2d;
    const elements = base.elements.map((e, i) => ({ ...e, youngs_modulus: 200e9, material_id: i ? "mat-1" : undefined }));
    const parsed = parsePlaygroundModel(JSON.stringify({ ...base, kind, name: "mixed", material: "210",
      youngs_modulus_gpa: 210, elements }));
    assert.ok(parsed.kind === "frame_2d" || parsed.kind === "thermal_frame_2d");
    const resolved = resolveFrame2dJobInput(ensureFrameModelMaterials(parsed.model, "210"));
    assert.deepEqual(resolved.elements.map(e => e.youngs_modulus), [200e9, 210e9, 210e9]);
  }
});

test("load cases: superseding the editor while solving blocks late rows and subsequent submissions", async () => {
  const model = editLoadCases("truss_3d", named(), { op: "create", name: "B" });
  const session = createCaseSeries("truss_3d", model);
  const detach = session.attach();
  let submitted = 0;
  await assert.rejects(session.compare(async (_, run) => run(async () => {
    submitted++;
    detach();
    return { jobId: "late", displacement: 0, stress: 0 };
  })), /stale_model/);
  assert.equal(submitted, 1);
  assert.deepEqual(session.getSnapshot().rows, []);
});

test("load cases: invalid peaks or duplicate job IDs never become successful comparisons", async () => {
  const model = editLoadCases("truss_3d", named(), { op: "create", name: "B" });
  for (const stress of [-1, Infinity, NaN, 123]) {
    const session = createCaseSeries("truss_3d", model);
    const detach = session.attach();
    await assert.rejects(session.compare(async (_, run) => run(async () =>
      ({ jobId: "same", displacement: 0, stress }))), /invalid_result/);
    assert.equal(session.getSnapshot().rows.length, stress === 123 ? 1 : 0);
    assert.equal(session.getSnapshot().status, "failed");
    detach();
  }
});
