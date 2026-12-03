import type { FaceDeclaration } from "./solid-face-case";
import { referenceElements, referenceStrains, referenceStresses, type ReferenceTet, type SolidReferenceOutput } from "./solid-reference-elements.ts";

const tau=700;
export const shearProfile={poisson:0.30,young:70e9,support:"three_points"} as const;
const gamma=2*(1+shearProfile.poisson)*tau/shearProfile.young;
const energy=tau*gamma/2; // The reference box has volume 1 m³.
export const shearFaces=():FaceDeclaration[]=>[
  {side:"x_min",total_force_n:[0,-350,0]}, {side:"x_max",total_force_n:[0,350,0]},
  {side:"y_min",total_force_n:[-700,0,0]}, {side:"y_max",total_force_n:[700,0,0]},
];
function finite(v:unknown, field:string) {
  if (typeof v!=="number" || !Number.isFinite(v)) throw new Error("Missing or nonfinite shear reference "+field+".");
  return v;
}

export function observeShearReference(tets:ReferenceTet[],result:SolidReferenceOutput) {
  let displacementErrorM=0, stressErrorPa=0, strainError=0, reactionN=0, appliedErrorN=0;
  let minGamma=Infinity,maxGamma=-Infinity;
  const totals=[0,0,0,0];
  // Net force and moment vanish even if all four loads are missing: inspect each signed face total.
  for (const n of result.input.nodes) {
    const fx=finite(n.load_x,"load"),fy=finite(n.load_y,"load");
    if (n.y===0 || n.y===1) totals[n.y===0?2:3]+=fx;
    else appliedErrorN=Math.max(appliedErrorN,Math.abs(fx));
    if (n.x===0 || n.x===2) totals[n.x===0?0:1]+=fy;
    else appliedErrorN=Math.max(appliedErrorN,Math.abs(fy));
    appliedErrorN=Math.max(appliedErrorN,Math.abs(finite(n.load_z,"load")));
  }
  for (const [i,expected] of [-350,350,-700,700].entries())
    appliedErrorN=Math.max(appliedErrorN,Math.abs(totals[i]-expected));
  for (const n of result.nodes) {
    displacementErrorM=Math.max(displacementErrorM,finite(Math.hypot(n.ux-gamma*n.y,n.uy,n.uz),"displacement"));
    reactionN=Math.max(reactionN,...[n.reaction_x,n.reaction_y,n.reaction_z].map(v=>Math.abs(finite(v,"reaction"))));
  }
  for (const e of referenceElements(tets,result.elements,result.input.elements,shearProfile.young,shearProfile.poisson)) {
    for (const k of referenceStresses)
      stressErrorPa=Math.max(stressErrorPa,Math.abs(finite(e[k],"stress")-(k==="shear_xy"?tau:0)));
    for (const k of referenceStrains) {
      const v=finite(e[k],"strain");
      strainError=Math.max(strainError,Math.abs(v-(k==="gamma_xy"?gamma:0)));
      if (k==="gamma_xy") {minGamma=Math.min(minGamma,v);maxGamma=Math.max(maxGamma,v);}
    }
  }
  const energyErrorJ=Math.abs(finite(result.total_strain_energy,"energy")-energy);
  const tolerance=1e-8;
  const passed=Math.max(displacementErrorM/gamma,stressErrorPa/tau,strainError/gamma,
    energyErrorJ/energy,appliedErrorN/350,reactionN/350)<=tolerance;
  return {passed,displacementErrorM,stressErrorPa,strainError,energyErrorJ,appliedErrorN,reactionN,
    minGamma,maxGamma,tolerance};
}
