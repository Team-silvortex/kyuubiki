import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { WorkflowGraphDefinition as Graph, WorkflowResultPanel as Panel, WorkflowResultItem as Item } from "../../src/lib/api/workflow-types.ts";
import { executionGraph } from "../../src/lib/workbench/workflow-executable.ts";
import { hasSolidView, resultHints, sourceChoices } from "../../src/lib/workbench/workflow-result-fields.ts";
import { bindSource, newItem } from "../../src/components/workbench/workflow/run-panel/results/bindings.ts";
import { clearGroups } from "../../src/components/workbench/workflow/subgraph/operations.ts";
import { validSubgraphs } from "../../src/components/workbench/workflow/subgraph/model.ts";
import { createWorkflowBackendService, type WorkbenchWorkflowBackendTransport } from "../../src/lib/workbench/workflow-backend-service-core.ts";
import {
  convertQuantity, displayUnits, invalidResultIndex, knownSource, readQuantity, resultLimits, resultPorts, validResultPanel, withResultPanel,
} from "../../src/lib/workbench/workflow-result-panel.ts";
import { canPresent, publicGroups, runInputs } from "../../src/components/workbench/workflow/run-panel/model.ts";
import { chartAxis, readPoints, removePoint, suggestPaths } from "../../src/components/workbench/workflow/run-panel/results/quantities.ts";
import { prepareSurface, previewBudget, type SolidItem } from "../../src/components/workbench/workflow/run-panel/results/solid.ts";
import { home, rasterize } from "../../src/components/workbench/workflow/run-panel/results/render.ts";
import { fraction, nearest, readSeries, rowOptions, type ProfileItem } from "../../src/components/workbench/workflow/run-panel/results/curve.ts";
import { asWorkflowGraphDefinition } from "../../src/components/workbench/workflow/workbench-workflow-builder-import.ts";
import { validateWorkflowGraphDefinition } from "../../src/components/workbench/workflow/workbench-workflow-builder-validation.ts";
import { asWorkflowPackage, buildWorkflowPackage } from "../../src/components/workbench/workflow/workbench-workflow-package.ts";
import { buildExportedWorkflowPackage, parseImportedWorkflowPayload } from "../../src/components/workbench/workflow/workbench-workflow-package-adapter.ts";

const example = (key = "solid-adjacent-faces") => JSON.parse(readFileSync(new URL(
  "../../../../docs/assets/workflows/" + key + ".workflow-package.json", import.meta.url,
), "utf8"));
const solid = example().workflow;
const spec: Panel = solid.editor_results;
const view = spec.items.find(i => i.kind === "solid3d") as SolidItem;
const graph: Graph = solid.graph;
const workflow = { id: graph.id, graph, name: "Solid", summary: "", version: "1", entry_inputs: [], output_artifacts: [] };

test("an output-only surface round trips without public controls or a changed execution graph", async () => {
  const original = structuredClone(graph);
  assert.equal(canPresent(graph), false);
  const draft = withResultPanel(graph, spec);
  assert.ok(canPresent(draft));
  assert.deepEqual(publicGroups(draft), []);
  const pkg = buildWorkflowPackage({ graph: draft, workflow });
  assert.deepEqual(pkg.workflow.graph, graph);
  assert.notEqual(pkg.workflow.editor_results, spec);
  assert.deepEqual(parseImportedWorkflowPayload(pkg)?.graph, draft);
  assert.deepEqual(withResultPanel(draft), original);
  assert.deepEqual(executionGraph(draft), original);
  const seen: Graph[] = [];
  const transport: Partial<WorkbenchWorkflowBackendTransport> = {
    async preflightWorkflow({ workflow }) {
      seen.push(workflow.graph!);
      return { schema_version: "v1", workflow_id: workflow.id, ok: true, status: "ready", issues: [] };
    },
    async submitGraphJob(request) { seen.push(request); throw Error("recorded"); },
  };
  const service = createWorkflowBackendService(transport as WorkbenchWorkflowBackendTransport);
  await service.preflightWorkflow({ workflow: { ...workflow, graph: draft } });
  await assert.rejects(service.submitWorkflow({ workflowId: graph.id, graph: draft, inputArtifacts: {} }), /recorded/);
  assert.deepEqual(seen, [original, original]);
  assert.deepEqual(graph, original);
});

