import { findMaterialPreset } from "../materials/materials.ts";
import { resolveMaterialLookup, type ModelMaterial } from "../api/fem-shared.ts";

type Member = { material_id?: string; youngs_modulus: number };

// The editor preset is a default for new members, not a description of every
// existing one. Use the solver's explicit link / local property precedence.
// Do not infer a material identity just because its stiffness matches.
export function memberMaterialStamp(preferred: string, fallbackGpa: number, elements: readonly Member[],
  materials?: ModelMaterial[]) {
  const library = resolveMaterialLookup(materials);
  function effective(element: Member) {
    return element.material_id ? library.get(element.material_id)?.youngs_modulus ?? element.youngs_modulus : element.youngs_modulus;
  }
  const first = elements.length ? effective(elements[0]) : 0;
  const reference = first > 0 && Number.isFinite(first) && first / 1e9 > 0 ? first / 1e9 : fallbackGpa;
  const preset = findMaterialPreset(preferred);
  const gpa = preset?.modulusGpa ?? Number(preferred);
  const conflict = gpa > 0 && Number.isFinite(gpa) &&
    elements.some(element => effective(element) !== gpa * 1e9);
  return { material: conflict ? "custom" : preferred, youngsModulusGpa: reference };
}
