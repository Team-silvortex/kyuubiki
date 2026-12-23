import assert from "node:assert/strict";
import {test} from "node:test";
import {verifyFieldResult,verifyFieldVersion,type FieldReads} from "../../src/lib/scripting/field-study-proof.ts";

function setup() {
  const input={
    materials:[{id:"mat1",name:"plate",youngs_modulus:210e9,poisson_ratio:0.33}],
    nodes:[{id:"n0",x:0,y:0,fix_x:true,fix_y:true,load_x:0,load_y:0,temperature_delta:20}],
    elements:[{id:"face",node_i:0,node_j:1,node_k:2,material_id:"mat1",youngs_modulus:70e9,
      thermal_expansion:11e-6,thickness:0.01,poisson_ratio:0.25}],
  };
  const ref={projectId:"p",modelId:"m",versionId:"v",kind:"thermal_plane_triangle_2d",input};
  const payload=structuredClone(input);
  const {material_id,...cell}=input.elements[0];
  const output={nodes:structuredClone(input.nodes),elements:[{...cell,youngs_modulus:210e9,poisson_ratio:0.33}]};
  const version={project_id:"p",model_id:"m",version_id:"v",version_number:1,kind:ref.kind,payload};
  const model={project_id:"p",model_id:"m",latest_version_id:"v",kind:ref.kind};
  const job={job_id:"j",project_id:"p",model_version_id:"v",status:"completed",worker_id:"agent"};
  const result={input:output,max_stress:12345};
  const displayed=structuredClone(result);
  const reads={readJob:async()=>({job,result}),readModel:async()=>({model}),readVersion:async()=>({version})} as unknown as FieldReads;
  const guard=()=>{};
  const verify=()=>verifyFieldResult(ref,"j",displayed,reads,guard);
  return {job,model,payload,output,displayed,reads,ref,verify,check:()=>verifyFieldVersion(ref,reads,guard)};
}

test("field evidence: compare raw material bindings on disk, resolved elastic coefficients on the wire",async()=>{
  const h=setup();
  assert.deepEqual(await h.verify(),{workerId:"agent",reading:{metric:"max_stress",peak:12345}});
  h.payload.materials[0].youngs_modulus*=0.9;
  await assert.rejects(h.check(),/save_mismatch/);
  h.payload.materials[0].youngs_modulus=210e9;
  h.payload.elements[0].material_id="not_mat1";
  await assert.rejects(h.check(),/save_mismatch/);
});

test("field evidence: matching two copies of the wrong job input cannot certify it",async()=>{
  for (const modify of [
    (m:ReturnType<typeof setup>["output"])=>{m.elements[0].youngs_modulus=70e9;},
    (m:ReturnType<typeof setup>["output"])=>{m.elements[0].poisson_ratio=0.25;},
    (m:ReturnType<typeof setup>["output"])=>{m.elements[0].thermal_expansion*=2;},
    (m:ReturnType<typeof setup>["output"])=>{m.nodes[0].temperature_delta=25;},
    (m:ReturnType<typeof setup>["output"])=>{m.nodes[0].fix_y=false;},
  ]) {
    const h=setup();
    modify(h.output);
    modify(h.displayed.input);
    await assert.rejects(h.verify(),/solver_input_mismatch/);
  }
});

test("field evidence: recheck identity, readback, newest revision and operator takeover",async()=>{
  const h=setup();
  h.job.job_id="wrong";
  await assert.rejects(h.verify(),/wrong_job/);
  h.job.job_id="j";
  h.displayed.max_stress+=1;
  await assert.rejects(h.verify(),/result_mismatch/);
  h.displayed.max_stress-=1;
  h.model.latest_version_id="other";
  await assert.rejects(h.verify(),/superseded/);
  let checks=0;
  await assert.rejects(verifyFieldVersion(h.ref,h.reads,()=>{if (++checks>1) throw Error("takeover");}),/takeover/);
});