test("repairing broken groups preserves independent result declarations, including on a package round trip", () => {
  for (const key of ["bar-load-ramp", "solid-adjacent-faces", "parallel-bars"]) {
    const pkg = example(key);
    const source = parseImportedWorkflowPayload(pkg)!.graph;
    const broken = { ...source, editor_subgraphs: [{ id: "broken", name: "Broken", members: ["missing"],
      parameters: [], inputs: [], outputs: [] }] };
    assert.equal(validSubgraphs(broken), false);
    const repaired = clearGroups(broken);
    assert.ok(canPresent(repaired));
    assert.equal(repaired.editor_subgraphs, undefined);
    assert.equal(broken.editor_subgraphs.length, 1, "undo still owns the original");
    assert.equal(repaired.editor_results, source.editor_results);
    assert.deepEqual(executionGraph(repaired), pkg.workflow.graph);
    const portable = buildWorkflowPackage({ graph: repaired, workflow: { ...workflow, id: repaired.id } });
    assert.deepEqual(parseImportedWorkflowPayload(portable)?.graph.editor_results, source.editor_results);
    assert.deepEqual(withResultPanel(source).editor_subgraphs, source.editor_subgraphs);
  }
});

test("packages accept only host widgets and unique, well-typed bindings to final ports", () => {
  const metric = spec.items[0], bars = spec.items[3];
  const one = (...items: unknown[]) => ({ version: 1, items });
  const point = { label: "X", path: "/x" };
  for (const value of [
    null, {}, [], { ...spec, version: 2 }, { ...spec, html: "invalid" }, one(), one(metric, metric),
    one(...Array.from({ length: resultLimits.items + 1 }, (_, i) => ({ ...metric, title: String(i) }))),
    one({ ...metric, output: "solid.result" }), one({ ...metric, title: " " }), one({ ...metric, kind: "script" }),
    one({ ...metric, url: "invalid" }), one({ ...metric, unit: "MPa" }), one({ ...metric, unit: "nm", source_unit: "mm" }),
    one({ ...metric, path: "/__proto__/val" }), one({ ...metric, path: "/elements/*/stress" }),
    one({ ...metric, path: "field" }), one({ ...metric, path: "/a~3b" }), one({ ...metric, path: "/a".repeat(17) }),
    one({ ...bars, points: [point] }), one({ ...bars, points: [point, point] }),
    one({ ...bars, points: [point, { ...point, label: "Y" }] }),
    one({ ...view, field: "unknown" }), one({ ...view, unit: "Pa" }), one({ ...view, deformation_scale: -1 }),
    one({ ...view, deformation_scale: Infinity }), one({ ...view, deformation_scale: 1e15 }),
    one(view, { ...view, title: "b" }, { ...view, title: "c" }),
  ]) {
    assert.equal(validResultPanel(graph, value), false, JSON.stringify(value));
    const pkt = example();
    pkt.workflow.editor_results = value;
    assert.equal(asWorkflowPackage(pkt), null);
    assert.equal(parseImportedWorkflowPayload({ ...graph, ...pkt }), null, "no fallback to a second graph");
    assert.equal(asWorkflowGraphDefinition({ ...graph, editor_results: value }), null);
  }
  const nested = example();
  nested.workflow.graph.editor_results = spec;
  assert.equal(asWorkflowPackage(nested), null);
  const pair = example("bar-load-ramp");
  pair.workflow.editor_results = one({ ...view, output: "reached.pair" });
  assert.equal(parseImportedWorkflowPayload(pair), null);
  const stale = { ...graph, editor_results: spec, nodes: graph.nodes.filter(n => n.kind !== "output") };
  assert.equal(canPresent(stale), false);
  assert.equal(validateWorkflowGraphDefinition(stale, [], [])[0].id, "editor-results");
  assert.throws(() => buildWorkflowPackage({ graph: stale, workflow }), /result panel/);
});

