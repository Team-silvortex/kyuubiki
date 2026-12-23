// Operator-only qualification. Fresh ports, temporary project library, no installed service.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { describeLeselang } from "./leselang-version.shared.mjs";
import { withStudyRestart } from "./hub-research-live.shared.mjs";
import { launchStudyBrowser } from "./hub-research.shared.mjs";
import { projectField } from "./workbench-leselang-projection.shared.mjs";
import { fieldAuthor } from "./workbench-leselang-projection-author.shared.mjs";
import { localAuthor } from "./lese-local-author.shared.mjs";
import { verifyProjection } from "./workbench-projection-check.shared.mjs";
import { get } from "./workbench-project-lese.shared.mjs";

const root=process.env.KYUUBIKI_LESELANG_ROOT;
const [port,digest,mode,model,modelPort]=process.argv.slice(2);
const automatic=mode==="--local-author";
const staged=automatic || mode==="--field-control";
assert.ok(root && (automatic?process.argv.length===7:staged?process.argv.length===5:[2,4].includes(process.argv.length)),
  "Use the pinned Lese checkout and optional peer port + SHA256 [--local-author model loopback-port]");
const peer=port ? {port:Number(port),sha256:digest} : undefined;
const version=await describeLeselang(root);
await mkdir(path.join(ROOT,"outputs"),{recursive:true});
const out=await mkdtemp(path.join(ROOT,"outputs","lese-transfer-"));
console.log(path.relative(ROOT,out));
const save=async(name,payload)=>writeFile(path.join(out,name+".json"),JSON.stringify(payload,null,2)+"\n",{mode:0o600,flag:"wx"});
const at=new Date();
const rows=[];
const transfers=[];
const events=[];
const viewports=[];
async function checkViewport(page,kind,result) {
  const [field,unit]=kind.startsWith("electrostatic") ? ["electric_field_magnitude","V/m"] :
    kind.startsWith("heat_") ? ["average_temperature","K"] : ["average_temperature_delta","K"];
  const metric=Math.abs(result.elements[0][field]);
  assert.ok(Number.isFinite(metric) && metric>0,kind);
  const svg=page.locator("svg[data-plane-field]");
  await svg.waitFor({state:"visible",timeout:6000});
  const actual=await svg.evaluate(s=>{
    const [title,legend]=s.querySelectorAll(":scope > text");
    const a=title.getBBox(), b=legend.getBBox();
    const cell=s.querySelector("polygon.plane-triangle:not(.plane-triangle--deformed)");
    const high=document.createElement("span");
    high.style.color="hsl(30 76% 56%)";
    return {field:s.dataset.planeField,maximum:Number(s.dataset.planeMaximum),
      title:title.textContent,legend:legend.textContent,fit:a.x+a.width<b.x && b.x+b.width<980,
      fill:cell.style.fill,highest:cell.style.fill===high.style.color,
      overlay:s.querySelectorAll(".plane-triangle--deformed").length};
  });
  viewports.push({kind,...actual});
  assert.equal(actual.field,field);
  assert.equal(actual.maximum,metric);
  assert.ok(actual.fit && actual.highest,JSON.stringify(actual));
  assert.ok(actual.legend.endsWith(" · "+unit),actual.legend);
  assert.doesNotMatch(actual.legend,/von Mises/i);
  assert.match(actual.title,kind.includes("quad") ? /quad|四边形/i : /triangle|三角形/i);
  if (kind.startsWith("electrostatic")) assert.match(actual.title,/electrostatic|静电/i);
  if (!kind.startsWith("thermal_")) assert.equal(actual.overlay,0);
}
const author=automatic && await localAuthor({model,port:modelPort,out,protocol:[],limit:20});
const checksum=obj=>createHash("sha256").update(JSON.stringify(obj)).digest("hex");

