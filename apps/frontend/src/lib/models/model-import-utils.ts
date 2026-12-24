import type { ModelMaterial } from "@/lib/api/fem-shared";
import { createMaterialDefinition } from "@/lib/materials/materials";

const MODEL_SCHEMA_VERSION = "kyuubiki.model/v1";

const MATERIAL_MAP = new Map([
  ["steel", "210"],
  ["210", "210"],
  ["aluminum", "70"],
  ["70", "70"],
  ["titanium", "116"],
  ["116", "116"],
  ["concrete", "30"],
  ["30", "30"],
  ["carbon fiber", "135"],
  ["carbon_fiber", "135"],
  ["135", "135"],
]);

export function requiredNumber(value: unknown, name: string): number {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) throw new Error(`${name} must be a positive number`);
  return number;
}

export function numberOrZero(value: unknown): number {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}

export function requiredPoissonRatio(value: unknown, name: string): number {
  const number = typeof value === "number" || (typeof value === "string" && value.trim() !== "") ? Number(value) : NaN;
  if (!Number.isFinite(number) || number <= -1 || number >= 0.5) {
    throw new Error(`${name} must be a finite number between -1 and 0.5`);
  }
  return number;
}

export function requiredNonNegativeInteger(value: unknown, name: string): number {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0) throw new Error(`${name} must be a non-negative integer`);
  return number;
}

export function requiredString(value: unknown, name: string): string {
  if (typeof value !== "string" || value.trim().length === 0) throw new Error(`${name} must be a non-empty string`);
  return value;
}

export function normalizeMaterial(value: unknown): string {
  const materialKey = typeof value === "string" ? value.trim().toLowerCase() : "";
  return MATERIAL_MAP.get(materialKey) ?? "custom";
}

export function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

// Current snapshots own each unbound modulus, with or without a palette.
// Only legacy files without a schema or palette infer the old default link.
export function bindLegacyTrussMaterial(
  raw: Record<string, unknown>,
  elements: Array<{ material_id?: string; youngs_modulus: number }>,
  fallback?: { id: string; youngs_modulus: number },
) {
  if (raw.model_schema_version !== undefined || (Array.isArray(raw.materials) && raw.materials.length) || !fallback) return;
  for (const element of elements) {
    if (!element.material_id && element.youngs_modulus === fallback.youngs_modulus) element.material_id = fallback.id;
  }
}

export function parseMaterials(
  raw: Record<string, unknown>,
  fallbackMaterial: string,
  fallbackYoungsModulusGpa: number,
  fallbackPoissonRatio?: number,
): ModelMaterial[] {
  if (!Array.isArray(raw.materials) || raw.materials.length === 0) {
    return [
      createMaterialDefinition(fallbackMaterial, 1, {
        id: "mat-1",
        youngs_modulus: fallbackYoungsModulusGpa * 1.0e9,
        poisson_ratio: fallbackPoissonRatio ?? null,
      }),
    ];
  }

  return raw.materials.map((entry, index) => {
    const material = (entry ?? {}) as Record<string, unknown>;
    return createMaterialDefinition(fallbackMaterial, index + 1, {
      id: requiredString(material.id, `materials[${index}].id`),
      name: optionalString(material.name) ?? createMaterialDefinition(fallbackMaterial, index + 1).name,
      youngs_modulus: requiredNumber(material.youngs_modulus, `materials[${index}].youngs_modulus`),
      poisson_ratio:
        material.poisson_ratio === undefined || material.poisson_ratio === null
          ? fallbackPoissonRatio ?? null
          : requiredPoissonRatio(material.poisson_ratio, `materials[${index}].poisson_ratio`),
    });
  });
}

export function assertSupportedVersion(raw: Record<string, unknown>) {
  const version = raw.model_schema_version;
  if (version === undefined) return;
  if (version !== MODEL_SCHEMA_VERSION) throw new Error(`unsupported model_schema_version: ${String(version)}`);
}
