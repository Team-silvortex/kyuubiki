import { resolveMaterialLookup, type ModelMaterial } from "./fem-shared.ts";

export type HeatPlaneNodeInput = {
  id: string;
  x: number;
  y: number;
  fix_temperature: boolean;
  temperature?: number;
  heat_load?: number;
};

export type PlaneNodeInput = {
  id: string;
  x: number;
  y: number;
  fix_x: boolean;
  fix_y: boolean;
  load_x: number;
  load_y: number;
};

export type ThermalPlaneNodeInput = PlaneNodeInput & {
  temperature_delta?: number;
};

export type HeatPlaneTriangleElementInput = {
  id: string;
  node_i: number;
  node_j: number;
  node_k: number;
  thickness: number;
  conductivity: number;
  material_id?: string;
};

export type HeatPlaneTriangle2dJobInput = {
  nodes: HeatPlaneNodeInput[];
  elements: HeatPlaneTriangleElementInput[];
  materials?: ModelMaterial[];
  project_id?: string;
  model_version_id?: string;
};

export type HeatPlaneQuadElementInput = {
  id: string;
  node_i: number;
  node_j: number;
  node_k: number;
  node_l: number;
  thickness: number;
  conductivity: number;
  material_id?: string;
};

export type HeatPlaneQuad2dJobInput = {
  nodes: HeatPlaneNodeInput[];
  elements: HeatPlaneQuadElementInput[];
  materials?: ModelMaterial[];
  project_id?: string;
  model_version_id?: string;
};

export type ElectrostaticPlaneNodeInput = {
  id: string;
  x: number;
  y: number;
  fix_potential: boolean;
  potential?: number;
  charge_density?: number;
};

export type ElectrostaticPlaneTriangleElementInput = {
  id: string;
  node_i: number;
  node_j: number;
  node_k: number;
  thickness: number;
  permittivity: number;
  material_id?: string;
};

export type ElectrostaticPlaneTriangle2dJobInput = {
  nodes: ElectrostaticPlaneNodeInput[];
  elements: ElectrostaticPlaneTriangleElementInput[];
  materials?: ModelMaterial[];
  project_id?: string;
  model_version_id?: string;
};

export type ElectrostaticPlaneQuadElementInput = {
  id: string;
  node_i: number;
  node_j: number;
  node_k: number;
  node_l: number;
  thickness: number;
  permittivity: number;
  material_id?: string;
};

export type ElectrostaticPlaneQuad2dJobInput = {
  nodes: ElectrostaticPlaneNodeInput[];
  elements: ElectrostaticPlaneQuadElementInput[];
  materials?: ModelMaterial[];
  project_id?: string;
  model_version_id?: string;
};

export type PlaneTriangleElementInput = {
  id: string;
  node_i: number;
  node_j: number;
  node_k: number;
  thickness: number;
  youngs_modulus: number;
  poisson_ratio: number;
  material_id?: string;
};

export type PlaneQuadElementInput = {
  id: string;
  node_i: number;
  node_j: number;
  node_k: number;
  node_l: number;
  thickness: number;
  youngs_modulus: number;
  poisson_ratio: number;
  material_id?: string;
};

export type PlaneTriangle2dJobInput = {
  nodes: PlaneNodeInput[];
  elements: PlaneTriangleElementInput[];
  materials?: ModelMaterial[];
  project_id?: string;
  model_version_id?: string;
};

export type ThermalPlaneTriangleElementInput = PlaneTriangleElementInput & {
  thermal_expansion: number;
};

export type ThermalPlaneTriangle2dJobInput = {
  nodes: ThermalPlaneNodeInput[];
  elements: ThermalPlaneTriangleElementInput[];
  materials?: ModelMaterial[];
  project_id?: string;
  model_version_id?: string;
};

export type PlaneQuad2dJobInput = {
  nodes: PlaneNodeInput[];
  elements: PlaneQuadElementInput[];
  materials?: ModelMaterial[];
  project_id?: string;
  model_version_id?: string;
};

