import test from "node:test";
import assert from "node:assert/strict";
import { resultMetrics } from "../../src/components/workbench/workbench-result-metrics.ts";
import { buildWorkbenchSelectionData } from "../../src/components/workbench/workbench-inspector-derived.ts";
import { viewportRenderMode } from "../../src/components/workbench/workbench-render-diagnostics.ts";
import { fitBeamViewport, linePageLabels } from "../../src/components/workbench/workbench-viewport-core.ts";
import type { StudyKind } from "../../src/lib/api/study-types.ts";

test("every study selects its own viewport and non-duplicated, empty uncomputed metrics", () => {
  assert.deepEqual(resultMetrics(undefined, { beamResult: { max_displacement: 1 } }), []);
  const kinds = {
    axial: ["axial_bar_1d"],
    line: ["heat_bar_1d", "thermal_bar_1d", "spring_1d", "spring_2d", "truss_2d", "thermal_truss_2d",
      "beam_1d", "thermal_beam_1d", "frame_2d", "thermal_frame_2d", "torsion_1d"],
    plane: ["heat_plane_triangle_2d", "heat_plane_quad_2d", "electrostatic_plane_triangle_2d", "electrostatic_plane_quad_2d",
      "thermal_plane_triangle_2d", "thermal_plane_quad_2d", "plane_triangle_2d", "plane_quad_2d"],
    space: ["thermal_truss_3d", "truss_3d", "spring_3d"],
  } satisfies Record<string, StudyKind[]>;
  for (const [mode, studies] of Object.entries(kinds)) {
    for (const study of studies) {
      assert.equal(viewportRenderMode(study), mode, study);
      const rows = resultMetrics(study, {});
      assert.ok(rows.length > 0 && rows.every(row => row.value === undefined), study);
      assert.equal(new Set(rows.map(row => row.label)).size, rows.length, study);
      assert.equal(rows.some(row => row.label === "reaction"), study === "axial_bar_1d");
    }
  }
});

test("summary: distinguish moments from reactions, axial forces from stresses, and rotation from displacement", () => {
  const result = {
    max_displacement: 0.000256, max_stress: 2.4e6, max_moment: 2.4, max_rotation: 0.00048,
    elements: [{ shear_force_i: 3, shear_force_j: -3 }, { shear_force_i: 1, shear_force_j: -1 }],
  };
  const inputs = {
    beamResult: result,
    axialResult: { tip_displacement: -1e-5, max_stress: 5e6, reaction_force: -8 },
    spring3dResult: { max_displacement: 1e-3, max_force: 17 },
    torsionResult: { max_rotation: 1, max_stress: 1e3, max_torque: 8 },
  };
  const values = (kind: StudyKind) => resultMetrics(kind, inputs).map(r => [r.label, r.unit, r.value]);
  assert.deepEqual(values("beam_1d"), [
    ["displacementMagnitude", "m", 0.000256], ["maxStress", "Pa", 2.4e6],
    ["maxShearForce", "N", 3], ["maxMoment", "N·m", 2.4], ["maxRotation", "rad", 0.00048],
  ]);
  assert.deepEqual(values("axial_bar_1d"), [["tipDisp", "m", -1e-5], ["maxStress", "Pa", 5e6], ["reaction", "N", -8]]);
  assert.deepEqual(values("spring_3d"), [["displacementMagnitude", "m", 1e-3], ["maxAxialForce", "N", 17]]);
  assert.deepEqual(values("torsion_1d"), [["maxRotation", "rad", 1], ["maxStress", "Pa", 1e3], ["maxTorque", "N·m", 8]]);
  assert.equal(resultMetrics("truss_3d", inputs).some(r => r.value !== undefined), false);
});

test("frame extrema read both ends of the complete result, never silently replace an incomplete column by zero", () => {
  const elements = Array.from({ length: 150000 }, () => ({
    axial_force_i: 5, axial_force_j: -5, shear_force_i: 0, shear_force_j: 0,
  }));
  elements[0].shear_force_i = -41;
  elements.at(-1)!.axial_force_j = -51;
  const first = resultMetrics("frame_2d", { frameResult: { elements } });
  assert.equal(first.find(r => r.field === "max_axial_force")?.value, 51);
  assert.equal(first.find(r => r.field === "max_shear_force")?.value, 41);
  const next = resultMetrics("frame_2d", { frameResult: { elements: [{ shear_force_i: 12, axial_force_i: 0, axial_force_j: 0 }] } });
  assert.equal(next.find(r => r.field === "max_axial_force")?.value, 0);
  assert.equal(next.find(r => r.field === "max_shear_force")?.value, undefined);
});

