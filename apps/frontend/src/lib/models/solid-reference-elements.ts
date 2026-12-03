import type { SolidLevelOutput } from "./solid-mesh-observation";
import type { SupportResult } from "./solid-support-balance";

export type SolidReferenceOutput=Omit<SolidLevelOutput,"nodes"> & {total_strain_energy?:number;
  nodes:(SolidLevelOutput["nodes"][number]&SupportResult["nodes"][number])[];
  input:SupportResult["input"] & {elements?:unknown[]}};

export type ReferenceTet = {id:string;node_a:number;node_b:number;node_c:number;node_d:number};
export const referenceStresses=["stress_x","stress_y","stress_z","shear_xy","shear_yz","shear_zx"] as const;
export const referenceStrains=["strain_x","strain_y","strain_z","gamma_xy","gamma_yz","gamma_zx"] as const;

function byId(entries:unknown[]|undefined) {
  if (!Array.isArray(entries)) throw new Error("Incomplete reference element results.");
  const map=new Map<string,Record<string,unknown>>();
  for (const item of entries) {
    if (!item || typeof item!=="object" || !("id" in item) || typeof item.id!=="string" || map.has(item.id))
      throw new Error("Invalid reference element identity.");
    map.set(item.id,item as Record<string,unknown>);
  }
  return map;
}

export function* referenceElements(elements:ReferenceTet[], output:unknown[], input:unknown[]|undefined, young:number, nu:number) {
  const results=byId(output),materials=byId(input);
  if (!elements.length || elements.length!==results.size || elements.length!==materials.size)
    throw new Error("Incomplete reference element results.");
  for (const tet of elements) {
    const e=results.get(tet.id),m=materials.get(tet.id);
    if (!e || !m || m.youngs_modulus!==young || m.poisson_ratio!==nu ||
        (["node_a","node_b","node_c","node_d"] as const).some(k=>e[k]!==tet[k] || m[k]!==tet[k]))
      throw new Error("Mismatched reference material or element.");
    yield e;
  }
}
