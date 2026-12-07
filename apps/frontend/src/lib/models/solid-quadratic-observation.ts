import { clampBoundary, type FaceDeclaration, type FaceVector, type ProjectSolidSupport } from "./solid-face-case";
import { observeSolidLevel, type ProbeReading } from "./solid-mesh-observation";
import { checkSupportBalance, type SupportResult } from "./solid-support-balance";

type Corner=SupportResult["input"]["nodes"][number];
type Mesh={nodes:Corner[];elements:{node_a:number;node_b:number;node_c:number;node_d:number}[]};
type NativeNode={position:FaceVector;displacement:FaceVector;reaction:FaceVector;load:FaceVector};
type Wire={element_order:string;nodes:NativeNode[];elements:number[][];max_displacement:number;total_strain_energy:number};
const edges=[[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]] as const;
const vector=(v:unknown):v is FaceVector=>Array.isArray(v) && v.length===3 && v.every(Number.isFinite);

/** Decode native Tet10 ordering against the submitted Tet4 corners, not against its own node table. */
export function observeQuadraticLevel(mesh:Mesh,faces:FaceDeclaration[],support:ProjectSolidSupport,raw:unknown,previous?:ProbeReading) {
  const r=raw as Partial<Wire>|null;
  if (r?.element_order!=="P2") throw new Error("Expected a native P2 solid result.");
  const {nodes,elements,total_strain_energy:energyJ,max_displacement:peak}=r;
  if (!Array.isArray(nodes) || !Array.isArray(elements) || elements.length!==mesh.elements.length ||
      nodes.length<=mesh.nodes.length || nodes.length>mesh.nodes.length+6*elements.length ||
      typeof energyJ!=="number" || !Number.isFinite(energyJ) || energyJ<0 || typeof peak!=="number")
    throw new Error("Incomplete quadratic solid result.");
  const expected:Corner[]=[...mesh.nodes];
  const clamp=support==="three_points"?null:clampBoundary(support);
  const edgeIds=new Map<string,number>();
  for (const [i,t] of mesh.elements.entries()) {
    const corners=[t.node_a,t.node_b,t.node_c,t.node_d], cell=elements[i];
    if (!Array.isArray(cell) || cell.length!==10 || corners.some((v,j)=>v!==cell[j]))
      throw new Error("Inconsistent Tet10 corner connectivity.");
    for (const [k,[a,b]] of edges.entries()) {
      const u=corners[a],v=corners[b], idx=cell[4+k], id=`edge:${Math.min(u,v)}:${Math.max(u,v)}`;
      if (!Number.isSafeInteger(idx) || idx<mesh.nodes.length || idx>=nodes.length ||
          (edgeIds.has(id) && edgeIds.get(id)!==idx) || (expected[idx] && expected[idx].id!==id))
        throw new Error("Inconsistent shared Tet10 edge.");
      if (expected[idx]) continue;
      const l=mesh.nodes[u],h=mesh.nodes[v],mid={x:(l.x+h.x)/2,y:(l.y+h.y)/2,z:(l.z+h.z)/2};
      const fixed=clamp!==null && mid[clamp.axis]===clamp.coordinate;
      expected[idx]={id,...mid,fix_x:fixed,fix_y:fixed,fix_z:fixed,load_x:0,load_y:0,load_z:0};
      edgeIds.set(id,idx);
    }
  }
  if (nodes.length!==mesh.nodes.length+edgeIds.size) throw new Error("Unreferenced Tet10 result nodes.");
  const loaded:Corner[]=[], reactions:SupportResult["nodes"]=[];
  let halfWork=0, absoluteWork=0;
  const measured=expected.map((s,i)=>{
    const n=nodes[i];
    if (!n || !vector(n.position) || !vector(n.displacement) || !vector(n.load) || !vector(n.reaction) ||
        n.position[0]!==s.x || n.position[1]!==s.y || n.position[2]!==s.z ||
        [s.fix_x,s.fix_y,s.fix_z].some((fixed,j)=>fixed && n.displacement[j]!==0))
      throw new Error("Invalid Tet10 nodal position or field.");
    const [load_x,load_y,load_z]=n.load,[reaction_x,reaction_y,reaction_z]=n.reaction,[ux,uy,uz]=n.displacement;
    for (let j=0;j<3;j++) {
      const term=(0.5*n.load[j])*n.displacement[j];
      halfWork+=term; absoluteWork+=Math.abs(term);
    }
    loaded.push({...s,load_x,load_y,load_z}); reactions.push({id:s.id,reaction_x,reaction_y,reaction_z});
    return {...s,ux,uy,uz,displacement_magnitude:Math.hypot(ux,uy,uz)};
  });
  const observation=observeSolidLevel({nodes:expected,elements:mesh.elements},{nodes:measured,elements,max_displacement:peak},previous);
  const balance=checkSupportBalance(expected,faces,{input:{nodes:loaded},nodes:reactions});
  if (!Number.isFinite(absoluteWork) || Math.abs(halfWork-energyJ)>1e-8*Math.max(absoluteWork,energyJ))
    throw new Error("Tet10 strain energy disagrees with external work.");
  return {...observation,nodes:nodes.length,energyJ,balance};
}
