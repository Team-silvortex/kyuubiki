// Isolated operator qualification. Ordinary host commands prepare the four
// loads. The review gets no project write, solve, API or browser capability.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { describeLeselang, leseWorker } from "./leselang-version.shared.mjs";
import { verifyEditorReopen } from "./workbench-leselang-case-reopen.shared.mjs";
import { withStudyRestart } from "./hub-research-live.shared.mjs";
import { launchStudyBrowser } from "./hub-research.shared.mjs";
import { controlProgram } from "./workbench-leselang-projection-author.shared.mjs";
import { localAuthor } from "./lese-local-author.shared.mjs";
import { checkLeseReceipt, routeLeselangBridge, runGrantedLese } from "./leselang-browser-bridge.shared.mjs";
import { get } from "./workbench-project-lese.shared.mjs";
import { batchControl } from "./workbench-case-evidence.shared.mjs";

const root=process.env.KYUUBIKI_LESELANG_ROOT;
const [port,digest,mode,model,modelPort]=process.argv.slice(2);
assert.ok(root && (mode==="--local-author"?process.argv.length===7:!mode && [2,4].includes(process.argv.length)));
const peer=port?{port:Number(port),sha256:digest}:undefined;
const version=await describeLeselang(root);
const dist=path.resolve(root,"packages/javascript/dist");
const {createNodeAgentTransport}=await import(pathToFileURL(path.join(dist,"node/index.js")));
await mkdir(path.join(ROOT,"outputs"),{recursive:true});
const out=await mkdtemp(path.join(ROOT,"outputs","lese-frame-"));
console.log(path.relative(ROOT,out));
const save=(name,data)=>writeFile(path.join(out,name+".json"),JSON.stringify(data,null,2)+"\n",{mode:0o600,flag:"wx"});
const author=mode && await localAuthor({model,port:modelPort,out,limit:8,protocol:[]});
const loads=[["Case K",12,-0.65],["Case M",0,-1.2],["Case R",120,-1],["Case H",35,0.7]];
const L=0.3,E=69e9,w=0.02,h=0.006,A=w*h,I=w*h**3/12,S=w*h**2/6;
const arm={
  nodes:[0,L/2,L].map((x,i)=>({id:"n"+i,x,y:0,fix_x:!i,fix_y:!i,fix_rz:!i,load_x:0,load_y:0,moment_z:0})),
  elements:[0,1].map(i=>({id:"e"+i,node_i:i,node_j:i+1,area:A,youngs_modulus:E,moment_of_inertia:I,section_modulus:S})),
};
const events=[],writes=[];
const run={start:new Date(),version,loads,arm,events,writes,complete:false};
const call=(page,id,p={})=>page.evaluate(([action,payload])=>window.__kyuubikiGui.invoke(action,payload),[id,p]);
const settled=(page,count)=>page.waitForFunction(n=>window.__kyuubikiGui.state().loadCaseBatch?.total===n,count,{timeout:6000});
const snap=(page,name)=>page.screenshot({path:path.join(out,name+".png")});

async function prepare(page) {
  const {projectId}=await call(page,"project/create",{name:"Sensor arm "+Date.now()});
  assert.ok(projectId);
  await page.waitForFunction(id=>window.__kyuubikiGui.state().selectedProjectId===id,projectId);
  await call(page,"state/replaceFrameModel",arm);
  await page.waitForFunction(()=>window.__kyuubikiGui.state().studyKind==="frame_2d");
  await call(page,"selection/saveSet",{kind:"node",name:"Tip",ids:["n2"]});
  for(const [i,[name,x,y]] of loads.entries()) {
    await call(page,"state/applyModelBatch",{query:{kind:"set",name:"Tip"},operation:{kind:"loads",loads:{x,y},distribution:"total"}});
    await call(page,"state/saveLoadCase",{name});
    await settled(page,i+1);
  }
  const saveResult=await call(page,"model/saveAs",{name:"Sensor arm: 4 service cases"});
  assert.equal(saveResult.ok,true);
  await page.waitForFunction(()=>!!window.__kyuubikiGui.state().selectedVersionId);
  const receipt=await batchControl(page,{action:"compare",maxParallel:2});
  assert.ok(receipt.runId);
  await page.waitForFunction(()=>["completed","failed"].includes(window.__kyuubikiGui.state().loadCaseBatch?.status),
    null,{timeout:60000});
  const {report}=await call(page,"state/loadCaseReport",{runId:receipt.runId});
  assert.equal(report.editor.projectId,projectId);
  assert.equal(report.status,"completed");
  assert.equal(report.completed,4);
  assert.equal(report.study,"frame_2d");
  assert.deepEqual(report.cases.map(r=>r.name),loads.map(r=>r[0]));
  return report;
}

