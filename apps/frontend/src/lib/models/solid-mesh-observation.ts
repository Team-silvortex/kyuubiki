type Point = [number, number, number];
type SeedNode = {id:string; x:number; y:number; z:number};
type Tet = {node_a:number; node_b:number; node_c:number; node_d:number};
type ResultNode = SeedNode & {ux:number; uy:number; uz:number; displacement_magnitude:number};
export type SolidLevelOutput = {max_displacement:number; nodes:ResultNode[]; elements:unknown[]};
export type ProbeReading = {position:Point; method:"node"|"edge_midpoint"; u:Point; magnitude:number; change:number|null};
const center:Point = [1, 0.5, 0.25];
export const SOLID_CHANGE_LIMIT = 0.02;

function sameMagnitude(a:number,b:number) {
  return Number.isFinite(a) && Number.isFinite(b) && a>=0 && b>=0 && Math.abs(a-b)<=Math.max(a,b)*1e-10;
}
function position(n:SeedNode):Point { return [n.x,n.y,n.z]; }
function displacement(n:ResultNode):Point { return [n.ux,n.uy,n.uz]; }

/** Observe the fixed box in its undeformed (material) coordinates. No nearest-node fallback. */
export function observeSolidLevel(mesh:{nodes:SeedNode[];elements:Tet[]}, result:SolidLevelOutput|undefined, previous?:ProbeReading) {
  if (!result || !Number.isFinite(result.max_displacement) || result.max_displacement<=0 ||
      result.elements?.length!==mesh.elements.length || result.nodes?.length!==mesh.nodes.length)
    throw new Error("Incomplete solid result for this mesh level.");
  const results=new Map(result.nodes.map(n=>[n.id,n]));
  const nodes=mesh.nodes.map(input=>{
    const n=results.get(input.id);
    if (!n || n.x!==input.x || n.y!==input.y || n.z!==input.z ||
        !displacement(n).every(Number.isFinite) ||
        !sameMagnitude(Math.hypot(...displacement(n)),n.displacement_magnitude)) throw new Error("Inconsistent solid nodal displacement or position.");
    return n;
  });
  const maximum=Math.max(...nodes.map(n=>n.displacement_magnitude));
  if (!sameMagnitude(maximum,result.max_displacement)) throw new Error("Inconsistent solid peak displacement.");
  // Resolve exact ties in seed order, regardless of solver response order.
  const peaks=nodes.filter(n=>n.displacement_magnitude===maximum);
  const peak={nodeId:peaks[0].id,position:position(peaks[0]),ties:peaks.length};

  const at=(xyz:Point)=>nodes.findIndex(n=>n.x===xyz[0] && n.y===xyz[1] && n.z===xyz[2]);
  const mid=at(center);
  let u:Point, method:ProbeReading["method"];
  if (mid>=0) {
    u=displacement(nodes[mid]); method="node";
  } else {
    const a=at([0,0,0]), b=at([2,1,0.5]);
    if (nodes.length!==8 || a<0 || b<0 || !mesh.elements.some(t=>{
      const corners=[t.node_a,t.node_b,t.node_c,t.node_d];
      return corners.includes(a) && corners.includes(b);
    })) throw new Error("Cannot locate the fixed probe on this solid mesh.");
    const lo=displacement(nodes[a]),hi=displacement(nodes[b]);
    u=lo.map((v,i)=>v*0.5+hi[i]*0.5) as Point; method="edge_midpoint";
  }
  const magnitude=Math.hypot(...u);
  const relative=previous && magnitude>0 ? Math.hypot(...u.map((v,i)=>v-previous.u[i]))/magnitude : null;
  const probe:ProbeReading={position:[...center],method,u,magnitude,change:Number.isFinite(relative)?relative:null};
  return {displacement:result.max_displacement,peak,probe};
}

export function probeVerdict(rows:{probe:ProbeReading}[]) {
  if (rows.length!==3) return null;
  const changes=rows.slice(1).map(r=>r.probe.change);
  if (changes.some(v=>v!==null && v>SOLID_CHANGE_LIMIT)) return "unstable";
  return changes.includes(null) ? "indeterminate" : "stable";
}
