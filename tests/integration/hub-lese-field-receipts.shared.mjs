import assert from "node:assert/strict";
import { projectReadback } from "./hub-lese-receipts.shared.mjs";
import { verifyCellSolution } from "./workbench-projection-check.shared.mjs";

export async function fieldReceipts(api,report,bind,held) {
  assert.match(api,/^http:\/\/127\.0\.0\.1:\d+$/);
  const get=async path=>{
    const response=await fetch(api+"/api/v1/"+path,{redirect:"error",signal:AbortSignal.timeout(6000)});
    assert.equal(response.status,200);
    return response.json();
  };
  const {projects}=await get("projects"),{jobs}=await get("jobs");
  assert.equal(projects.length,1);
  assert.equal(projects[0].project_id,report.jobGroup);
  assert.equal(jobs.length,held?2:3);
  assert.equal(report.held,held);
  assert.equal(report.goal,held?"prescribed_potentials":"free_potential");
  const {rows,workers,lese}=await projectReadback(get,report.jobGroup,jobs,report,bind,8,true);
  const shape=held?"quad":"triangle";
  const receipts=[];
  for (const [i,{input,result,version,...ids}] of rows.entries()) {
    const kind=["electrostatic","heat","thermal"][i]+"_plane_"+shape+"_2d";
    const metric=["max_electric_field","max_temperature","max_stress"][i];
    assert.equal(version,1);
    const {version:saved}=await get("model-versions/"+encodeURIComponent(ids.versionId));
    assert.equal(saved.kind,kind);
    assert.deepEqual(input.nodes,result.input.nodes);
    assert.equal(input.elements.length,1);
    assert.equal(input.elements[0].id,result.input.elements[0].id);
    const proof={...ids,kind,reading:{metric,peak:result[metric]}};
    assert.deepEqual(report.rows[i],proof);
    receipts.push(proof);
  }
  const cell=verifyCellSolution(rows,shape,held);
  return {jobGroup:report.jobGroup,workers,archived:lese.scripts.length,receipts,cell,maxError:cell.errors};
}