async function study({frontend,api,builds}) {
  const browser=await launchStudyBrowser();
  try {
    const page=await browser.newPage({viewport:{width:1400,height:900},serviceWorkers:"block"});
    const snapshot=()=>page.evaluate(()=>window.__kyuubikiGui.state());
    const invoke=async(id,payload={})=>{
      const reply=await page.evaluate(([id,payload])=>window.__kyuubikiGui.invoke(id,payload),[id,payload]);
      assert.ok(reply.ok && !reply.contextChanged && !reply.cancelled,id);
      return reply;
    };
    const evidence={at,builds,version,rows,transfers,events,staged,viewports};
    let runner;
    try {
      for (const cell of ["triangle","quad"]) {
        await page.goto(frontend+"/?newProject=blank",{waitUntil:"networkidle"});
        await page.waitForFunction(()=>window.__kyuubikiProjectionLeseVisit && window.__kyuubikiGui?.state().projectCatalogLoaded);
        const fresh=await snapshot();
        assert.ok(!fresh.selectedProjectId && !fresh.selectedModelId && !fresh.hasResult);
        if (staged) {
          runner??=await fieldAuthor(page,root,author,events);
          const first=rows.length;
          const trial=await runner.study(cell==="triangle"?"free_potential":"prescribed_potentials",async (receipt,ref)=>{
            const {job,result}=await get(api+"/api/v1/jobs/"+ref.jobId);
            assert.equal(job.worker_id,ref.workerId);
            assert.equal(job.project_id,ref.projectId);
            assert.equal(job.model_version_id,ref.versionId);
            assert.equal(result[ref.reading.metric],ref.reading.peak);
            assert.deepEqual(receipt.reading,ref.reading);
            rows.push({...ref,worker:job.worker_id,result});
            await save("confirmed-"+rows.length,rows.at(-1));
            await page.screenshot({path:path.join(out,receipt.studyKind+".png")});
            await checkViewport(page,receipt.studyKind,result);
          });
          assert.deepEqual(trial.rows,rows.slice(first).map(({worker,result,...ref})=>ref));
          for (const [i,ref] of trial.rows.entries()) {
            const receipt=trial.transfers[i];
            if (receipt) transfers.push({grant:{projectId:ref.projectId,jobId:ref.jobId,versionId:ref.versionId,
              from:ref.kind,to:receipt.to},receipt});
          }
          continue;
        }
        const {projectId}=await invoke("project/create",{name:"Insulator field transfer "+cell});
        const kinds=["electrostatic","heat","thermal"].map(p=>p+"_plane_"+cell+"_2d");
        await invoke("nav/setStudyKind",{studyKind:kinds[0]});
        for (const [i,kind] of kinds.entries()) {
          assert.equal((await snapshot()).studyKind,kind);
          const {modelId}=await invoke("model/save",{name:kind});
          const {selectedVersionId:versionId}=await snapshot();
          assert.ok(versionId && modelId && projectId);
          const {jobId,completion,status}=await invoke("job/run");
          assert.ok(jobId && completion==="terminal" && status==="completed");
          const {job,result}=await get(api+"/api/v1/jobs/"+jobId);
          assert.equal(job.model_version_id,versionId);
          assert.equal(job.project_id,projectId);
          assert.ok(job.status==="completed" && job.worker_id && result.input);
          rows.push({kind,projectId,modelId,versionId,jobId,worker:job.worker_id,result});
          console.log(kind,job.worker_id,jobId);
          await page.screenshot({path:path.join(out,kind+".png")});
          await checkViewport(page,kind,result);
          if (i===kinds.length-1) continue;
          const grant={from:kind,to:kinds[i+1],projectId,versionId,jobId};
          const receipt=await projectField(page,root,grant);
          transfers.push({grant,receipt});
          const after=await snapshot();
          assert.equal(after.studyKind,grant.to);
          assert.equal(after.selectedProjectId,projectId);
          assert.ok(!after.selectedVersionId && !after.selectedModelId && !after.hasResult && !after.jobStatus);
        }
      }
      return evidence;
    } finally {
      if (author) evidence.author=author.summary();
      await save("observed",evidence);
      await runner?.close();
    }
  } finally {
    await browser.close();
  }
}

async function reopened({api},evidence) {
  const {jobs}=await get(api+"/api/v1/jobs");
  assert.equal(rows.length,staged?5:6);
  assert.equal(transfers.filter(t=>t.receipt.phase==="held").length,staged?1:0);
  assert.equal(transfers.length,4);
  assert.equal(new Set(rows.map(r=>r.projectId)).size,2);
  assert.equal(new Set(rows.map(r=>r.modelId)).size,rows.length);
  assert.deepEqual(jobs.map(j=>j.job_id).sort(),rows.map(r=>r.jobId).sort());
  const verified=[];
  for (const {jobId,modelId,versionId,projectId,worker,result} of rows) {
    const bundle=await get(api+"/api/v1/projects/"+projectId+"/bundle");
    const job=bundle.jobs.find(j=>j.job_id===jobId);
    assert.equal(job.status,"completed");
    assert.equal(job.model_version_id,versionId);
    assert.equal(job.worker_id,worker);
    assert.ok(bundle.model_versions.some(v=>v.model_id===modelId && v.version_id===versionId));
    const stored=bundle.results.find(r=>r.job_id===jobId);
    assert.deepEqual(stored.result,result);
    verified.push({jobId,versionId,worker,sha256:checksum(result)});
  }
  const workers=[...new Set(verified.map(r=>r.worker))].sort();
  assert.deepEqual(workers,evidence.builds.map(b=>"rust-agent-rpc@"+b.id).sort());
  await save("independent",verifyProjection(evidence));
  await save("reopened",{at,finished:new Date(),verified,workers});
  console.log({jobs:verified.length,transfers:transfers.length,workers,reopened:true});
}

await withStudyRestart(study,reopened,{peer});