export type ThermalPlaneQuadElementInput = PlaneQuadElementInput & {
  thermal_expansion: number;
};

export type ThermalPlaneQuad2dJobInput = {
  nodes: ThermalPlaneNodeInput[];
  elements: ThermalPlaneQuadElementInput[];
  materials?: ModelMaterial[];
  project_id?: string;
  model_version_id?: string;
};

// Use the same wire format for submission and independent readback, without
// pulling in an HTTP client or any connection profile.
export function resolveSurfaceInput(kind:string,input:unknown) {
  switch (kind) {
    case "heat_plane_triangle_2d": return resolveHeatPlaneTriangle2dJobInput(input as HeatPlaneTriangle2dJobInput);
    case "heat_plane_quad_2d": return resolveHeatPlaneQuad2dJobInput(input as HeatPlaneQuad2dJobInput);
    case "electrostatic_plane_triangle_2d": return resolveElectrostaticPlaneTriangle2dJobInput(input as ElectrostaticPlaneTriangle2dJobInput);
    case "electrostatic_plane_quad_2d": return resolveElectrostaticPlaneQuad2dJobInput(input as ElectrostaticPlaneQuad2dJobInput);
    case "plane_triangle_2d": return resolvePlaneTriangle2dJobInput(input as PlaneTriangle2dJobInput);
    case "thermal_plane_triangle_2d": return resolveThermalPlaneTriangle2dJobInput(input as ThermalPlaneTriangle2dJobInput);
    case "plane_quad_2d": return resolvePlaneQuad2dJobInput(input as PlaneQuad2dJobInput);
    case "thermal_plane_quad_2d": return resolveThermalPlaneQuad2dJobInput(input as ThermalPlaneQuad2dJobInput);
    default: throw Error("surface:unsupported_kind");
  }
}

export function resolveHeatPlaneTriangle2dJobInput(
  input: HeatPlaneTriangle2dJobInput,
): Omit<HeatPlaneTriangle2dJobInput, "materials"> {
  return {
    nodes: input.nodes.map((node) => ({ ...node, temperature: node.temperature ?? 0, heat_load: node.heat_load ?? 0 })),
    elements: input.elements.map(({ material_id, ...element }) => ({ ...element })),
    ...(input.project_id ? { project_id: input.project_id } : {}),
    ...(input.model_version_id ? { model_version_id: input.model_version_id } : {}),
  };
}

export function resolveHeatPlaneQuad2dJobInput(
  input: HeatPlaneQuad2dJobInput,
): Omit<HeatPlaneQuad2dJobInput, "materials"> {
  return {
    nodes: input.nodes.map((node) => ({ ...node, temperature: node.temperature ?? 0, heat_load: node.heat_load ?? 0 })),
    elements: input.elements.map(({ material_id, ...element }) => ({ ...element })),
    ...(input.project_id ? { project_id: input.project_id } : {}),
    ...(input.model_version_id ? { model_version_id: input.model_version_id } : {}),
  };
}

export function resolveElectrostaticPlaneTriangle2dJobInput(
  input: ElectrostaticPlaneTriangle2dJobInput,
): Omit<ElectrostaticPlaneTriangle2dJobInput, "materials"> {
  return {
    nodes: input.nodes.map((node) => ({ ...node, potential: node.potential ?? 0, charge_density: node.charge_density ?? 0 })),
    elements: input.elements.map(({ material_id, ...element }) => ({ ...element })),
    ...(input.project_id ? { project_id: input.project_id } : {}),
    ...(input.model_version_id ? { model_version_id: input.model_version_id } : {}),
  };
}

