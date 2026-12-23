// Operator-only, isolated Mac Workbench + optional pinned Ubuntu Agent.
// Without --local-author, deterministic Lese drives the exact same VM and editor.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { describeLeselang, leseWorker } from "./leselang-version.shared.mjs";
import { withStudyRestart } from "./hub-research-live.shared.mjs";
import { launchStudyBrowser } from "./hub-research.shared.mjs";
import { localAuthor } from "./lese-local-author.shared.mjs";
import { get } from "./workbench-project-lese.shared.mjs";
import { verifyStand } from "./workbench-stand-check.shared.mjs";
import { controlProgram } from "./workbench-leselang-projection-author.shared.mjs";
import { checkLeseReceipt, routeLeselangBridge, runGrantedLese } from "./leselang-browser-bridge.shared.mjs";
import { instrumentStand } from "../../apps/desktop-shared/src/stand-mission.ts";
import { lesePrimer } from "../../apps/desktop-shared/ui/lese-primer.js";

const root=process.env.KYUUBIKI_LESELANG_ROOT;
const [port,digest,mode,model,modelPort]=process.argv.slice(2);
assert.ok(root && (mode==="--local-author"?process.argv.length===7:!mode && [2,4].includes(process.argv.length)));
const peer=port ? {port:Number(port),sha256:digest} : undefined;
const version=await describeLeselang(root);
const dist=path.resolve(root,"packages/javascript/dist");
const {createNodeAgentTransport}=await import(pathToFileURL(path.join(dist,"node/index.js")));
await mkdir(path.join(ROOT,"outputs"),{recursive:true});
const out=await mkdtemp(path.join(ROOT,"outputs","lese-stand-"));
console.log(path.relative(ROOT,out));
const save=(name,data)=>writeFile(path.join(out,name+".json"),JSON.stringify(data,null,2)+"\n",{flag:"wx",mode:0o600});
const author=mode && await localAuthor({model,port:modelPort,out,limit:12,protocol:[]});
const brief=instrumentStand();
const records=[], programs=new Map();
const evidence={start:new Date(),version,brief,records,complete:false};
function fixture(stage,i,button) {
  if (stage!=="design") return controlProgram(button);
  const sections=[[16,16,16,16],[[0,8],[1,0],[2,24],[3,12]],[[0,32],[1,32],[2,32],[3,32]]][i];
  const helpers=lesePrimer(1,true).filter(line=>line.startsWith("fn ") && !line.startsWith("fn main"));
  return {file:"deterministic-design",program:[...helpers,
    'fn main() = bind(x: put(key: "'+(i?"leg_edits_mm2":"sections_mm2")+'", v: "'+JSON.stringify(sections)+'"), body: submit(button: "propose_stand", result: "receipt"))'].join("\n")};
}