test("measure exact final-output pointers, including vectors and keys outside the automatic preview", () => {
  const mesh: unknown[] = new Array(1_000_000);
  Object.defineProperty(mesh, 0, { get() { throw Error("do not enumerate a mesh"); } });
  mesh[999999] = { ux: 4.5e-9 };
  const payload = { nodes: mesh, equilibrium: { applied_force: [16, -6, 2] }, "a/b~": 42, a: "1", b: false };
  assert.equal(readQuantity(payload, "/a~1b~0"), 42);
  assert.equal(readQuantity(payload, "/nodes/999999/ux"), 4.5e-9);
  assert.equal(readQuantity(Object.create({ xyz: 1 }), "/xyz"), undefined);
  assert.equal(readQuantity({ x: Infinity }, "/x"), undefined);
  for (const path of ["/a", "/b", "/equilibrium/applied_force/01", "/nodes/length", "/nodes/2/ux", "/nodes/-1"])
    assert.equal(readQuantity(payload, path), undefined);
  assert.ok(suggestPaths(payload).includes("/equilibrium/applied_force/1"));
  assert.ok(!suggestPaths(payload).some(s => s.includes("nodes")));
  const bars = spec.items[3];
  assert.ok(bars.kind === "bars");
  assert.deepEqual(readPoints(bars, payload), { missing: "/equilibrium/reaction_force/0" });
  const points = readPoints({ ...bars, kind: "line", unit: "mN" }, { equilibrium: { reaction_force: [-16, 6, 0] } });
  assert.deepEqual(points.readings?.map(r => r.value), [-16000, 6000, 0]);
  const axis = chartAxis(points.readings!);
  assert.deepEqual(axis.positions, [0, 1, axis.zero]);
  const extreme = [-Number.MAX_VALUE, 0, Number.MAX_VALUE].map((value, i) => ({ ...points.readings![i], value }));
  assert.deepEqual(chartAxis(extreme).positions, [0, 0.5, 1]);
  assert.deepEqual(chartAxis([extreme[1], extreme[1]]), { zero: 0.5, positions: [0.5, 0.5] });
});

test("conversion is dimensional, finite and does not round the stored data", () => {
  assert.equal(convertQuantity(3.1e-9, "m", "nm"), 3.1);
  assert.equal(convertQuantity(1, "kN", "mN"), 1e6);
  assert.equal(convertQuantity(1e-9, "m³", "mm³"), 1);
  assert.equal(convertQuantity(273.15, "K", "°C"), 0);
  assert.equal(convertQuantity(0, "°C", "K"), 273.15);
  assert.equal(convertQuantity(0, "Pa", "MPa"), 0);
  assert.equal(convertQuantity(0.25, "1", "%"), 25);
  assert.equal(convertQuantity(1000, "Pa", "J/m³"), undefined);
  assert.equal(convertQuantity(Number.MAX_VALUE, "m", "nm"), undefined);
  assert.equal(convertQuantity(Number.MIN_VALUE, "mm", "m"), undefined);
  assert.deepEqual(displayUnits("constructor"), []);
  assert.deepEqual(displayUnits("kPa"), ["Pa", "kPa", "MPa", "GPa"]);
  const i: Item = { ...spec.items[0], kind: "metric", path: "/a", unit: "m", source_unit: "m" };
  assert.equal(validResultPanel(graph, { version: 1, items: [i, { ...i, title: "b", source_unit: "mm" }] }), false);
});

