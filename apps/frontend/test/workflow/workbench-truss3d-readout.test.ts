import test from "node:test";
import assert from "node:assert/strict";
import { buildElementReadout, buildNodeReadout, buildSelectionSummary } from "../../src/components/workbench/workbench-truss3d-readout.ts";
import { buildDisplayThermalTruss3dNodes } from "../../src/components/workbench/workbench-display-spatial-helpers.ts";
import { defaultThermalTruss3d } from "../../src/components/workbench/workbench-defaults.ts";
import { compactStudyNumber, formatNodalLoads } from "../../src/lib/workbench/helpers.ts";
import { buildTruss3dTreeRows } from "../../src/lib/workbench/view-models.ts";
import { spatialFieldPeak } from "../../src/components/workbench/workbench-result-helpers.ts";

test("nodal loads keep signed components, small residuals and balanced forces distinct", () => {
  assert.equal(formatNodalLoads([{}]), "0 N");
  assert.equal(formatNodalLoads([{ load_y: -120.12 }]), "ΣFy -120.12 N");
  assert.equal(formatNodalLoads([{ load_x: 3, load_y: -4 }, { load_z: 1e-12 }]), "ΣFx 3 N · ΣFy -4 N · ΣFz 1e-12 N");
  assert.equal(formatNodalLoads([{ load_z: 10 }, { load_z: -10 }]), "ΣFz 0 N · Σ|Fz| 20 N");
  assert.equal(formatNodalLoads([1e16, 1, -1e16].map(load_y => ({ load_y }))), "ΣFy 1 N");
  assert.equal(formatNodalLoads([{ load_x: NaN }]), "--");
});

test("spatial field colors use whole-result stress or force rather than a moving page peak", () => {
  const elements = [{ stress: -32, axial_force: 1 }, { stress: 3, axial_force: -60 }];
  assert.equal(spatialFieldPeak(32, elements.slice(1), "stress"), 32);
  assert.equal(spatialFieldPeak(60, elements.slice(0, 1), "axial_force"), 60);
  assert.equal(spatialFieldPeak(undefined, elements, "axial_force"), 60);
  assert.equal(spatialFieldPeak(NaN, elements, "stress"), 32);
  assert.equal(spatialFieldPeak(undefined, [], "stress"), 0);
});

test("tree coordinates, section areas and loads retain small nonzero differences", () => {
  for (const value of [-120, -120.12, -0.188226, -0.18825, 0.00001, 0, 1e-12, -1e-15]) {
    assert.equal(compactStudyNumber(value), String(value));
  }
  assert.equal(compactStudyNumber(0.1 + 0.2), "0.3");
  assert.equal(compactStudyNumber(NaN), "--");
  assert.equal(compactStudyNumber(undefined), "--");
  const source = { ...defaultThermalTruss3d.nodes[0], x: 0.188226, y: -0.18825, z: 5e-6 };
  const { nodes: [row] } = buildTruss3dTreeRows({ nodes: [source], elements: [], selectedNode: 0,
    memberDraftNodes: [], selectedTruss3dNodes: [] });
  assert.deepEqual([row.x, row.y, row.z], [source.x, source.y, source.z]);
});

const node = { index: 0, id: "a", x: 1, y: 2, z: 3, ux: 0, uy: 0, uz: 0 };
const member = { index: 0, id: "e", node_i: 0, node_j: 1, length: 2, strain: 0, stress: 0, axial_force: 0 };

test("rounded node and group readouts do not collapse the optical bracket limit crossing", () => {
  const before = { ...node, uy: -0.4499976492859947e-3, y: -0.188226 };
  const after = { ...before, id: "b", index: 1, uy: -0.4504476469352807e-3 };
  const a = buildNodeReadout("truss_3d", before, true)!.lines;
  const b = buildNodeReadout("truss_3d", after, true)!.lines;
  assert.equal(a[0], "|u| 4.49998e-4 m · 0.449998 mm");
  assert.equal(b[0], "|u| 4.50448e-4 m · 0.450448 mm");
  assert.match(a.join(" "), /y -0\.188226/);
  const group = buildSelectionSummary("truss_3d", [before, after], true)!.lines;
  assert.equal(group[1], "max " + b[0]);
  assert.match(group[0], /0\.450223 mm/);
  const crowded = buildNodeReadout("truss_3d", { ...before, ux: -1.12e-8, uz: -0.00011345 }, true)!.lines;
  assert.ok(crowded.length > 3);
  assert.ok(crowded.slice(1).every(line => line.length <= 32 && line.endsWith(" m")));
  assert.match(crowded.join(" "), /ux -1\.12000e-8.*uy -4\.49998e-4.*uz -1\.13450e-4/);
});

for (const kind of ["truss_3d", "spring_3d", "thermal_truss_3d"] as const) {
  test(`${kind} draft shows geometry, never solved zeroes for a selected node, group or member`, () => {
    const group = [node, { ...node, id: "b", index: 1 }];
    const draft = buildNodeReadout(kind, node, false)!;
    assert.match(draft.lines.join(" "), /x 1\.000.*z 3\.000 m/);
    assert.doesNotMatch(draft.lines.join(" "), /\|u\||ux |uy |uz |dT 0/);
    assert.deepEqual(buildElementReadout(kind, member, false)!.lines, ["L 2.000 m"]);
    assert.deepEqual(buildSelectionSummary(kind, group, false)!.lines, ["first a · last b"]);
    assert.match(buildNodeReadout(kind, node, true)!.lines[0], /^\|u\| 0\.000 m/);
    assert.match(buildSelectionSummary(kind, group, true)!.lines.join(" "), /avg \|u\| 0\.000 m.*max \|u\| 0\.000 m/);
    assert.match(buildElementReadout(kind, member, true)!.lines[0], /0\.000 (N|Pa)/);
  });
}

test("thermal nodal temperature changes survive the draft and a nonzero-index result window", () => {
  const model = structuredClone(defaultThermalTruss3d);
  model.nodes[1].temperature_delta = -12;
  const draft = buildDisplayThermalTruss3dNodes(model, null)[1];
  assert.match(buildNodeReadout("thermal_truss_3d", draft, false)!.lines.join(" "), /dT -12\.000 K/);
  const [windowNode] = buildDisplayThermalTruss3dNodes(model, null,
    [{ ...node, id: draft.id, index: 1, temperature_delta: 32 }]);
  assert.equal(windowNode.index, 1);
  assert.match(buildNodeReadout("thermal_truss_3d", windowNode, true)!.lines.join(" "), /dT 32\.000 K/);
});

test("spring extension is not strain and thermal strain is not total strain", () => {
  const spring = buildElementReadout("spring_3d", { ...member, strain: 0.01 }, true)!.lines.join(" ");
  assert.match(spring, /extension 0\.010 m/);
  assert.doesNotMatch(spring, /strain/);
  const thermal = buildElementReadout("thermal_truss_3d", {
    ...member, strain: 0.25, thermal_strain: 0.5, mechanical_strain: -0.25, total_strain: 0.25,
    average_temperature_delta: -5,
  }, true)!.lines.join(" ");
  assert.match(thermal, /thermal 0\.500/);
  assert.match(thermal, /mech -0\.250/);
  assert.match(thermal, /total 0\.250/);
  assert.match(thermal, /dT -5\.000 K/);
});
