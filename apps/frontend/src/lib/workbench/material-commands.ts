import { createCustomMaterial } from "@/lib/materials/material-library";
import { createMaterialDefinition } from "@/lib/materials/materials";
import type {
  ElectrostaticPlaneQuad2dJobInput,
  ElectrostaticPlaneTriangle2dJobInput,
  PlaneQuad2dJobInput,
  PlaneTriangle2dJobInput,
  ThermalPlaneQuad2dJobInput,
  ThermalPlaneTriangle2dJobInput,
} from "@/lib/api/fem-2d-surface";
import type { Frame2dJobInput, Truss2dJobInput } from "@/lib/api/fem-2d-line";
import type { Truss3dJobInput } from "@/lib/api/fem-3d";
import type { ModelMaterial } from "@/lib/api/fem-shared";

type PlaneStudyJobInput =
  | ElectrostaticPlaneTriangle2dJobInput
  | ElectrostaticPlaneQuad2dJobInput
  | PlaneTriangle2dJobInput
  | PlaneQuad2dJobInput
  | ThermalPlaneTriangle2dJobInput
  | ThermalPlaneQuad2dJobInput;

type MaterialField = "name" | "youngs_modulus" | "poisson_ratio";

function nextMaterialIndex(materials: ModelMaterial[] | undefined) {
  const ids = new Set((materials ?? []).map((material) => material.id));
  let index = 1;
  while (ids.has(`mat-${index}`)) index += 1;
  return index;
}

function normalizeMaterialUpdateValue(field: MaterialField, value: string | number) {
  if (field === "name") return typeof value === "string" ? value : String(value);
  const numericValue = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numericValue)) return undefined;
  if (field === "youngs_modulus" && numericValue <= 0) return undefined;
  if (field === "poisson_ratio" && (numericValue <= -1 || numericValue >= 0.5)) return undefined;
  return numericValue;
}

export function nextMaterialId(materials: ModelMaterial[] | undefined) {
  return `mat-${nextMaterialIndex(materials)}`;
}

// Unbound truss and frame members use their own modulus, not the first library entry.
export function ensureTrussModelMaterials<T extends Truss2dJobInput>(model: T, fallbackValue = "70"): T {
  if (model.materials?.length) return model;
  const fallback = createMaterialDefinition(fallbackValue, 1, { id: "mat-1" });
  return {
    ...model,
    materials: [fallback],
    elements: model.elements.map(element =>
      !element.material_id && element.youngs_modulus === fallback.youngs_modulus
        ? { ...element, material_id: fallback.id } : element),
  };
}

export const ensureTruss3dModelMaterials = ensureTrussModelMaterials<Truss3dJobInput>;

export function ensurePlaneModelMaterials<T extends PlaneStudyJobInput>(model: T, fallbackValue = "70"): T {
  const firstElement = model.elements[0];
  const fallbackPoisson =
    firstElement && "poisson_ratio" in firstElement && typeof firstElement.poisson_ratio === "number"
      ? firstElement.poisson_ratio
      : 0.33;
  const materials =
    model.materials && model.materials.length > 0
      ? model.materials
      : [createMaterialDefinition(fallbackValue, 1, { id: "mat-1", poisson_ratio: fallbackPoisson })];
  const defaultMaterialId = materials[0]?.id;

  return {
    ...model,
    materials,
    elements: model.elements.map((element) => ({
      ...element,
      material_id: element.material_id ?? defaultMaterialId,
    })),
  } as T;
}

// Presets populate the editor library; an explicit element stiffness is not a link.
// Only an element without either source of stiffness needs a default binding.
export function ensureBeamModelMaterials<T extends {
  materials?: Array<{ id: string }>;
  elements: Array<{ material_id?: string; youngs_modulus?: number }>;
}>(model: T, fallbackValue = "70"): T {
  let materials = model.materials;
  if (!materials?.length) {
    const referenced = new Set(model.elements.map(element => element.material_id));
    let index = 1;
    while (referenced.has(`mat-${index}`)) index += 1;
    materials = [createMaterialDefinition(fallbackValue, index, { id: `mat-${index}` })];
  }
  const materialId = materials[0].id;
  const needsPreset = (element: T["elements"][number]) =>
    element.material_id == null && element.youngs_modulus === undefined;
  if (!model.elements.some(needsPreset)) return materials === model.materials ? model : { ...model, materials };
  return { ...model, materials, elements: model.elements.map(element =>
    needsPreset(element) ? { ...element, material_id: materialId } : element) };
}

export const ensureFrameModelMaterials = ensureTrussModelMaterials<Frame2dJobInput>;

export function addPresetMaterialToTrussModel<T extends Truss2dJobInput>(model: T, activeMaterial: string): T {
  const nextIndex = nextMaterialIndex(model.materials);
  return {
    ...model,
    materials: [
      ...(model.materials ?? []),
      createMaterialDefinition(activeMaterial, nextIndex, {
        id: `mat-${nextIndex}`,
      }),
    ],
  };
}

