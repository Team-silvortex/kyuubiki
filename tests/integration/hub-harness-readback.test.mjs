import assert from "node:assert/strict";
import test from "node:test";
import { physicalInput, sampleTrial } from "./hub-harness-readback.shared.mjs";
import { checkSpatialTrial } from "./hub-harness-spatial-audit.shared.mjs";

const e={id:"e0",area:10e-6,node_i:0,node_j:1,youngs_modulus:69e9};
const material={id:"mat-1",youngs_modulus:e.youngs_modulus};
const model={nodes:[{x:0},{x:1}],elements:[{...e,material_id:material.id}],materials:[material]};

test("Native observation compares all physical inputs and resolves only unambiguous materials",()=>{
  const submitted={nodes:model.nodes,elements:[e]};
  assert.deepEqual(physicalInput(model),physicalInput(submitted));
  for(const materials of [[],[material,material],[{...material,youngs_modulus:70e9}],undefined])
    assert.throws(()=>physicalInput({...model,materials}));
  for(const patch of [{area:20e-6},{node_i:1},{node_j:0},{extra:true}])
    assert.notDeepEqual(physicalInput(model),physicalInput({...submitted,elements:[{...e,...patch}]}));
  assert.notDeepEqual(physicalInput(model),physicalInput({...submitted,nodes:[{x:0},{x:1,load_y:-100}]}));
  assert.throws(()=>physicalInput({...model,elements:[{material_id:material.id}]}));
});

test("A failed observation cannot close a trial, forge a readback or emit a provider payload",async()=>{
  const files=new Map();
  const trial={windows:async()=>({Hub:[1]}),close:()=>assert.fail()};
  const save=async(key,row)=>files.set(key,row);
  const bad=await sampleTrial({trial,save,turn:1,observe:async()=>assert.fail("private")});
  assert.equal(bad.ok,false);
  assert.equal(files.get("unconfirmed-1").reason,"mismatch");
  assert.ok(!JSON.stringify(bad).includes("private"));
  assert.ok(!files.has("readback-1"));
  const err=async()=>{throw Error("private")};
  assert.equal((await sampleTrial({trial,turn:2,observe:err,save:err})).failure.persisted,false);
  const next=await sampleTrial({trial,save,turn:3,observe:async()=>({rows:[1]})});
  assert.equal(next.ok,true);
  assert.deepEqual(files.get("readback-3").rows,[1]);
});

test("3D readback: three independent axes, including an external load at a restraint",()=>{
  // Three orthogonal bars: u_i = F_i L_i / EA. The extra +5 N load at
  // node 0 changes the support resultant, not the free joint's displacement.
  const nodes=[
    [1,0,0,true,true,true,0,5,0],
    [0,2,0,true,true,true,0,0,0],
    [0,0,3,true,true,true,0,0,0],
    [0,0,0,false,false,false,3,-4,6],
  ];
  const readings=[[0,0,0],[0,0,0],[0,0,0],[3e-5,-8e-5,18e-5]];
  const trial={
    input:{tool:"solve_truss_3d",nodes,members:[0,1,2].map(i=>[i,3,1e-4,1e9])},
    readings,metrics:{max_displacement:Math.sqrt(397)*1e-5,max_stress:60000},
  };
  const result={
    nodes:nodes.map(([x,y,z],index)=>{
      const [ux,uy,uz]=readings[index];
      return {index,x,y,z,ux,uy,uz};
    }),
    elements:[-3,4,-6].map((force,index)=>({
      index,node_i:index,node_j:3,length:index+1,axial_force:force,stress:force*1e4,
      strain:force*1e-5,strain_energy_density:force**2/20,
    })),
    total_strain_energy:0.000745,max_strain_energy_density:1.8,
  };
  const check=()=>checkSpatialTrial(trial,result);
  const audit=check();
  assert.ok(audit.reactionsN.every((r,i)=>Math.abs(r-[-3,-1,-6][i])<1e-12));
  assert.ok(audit.residualNm<1e-12 && audit.residualN<1e-12);
  for(const [row,key,bad] of [
    [result.nodes[0],"index",1],[result.nodes[3],"uz",0],
    [result.elements[0],"node_j",2],[result.elements[0],"strain",3e-5],
    [result.elements[1],"length",1],[result.elements[1],"axial_force",-4],
    [result.elements[2],"strain_energy_density",0],[result,"total_strain_energy",0],
    [result,"max_strain_energy_density",0],[trial.metrics,"max_stress",60],
  ]) {
    const before=row[key];
    row[key]=bad;
    assert.throws(check,assert.AssertionError,key);
    row[key]=before;
  }
  // Matching bad copies on both sides must still fail the independent solve.
  readings[3][2]=result.nodes[3].uz=18.01e-5;
  assert.throws(check,assert.AssertionError);
});