export function resolveElectrostaticPlaneQuad2dJobInput(
  input: ElectrostaticPlaneQuad2dJobInput,
): Omit<ElectrostaticPlaneQuad2dJobInput, "materials"> {
  return {
    nodes: input.nodes.map((node) => ({ ...node, potential: node.potential ?? 0, charge_density: node.charge_density ?? 0 })),
    elements: input.elements.map(({ material_id, ...element }) => ({ ...element })),
    ...(input.project_id ? { project_id: input.project_id } : {}),
    ...(input.model_version_id ? { model_version_id: input.model_version_id } : {}),
  };
}

export function resolvePlaneTriangle2dJobInput(
  input: PlaneTriangle2dJobInput,
): Omit<PlaneTriangle2dJobInput, "materials"> {
  const materials = resolveMaterialLookup(input.materials);
  return {
    nodes: input.nodes,
    elements: input.elements.map(({ material_id, ...element }) => {
      const material = material_id ? materials.get(material_id) : null;
      return {
        ...element,
        youngs_modulus: material?.youngs_modulus ?? element.youngs_modulus,
        poisson_ratio:
          material?.poisson_ratio === null || material?.poisson_ratio === undefined
            ? element.poisson_ratio
            : material.poisson_ratio,
      };
    }),
    ...(input.project_id ? { project_id: input.project_id } : {}),
    ...(input.model_version_id ? { model_version_id: input.model_version_id } : {}),
  };
}

export function resolveThermalPlaneTriangle2dJobInput(
  input: ThermalPlaneTriangle2dJobInput,
): Omit<ThermalPlaneTriangle2dJobInput, "materials"> {
  const materials = resolveMaterialLookup(input.materials);
  return {
    nodes: input.nodes.map((node) => ({ ...node, temperature_delta: node.temperature_delta ?? 0 })),
    elements: input.elements.map(({ material_id, ...element }) => {
      const material = material_id ? materials.get(material_id) : null;
      return {
        ...element,
        youngs_modulus: material?.youngs_modulus ?? element.youngs_modulus,
        poisson_ratio:
          material?.poisson_ratio === null || material?.poisson_ratio === undefined
            ? element.poisson_ratio
            : material.poisson_ratio,
      };
    }),
    ...(input.project_id ? { project_id: input.project_id } : {}),
    ...(input.model_version_id ? { model_version_id: input.model_version_id } : {}),
  };
}

export function resolvePlaneQuad2dJobInput(
  input: PlaneQuad2dJobInput,
): Omit<PlaneQuad2dJobInput, "materials"> {
  const materials = resolveMaterialLookup(input.materials);
  return {
    nodes: input.nodes,
    elements: input.elements.map(({ material_id, ...element }) => {
      const material = material_id ? materials.get(material_id) : null;
      return {
        ...element,
        youngs_modulus: material?.youngs_modulus ?? element.youngs_modulus,
        poisson_ratio:
          material?.poisson_ratio === null || material?.poisson_ratio === undefined
            ? element.poisson_ratio
            : material.poisson_ratio,
      };
    }),
    ...(input.project_id ? { project_id: input.project_id } : {}),
    ...(input.model_version_id ? { model_version_id: input.model_version_id } : {}),
  };
}

export function resolveThermalPlaneQuad2dJobInput(
  input: ThermalPlaneQuad2dJobInput,
): Omit<ThermalPlaneQuad2dJobInput, "materials"> {
  const materials = resolveMaterialLookup(input.materials);
  return {
    nodes: input.nodes.map((node) => ({ ...node, temperature_delta: node.temperature_delta ?? 0 })),
    elements: input.elements.map(({ material_id, ...element }) => {
      const material = material_id ? materials.get(material_id) : null;
      return {
        ...element,
        youngs_modulus: material?.youngs_modulus ?? element.youngs_modulus,
        poisson_ratio:
          material?.poisson_ratio === null || material?.poisson_ratio === undefined
            ? element.poisson_ratio
            : material.poisson_ratio,
      };
    }),
    ...(input.project_id ? { project_id: input.project_id } : {}),
    ...(input.model_version_id ? { model_version_id: input.model_version_id } : {}),
  };
}
