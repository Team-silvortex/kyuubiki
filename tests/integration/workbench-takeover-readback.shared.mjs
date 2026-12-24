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
  await waitVersion(page,versionId);
}

// A separate browser has no session, selection, checkpoint journal or user data
// from the desktop trial. No network mocking and no project writes on reopen.
async function readbackEdit(frontend,bundle,checkWorkspace,modelId) {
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
    let confirmed=false;
    page.on("dialog",async dialog=>{
      if (!confirmed && dialog.type()==="confirm" && dialog.message().startsWith("The action project/exportJson is high risk ")) {
        confirmed=true;
        await dialog.accept();
      } else await dialog.dismiss();
    });
    const [download,exported]=await Promise.all([page.waitForEvent("download"),invoke(page,"project/exportJson")]);
    assert.ok(confirmed && exported.ok && !exported.partial);
    const bytes=await readFile(await download.path());
    const local=JSON.parse(bytes);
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
    const details=checkWorkspace(local.workspace_snapshot,version);
    assert.deepEqual(errors,[]);
    assert.deepEqual(writes,[]);
    return {method:"fresh-editor-library-export",project:model.project_id,model:model.model_id,
      latest:version.version_id,versionCount:local.model_versions.length,...details,writes:writes.length,
      sha256:createHash("sha256").update(bytes).digest("hex")};
  } finally {await browser.close();}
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
