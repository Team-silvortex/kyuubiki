import type {
  PlaneQuad2dJobInput, PlaneTriangle2dJobInput, Truss2dJobInput, TrussElementInput, TrussNodeInput,
} from "@/lib/api";
import type { ParametricPanelConfig, ParametricTrussConfig } from "@/lib/models/modeler-types";
import { createMaterialDefinition, findMaterialPreset } from "../materials/materials.ts";

// Interactive mesh generation limits, not limits on imported models or Agent execution.
export const MAX_PANEL_DIVISIONS = 128;
export const MAX_TRUSS_BAYS = 256;

function positive(field: string, value: number) {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${field}: expected a finite value > 0`);
}

function count(field: string, value: number, min: number, max: number) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError(`${field}: expected an integer in [${min}, ${max}]`);
  }
}

function meshMaterial(gpa: number, preset: string, poisson?: number) {
  const pa = gpa * 1e9;
  positive("youngsModulusGpa (converted to Pa)", pa);
  const named = findMaterialPreset(preset);
  const matches = named?.modulusGpa === gpa && (poisson === undefined || named.poissonRatio === poisson);
  return createMaterialDefinition(matches ? preset : "custom", 1, { youngs_modulus: pa, poisson_ratio: poisson });
}

function panelGrid(config: ParametricPanelConfig, prefix: string, preset: string) {
  const { divisionsX: nx, divisionsY: ny, width, height, thickness, loadY, poissonRatio } = config;
  count("divisionsX", nx, 1, MAX_PANEL_DIVISIONS);
  count("divisionsY", ny, 1, MAX_PANEL_DIVISIONS);
  positive("width", width);
  positive("height", height);
  positive("thickness", thickness);
  if (width < nx * Number.MIN_VALUE || height < ny * Number.MIN_VALUE) throw new RangeError("grid spacing is not representable");
  if (!(poissonRatio > -1 && poissonRatio < 0.5)) throw new RangeError("poissonRatio: expected -1 < value < 0.5");
  const edgeLoad = loadY / (ny + 1);
  if (!Number.isFinite(loadY) || (loadY !== 0 && edgeLoad === 0)) throw new RangeError("loadY: invalid distributed load");
  const material = meshMaterial(config.youngsModulusGpa, preset, poissonRatio);
  const properties = { thickness, youngs_modulus: material.youngs_modulus, poisson_ratio: poissonRatio, material_id: material.id };
  const nodes: PlaneTriangle2dJobInput["nodes"] = [];
  for (let row = 0; row <= ny; row++) {
    for (let col = 0; col <= nx; col++) {
      nodes.push({
        id: `${prefix}${nodes.length}`, x: width * (col / nx), y: height * (row / ny),
        fix_x: col === 0, fix_y: col === 0, load_x: 0, load_y: col === nx ? edgeLoad : 0,
      });
    }
  }
  return { nodes, material, properties };
}

function eachCell({ divisionsX: nx, divisionsY: ny }: ParametricPanelConfig, visit: (a: number, b: number, c: number, d: number) => void) {
  for (let row = 0; row < ny; row++) {
    for (let col = 0; col < nx; col++) {
      const a = row * (nx + 1) + col;
      visit(a, a + 1, a + nx + 2, a + nx + 1);
    }
  }
}

export function generateRectangularPanelMesh(config: ParametricPanelConfig, preset = "custom"): PlaneTriangle2dJobInput {
  const { nodes, material, properties } = panelGrid(config, "p", preset);
  const elements: PlaneTriangle2dJobInput["elements"] = [];
  eachCell(config, (a, b, c, d) => {
    elements.push({ id: `pt${elements.length}`, node_i: a, node_j: b, node_k: c, ...properties });
    elements.push({ id: `pt${elements.length}`, node_i: a, node_j: c, node_k: d, ...properties });
  });
  return { nodes, elements, materials: [material] };
}

export function generateRectangularQuadPanelMesh(config: ParametricPanelConfig, preset = "custom"): PlaneQuad2dJobInput {
  const { nodes, material, properties } = panelGrid(config, "q", preset);
  const elements: PlaneQuad2dJobInput["elements"] = [];
  eachCell(config, (a, b, c, d) => {
    elements.push({ id: `pq${elements.length}`, node_i: a, node_j: b, node_k: c, node_l: d, ...properties });
  });
  return { nodes, elements, materials: [material] };
}

export function generatePrattTruss(config: ParametricTrussConfig, preset = "custom"): Truss2dJobInput {
  const { bays, span, height, area, loadY } = config;
  count("bays", bays, 2, MAX_TRUSS_BAYS);
  positive("span", span);
  positive("height", height);
  positive("area", area);
  if (span < (2 * bays) * Number.MIN_VALUE) throw new RangeError("bay midpoints are not representable");
  if (!Number.isFinite(loadY)) throw new RangeError("loadY: expected a finite value");
  const material = meshMaterial(config.youngsModulusGpa, preset);
  const nodes: TrussNodeInput[] = [];
  const elements: TrussElementInput[] = [];
  for (let i = 0; i <= bays; i++) {
    nodes.push({
      id: `b${i}`, x: span * (i / bays), y: 0,
      fix_x: i === 0, fix_y: i === 0 || i === bays, load_x: 0, load_y: 0,
    });
  }
  for (let i = 0; i < bays; i++) {
    nodes.push({
      id: `t${i}`, x: span * ((i + 0.5) / bays), y: height, fix_x: false, fix_y: false,
      load_x: 0, load_y: i === Math.floor((bays - 1) / 2) ? loadY : 0,
    });
  }
  const member = (id: string, a: number, b: number) => {
    elements.push({ id, node_i: a, node_j: b, area, youngs_modulus: material.youngs_modulus, material_id: material.id });
  };
  for (let i = 0; i < bays; i++) member(`bb${i}`, i, i + 1);
  for (let i = 0; i < bays - 1; i++) member(`tt${i}`, bays + 1 + i, bays + 2 + i);
  for (let i = 0; i < bays; i++) {
    const top = bays + 1 + i;
    member(`v${i}`, i + 1, top);
    member(`d${i}`, i, top);
  }
  return { nodes, elements, materials: [material] };
}
