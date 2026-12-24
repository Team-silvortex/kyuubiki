// Opt-in preflight before the installed Workbench trial. Real API / SQLite,
// no desktop, model API, provider credentials, or solver request.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { withStudyServices } from "./hub-research-live.shared.mjs";

import { freshBar, readbackFreshBar } from "./workbench-takeover-readback.shared.mjs";

await withStudyServices(async ({api,frontend,cut})=>{
  const url = api+"/api/v1/";
  const send = (route, body, status=body?201:200) => fetch(url+route, {
    method:body?"POST":"GET", headers:{"content-type":"application/json"},
    redirect:"error", signal:AbortSignal.timeout(20_000), body:JSON.stringify(body),
  }).then(async r=>{
    assert.equal(r.status,status);
    return r.json();
  });
  const {project:{project_id:id}} = await send("projects",{name:"Disposable checkpoint cut"});
  const route = "projects/"+id+"/models";
  const input = {name:"Pre-commit trial", kind:"truss_2d", request_id:randomUUID(), payload:{version:1}};
  const lookup = "checkpoints/model/"+id+"/"+input.request_id;
  const pending = send(route,input).then(()=>assert.fail("interrupted write returned success"),
    error=>{assert.equal(error.cause?.code,"UND_ERR_SOCKET");});
  const abort = new AbortController();
  try {
    await Promise.race([cut.entered(abort.signal), pending.then(()=>assert.fail("write settled before cut"))]);
    await cut.stop();
    await pending;
    await cut.restore();
    assert.deepEqual(await send(lookup), {checkpoint:{status:"unknown"}});
    const bundle = await send("projects/"+id+"/bundle");
    assert.deepEqual(bundle.models, []);
    assert.deepEqual(bundle.model_versions, []);
    assert.deepEqual((await send("jobs")).jobs, []);
    cut.outside();
    // A separate explicit action with its own ID, only in this disposable API preflight.
    const fresh = {name:"Explicit new save", kind:freshBar.kind, request_id:randomUUID(),
      payload:{...freshBar,name:"Explicit new save"}};
    const {model} = await send(route,fresh);
    const {checkpoint} = await send("checkpoints/model/"+id+"/"+fresh.request_id);
    assert.equal(checkpoint.status,"committed");
    assert.equal(checkpoint.model_id,model.model_id);
    assert.equal(checkpoint.version_id,model.latest_version_id);
    assert.deepEqual(await send(lookup), {checkpoint:{status:"unknown"}});
    const latest = await send("projects/"+id+"/bundle");
    assert.equal(latest.models.length,1);
    assert.equal(latest.model_versions.length,1);
    const reopened=await readbackFreshBar(frontend,latest);
    assert.equal(reopened.latest,checkpoint.version_id);
    assert.deepEqual(await send(lookup), {checkpoint:{status:"unknown"}});
    console.log(JSON.stringify({...cut.proof, reopened, original:"unknown", distinctNewSave:checkpoint.status}));
  } finally {
    abort.abort();
  }
},{transactionCut:true});