async function verify(api,report) {
  const samples=[];
  for(const [i,row] of report.cases.entries()) {
    const [name,axial,tip]=loads[i];
    const {job,result}=await get(api+"/api/v1/jobs/"+row.jobId);
    assert.equal(job.status,"completed");
    assert.equal(job.project_id,report.editor.projectId);
    assert.equal(job.worker_id,row.workerId);
    assert.equal(result.input.nodes[2].load_y,tip);
    assert.equal(result.input.nodes[2].load_x,axial);
    // Independent, small-deflection axial + Euler-Bernoulli reference, in SI.
    const ux=axial*L/(E*A),uy=tip*L**3/(3*E*I);
    const u=Math.hypot(ux,uy),stress=Math.abs(axial)/A+Math.abs(tip)*L/S;
    assert.ok(Math.abs(ux-result.nodes[2].ux)<1e-14);
    assert.ok(Math.abs(uy-result.nodes[2].uy)<1e-14);
    assert.ok(Math.abs(u-row.maxDisplacement)<1e-14);
    assert.ok(Math.abs(stress-row.maxStress)<1e-5);
    samples.push({name,jobId:job.job_id,worker:job.worker_id,ux,uy,u,stress,
      errorM:u-row.maxDisplacement,errorPa:stress-row.maxStress});
  }
  assert.deepEqual(new Set(samples.map(s=>s.worker)),new Set(run.builds.map(b=>"rust-agent-rpc@"+b.id)));
  return samples;
}

async function review(page,report) {
  const endpoint={window:"workbench",epoch:randomUUID()};
  const carrier=createNodeAgentTransport({executable:leseWorker(root),catalog:raw=>raw});
  const bridge=await routeLeselangBridge(page,page.url(),dist);
  const mission="Review a simulated instrument arm. Use only the granted readout and viewing controls. No editing or solving.";
  try {
    const reader=author ? await author.write({stage:"read",mission,task:"Observe the receipt, then return its exact string.",
      available:{receipt:"observe"}}):controlProgram(null);
    const vm=async (controls,script,readOnly)=>{
      const answer=await runGrantedLese({controls,carrier,endpoint,sdk:bridge.sdk,program:script.program});
      return checkLeseReceipt(answer,readOnly);
    };
    const policy=[
      ["deformation",[2,3,1,0],"maxDisplacement","Display the case with the largest displacement magnitude."],
      ["stress",[3,2,0,1],"maxStress","Display the case with the highest combined stress, NOT the largest displacement."],
      ["difference",[0,3,2,1],"maxStress","Compare the highest combined stress against the minimum combined stress. Direction MUST be maximum minus minimum."],
    ];
    const member=i=>({name:report.cases[i].name,jobId:report.cases[i].jobId});
    for(const [stage,order,key,task] of policy) {
      const {contextId,runId,previewRevision}=await page.evaluate(()=>window.__kyuubikiGui.state().loadCaseBatch);
      assert.equal(report.runId,runId);
      const ranked=[...report.cases].sort((a,b)=>b[key]-a[key]);
      const field=stage==="deformation"?stage:"stress";
      const views=order.map((i,index)=>({...member(i),field,...(stage==="difference" &&
        {comparison:{mode:"difference",...member(order[(index+2)%4])}})}));
      const matches=v=>stage==="difference"
        ? v.jobId===ranked.at(-1).jobId && v.comparison.jobId===ranked[0].jobId
        : v.jobId===ranked[0].jobId;
      assert.equal(views.filter(matches).length,1);
      const handle=await page.evaluateHandle(g=>window.__kyuubikiLoadCaseLeseControls(g),
        {action:"review",contextId,runId,previewRevision,views});
      const observation=await handle.evaluateHandle(({receipt})=>({receipt}));
      try {
        const {receipt:card}=await vm(observation,reader,true);
        assert.equal(card.phase,"ready");
        assert.equal(card.runId,runId);
        const available=Object.fromEntries([...Object.keys(card.options).map(k=>[k,"click"]),["receipt","observe"]]);
        const script=author?await author.write({stage,mission,task:task+" Click one view and read the fresh receipt.",
          observation:card,available}):controlProgram("view_"+(views.findIndex(matches)+1));
        const {receipt,ops}=await vm(handle,script,false);
        events.push({stage,task,card,file:script.file,receipt,ops});
        assert.equal(receipt.phase,"confirmed");
        assert.equal(receipt.previewRevision,previewRevision+1);
        assert.ok(matches(receipt),"selected the wrong physical case");
        const after=await vm(observation,reader,true);
        assert.deepEqual(after.receipt,receipt);
        const {progress}=await call(page,"state/listLoadCases",{contextId,runId});
        assert.equal(progress.preview.jobId,receipt.jobId);
        assert.equal(progress.preview.field,field);
        const bar=page.locator("[data-case-viewport]");
        await page.locator('[data-case-job="'+receipt.jobId+'"]').waitFor({state:"visible",timeout:4000});
        assert.equal(await bar.getAttribute("data-case-field"),field);
        if (stage==="difference") {
          assert.equal(await bar.getAttribute("data-case-layout"),"difference");
          assert.equal(progress.preview.comparison.jobId,ranked[0].jobId);
          assert.equal(await bar.locator("[data-case-peer]").inputValue(),ranked[0].name);
          const combined=([,x,y],i)=>Math.abs(x)/A+Math.abs(y)*(L-arm.nodes[i].x)/S;
          const changes=arm.elements.map((_,i)=>combined(loads[2],i)-combined(loads[0],i));
          const peak=changes.reduce((x,y)=>Math.abs(x)>=Math.abs(y)?x:y);
          const member=arm.elements[changes.indexOf(peak)].id;
          assert.equal(receipt.difference.unit,"Pa");
          assert.equal(receipt.difference.location,member);
          assert.ok(Math.abs(peak-receipt.difference.value)<1e-5);
          assert.ok(Math.abs(peak-progress.preview.comparison.delta.stress)<1e-5);
          const hotspot=bar.locator("[data-case-hotspot]");
          assert.equal(await hotspot.getAttribute("data-case-hotspot"),member);
          assert.ok((await hotspot.textContent()).endsWith(" "+peak.toExponential(3)+" Pa"));
          events.at(-1).reference={member,peak,changes};
        }
        console.log(stage,receipt.name,receipt.comparison?.name??"",receipt.jobId);
        await snap(page,stage);
      } finally {await observation.dispose();await handle.dispose();}
    }
  } finally {await carrier.close(endpoint);await bridge.close();}
}

