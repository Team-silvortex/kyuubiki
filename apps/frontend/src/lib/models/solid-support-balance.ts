import { boxFaceResultant, type FaceDeclaration, type FaceVector } from "./solid-face-case.ts";

type SupportNode = {id:string; x:number; y:number; z:number; fix_x:boolean; fix_y:boolean; fix_z:boolean};
type LoadedNode = SupportNode & {load_x:number; load_y:number; load_z:number};
type Reaction = {id:string; reaction_x:number; reaction_y:number; reaction_z:number};
export type SupportResult = {input:{nodes:LoadedNode[]};nodes:Reaction[]};
const zero=():FaceVector=>[0,0,0];
function sum(into:FaceVector, v:FaceVector) { for (let i=0;i<3;i++) into[i]+=v[i]; }
function cross([x,y,z]:FaceVector,[a,b,c]:FaceVector):FaceVector { return [y*c-z*b,z*a-x*c,x*b-y*a]; }

// Independent of tetrahedral assembly: a uniform traction's resultant acts at the face centroid.
export function checkSupportBalance(seed:SupportNode[], faces:FaceDeclaration[], result:SupportResult) {
  const force=zero(), moment=zero(), applied=zero(), appliedMoment=zero(), reaction=zero(), reactionMoment=zero();
  let scale=0,supportedNodes=0;
  for (const f of faces) {
    const center:FaceVector=[1,0.5,0.25],axis="xyz".indexOf(f.side[0]);
    center[axis]*=f.side.endsWith("min") ? 0 : 2;
    const resultant=boxFaceResultant(f);
    sum(force,resultant); sum(moment,cross(center,resultant));
    scale+=Math.hypot(...resultant);
  }
  if (!Number.isFinite(scale) || scale<=0) throw new Error("Unsupported face load scale.");
  const loaded=new Map(result.input?.nodes?.map(n=>[n.id,n])), reactions=new Map(result.nodes.map(n=>[n.id,n]));
  if (loaded.size!==seed.length || result.input.nodes.length!==seed.length || reactions.size!==seed.length || result.nodes.length!==seed.length)
    throw new Error("Incomplete support or reaction result.");
  for (const s of seed) {
    const n=loaded.get(s.id),r=reactions.get(s.id);
    if (!n || !r || n.x!==s.x || n.y!==s.y || n.z!==s.z || n.fix_x!==s.fix_x || n.fix_y!==s.fix_y || n.fix_z!==s.fix_z)
      throw new Error("Returned solid support differs from the submitted mesh.");
    const xyz:FaceVector=[s.x,s.y,s.z],load:FaceVector=[n.load_x,n.load_y,n.load_z];
    const rv:FaceVector=[r.reaction_x,r.reaction_y,r.reaction_z], fixed=[s.fix_x,s.fix_y,s.fix_z];
    if (!load.every(Number.isFinite) || !rv.every(Number.isFinite) || rv.some((v,i)=>!fixed[i] && Math.abs(v)/scale>1e-8))
      throw new Error("Invalid reaction on a free solid degree of freedom.");
    if (fixed.some(Boolean)) supportedNodes++;
    sum(applied,load); sum(appliedMoment,cross(xyz,load)); sum(reaction,rv); sum(reactionMoment,cross(xyz,rv));
  }
  function verify(actual:FaceVector, expected:FaceVector,sign:number,length:number) {
    if (!expected.every(Number.isFinite) || !actual.every(Number.isFinite) ||
        actual.some((v,i)=>Math.abs(v-sign*expected[i])/scale/length>1e-8))
      throw new Error("Solid support comparison failed global force or moment balance.");
  }
  const diagonal=Math.hypot(2,1,0.5);
  verify(applied,force,1,1); verify(reaction,force,-1,1);
  verify(appliedMoment,moment,1,diagonal); verify(reactionMoment,moment,-1,diagonal);
  return {supportedNodes,applied,appliedMoment,reaction,reactionMoment};
}
