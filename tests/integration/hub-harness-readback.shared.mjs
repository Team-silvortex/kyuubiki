import assert from "node:assert/strict";

// The editor persists a material palette. Workers receive resolved properties.
// Strip only the verified reference, never any physical fields.
export function physicalInput(model) {
  assert.ok(Array.isArray(model?.nodes) && model.nodes.length);
  assert.ok(Array.isArray(model.elements) && model.elements.length);
  const elements=model.elements.map(element=>{
    const {material_id:id,...values}=element;
    if (id!==undefined) {
      assert.ok(typeof id==="string" && id.length>0 && Array.isArray(model.materials));
      const match=model.materials.filter(m=>m.id===id);
      assert.equal(match.length,1);
      assert.ok(Number.isFinite(values.youngs_modulus) && values.youngs_modulus>0);
      assert.equal(match[0].youngs_modulus,values.youngs_modulus);
    }
    return values;
  });
  return {nodes:model.nodes,elements};
}

// An independent observer must not be able to tear down an active study.
// No incomplete readback is promoted to a verified artifact.
export async function sampleTrial({trial,observe,save,turn}) {
  let stage="windows";
  try {
    const windows=await trial.windows();
    stage="readback";
    const record=await observe();
    stage="write";
    await save("readback-"+turn,{at:new Date().toISOString(),windows,...record});
    return {ok:true,windows};
  } catch(error) {
    const failure={at:new Date().toISOString(),turn,stage,
      reason:error?.code==="ERR_ASSERTION"?"mismatch":"unavailable"};
    try { await save("unconfirmed-"+turn,failure); }
    catch { failure.persisted=false; }
    return {ok:false,failure};
  }
}
