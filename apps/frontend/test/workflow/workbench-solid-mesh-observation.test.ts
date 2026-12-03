import assert from "node:assert/strict";
import test from "node:test";
import { observeSolidLevel, probeVerdict } from "../../src/lib/models/solid-mesh-observation.ts";

const corners=Array.from({length:8},(_,i)=>({id:String(i),x:(i>>2)*2,y:(i>>1)&1,z:(i&1)/2}));
const mesh={nodes:corners,elements:[{node_a:0,node_b:4,node_c:6,node_d:7}]};
function field(nodes=mesh.nodes, sign=1) {
  const results=nodes.map(n=>{
    const ux=sign*(n.x-1), uy=sign*n.y, uz=-sign*n.z;
    return {...n,ux,uy,uz,displacement_magnitude:Math.hypot(ux,uy,uz)};
  }).reverse();
  return {nodes:results,elements:mesh.elements,max_displacement:Math.max(...results.map(n=>n.displacement_magnitude))};
}

test("an affine displacement field agrees at the material center by both observation methods",()=>{
  const first=observeSolidLevel(mesh,field());
  assert.deepEqual(first.probe.u,[0,0.5,-0.25]);
  assert.equal(first.probe.method,"edge_midpoint");
  assert.equal(first.peak.ties,2);
  assert.deepEqual(first.peak.position,[0,1,0.5]);
  const finer={...mesh,nodes:[...corners,{id:"mid",x:1,y:0.5,z:0.25}]};
  const second=observeSolidLevel(finer,field(finer.nodes),first.probe);
  assert.equal(second.probe.method,"node");
  assert.deepEqual(second.probe.u,first.probe.u);
  assert.equal(second.probe.change,0);
  const flipped=observeSolidLevel(finer,field(finer.nodes,-1),second.probe);
  assert.equal(flipped.probe.magnitude,second.probe.magnitude);
  assert.equal(flipped.probe.change,2);
  assert.equal(probeVerdict([first,second,flipped]),"unstable");
});

test("cancelling end displacements yield zero center magnitude, not false stability",()=>{
  const raw=field();
  raw.nodes=raw.nodes.map(n=>({...n,ux:n.x-1,uy:0,uz:0,displacement_magnitude:1}));
  raw.max_displacement=1;
  const first=observeSolidLevel(mesh,raw), next=observeSolidLevel(mesh,raw,first.probe);
  assert.equal(next.probe.magnitude,0);
  assert.equal(next.probe.change,null);
  assert.equal(probeVerdict([first,next,next]),"indeterminate");
  assert.equal(probeVerdict([first,next]),null);
});

test("reject swapped identities, inconsistent vector magnitudes and a missing interpolation edge",()=>{
  const raw=field();
  assert.throws(()=>observeSolidLevel(mesh,{...raw,nodes:raw.nodes.map((n,i)=>i ? n : {...n,id:"bad"})}),/position/);
  assert.throws(()=>observeSolidLevel(mesh,{...raw,nodes:raw.nodes.map(n=>({...n,z:n.z+1}))}),/position/);
  assert.throws(()=>observeSolidLevel(mesh,{...raw,nodes:raw.nodes.map(n=>({...n,uy:42}))}),/displacement/);
  assert.throws(()=>observeSolidLevel({...mesh,elements:[{node_a:0,node_b:4,node_c:2,node_d:1}]},raw),/locate/);
});
