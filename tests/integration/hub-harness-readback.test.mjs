import assert from "node:assert/strict";
import test from "node:test";
import { physicalInput, sampleTrial } from "./hub-harness-readback.shared.mjs";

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
