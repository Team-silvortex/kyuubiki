import assert from "node:assert/strict";
import { runPanelLese } from "./workbench-panel-leselang.shared.mjs";

// The VM can prepare one projection. Only the host gets the confirm method.
export async function projectField(page, root, grant, beforeConfirm) {
  const visit=await page.evaluateHandle(value=>window.__kyuubikiProjectionLeseVisit(value),grant);
  const controls=await visit.getProperty("controls");
  try {
    const run=program=>runPanelLese(page,root,program,null,undefined,controls);
    const prepared=await run("prepare-projection.lese");
    assert.equal(prepared.clicks,1);
    const data=JSON.parse(prepared.value);
    assert.equal(data.phase,"prepared");
    assert.equal(data.from,grant.from);
    assert.equal(data.to,grant.to);
    await beforeConfirm?.();
    const after=await visit.evaluate((v,value)=>v.confirm(value),prepared.value);
    const read=await run("observe-projection.lese");
    assert.equal(read.clicks,0);
    assert.equal(read.value,after);
    const draft=JSON.parse(read.value);
    assert.equal(draft.phase,"draft");
    assert.equal(draft.to,grant.to);
    assert.notEqual(draft.nonce,data.nonce);
    await assert.rejects(visit.evaluate((v,value)=>v.confirm(value),prepared.value),/projection:expired/);
    return draft;
  } finally {
    await visit.evaluate(v=>v.close()).catch(()=>{});
    await controls.dispose();
    await visit.dispose();
  }
}
