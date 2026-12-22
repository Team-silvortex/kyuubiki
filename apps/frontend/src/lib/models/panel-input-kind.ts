import type { ElectrostaticPlaneQuad2dJobInput, ElectrostaticPlaneTriangle2dJobInput } from "@/lib/api";
import type { HeatPlaneStudyJobInput, PlaneStudyJobInput } from "./modeler-types";
import type { PanelModel } from "./panel-boundary-types";

type ElectrostaticPanel = ElectrostaticPlaneTriangle2dJobInput | ElectrostaticPlaneQuad2dJobInput;

// Discriminate the editor slot in constant time. Mesh validation stays in the
// projection or solver, which can examine the full connectivity and input.
export function isStructuralPanel(model: PlaneStudyJobInput): model is PanelModel {
  const node = model.nodes[0];
  const cell = model.elements[0];
  return !!node && "fix_x" in node && "load_y" in node && (!cell || !("thermal_expansion" in cell));
}

export function isElectrostaticPanel(model: PlaneStudyJobInput): model is ElectrostaticPanel {
  const node = model.nodes[0];
  return !!node && "fix_potential" in node;
}

export function hasQuadCells<T extends HeatPlaneStudyJobInput | ElectrostaticPanel>(
  model: T,
): model is Extract<T, { elements: { node_l: number }[] }> {
  const cell = model.elements[0];
  return !!cell && "node_l" in cell;
}
