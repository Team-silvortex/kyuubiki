import { applyLoadCase, type LoadCaseModel, type LoadStudy } from "@/lib/workbench/load-cases";
import type { CaseSeries } from "@/lib/workbench/load-case-series";
import type { CaseDifference, CaseFields } from "@/lib/workbench/load-case-fields";
import { equalAxisBounds, lineDeformationScale } from "@/lib/workbench/viewport-space";
import type { WorkbenchViewportProps } from "../workbench-viewport-core";

export const stressRamp = ["#4999ff", "#e3ecf4", "#ff792c"];
const neutral = "#419fc5";

function stressColor(sigma: number, peak: number) {
  const weight = peak > 0 ? Math.min(1, Math.abs(sigma) / peak) : 0;
  const end = sigma < 0 ? [73, 153, 255] : [255, 121, 44];
  return "rgb(" + [227, 236, 244].map((c, i) => Math.round(c + (end[i] - c) * weight)).join(",") + ")";
}

type Snapshot = ReturnType<CaseSeries["getSnapshot"]>;
const noop = () => {};

export function buildCaseView(series: CaseSeries, snapshot: Snapshot) {
  const { preview, rows } = snapshot;
  if (!preview) return null;
  const pair = preview.comparison;
  const a = series.fieldsFor(preview.jobId);
  const b = pair && series.fieldsFor(pair.jobId);
  if (!a || (pair && !b)) return null;
  let peakU = 0, peakStress = 0;
  for (const row of rows) {
    if (!row.previewable) continue;
    peakU = Math.max(peakU, row.displacement);
    peakStress = Math.max(peakStress, row.stress);
  }
  const stress = preview.field === "stress";
  if (pair?.delta && b) {
    // Subtract componentwise, never subtract magnitudes or unrelated peaks.
    return buildLayer(series, pair.name, b, stress, pair.delta.displacement, Math.abs(pair.delta.stress),
      { base: a, delta: pair.delta });
  }
  const main = buildLayer(series, preview.name, a, stress, peakU, peakStress);
  if (pair && b) {
    main.overrides.caseSplit = {
      a: preview.name, b: pair.name,
      peer: buildLayer(series, pair.name, b, stress, peakU, peakStress).overrides,
    };
  }
  return main;
}

function buildLayer(series: CaseSeries, name: string, data: CaseFields, stress: boolean,
  peakU: number, peakStress: number, comparison?: { base: CaseFields; delta: CaseDifference }) {
  const model = comparison ? series.model : applyLoadCase(series.kind, series.model,
    series.entries.find(item => item.name === name)!);
  return buildCaseLayer(series.kind,model,data,stress,peakU,peakStress,comparison);
}

// A saved study can have a different topology per design. Its verified input
// belongs to this layer only and must never replace the editable model.
export function buildCaseLayer(kind:LoadStudy, model:LoadCaseModel, data:CaseFields, stress:boolean,
  peakU:number, peakStress:number, comparison?: { base:CaseFields; delta:CaseDifference }) {
  const base = comparison?.base;
  const spatial = kind === "truss_3d";
  const stride = spatial ? 3 : 2;
  const component = (index: number) => data.displacement[index] - (base?.displacement[index] ?? 0);
  let xmin = Infinity, ymin = Infinity, zmin = Infinity;
  let xmax = -Infinity, ymax = -Infinity, zmax = -Infinity;
  const nodes = model.nodes.map((node, index) => {
    const { x } = node;
    const y = "y" in node ? node.y : 0;
    const z = "z" in node ? node.z ?? 0 : 0;
    xmin = Math.min(xmin, x); xmax = Math.max(xmax, x);
    ymin = Math.min(ymin, y); ymax = Math.max(ymax, y);
    zmin = Math.min(zmin, z); zmax = Math.max(zmax, z);
    const offset = stride * index;
    const ux = component(offset), uy = component(offset + 1), uz = spatial ? component(offset + 2) : 0;
    const deltaColor = base && !stress ? stressColor(Math.hypot(ux, uy, uz), peakU) : undefined;
    return { fix_x: false, load_x: 0, ...node, index, y, z, ux, uy, uz, deltaColor };
  });
  // Fit all cases to the same envelope. A difference has its own documented scale.
  const span = Math.max(xmax - xmin, ymax - ymin, zmax - zmin);
  const pad = span * 0.1;
  const scale = stress ? 0 : lineDeformationScale(span, peakU);
  let casePeak: WorkbenchViewportProps["casePeak"];
  if (!stress && comparison?.delta.node) {
    const node = nodes.find(item => item.id === comparison.delta.node);
    if (node) casePeak = { id: node.id, x: node.x + node.ux * scale, y: node.y + node.uy * scale,
      z: node.z + node.uz * scale };
  }
  const colors: string[] = [];
  const elements = model.elements.map(({ id, node_i, node_j, material_id }, index) => {
    const a = nodes[node_i], b = nodes[node_j];
    const sigma = data.stress[index] - (base?.stress[index] ?? 0);
    if (stress && comparison?.delta.member === id) {
      casePeak = { id, material: material_id, x: a.x / 2 + b.x / 2, y: a.y / 2 + b.y / 2, z: a.z / 2 + b.z / 2 };
    }
    colors.push(stress ? stressColor(sigma, peakStress) : neutral);
    return { index, id, node_i, node_j, material_id, length: Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z),
      stress: sigma, strain: (data.spatial?.strain[index] ?? 0) - (base?.spatial?.strain[index] ?? 0),
      axial_force: (data.spatial?.force[index] ?? 0) - (base?.spatial?.force[index] ?? 0) };
  });
  const overrides: Partial<WorkbenchViewportProps> = {
    casePeak, caseScale: scale, caseDifference: !!base, trussLegend: undefined, truss3dLegend: undefined,
    selectedNode: null, selectedElement: null, selectedTruss3dNode: null, selectedTruss3dElement: null,
    selectedTruss3dNodeIndices: [], memberDraftNodes: [], focusedFrameElement: null,
    trussHotspotNodes: [], trussNodeIssues: {}, boxSelectMode: false, truss3dLinkMode: false,
    onTrussPointerMove: noop, onSelectTruss3dNode: noop, onSelectTruss3dElement: noop,
    onUpdateTruss3dNodePosition: noop, onSelectTruss3dNodes: noop,
    ...(spatial ? {
      displayTruss3dNodes: nodes, displayTruss3dElements: elements, truss3dElementColors: colors,
    } : {
      displayTrussNodes: nodes, displayTrussElements: elements, trussElementColors: colors,
      trussBounds: equalAxisBounds(xmin, xmax, ymin, ymax, pad),
      trussResult: !stress,
    }),
  };
  return { overrides, peakStress, scale };
}
