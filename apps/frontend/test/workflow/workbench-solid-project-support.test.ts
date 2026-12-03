import assert from "node:assert/strict";
import test from "node:test";
import { clampBoundary, clampForSide, faceCase, parseSolidFaceCase, type SolidSide } from "../../src/lib/models/solid-face-case.ts";
import { prepareSolidWorkflow, solidLevels } from "../../src/lib/models/solid-face-workflow.ts";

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
