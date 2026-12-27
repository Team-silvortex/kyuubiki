import { resolveMaterialLookup, type ModelMaterial } from "./fem-shared.ts";
import { heatPlaneContacts, type HeatPlaneContactInput } from "./heat-plane-contacts.ts";

export type { HeatPlaneContactInput } from "./heat-plane-contacts.ts";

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

export type HeatPlaneQuadElementInput = HeatPlaneTriangleElementInput & { node_l: number };

type HeatPlaneJobInput<Element> = {
  nodes: HeatPlaneNodeInput[];
  elements: Element[];
  contact_interfaces?: HeatPlaneContactInput[];
  materials?: ModelMaterial[];
  project_id?: string;
  model_version_id?: string;
};

export type HeatPlaneTriangle2dJobInput = HeatPlaneJobInput<HeatPlaneTriangleElementInput>;
export type HeatPlaneQuad2dJobInput = HeatPlaneJobInput<HeatPlaneQuadElementInput>;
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

function resolveHeatPlaneInput<Element extends HeatPlaneTriangleElementInput>(input: HeatPlaneJobInput<Element>) {
  return {
    nodes: input.nodes.map(node => ({ ...node, temperature: node.temperature ?? 0, heat_load: node.heat_load ?? 0 })),
    elements: input.elements.map(({ material_id, ...element }) => element),
    ...heatPlaneContacts(input.contact_interfaces, input.nodes.length),
    ...(input.project_id ? { project_id: input.project_id } : {}),
    ...(input.model_version_id ? { model_version_id: input.model_version_id } : {}),
  };
}

export const resolveHeatPlaneTriangle2dJobInput = resolveHeatPlaneInput<HeatPlaneTriangleElementInput>;
export const resolveHeatPlaneQuad2dJobInput = resolveHeatPlaneInput<HeatPlaneQuadElementInput>;

function resolveElectrostaticInput<E extends ElectrostaticPlaneTriangleElementInput>(
  input: { nodes: ElectrostaticPlaneNodeInput[]; elements: E[]; project_id?: string; model_version_id?: string },
) {
  return {
    nodes: input.nodes.map(node => ({ ...node, potential: node.potential ?? 0, charge_density: node.charge_density ?? 0 })),
    elements: input.elements.map(({ material_id, ...element }) => element),
    ...(input.project_id ? { project_id: input.project_id } : {}),
    ...(input.model_version_id ? { model_version_id: input.model_version_id } : {}),
  };
}

function resolveElasticInput<N extends PlaneNodeInput, E extends PlaneTriangleElementInput>(
  input: { nodes: N[]; elements: E[]; materials?: ModelMaterial[]; project_id?: string; model_version_id?: string },
) {
  const materials = resolveMaterialLookup(input.materials);
  return {
    nodes: input.nodes,
    elements: input.elements.map(({ material_id, ...element }) => {
      const material = material_id ? materials.get(material_id) : undefined;
      return {
        ...element,
        youngs_modulus: material?.youngs_modulus ?? element.youngs_modulus,
        poisson_ratio: material?.poisson_ratio ?? element.poisson_ratio,
      };
    }),
    ...(input.project_id ? { project_id: input.project_id } : {}),
    ...(input.model_version_id ? { model_version_id: input.model_version_id } : {}),
  };
}

export function resolveElectrostaticPlaneTriangle2dJobInput(
  input: ElectrostaticPlaneTriangle2dJobInput,
): Omit<ElectrostaticPlaneTriangle2dJobInput, "materials"> {
  return resolveElectrostaticInput(input);
}

export function resolveElectrostaticPlaneQuad2dJobInput(
  input: ElectrostaticPlaneQuad2dJobInput,
): Omit<ElectrostaticPlaneQuad2dJobInput, "materials"> {
  return resolveElectrostaticInput(input);
}

export function resolvePlaneTriangle2dJobInput(
  input: PlaneTriangle2dJobInput,
): Omit<PlaneTriangle2dJobInput, "materials"> {
  return resolveElasticInput(input);
}

export function resolveThermalPlaneTriangle2dJobInput(
  input: ThermalPlaneTriangle2dJobInput,
): Omit<ThermalPlaneTriangle2dJobInput, "materials"> {
  return resolveElasticInput({
    ...input,
    nodes: input.nodes.map(node => ({ ...node, temperature_delta: node.temperature_delta ?? 0 })),
  });
}

export function resolvePlaneQuad2dJobInput(
  input: PlaneQuad2dJobInput,
): Omit<PlaneQuad2dJobInput, "materials"> {
  return resolveElasticInput(input);
}

export function resolveThermalPlaneQuad2dJobInput(
  input: ThermalPlaneQuad2dJobInput,
): Omit<ThermalPlaneQuad2dJobInput, "materials"> {
  return resolveElasticInput({
    ...input,
    nodes: input.nodes.map(node => ({ ...node, temperature_delta: node.temperature_delta ?? 0 })),
  });
}

// Independent field readback uses the same adapters without loading a transport.
export const surfaceInputResolvers = Object.freeze({
  heat_plane_triangle_2d: resolveHeatPlaneTriangle2dJobInput,
  heat_plane_quad_2d: resolveHeatPlaneQuad2dJobInput,
  electrostatic_plane_triangle_2d: resolveElectrostaticPlaneTriangle2dJobInput,
  electrostatic_plane_quad_2d: resolveElectrostaticPlaneQuad2dJobInput,
  plane_triangle_2d: resolvePlaneTriangle2dJobInput,
  thermal_plane_triangle_2d: resolveThermalPlaneTriangle2dJobInput,
  plane_quad_2d: resolvePlaneQuad2dJobInput,
  thermal_plane_quad_2d: resolveThermalPlaneQuad2dJobInput,
});

export function resolveSurfaceInput(kind: string, input: unknown) {
  if (!Object.hasOwn(surfaceInputResolvers, kind)) throw Error("surface:unsupported_kind");
  const resolve = surfaceInputResolvers[kind as keyof typeof surfaceInputResolvers];
  return (resolve as (source: unknown) => ReturnType<typeof resolve>)(input);
}