export const addPresetMaterialToTruss3dModel = addPresetMaterialToTrussModel<Truss3dJobInput>;

export function addPresetMaterialToPlaneModel<T extends PlaneStudyJobInput>(model: T, activeMaterial: string): T {
  const firstElement = model.elements[0];
  const nextIndex = nextMaterialIndex(model.materials);
  const fallbackPoisson =
    firstElement && "poisson_ratio" in firstElement && typeof firstElement.poisson_ratio === "number"
      ? firstElement.poisson_ratio
      : 0.33;
  return {
    ...model,
    materials: [
      ...(model.materials ?? []),
      createMaterialDefinition(activeMaterial, nextIndex, {
        id: `mat-${nextIndex}`,
        poisson_ratio: fallbackPoisson,
      }),
    ],
  } as T;
}

export function addPresetMaterialToFrameModel(model: Frame2dJobInput, activeMaterial: string) {
  const nextIndex = nextMaterialIndex(model.materials);
  return {
    ...model,
    materials: [
      ...(model.materials ?? []),
      createMaterialDefinition(activeMaterial, nextIndex, {
        id: `mat-${nextIndex}`,
      }),
    ],
  };
}

export function addCustomMaterialToTrussModel<T extends Truss2dJobInput>(model: T): T {
  return {
    ...model,
    materials: [...(model.materials ?? []), createCustomMaterial(nextMaterialIndex(model.materials))],
  };
}

export const addCustomMaterialToTruss3dModel = addCustomMaterialToTrussModel<Truss3dJobInput>;

export function addCustomMaterialToPlaneModel<T extends PlaneStudyJobInput>(model: T): T {
  return {
    ...model,
    materials: [...(model.materials ?? []), createCustomMaterial(nextMaterialIndex(model.materials))],
  } as T;
}

export function addCustomMaterialToFrameModel(model: Frame2dJobInput) {
  return {
    ...model,
    materials: [...(model.materials ?? []), createCustomMaterial(nextMaterialIndex(model.materials))],
  };
}

export type MaterialModel = {
  materials?: ModelMaterial[];
  elements: { id: string; material_id?: string; youngs_modulus?: number; poisson_ratio?: number }[];
};

export function applyMaterialToModel<T extends MaterialModel>(
  model: T,
  materialId: string,
  mode: "selected" | "all",
  selection: number | ReadonlySet<number> | null,
): T {
  const material = model.materials?.find(entry => entry.id === materialId);
  if (!material || !Number.isFinite(material.youngs_modulus) || material.youngs_modulus <= 0) return model;
  const poisson = material.poisson_ratio;
  if (poisson != null && (!Number.isFinite(poisson) || poisson <= -1 || poisson >= 0.5)) return model;

  const indices = typeof selection === "number" ? [selection] : selection;
  if (mode === "selected" && !indices) return model;
  // Copy the element array at most once. A stale index invalidates the entire edit.
  let elements = model.elements;
  for (const index of mode === "all" ? model.elements.keys() : indices ?? []) {
    if (!Number.isSafeInteger(index) || index < 0 || index >= model.elements.length) return model;
    const element = model.elements[index];
    if (!element) return model;
    const updateModulus = "youngs_modulus" in element && element.youngs_modulus !== material.youngs_modulus;
    const updatePoisson = "poisson_ratio" in element && poisson != null && element.poisson_ratio !== poisson;
    if (element.material_id === materialId && !updateModulus && !updatePoisson) continue;
    if (elements === model.elements) elements = model.elements.slice();
    elements[index] = {
      ...element,
      material_id: materialId,
      ...(updateModulus ? { youngs_modulus: material.youngs_modulus } : {}),
      ...(updatePoisson ? { poisson_ratio: poisson } : {}),
    };
  }
  return elements === model.elements ? model : { ...model, elements };
}

type MaterialCommand<T extends MaterialModel> = <M extends T>(
  model: M, materialId: string, mode: "selected" | "all", selection: number | ReadonlySet<number> | null,
) => M;

export const applyMaterialToTrussModel: MaterialCommand<Truss2dJobInput> = applyMaterialToModel;
export const applyMaterialToTruss3dModel = applyMaterialToModel<Truss3dJobInput>;
export const applyMaterialToPlaneModel: MaterialCommand<PlaneStudyJobInput> = applyMaterialToModel;
export const applyMaterialToFrameModel = applyMaterialToModel<Frame2dJobInput>;

export function mergeImportedMaterials(current: ModelMaterial[] | undefined, imported: ModelMaterial[]) {
  const existing = current ?? [];
  const existingIds = new Set(existing.map((material) => material.id));
  const next = [...existing];

  imported.forEach((material, index) => {
    const baseId = material.id || `mat-import-${index + 1}`;
    let nextId = baseId;
    let suffix = 2;
    while (existingIds.has(nextId)) {
      nextId = `${baseId}-${suffix}`;
      suffix += 1;
    }
    existingIds.add(nextId);
    next.push({ ...material, id: nextId });
  });

  return next;
}