test("a curve and a scalar must agree on their shared readings, independent of declaration order", () => {
  const { graph: bar, editor_results } = example("bar-load-ramp").workflow;
  const xy: ProfileItem = editor_results.items[2];
  const point = { kind: "metric", output: xy.output, title: "Station", path: "/thin_nodes/1/x", source_unit: "m", unit: "cm" };
  const ports = resultPorts(bar);
  assert.equal(invalidResultIndex(ports, [xy, point]), -1);
  const wrong = { ...point, source_unit: "mm" };
  assert.equal(invalidResultIndex(ports, [xy, wrong]), 1);
  assert.equal(invalidResultIndex(ports, [wrong, xy]), 1);
  assert.equal(invalidResultIndex(ports, [xy, { ...wrong, path: "/thin_nodes/0/displacement" }]), 1);
  assert.equal(invalidResultIndex(ports, [xy, { ...wrong, output: "exhausted.pair" }]), -1);
  assert.equal(invalidResultIndex(ports, [xy, { ...wrong, path: "/thick_nodes/1/x" }]), -1);
});

test("only exact, typed mechanical fields have a host-provided source unit", () => {
  assert.equal(knownSource("result/solid_tetra_3d", "/nodes/1/reaction_x"), "N");
  assert.equal(knownSource("result/solid_tetra_3d", "/elements/0/stress_x"), "Pa");
  assert.equal(knownSource("result/solid_tetra_3d", "/strain_energy_density", "/elements"), "J/m³");
  assert.equal(knownSource("result/bar_1d", "/tip_displacement"), "m");
  assert.equal(knownSource("result/bar_1d", "/displacement", "/nodes"), "m");
  assert.equal(knownSource("artifact/pair", "/tip_displacement"), undefined);
  assert.equal(knownSource("result/bar_1d", "/stress/other", "/elements"), undefined);
  const { editor_results } = example("bar-load-ramp").workflow;
  const xy = { ...editor_results.items[2], output: "bar.result", path: "/nodes" };
  const ports = new Map([["bar.result", "result/bar_1d"]]);
  assert.equal(invalidResultIndex(ports, [xy]), -1);
  assert.equal(invalidResultIndex(ports, [{ ...xy, x_source_unit: "mm" }]), 0);
  assert.equal(invalidResultIndex(ports, [{ ...xy, source_unit: "µm" }]), 0);
});

test("the authoring vocabulary is keyed by exact native artifact and field, not UI or workflow names", () => {
  for (const [type, path, unit] of [
    ["beam_1d", "/max_moment", "N·m"], ["beam_1d", "/nodes/2/rz", "rad"],
    ["beam_1d", "/elements/12/max_bending_stress", "Pa"],
    ["truss_2d", "/nodes/4/uy", "m"], ["truss_3d", "/nodes/4/uz", "m"],
    ["truss_3d", "/elements/12/axial_force", "N"], ["heat_bar_1d", "/nodes/0/heat_load", "W"],
    ["heat_bar_1d", "/elements/0/temperature_gradient", "K/m"],
  ]) {
    const id = "result/" + type;
    assert.equal(knownSource(id, path), unit);
    assert.ok(displayUnits(unit).includes(unit));
    assert.equal(knownSource(id + "_other", path), undefined);
    assert.equal(knownSource(id, "/input" + path), undefined);
  }
  assert.equal(knownSource("result/truss_2d", "/nodes/4/uz"), undefined);
  assert.equal(knownSource("result/truss_3d", "/elements/00/stress"), undefined);
  assert.equal(knownSource("result/truss_3d", "/stress", "/elements"), "Pa");
  assert.equal(knownSource("result/truss_3d", "/constructor"), undefined);
  assert.equal(knownSource("result/beam_1d", "/max_rotation"), "rad");
  assert.equal(convertQuantity(0.004, "rad", "mrad"), 4);
  assert.equal(convertQuantity(225, "K/m", "K/mm"), 0.225);
  assert.equal(convertQuantity(1, "K/m", "°C"), undefined);
  assert.equal(hasSolidView("result/truss_3d"), false);
  assert.equal(resultHints("result/unknown"), undefined);
});

