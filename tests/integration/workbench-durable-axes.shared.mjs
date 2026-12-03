import assert from "node:assert/strict";
import {bendingFixture} from "./workbench-panel-solid-bending.shared.mjs";

export const grids=[[2,2,2],[4,2,2],[2,2,4],[8,2,2],[2,2,8]];
export function directionalFixture(body) {
  const artifacts={"case_output.case":body.input_artifacts.case_input};
  for (const [i,grid] of grids.entries()) {
    const k=grid.join("x"),seed=body.input_artifacts["seed_"+k];
    artifacts["seed_"+k+".model"]=seed;
    artifacts["output_"+k+".result"]=bendingFixture(seed,i,false);
  }
  return {workflow_id:body.graph.id,artifacts};
}
export function checkDirectionalReport(report,native) {
  assert.equal(report.status,"compared");assert.equal(report.study,"cantilever_axes");
  assert.deepEqual(report.rows.map(r=>r.grid),grids);
  assert.deepEqual(report.rows.map(r=>r.parent),[null,0,0,1,2]);
  for (const {bending:b,parent} of report.rows) {
    assert.ok(b.tipZM<0 && b.energyJ>0 && b.workResidual<=1e-8);
    for (const [quantity,change] of [["tipZM","tipChange"],["energyJ","energyChange"]]) {
      const expected=parent===null?null:Math.abs((b[quantity]-report.rows[parent].bending[quantity])/b[quantity]);
      assert.equal(b[change],expected);
    }
  }
  const base=report.rows[0].bending;
  if (native) {
    // Rounded measurements recorded for the prior five-job native route, not analytical solutions.
    for (const [i,tipMicrons,energyMicroJ] of [[3,-0.68532,119.840],[4,-0.26367,46.103]]) {
      const b=report.rows[i].bending;
      assert.ok(Math.abs(1e6*b.tipZM-tipMicrons)<0.00001);
      assert.ok(Math.abs(1e6*b.energyJ-energyMicroJ)<0.001);
    }
  }
  for (const [metric,k] of [["tip","tipZM"],["energy","energyJ"]])
    for (const [axis,i] of [["length",3],["thickness",4]])
      assert.equal(report.axisComparison[metric][axis],Math.abs((report.rows[i].bending[k]-base[k])/base[k]));
}
