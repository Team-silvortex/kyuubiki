import type { FaceDeclaration } from "./solid-face-case";
import type { SolidLevelOutput } from "./solid-mesh-observation";
import { referenceElements, referenceStresses, type ReferenceTet } from "./solid-reference-elements.ts";

export const axialFaces = ():FaceDeclaration[] => [{side:"x_max",total_force_n:[350,0,0]}];
export const axialYoungsModulus = 70e9;
export const axialProfiles = {
  uniaxial_tension:{poisson:0,support:"clamp_x_min"},
  uniaxial_poisson:{poisson:0.30,support:"symmetry_min_planes"},
} as const;
export type AxialReference = keyof typeof axialProfiles;
const stress=350/0.5, strain=stress/axialYoungsModulus, tip=2*strain, energy=350*tip/2;
const tolerance=1e-8;
export type AxialOutput = Omit<SolidLevelOutput,"nodes"> & {
  nodes:(SolidLevelOutput["nodes"][number] & {reaction_y?:number;reaction_z?:number})[];
  total_strain_energy?:number;input:{elements?:unknown[]}};

// Compare even zero-valued components on a nonzero physical scale, not against their own value.
export function observeAxialReference(elements:ReferenceTet[],result:AxialOutput,reference:AxialReference="uniaxial_tension") {
  const nu=axialProfiles[reference].poisson;
  let displacementErrorM=0,stressErrorPa=0;
  let yErrorM=0,zErrorM=0,strainError=0,transverseReactionN=0;
  for (const n of result.nodes) {
    const dy=n.uy+nu*strain*n.y,dz=n.uz+nu*strain*n.z;
    displacementErrorM=Math.max(displacementErrorM,Math.hypot(n.ux-strain*n.x,dy,dz));
    if (nu!==0) {
      yErrorM=Math.max(yErrorM,Math.abs(dy)); zErrorM=Math.max(zErrorM,Math.abs(dz));
      if (typeof n.reaction_y!=="number" || typeof n.reaction_z!=="number" ||
          !Number.isFinite(n.reaction_y) || !Number.isFinite(n.reaction_z))
        throw new Error("Missing transverse reaction at a Poisson reference node.");
      transverseReactionN=Math.max(transverseReactionN,Math.abs(n.reaction_y),Math.abs(n.reaction_z));
    }
  }
  for (const e of referenceElements(elements,result.elements,result.input.elements,axialYoungsModulus,nu)) {
    for (const k of referenceStresses) {
      const v=e[k];
      if (typeof v!=="number" || !Number.isFinite(v)) throw new Error("Missing or nonfinite axial reference stress.");
      stressErrorPa=Math.max(stressErrorPa,Math.abs(v-(k==="stress_x"?stress:0)));
    }
    if (nu!==0) for (const [k,expected] of Object.entries({strain_x:strain,
      strain_y:-nu*strain,strain_z:-nu*strain,gamma_xy:0,gamma_yz:0,gamma_zx:0})) {
      const v=e[k];
      if (typeof v!=="number" || !Number.isFinite(v)) throw new Error("Missing or nonfinite Poisson reference strain.");
      strainError=Math.max(strainError,Math.abs(v-expected));
    }
  }
  const stored=result.total_strain_energy;
  if (typeof stored!=="number" || !Number.isFinite(stored) || !Number.isFinite(displacementErrorM))
    throw new Error("Incomplete axial reference displacement or energy.");
  const energyErrorJ=Math.abs(stored-energy);
  const contractionRatio=nu===0 ? 0 : Math.max(yErrorM/(nu*strain),zErrorM/(nu*strain*0.5),
    strainError/strain,transverseReactionN/350);
  const passed=Math.max(displacementErrorM/tip,stressErrorPa/stress,energyErrorJ/energy,contractionRatio)<=tolerance;
  return {passed,displacementErrorM,stressErrorPa,energyErrorJ,tolerance,
    ...(nu!==0 && {contraction:{poissonRatio:nu,yErrorM,zErrorM,strainError,transverseReactionN}})};
}
