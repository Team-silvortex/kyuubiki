import assert from "node:assert/strict";
import test from "node:test";
import { clampBoundary, clampForSide, faceCase, parseSolidFaceCase, type SolidSide } from "../../src/lib/models/solid-face-case.ts";
import { prepareSolidWorkflow, solidLevels } from "../../src/lib/models/solid-face-workflow.ts";
import { specimenRotation } from "../../src/lib/models/solid-reference-rotation.ts";

test("solid project support reads old point cases and preserves a clamp even before loads are declared", () => {
  const legacy = faceCase([]);
  assert.ok(!Object.hasOwn(legacy, "support"));
  assert.deepEqual(parseSolidFaceCase(legacy), legacy);
  assert.deepEqual(parseSolidFaceCase({...legacy, support: "three_points"}), legacy);
  const clamp = faceCase([], "clamp_x_min");
  assert.equal(parseSolidFaceCase(JSON.parse(JSON.stringify(clamp))).support, "clamp_x_min");
  for (const support of ["symmetry_min_planes", "clamp_x", "clamp_w_min", "", null, undefined]) {
    assert.throws(() => parseSolidFaceCase({...legacy, support}), /unsupported project support/);
  }
  assert.throws(() => parseSolidFaceCase({...clamp, ignored: true}), /unsupported case/);
});

test("each box clamp fully replaces the point supports on precisely its geometric plane after refinement", () => {
  for (const [side,axis,coordinate,area] of [
    ["x_min","x",0,0.5],["x_max","x",2,0.5],["y_min","y",0,1],["y_max","y",1,1],
    ["z_min","z",0,2],["z_max","z",0.5,2],
  ] as const satisfies readonly (readonly [SolidSide,"x"|"y"|"z",number,number])[]) {
    const support=clampForSide(side);
    assert.equal(parseSolidFaceCase(faceCase([],support)).support,support);
    assert.equal(clampBoundary(support).areaM2,area);
    for (const level of solidLevels) {
      const {nodes}=prepareSolidWorkflow([{side:"x_max",total_force_n:[1,0,0]}],level,support).input_artifacts.seed;
      assert.equal(nodes.filter(n=>n.fix_x).length,(level+1)**2);
      for (const n of nodes) assert.deepEqual([n.fix_x,n.fix_y,n.fix_z],Array(3).fill(n[axis]===coordinate),side+" "+n.id);
    }
  }
});
test("pressure is preserved in Pa and incompatible or unrepresentable declarations fail closed",()=>{
  const side="z_max" as const, record=faceCase([{side,pressure_pa:0}]);
  assert.deepEqual(parseSolidFaceCase(JSON.parse(JSON.stringify(record))),record);
  for (const invalid of [null,"700",Infinity,Number.MAX_VALUE]) {
    assert.throws(()=>parseSolidFaceCase({...record,faces:[{side,pressure_pa:invalid}]}));
  }
  assert.throws(()=>parseSolidFaceCase({...record,faces:[{side,pressure_pa:0,total_force_n:[0,0,0]}]}));
});

test("rotating a prepared specimen carries its force vector, face normal and whole clamp, not the project",()=>{
  const face={side:"x_min" as const,total_force_n:[3,4,5] as [number,number,number]};
  for (const [axis,expected,normal] of [
    ["x",[3,-5,4],[-1,0,0]],["y",[5,4,-3],[0,0,1]],["z",[-4,3,5],[0,-1,0]],
  ] as const) {
    const rotate=specimenRotation({axis,angleDegrees:450});
    const plan=prepareSolidWorkflow([face],2,"clamp_x_max",rotate);
    const bridge=plan.graph.nodes.find(n=>n.operator_id==="bridge.solid_tetra_face_loads")!;
    assert.deepEqual(JSON.parse(JSON.stringify(bridge.config?.faces)),[
      {side:{outward_normal:normal,tolerance_m:1e-10},total_force_n:expected}]);
    const fixed=plan.input_artifacts.seed.nodes.filter(n=>n.fix_x && n.fix_y && n.fix_z);
    assert.equal(fixed.length,9);
    assert.ok(fixed.some(n=>n.id==="B"));
  }
  assert.deepEqual(face,{side:"x_min",total_force_n:[3,4,5]});
  assert.equal(specimenRotation({axis:"z",angleDegrees:-360}),undefined);
  for (const value of [null,{axis:"a",angleDegrees:90},{axis:"x",angleDegrees:Infinity},{axis:"x",angleDegrees:0,extra:true}])
    assert.throws(()=>specimenRotation(value),/Expected rotation/);
  assert.throws(()=>prepareSolidWorkflow([face],1,"symmetry_min_planes",specimenRotation({axis:"y",angleDegrees:10})),/fully clamped/);
});