export function updateMaterialInTrussModel<T extends Truss2dJobInput>(
  model: T,
  materialId: string,
  field: MaterialField,
  value: string | number,
): T {
  const normalizedValue = normalizeMaterialUpdateValue(field, value);
  if (normalizedValue === undefined || !model.materials?.some((material) => material.id === materialId)) {
    return model;
  }
  const materials = (model.materials ?? []).map((material) =>
    material.id === materialId ? { ...material, [field]: normalizedValue } : material,
  );

  return {
    ...model,
    materials,
    elements: model.elements.map((element) =>
      element.material_id === materialId && field === "youngs_modulus"
        ? { ...element, youngs_modulus: Number(normalizedValue) }
        : element,
    ),
  };
}

export const updateMaterialInTruss3dModel = updateMaterialInTrussModel<Truss3dJobInput>;

export function updateMaterialInPlaneModel<T extends PlaneStudyJobInput>(
  model: T,
  materialId: string,
  field: MaterialField,
  value: string | number,
): T {
  const normalizedValue = normalizeMaterialUpdateValue(field, value);
  if (normalizedValue === undefined || !model.materials?.some((material) => material.id === materialId)) {
    return model;
  }
  const materials = (model.materials ?? []).map((material) =>
    material.id === materialId ? { ...material, [field]: normalizedValue } : material,
  );

  return {
    ...model,
    materials,
    elements: model.elements.map((element) => {
      if (element.material_id !== materialId) return element;
      if (field === "youngs_modulus" && "youngs_modulus" in element) {
        return { ...element, youngs_modulus: Number(normalizedValue) };
      }
      if (field === "poisson_ratio" && "poisson_ratio" in element) {
        return { ...element, poisson_ratio: Number(normalizedValue) };
      }
      return element;
    }),
  } as T;
}

export function updateMaterialInFrameModel(
  model: Frame2dJobInput,
  materialId: string,
  field: MaterialField,
  value: string | number,
) {
  const normalizedValue = normalizeMaterialUpdateValue(field, value);
  if (normalizedValue === undefined || !model.materials?.some((material) => material.id === materialId)) {
    return model;
  }
  const materials = (model.materials ?? []).map((material) =>
    material.id === materialId ? { ...material, [field]: normalizedValue } : material,
  );

  return {
    ...model,
    materials,
    elements: model.elements.map((element) =>
      element.material_id === materialId && field === "youngs_modulus"
        ? { ...element, youngs_modulus: Number(normalizedValue) }
        : element,
    ),
  };
}

export function deleteMaterialFromTrussModel<T extends Truss2dJobInput>(model: T, materialId: string): T {
  const materials = model.materials ?? [];
  if (materials.length <= 1) return model;
  const nextMaterials = materials.filter((material) => material.id !== materialId);
  const fallback = nextMaterials[0];
  return {
    ...model,
    materials: nextMaterials,
    elements: model.elements.map((element) =>
      element.material_id === materialId
        ? {
            ...element,
            material_id: fallback?.id,
            youngs_modulus: fallback?.youngs_modulus ?? element.youngs_modulus,
          }
        : element,
    ),
  };
}

export const deleteMaterialFromTruss3dModel = deleteMaterialFromTrussModel<Truss3dJobInput>;

export function deleteMaterialFromPlaneModel<T extends PlaneStudyJobInput>(model: T, materialId: string): T {
  const materials = model.materials ?? [];
  if (materials.length <= 1) return model;
  const nextMaterials = materials.filter((material) => material.id !== materialId);
  const fallback = nextMaterials[0];
  return {
    ...model,
    materials: nextMaterials,
    elements: model.elements.map((element) =>
      element.material_id === materialId
        ? {
            ...element,
            material_id: fallback?.id,
            ...("youngs_modulus" in element ? { youngs_modulus: fallback?.youngs_modulus ?? element.youngs_modulus } : {}),
            ...(
              "poisson_ratio" in element
                ? {
                    poisson_ratio:
                      fallback?.poisson_ratio === null || fallback?.poisson_ratio === undefined
                        ? element.poisson_ratio
                        : fallback.poisson_ratio,
                  }
                : {}
            ),
          }
        : element,
    ),
  } as T;
}

export function deleteMaterialFromFrameModel(model: Frame2dJobInput, materialId: string) {
  const materials = model.materials ?? [];
  if (materials.length <= 1) return model;
  const nextMaterials = materials.filter((material) => material.id !== materialId);
  const fallback = nextMaterials[0];
  return {
    ...model,
    materials: nextMaterials,
    elements: model.elements.map((element) =>
      element.material_id === materialId
        ? {
            ...element,
            material_id: fallback?.id,
            youngs_modulus: fallback?.youngs_modulus ?? element.youngs_modulus,
          }
        : element,
    ),
  };
}