async function run({frontend,api,builds}) {
  evidence.builds=builds;
  const browser=await launchStudyBrowser();
  let bridge,carrier,session;
  const endpoint={window:"workbench",epoch:randomUUID()};
  try {
    const page=await browser.newPage({viewport:{width:1400,height:900},serviceWorkers:"block"});
    await page.goto(frontend+"/?newProject=blank&study=stand-script",{waitUntil:"networkidle"});
    await page.waitForFunction(()=>window.__kyuubikiBeginStandLese && window.__kyuubikiGui?.state().projectCatalogLoaded);
    session=await page.evaluateHandle(b=>window.__kyuubikiBeginStandLese(b),brief);
    bridge=await routeLeselangBridge(page,page.url(),dist);
    carrier=createNodeAgentTransport({executable:leseWorker(root),catalog:raw=>raw});
    const reader=author?await author.write({stage:"read",mission:"Inspect a 3D stand study.",
      task:"Read the current receipt without writing.",available:{receipt:"observe"}}):controlProgram(null);
    async function execute(controls,source,readOnly) {
      const result=await runGrantedLese({controls,carrier,endpoint,sdk:bridge.sdk,program:source.program});
      const {receipt,ops}=checkLeseReceipt(result,readOnly);
      records.push({file:source.file,sha256:source.sha256,receipt,ops,at:new Date()});
      return {receipt,text:result.report.result.value,ops};
    }
    async function read(controls) {
      try { return await execute(controls,reader,true); }
      finally {await controls.dispose();}
    }
    for (let i=0;i<brief.designs;i++) {
      const stages=["design",...(!i?["project"]:[]),...brief.loadsN.flatMap(()=>["geometry","save","solve"])];
      for (const stage of stages) {
        let confirmed=false,feedback;
        for (let attempt=0;attempt<2;attempt++) {
          const visit=await session.evaluateHandle(s=>s.open());
          const controls=await visit.evaluateHandle(v=>v.controls);
          try {
            const {receipt:before}=await read(await controls.evaluateHandle(({receipt})=>({receipt})));
            assert.equal(before.stage,stage);
            assert.equal(before.phase,"ready");
            const card=await visit.evaluate(v=>v.card());
            const available=await controls.evaluate(c=>Object.fromEntries(Object.keys(c).map(k=>
              [k,k==="receipt"?"observe":c[k].setText?"set_text":"click"])));
            const buttons=Object.keys(available).filter(k=>available[k]==="click");
            assert.equal(buttons.length,1);
            const {mission,task,...observation}=card;
            const program=programs.get(stage) ?? (author?await author.write({stage,mission,task,available,observation,feedback}):
              fixture(stage,i,buttons[0]));
            const prepared=await execute(controls,program,false);
            assert.equal(prepared.receipt.stage,stage);
            assert.deepEqual(prepared.ops.filter(([k])=>k==="gui.set_text").map(([,k])=>k),stage==="design"?[i?"leg_edits_mm2":"sections_mm2"]:[]);
            if (prepared.receipt.phase==="rejected" && author && !attempt && stage==="design") {
              feedback=prepared.receipt.issue;
              assert.ok(feedback);
              continue;
            }
            assert.equal(prepared.receipt.phase,"prepared");
            const committed=await visit.evaluate((v,t)=>v.confirm(t),prepared.text);
            const result=await read(await session.evaluateHandle(s=>s.observe()));
            assert.equal(result.text,committed);
            assert.equal(result.receipt.phase,"confirmed");
            assert.equal(result.receipt.stage,stage);
            if (stage!=="design") programs.set(stage,program);
            const status=await session.evaluate(s=>s.status());
            assert.equal(status.pending,null);
            console.log(i+1,stage,status.completed,result.receipt.areas??result.receipt.reading??"");
            if (stage==="solve" || stage==="geometry") {
              await page.locator(".viewport-3d-shell").waitFor({state:"visible",timeout:5000});
              await page.screenshot({path:path.join(out,stage+"-"+String(status.completed+(stage==="geometry"?1:0))+".png")});
            }
            confirmed=true;
            break;
          } finally {await controls.dispose();await visit.dispose();}
        }
        assert.ok(confirmed);
      }
    }
    evidence.results=await session.evaluate(s=>s.results());
    const last=evidence.results.trials.at(-1).proofs.at(-1);
    const bundle=await get(api+"/api/v1/projects/"+last.projectId+"/bundle");
    await save("project",bundle);
    evidence.complete=true;
    return bundle;
  } finally {
    evidence.end=new Date();
    evidence.author=author?.summary();
    if (session) evidence.status=await session.evaluate(s=>{const status=s.status();s.close();return status;});
    await save("observed",evidence);
    await carrier?.close(endpoint);
    await bridge?.close();
    await browser.close();
  }
}

async function reopened({api},original) {
  const proofs=evidence.results.trials.flatMap(t=>t.proofs);
  const stored=await get(api+"/api/v1/projects/"+proofs[0].projectId+"/bundle");
  const count=brief.designs*brief.loadsN.length;
  assert.equal(stored.model_versions.length,count);
  assert.equal(stored.results.length,count);
  assert.equal(stored.jobs.length,count);
  assert.equal(stored.models.length,1);
  assert.equal(proofs.length,count);
  const unique=(rows,key)=>rows.map(r=>r[key]).sort();
  assert.equal(new Set(unique(proofs,"jobId")).size,count);
  assert.deepEqual(unique(stored.jobs,"job_id"),unique(proofs,"jobId"));
  for (const p of proofs) {
    const job=stored.jobs.find(j=>j.job_id===p.jobId);
    assert.equal(job.status,"completed");
    assert.equal(job.model_version_id,p.versionId);
    assert.equal(job.worker_id,p.workerId);
    for (const [table,key,value] of [["results","job_id",p.jobId],["model_versions","version_id",p.versionId]]) {
      const row=stored[table].find(r=>r[key]===value);
      assert.ok(row);
      assert.deepEqual(row,original[table].find(r=>r[key]===value));
    }
  }
  const workers=[...new Set(proofs.map(r=>r.workerId))].sort();
  assert.deepEqual(workers,evidence.builds.map(b=>"rust-agent-rpc@"+b.id).sort());
  await save("independent",verifyStand(evidence,stored));
  await save("reopened",{workers,jobs:proofs.length,reopened:new Date(),proofs});
  console.log({workers,best:evidence.results.best,jobs:proofs.length,reopened:true});
}

await withStudyRestart(run,reopened,{peer});
