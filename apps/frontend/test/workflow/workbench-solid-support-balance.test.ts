import assert from "node:assert/strict";
import test from "node:test";
import { checkSupportBalance } from "../../src/lib/models/solid-support-balance.ts";
import type { FaceDeclaration } from "../../src/lib/models/solid-face-case.ts";

// Pure axial loading: four equal nodal shares on each end face.
const faces:FaceDeclaration[]=[{side:"x_max",total_force_n:[4,0,0]}];
const nodes=Array.from({length:8},(_,i)=>{
  const x=i>=4?2:0;
  return {id:String(i),x,y:(i>>1)&1,z:(i&1)/2,fix_x:x===0,fix_y:x===0,fix_z:x===0,
    load_x:x===2?1:0,load_y:0,load_z:0};
});
const result=()=>({input:{nodes:structuredClone(nodes)},nodes:nodes.map(n=>({id:n.id,
  reaction_x:n.x===0?-1:0,reaction_y:0,reaction_z:0})).reverse()});
test("clamp reaction and moment are checked against the face centroid, independent of result order",()=>{
  const balance=checkSupportBalance(nodes,faces,result());
  assert.equal(balance.supportedNodes,4);
  assert.deepEqual(balance.applied,[4,0,0]);
  assert.deepEqual(balance.reaction,[-4,0,0]);
  assert.deepEqual(balance.appliedMoment,[0,1,-2]);
  assert.deepEqual(balance.reactionMoment,[0,-1,2]);
});
test("reject stale support, free-dof reaction, and a wrong moment even with the correct resultant",()=>{
  const stale=result();stale.input.nodes[0].fix_x=false;
  assert.throws(()=>checkSupportBalance(nodes,faces,stale),/support differs/);
  const free=result();free.nodes.find(n=>n.id==="5")!.reaction_z=1;
  assert.throws(()=>checkSupportBalance(nodes,faces,free),/free solid/);
  const offset=result();offset.nodes.find(n=>n.id==="1")!.reaction_x=0;
  offset.nodes.find(n=>n.id==="2")!.reaction_x=-2;
  assert.throws(()=>checkSupportBalance(nodes,faces,offset),/moment balance/);
});

test("outward pressure yields the same audited force and moment as an axial resultant",()=>{
  const pressure:FaceDeclaration[]=[{side:"x_max",pressure_pa:-8}];
  assert.deepEqual(checkSupportBalance(nodes,pressure,result()),checkSupportBalance(nodes,faces,result()));
  const duplicate=result();
  duplicate.nodes.push(duplicate.nodes[0]);
  assert.throws(()=>checkSupportBalance(nodes,pressure,duplicate),/Incomplete/);
});