test("heat and electrostatics must not borrow mechanical result labels or values", () => {
  const inputs = {
    heatBarResult: { max_temperature: -5, max_heat_flux: 2 },
    heatPlaneQuadResult: { max_temperature: 50, max_heat_flux: 0 },
    electrostaticPlaneTriangleResult: { max_potential: -1, max_electric_field: 1e5, max_flux_density: 3e-9 },
    planeResult: { max_displacement: 1, max_stress: 2 },
  };
  assert.deepEqual(resultMetrics("heat_bar_1d", inputs).map(r => [r.label, r.value]), [["maxTemperature", -5], ["maxHeatFlux", 2]]);
  assert.deepEqual(resultMetrics("heat_plane_quad_2d", inputs).map(r => r.value), [50, 0]);
  assert.deepEqual(resultMetrics("electrostatic_plane_triangle_2d", inputs).map(r => [r.unit, r.value]),
    [["V", -1], ["V/m", 1e5], ["C/m²", 3e-9]]);
  assert.deepEqual(resultMetrics("electrostatic_plane_quad_2d", inputs).map(r => r.value), [undefined, undefined, undefined]);
});

test("line selection keeps negative temperatures, model IDs and global connectivity through a nonzero page", () => {
  const empty = { nodes: [], elements: [] };
  const selection = (computed: boolean) => buildWorkbenchSelectionData({
    selectedNode: 2, selectedElement: 1, displayTrussNodes: [], displayTruss3dNodes: [], planeNodes: [],
    displayTrussElements: [{ index: 1, id: "cold", node_i: 2, node_j: 0, axial_force_i: 37 }],
    displayTruss3dElements: [], planeElements: [], isThermalFrame: false, isThermalBeam: false,
    frameModel: empty, frameResult: null, thermalFrameModel: empty, thermalFrameResult: null,
    beamModel: empty, beamResult: null, thermalBeamModel: empty, thermalBeamResult: null,
    torsionModel: empty, torsionResult: null, thermalBarModel: empty, thermalBarResult: null,
    activeSpringModel: { elements: [{}, { id: "s1" }] }, isHeatBar: true,
    heatBarModel: {
      nodes: [{ id: "a", x: 0 }, { id: "b", x: 1 }, { id: "c", x: 0.5, temperature: 0 }],
      elements: [{ area: 1, conductivity: 10 }, { id: "cold", node_i: 2, node_j: 0, area: 1, conductivity: 10 }],
    },
    heatBarResult: computed ? {
      nodes: [{}, {}, { temperature: -12 }],
      elements: [{}, { heat_flux: -7, temperature_gradient: 0.7, average_temperature: -8 }],
    } : null,
  });
  const { selectedThermalElementData: part, selectedThermalNodeData: tip, selectedSpringElementData } = selection(true);
  assert.deepEqual([tip?.temperature, tip?.solved_temperature, tip?.displacement_magnitude], [0, -12, undefined]);
  assert.deepEqual([part?.id, part?.node_i, part?.node_j, part?.heat_flux_x, part?.heat_flux_magnitude], ["cold", 2, 0, -7, 7]);
  assert.equal(selectedSpringElementData?.axial_force_i, 37);
  const draft = selection(false);
  assert.equal(draft.selectedThermalNodeData?.solved_temperature, undefined);
  assert.equal(draft.selectedThermalElementData?.heat_flux_x, undefined);
  assert.equal(draft.selectedThermalElementData?.heat_flux_magnitude, undefined);
});

test("beam pages use a common peak and reserve sparse labels for inspected rows", () => {
  const page = Array.from({ length: 241 }, (_, k) => ({ id: "b" + (k + 240), index: k + 240, x: k / 500, uy: -0.00001 }));
  const { bounds, scale } = fitBeamViewport(page, 0.0005)!;
  assert.equal(scale, 72);
  const initial = linePageLabels(page, bounds, null, []);
  assert.ok(initial.size <= 12 && initial.has(240) && initial.has(480));
  const picked = linePageLabels(page, bounds, 241, [365]);
  assert.ok(!picked.has(240) && picked.has(241) && picked.has(365) && picked.has(480));
  assert.ok(!picked.has(364) && !picked.has(366));
});
