import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { launchStudyBrowser } from "./hub-research.shared.mjs";

const invoke = (page, action, payload={}) =>
  page.evaluate(([a,p])=>window.__kyuubikiGui.invoke(a,p),[action,payload]);

const waitVersion = (page,id) => page.waitForFunction(
  id=>window.__kyuubikiGui.state().selectedVersionId===id, id);

export async function openSaved(page,frontend,{projectId,name,versionId,modelId}) {
  await page.goto(frontend+"/?newProject=blank&desktopLanguage=en",{waitUntil:"networkidle"});
  await page.waitForFunction(()=>window.__kyuubikiGui?.state().projectCatalogLoaded);
  await invoke(page,"project/select",{projectId});
  await page.evaluate(()=>window.__kyuubikiPwdt.openSidebar("library"));
  await page.evaluate(()=>window.__kyuubikiPwdt.openTabs({libraryTab:"models"}));
  await page.locator('[data-workbench-library-model-page="saved"]').click();
  if (modelId) assert.match(modelId,/^[a-zA-Z0-9_-]+$/);
  const selector = modelId ? 'button.history-item[data-workbench-saved-model="'+modelId+'"]' : "button.history-item";
  await page.locator(selector).filter({hasText:name}).click();
  // The payload becomes visible before its version catalogue is ready. Use
  // the same navigation signal as the Library's export and script controls.
  await page.locator(selector+'[aria-current="true"][aria-busy="false"]').filter({hasText:name}).waitFor();
  await waitVersion(page,versionId);
}

async function downloadProject(page,partial=false) {
  let confirmed=false;
  const approve=async dialog=>{
    if (!confirmed && dialog.type()==="confirm" && dialog.message().startsWith("The action project/exportJson is high risk ")) {
      confirmed=true;
      await dialog.accept();
    } else await dialog.dismiss();
  };
  page.on("dialog",approve);
  try {
    const [download,exported]=await Promise.all([page.waitForEvent("download"),invoke(page,"project/exportJson")]);
    assert.ok(confirmed && exported.ok);
    assert.equal(exported.partial,partial);
    const bytes=await readFile(await download.path());
    return {bytes,local:JSON.parse(bytes),sha256:createHash("sha256").update(bytes).digest("hex")};
  } finally {page.off("dialog",approve);}
}

// A separate browser has no session, selection, checkpoint journal or user data
// from the desktop trial. Complete the clean export before any negative control.
async function readbackEdit(frontend,bundle,checkWorkspace,modelId,afterClean) {
  const origin=new URL(frontend);
  assert.equal(frontend,"http://127.0.0.1:"+origin.port);
  assert.ok(Number(origin.port)>1024 && ![3000,4000,5001,5002].includes(Number(origin.port)));
  if (!modelId) assert.equal(bundle.models.length,1);
  const model = modelId ? bundle.models.find(m=>m.model_id===modelId) : bundle.models[0];
  assert.ok(model);
  const version=bundle.model_versions.find(v=>v.version_id===model.latest_version_id);
  assert.ok(version && version.project_id===model.project_id && version.model_id===model.model_id);
  const browser=await launchStudyBrowser();
  try {
    const page=await browser.newPage();
    page.setDefaultTimeout(12000);
    const errors=[],writes=[];
    page.on("pageerror",e=>errors.push(e.message));
    page.on("request",r=>{
      const url=new URL(r.url());
      if (url.pathname.startsWith("/api/") && url.pathname!=="/api/v1/security-events" &&
        !["GET","OPTIONS","HEAD"].includes(r.method())) writes.push(url.pathname);
    });
    await openSaved(page,frontend,{projectId:model.project_id,versionId:version.version_id,name:model.name,modelId});
    const {bytes,local,sha256}=await downloadProject(page);
    assert.equal(local.project.project_id,model.project_id);
    assert.equal(local.active_model_id,version.model_id);
    assert.equal(local.active_version_id,version.version_id);
    assert.deepEqual(local.models.map(m=>m.model_id).sort(),bundle.models.map(m=>m.model_id).sort());
    assert.equal(local.model_versions.length,bundle.model_versions.length);
    for (const v of bundle.model_versions) {
      const saved=local.model_versions.find(item=>item.version_id===v.version_id);
      assert.equal(saved.model_id,v.model_id);
      assert.deepEqual(saved.payload,v.payload);
    }
    const details=checkWorkspace(local.workspace_snapshot,version,local);
    const extra=await afterClean?.({page,bytes,local,download:partial=>downloadProject(page,partial)});
    assert.deepEqual(errors,[]);
    assert.deepEqual(writes,[]);
    return {method:"fresh-editor-library-export",project:model.project_id,model:model.model_id,
      latest:version.version_id,versionCount:local.model_versions.length,...details,writes:writes.length,
      sha256,...extra};
  } finally {await browser.close();}
}

export function readbackSpatialRevisions(frontend,bundle,afterClean) {
  return readbackEdit(frontend,bundle,({nodes,elements},version,local)=>{
    assert.deepEqual(nodes,version.payload.nodes);
    assert.deepEqual(elements,version.payload.elements);
    assert.equal(local.jobs.length,2);
    assert.equal(local.results.length,2);
    const versions=bundle.model_versions.map(v=>{
      const job=bundle.jobs.find(j=>j.model_version_id===v.version_id);
      const saved=local.jobs.find(j=>j.job_id===job.job_id);
      assert.equal(saved.model_version_id,v.version_id);
      const result=bundle.results.find(r=>r.job_id===job.job_id).result;
      assert.deepEqual(local.results.find(r=>r.job_id===job.job_id).result,result);
      return {version:v.version_id,job:job.job_id};
    });
    return {versions};
  },undefined,afterClean);
}

export function readbackTrussEdit(frontend,bundle) {
  return readbackEdit(frontend,bundle,({nodes,elements},version)=>{
    assert.ok(Array.isArray(nodes) && nodes.length && Array.isArray(elements) && elements.length);
    assert.deepEqual(nodes,version.payload.nodes);
    assert.deepEqual(elements,version.payload.elements);
    return {nodes:nodes.length,elements:elements.length,forcesY_N:nodes.map(n=>n.load_y).filter(Boolean)};
  });
}

// The clean native session after a forced exit opens a new axial bar, not
// the uncommitted study truss. Both sides must agree with the independent
// default; comparing absent arrays would prove nothing about this save.
export const freshBar = Object.freeze({
  kind:"axial_bar_1d", model_schema_version:"kyuubiki.model/v1",
  length:1.2, area:0.01, elements:6, material:"210", tip_force:1800, youngs_modulus_gpa:210
});

export function readbackFreshBar(frontend,bundle,modelId) {
  return readbackEdit(frontend,bundle,(draft,{payload:saved})=>{
    for (const [field,expected] of Object.entries(freshBar)) {
      assert.equal(saved[field],expected,"persisted bar: "+field);
      assert.equal(draft[field],expected,"reopened bar: "+field);
    }
    return {bar:Object.fromEntries(Object.keys(freshBar).map(k=>[k,draft[k]]))};
  },modelId);
}