test("the heat panel cannot mix temperature origins or guess Celsius and remains separate from a solver", () => {
  const imported = parseImportedWorkflowPayload(example("conduction-two-sections"))!;
  assert.ok(imported && !imported.error && canPresent(imported.graph));
  assert.deepEqual(publicGroups(imported.graph), []);
  assert.equal(runInputs(imported.graph, imported.inputArtifactTexts!).missing, undefined);
  assert.equal(Object.hasOwn(executionGraph(imported.graph), "editor_results"), false);
  const ports = resultPorts(imported.graph);
  const [peak, flux, curve] = imported.graph.editor_results!.items;
  const type = ports.get(peak.output);
  assert.equal(type, "result/heat_bar_1d");
  assert.equal(knownSource(type, "/max_temperature"), undefined);
  assert.deepEqual(sourceChoices(type, "/temperature", "/nodes"), ["°C", "K"]);
  assert.equal(invalidResultIndex(ports, [peak, flux, curve]), -1);
  assert.equal(invalidResultIndex(ports, [{ ...peak, unit: "K" }, curve]), -1);
  assert.equal(invalidResultIndex(ports, [peak, { ...curve, source_unit: "K" }]), 1);
  assert.equal(invalidResultIndex(ports, [curve, { ...peak, source_unit: "K" }]), 1);
  assert.equal(invalidResultIndex(ports, [{ ...peak, source_unit: "Pa", unit: "Pa" }]), 0);
  assert.equal(invalidResultIndex(ports, [{ ...flux, source_unit: "kW/m²" }]), 0);
  const paths = new Map([[peak.output, resultHints(type)!.paths]]);
  const metric = bindSource(newItem("metric", peak.output, {ports, paths}, "Flux"), type);
  assert.ok(metric.kind === "metric");
  assert.equal(metric.source_unit, "W/m²");
  for (const path of ["/unfamiliar", "/max_temperature"]) {
    const next = bindSource({ ...metric, path }, type, metric);
    assert.ok(next.kind === "metric");
    assert.equal(next.source_unit, "");
    assert.equal(invalidResultIndex(ports, [next]), 0);
  }
  const profile = bindSource(newItem("xy", peak.output, {ports, paths}, "Along rod"), type);
  assert.ok(profile.kind === "xy");
  assert.equal(profile.x_source_unit, "m");
  assert.equal(profile.source_unit, "");
  assert.equal(profile.y_path, "/temperature");
});