async function experiment({frontend,api,builds}) {
  run.builds=builds;
  const browser=await launchStudyBrowser();
  const page=await browser.newPage({viewport:{width:1440,height:920},serviceWorkers:"block"});
  page.on("request",q=>{if(!["GET","HEAD","OPTIONS"].includes(q.method())) writes.push(new URL(q.url()).pathname);});
  try {
    await page.goto(frontend+"/?newProject=blank",{waitUntil:"networkidle"});
    await page.waitForFunction(()=>window.__kyuubikiLoadCaseLeseControls && window.__kyuubikiGui.state().projectCatalogLoaded);
    const report=await prepare(page);
    run.report=report;
    await save("report",report);
    run.samples=await verify(api,report);
    const bundle=()=>get(api+"/api/v1/projects/"+report.editor.projectId+"/bundle");
    const before=await bundle();
    await save("project",before);
    assert.equal(before.model_versions[0].material,"custom");
    assert.equal(before.model_versions[0].payload.material,"custom");
    assert.equal(before.model_versions[0].payload.youngs_modulus_gpa,E/1e9);
    const count=writes.length;
    await review(page,report);
    assert.equal(writes.length,count);
    const clean=({exported_at,...rest})=>rest;
    assert.deepEqual(clean(await bundle()),clean(before));
    run.reviewWrites=writes.length-count;
    run.complete=true;
    return {report,before};
  } catch(error) {
    await snap(page,"failed").catch(()=>{});
    throw error;
  } finally {
    run.end=new Date();
    run.author=author?.summary();
    await save("observed",run);
    await browser.close();
  }
}

await withStudyRestart(experiment,async({api,frontend},{report,before})=>{
  const reopened=await get(api+"/api/v1/projects/"+report.editor.projectId+"/bundle");
  assert.deepEqual(reopened.jobs,before.jobs);
  assert.deepEqual(reopened.model_versions,before.model_versions);
  assert.deepEqual(reopened.results,before.results);
  const samples=await verify(api,report);
  await save("reopened",{at:new Date(),jobs:reopened.jobs.length,samples});
  await verifyEditorReopen({frontend,api,report,before,root,author,save,snap});
  console.log("After restart",samples.map(s=>[s.name,s.worker,s.u,s.stress]));
},{peer});
