import assert from "node:assert/strict";
import test from "node:test";
import { panelForceBalance } from "../../src/lib/models/panel-force-balance.ts";

function plate(offset = 0) {
  const nodes = [[0,0,true,true,2,-7], [1,0,false,true,0,0], [1,1,false,false,3,-4], [0,1,false,false,0,-6]].map(
    ([x,y,fx,fy,px,py], i) => ({ id: "p"+i, x: Number(x)+offset, y: Number(y)+offset, fix_x: !!fx, fix_y: !!fy,
      load_x: Number(px), load_y: Number(py) }));
  const results = nodes.map(({id,x,y}, index) => ({ id, x, y, index,
    ...(index === 0 ? {reaction_x: -5, reaction_y: 10} : index === 1 ? {reaction_y: 7} : {}) }));
  return { nodes, results };
}
test("reaction and external force balance include loads on supports and moments about the reported origin", () => {
  for (const offset of [0, 1e9]) {
    const {nodes, results} = plate(offset);
    const b = panelForceBalance(nodes, results, {nodes})!;
    assert.deepEqual([b.originM, b.appliedN, b.reactionN, b.residualN, b.residualMomentNm],
      [[offset,offset], [5,-17], [-5,17], [0,0], 0]);
    assert.deepEqual(b.supports[1].reactionN, [null,7]);
    const swapped = panelForceBalance(nodes, results.map((n,i) =>
      i < 2 ? {...n, reaction_y: i === 0 ? 7 : 10} : n), {nodes})!;
    assert.deepEqual(swapped.residualN, [0,0]);
    assert.equal(swapped.residualMomentNm, 3);
  }
});
test("legacy absence is not zero; partial, nonfinite, free-axis and wrong-mesh receipts fail", () => {
  const {nodes, results} = plate();
  assert.equal(panelForceBalance(nodes, nodes, {nodes}), null);
  for (const patch of [{ reaction_y: undefined }, {reaction_x: 0}, { reaction_y: Infinity }, { id: "other" }, {index: 0}]) {
    const r = results.map((n,i) => i === 1 ? {...n, ...patch} : n);
    assert.throws(() => panelForceBalance(nodes, r, {nodes}), /Panel reaction mesh|support reaction/);
  }
  assert.throws(() => panelForceBalance(nodes, results, {nodes: nodes.map(n => ({...n, load_y: 0}))}), /mesh mismatch/);
});
test("bounded readback includes the contribution of every support even when previews are truncated", () => {
  const nodes = Array.from({ length: 12 }, (_,i) => ({id:"n"+i, x:i, y:0, fix_x:false, fix_y:true, load_x:0, load_y:-1}));
  const b = panelForceBalance(nodes, nodes.map((n,index) => ({...n,index,reaction_y:1})), {nodes})!;
  assert.equal(b.supportCount, 12); assert.equal(b.supports.length, 8);
  assert.deepEqual(b.reactionN, [0,12]); assert.equal(b.residualMomentNm, 0);
});