test("one chart compares unlike source units from active outputs only; removal preserves each binding", () => {
  const ports = new Map([["small.out", "artifact/pair"], ["large.out", "result/bar_1d"]]);
  const chart: Extract<Item, { kind: "bars" | "line" }> = {
    kind: "bars", title: "Displacement", output: "small.out", source_unit: "mm", unit: "µm", points: [
      { path: "/tip_displacement", label: "A" },
      { path: "/tip_displacement", label: "B", output: "large.out", source_unit: "m" },
      { path: "/other", label: "C" },
    ],
  };
  const a = { tip_displacement: 2, other: -0.125 }, b = { tip_displacement: 0.001 };
  const lookup = (id: string) => id === "small.out" ? a : id === "large.out" ? b : undefined;
  assert.equal(invalidResultIndex(ports, [chart]), -1);
  const result = readPoints(chart, a, lookup);
  assert.deepEqual(result.readings?.map(r => r.value), [2000, 1000, -125]);
  assert.deepEqual(readPoints(chart, a), { missing: "/tip_displacement", output: "large.out" });
  const line = removePoint({ ...chart, kind: "line" }, 0);
  assert.equal(invalidResultIndex(ports, [line]), -1);
  assert.equal(line.output, "large.out");
  assert.equal(line.source_unit, "m");
  assert.deepEqual(readPoints(line, b, lookup).readings, result.readings?.slice(1));
  assert.equal(chart.output, "small.out");
  assert.deepEqual(bindSource(line, "artifact/unlisted", chart), line);
  const renamed = { ...chart, points: chart.points.map(p => ({ ...p, label: p.label + "!" })) };
  assert.deepEqual(bindSource(renamed, "artifact/pair", chart), renamed);
  const rebound = bindSource({ ...chart, points: chart.points.map((p, i) =>
    i === 2 ? { ...p, path: "/custom" } : p) }, "artifact/pair", chart);
  assert.ok(rebound.kind === "bars");
  assert.equal(rebound.source_unit, "");
  assert.equal(rebound.unit, "");
  assert.equal(invalidResultIndex(ports, [rebound]), 0);
  assert.equal(rebound.points[1].source_unit, "m");
  for (const changes of [
    { source_unit: "mm" }, { source_unit: "Pa" }, { output: "unknown" },
    { output: "small.out", source_unit: "mm" }, { source_unit: undefined }, { script: "unknown" },
  ]) {
    const points = [chart.points[0], { ...chart.points[1], ...changes }];
    assert.equal(invalidResultIndex(ports, [{ ...chart, points }]), 0);
  }
});

test("a result template can travel empty, but incomplete or invalid inputs stay blocked", () => {
  const sample = example("parallel-bars").workflow;
  const imported = parseImportedWorkflowPayload(example("parallel-bars"));
  assert.ok(imported && !imported.error);
  assert.equal(runInputs(imported.graph, imported.inputArtifactTexts!).missing, undefined);
  assert.ok(imported.graph.nodes.every(n => !n.placement_tags?.length));
  const make = (inputArtifactTexts: Record<string, string>) => buildExportedWorkflowPackage({
    graph: imported.graph, workflow, inputArtifactTexts,
  });
  const blank = make({ thin: "", thick: "  " });
  assert.deepEqual(blank.runtime_manifest.included_input_text_node_ids, []);
  assert.deepEqual(blank.runtime_manifest.sample_input_node_ids, ["thick", "thin"]);
  const reopened = parseImportedWorkflowPayload(blank);
  assert.ok(reopened && !reopened.error);
  assert.deepEqual(reopened.graph.editor_results, sample.editor_results);
  assert.deepEqual(reopened.inputArtifactTexts, {});
  assert.ok(runInputs(reopened.graph, reopened.inputArtifactTexts!).missing);
  for (const thick of ["", "{"]) {
    const broken = make({ thin: sample.input_artifact_texts.thin, thick });
    assert.match(parseImportedWorkflowPayload(broken)!.error!, /warning at thick/);
  }
});

function twoCells() {
  const nodes = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, -1]].map(([x, y, z], index) => ({
    x, y, z, index, id: "n" + index, ux: 0, uy: 0, uz: index === 3 ? 0.001 : 0,
    displacement_magnitude: index === 3 ? 0.001 : 0,
  }));
  const elements = [3, 4].map((node_d, index) => ({
    node_a: 0, node_b: 1, node_c: 2, node_d, index, id: "e" + index, von_mises_stress: (index + 1) * 1e6,
  }));
  return { element_order: "P1", nodes, elements, input: structuredClone({ nodes, elements }) };
}

