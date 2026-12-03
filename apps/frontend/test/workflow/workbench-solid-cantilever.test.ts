import assert from "node:assert/strict";
import test from "node:test";
import { bendingStable } from "../../src/lib/models/solid-cantilever-study.ts";
import { bendingAxes, compareBendingAxes } from "../../src/lib/models/solid-bending-axes.ts";

test("both refinement steps must pass both independent cantilever observables",()=>{
  const row=(tipChange:number|null,energyChange:number|null)=>({bending:{tipChange,energyChange}});
  const initial=row(null,null), limit=row(.02,.02);
  assert.equal(bendingStable([initial,limit,limit]),true);
  assert.equal(bendingStable([initial,limit,row(.01,.03)]),false);
  assert.equal(bendingStable([initial,row(.03,0),limit]),false);
  assert.equal(bendingStable([initial,limit]),false);
  assert.equal(bendingStable([initial,{},limit]),false);
  assert.equal(bendingStable([initial,row(null,0),limit]),false);
});

test("directional sensitivity uses the common baseline and need not name the same axis for both outputs",()=>{
  const rows=bendingAxes.map(({grid},i)=>({grid,bending:{
    tipZM:-[10,12,11,18,13][i],energyJ:[2,3,4,3.5,5][i],
  }}));
  const comparison=compareBendingAxes(rows);
  assert.deepEqual(comparison.tip,{length:0.8,thickness:0.3,larger:"length"});
  assert.deepEqual(comparison.energy,{length:0.75,thickness:1.5,larger:"thickness"});
  rows[4].bending.tipZM=rows[3].bending.tipZM*(1+1e-12);
  assert.equal(compareBendingAxes(rows).tip.larger,"tie");
  assert.throws(()=>compareBendingAxes(rows.slice(0,4)),/Incomplete/);
  assert.throws(()=>compareBendingAxes([rows[0],rows[2],rows[1],...rows.slice(3)]),/Unexpected/);
  rows[0].bending.tipZM=NaN;
  assert.throws(()=>compareBendingAxes(rows),/Unexpected/);
});
