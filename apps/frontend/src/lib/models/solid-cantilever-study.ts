import type { FaceDeclaration } from "./solid-face-case";
import { SOLID_CHANGE_LIMIT } from "./solid-mesh-observation.ts";
import { referenceElements, type ReferenceTet, type SolidReferenceOutput } from "./solid-reference-elements.ts";

export const bendingProfile={young:70e9,poisson:0.30,support:"clamp_x_min"} as const;
export const bendingFaces=():FaceDeclaration[]=>[{side:"x_max",total_force_n:[0,0,-350]}];
type Point={id:string;x:number;y:number;z:number};
type Reading={tipZM:number;energyJ:number};

export function observeCantilever(mesh:{nodes:Point[];elements:ReferenceTet[]},result:SolidReferenceOutput,previous?:Reading) {
  const fields=new Map(result.nodes.map(n=>[n.id,n])), loads=new Map(result.input.nodes.map(n=>[n.id,n]));
  const weights=new Float64Array(mesh.nodes.length);
  const corner=(y:number,z:number)=>mesh.nodes.findIndex(n=>n.x===2 && n.y===y && n.z===z);
  const a=corner(0,0), b=corner(1,0.5), mid=corner(0.5,0.25);
  let area=0,midOnEdge=false;
  // Integrate linear displacements over the loaded end, not by averaging its vertices.
  // referenceElements first validates the echoed material and tetrahedron identities.
  for (const e of referenceElements(mesh.elements,result.elements,result.input.elements,bendingProfile.young,bendingProfile.poisson)) {
    const ids=[e.node_a,e.node_b,e.node_c,e.node_d].map(Number).filter(i=>mesh.nodes[i].x===2);
    if (ids.length!==3) continue;
    const [p,q,r]=ids.map(i=>mesh.nodes[i]);
    const s=Math.abs((q.y-p.y)*(r.z-p.z)-(q.z-p.z)*(r.y-p.y))/2;
    area+=s;
    for (const i of ids) weights[i]+=s/3;
    if (ids.includes(a) && ids.includes(b)) midOnEdge=true;
  }
  if (Math.abs(area-0.5)>1e-12 || !Number.isFinite(area)) throw new Error("Incomplete cantilever end face.");
  let workJ=0;
  for (const [i,n] of mesh.nodes.entries()) {
    const u=fields.get(n.id), f=loads.get(n.id), fz=-350*weights[i]/area;
    if (!u || !f || ![f.load_x,f.load_y,f.load_z].every(Number.isFinite) ||
        Math.max(Math.abs(f.load_x),Math.abs(f.load_y),Math.abs(f.load_z-fz))>350e-8)
      throw new Error("Cantilever load differs from uniform end traction.");
    if (n.x===0 && Math.hypot(u.ux,u.uy,u.uz)>1e-8*result.max_displacement)
      throw new Error("Cantilever clamp moved.");
    workJ+=fz*u.uz;
  }
  const uz=(i:number)=>fields.get(mesh.nodes[i]?.id)?.uz??NaN;
  const tipZM=mid>=0 ? uz(mid) : mesh.nodes.length===8 && midOnEdge ? 0.5*(uz(a)+uz(b)) : NaN;
  const energyJ=result.total_strain_energy;
  if (!Number.isFinite(tipZM) || tipZM>=0 || typeof energyJ!=="number" || !Number.isFinite(energyJ) ||
      energyJ<=0 || !Number.isFinite(workJ) || workJ<=0) throw new Error("Invalid cantilever deflection or strain energy.");
  const workResidual=Math.abs(energyJ-workJ/2)/energyJ;
  if (workResidual>1e-8) throw new Error("Cantilever strain energy disagrees with half the external work.");
  return {tipZM,energyJ,workJ,workResidual,tipMethod:mid>=0?"node":"edge_midpoint",
    tipChange:previous?Math.abs((tipZM-previous.tipZM)/tipZM):null,
    energyChange:previous?Math.abs((energyJ-previous.energyJ)/energyJ):null};
}

export function bendingStable(rows:{bending?:Pick<ReturnType<typeof observeCantilever>,"tipChange"|"energyChange">}[]) {
  return rows.length===3 && rows.slice(1).every(({bending:b})=>b && b.tipChange!==null &&
    b.energyChange!==null && b.tipChange<=SOLID_CHANGE_LIMIT && b.energyChange<=SOLID_CHANGE_LIMIT);
}