test("XY charts preserve physical spacing without sorting or interpolating missing samples", () => {
  const draft = parseImportedWorkflowPayload(example("bar-load-ramp"))!.graph;
  const xy = draft.editor_results!.items.find(i => i.kind === "xy") as ProfileItem;
  const rows = [0, 0.1, 1].map(x => ({ x, displacement: x / 1e6 }));
  const payload = { thin_nodes: rows };
  const read = readSeries(xy, payload);
  assert.ok("series" in read);
  assert.deepEqual(rowOptions(payload).get("/thin_nodes"), ["/x", "/displacement"]);
  const { points, left, right } = read.series;
  assert.equal(fraction(points[1].x, left, right), 0.1);
  assert.equal(fraction(0, -Number.MAX_VALUE, Number.MAX_VALUE), 0.5);
  assert.equal(nearest(points, 101), 1);
  assert.deepEqual([points[2].x, points[2].y], [1000, 1]);
  for (const thin_nodes of [
    rows.slice().reverse(), [rows[0], rows[0]], [rows[0]], [rows[0], { x: 1 }], [rows[0], { x: 1, displacement: "1" }],
    Array(resultLimits.rows + 1), [rows[0], { x: Number.MAX_VALUE, displacement: 0 }],
  ]) assert.ok("missing" in readSeries(xy, { thin_nodes }));
  for (const patch of [{ x_unit: "kJ" }, { x_path: "/x/*" }, { y_path: "" }, { path: "/constructor" }])
    assert.equal(validResultPanel(draft, { version: 1, items: [{ ...xy, ...patch }] }), false);
});

test("P1 preview removes the shared face, preserves stress jumps and uses the measured displacement", () => {
  const raw = twoCells();
  const motion = prepareSurface(raw, { ...view, deformation_scale: 1, unit: "mm" });
  assert.ok("surface" in motion);
  assert.deepEqual(motion.surface.values, [0, 0, 0, 1, 0]);
  assert.equal(motion.surface.faces.length, 6);
  assert.ok(!motion.surface.faces.some(f => f.nodes.join() === "0,1,2"));
  const stress = prepareSurface(raw, { ...view, field: "von_mises_stress", deformation_scale: 0, unit: "MPa" });
  assert.ok("surface" in stress);
  assert.deepEqual(stress.surface.values, [1, 2]);
  assert.notDeepEqual(motion.surface.positions, stress.surface.positions);
  assert.deepEqual(raw, twoCells());
  const render = (reverse: boolean) => {
    const size = 130;
    const pixels = new Uint8ClampedArray(size * size * 4);
    const { surface } = stress;
    assert.ok(rasterize(reverse ? { ...surface, faces: [...surface.faces].reverse() } : surface,
      home, size, size, pixels, new Float32Array(size * size)));
    return pixels;
  };
  const image = render(false);
  assert.ok(image.filter(v => v > 0).length > 2000);
  assert.deepEqual(image, render(true), "depth, not submission order, determines the visible field");
});

test("an incomplete, oversized, unsupported or inverted mesh never yields a partial 3D field", () => {
  const item = { ...view, deformation_scale: 1 };
  for (const change of [
    p => { p.element_order = "P2"; },
    p => { p.nodes[1].x = 7; },
    p => { p.nodes[1].ux = NaN; },
    p => { p.nodes[0].index = 1; },
    p => { p.nodes[2].displacement_magnitude = 1; },
    p => { p.elements[0].node_b = 4; },
    p => { p.elements[0].node_a = p.input.elements[0].node_a = 111; },
    p => { p.elements[0].node_d = p.input.elements[0].node_d = 4; },
    p => { p.input.elements.pop(); },
  ] as ((p: ReturnType<typeof twoCells>) => void)[]) {
    const payload = twoCells();
    change(payload);
    assert.deepEqual(prepareSurface(payload, item), { error: "gateContract" });
  }
  const folded = twoCells();
  folded.nodes[3].uz = -0.001;
  assert.deepEqual(prepareSurface(folded, { ...item, deformation_scale: 2000 }), { error: "viewScale" });
  const huge = new Array(previewBudget.nodes + 1);
  Object.defineProperty(huge, 0, { get() { throw Error("no mesh traversal"); } });
  assert.deepEqual(prepareSurface({ ...twoCells(), nodes: huge }, item), { error: "limit" });
});
