// Operator-only. The blank workspace supplies the stock 3D truss. All
// subsequent selections and camera changes require VM-authored receipts.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { describeLeselang, leseWorker } from "./leselang-version.shared.mjs";
import { withStudyServices } from "./hub-research-live.shared.mjs";
import { launchStudyBrowser } from "./hub-research.shared.mjs";
import { controlProgram } from "./workbench-leselang-projection-author.shared.mjs";
import { localAuthor } from "./lese-local-author.shared.mjs";
import { checkLeseReceipt, routeLeselangBridge, runGrantedLese } from "./leselang-browser-bridge.shared.mjs";

const root=process.env.KYUUBIKI_LESELANG_ROOT;
const [mode,model,port]=process.argv.slice(2);
assert.ok(root && (process.argv.length===2 || (mode==="--local-author" && process.argv.length===5)));
const version=await describeLeselang(root);
const dist=path.resolve(root,"packages/javascript/dist");
const {createNodeAgentTransport}=await import(pathToFileURL(path.join(dist,"node/index.js")));
await mkdir(path.join(ROOT,"outputs"),{recursive:true});
const out=await mkdtemp(path.join(ROOT,"outputs","lese-spatial-"));
console.log(path.relative(ROOT,out));
const author=mode && await localAuthor({model,port,out,limit:11,protocol:[]});
const events=[],views=[];
const scenarios=[
  {target:"loads",view:"front",indices:[3]},
  {target:"supports",view:"top",indices:[0,1,2]},
  {target:"overview",indices:[0,1,2]},
];
const start=new Date();

async function capture(page,scenario,step,receipt) {
  const {target,indices}=scenario;
  const observed=await page.evaluate(()=>{
    const s=window.__kyuubikiGui.state();
    const shell=document.querySelector(".viewport-3d-shell");
    return {selected:s.selectedTruss3dNodeIndices,studyKind:s.studyKind,preset:s.truss3dViewPreset,
      projection:s.truss3dProjectionMode,zoom:Number(shell.dataset.cameraZoom),
      points:[...shell.querySelectorAll("circle.node-base--active[data-truss3d-node]")].map(n=>
        ({i:Number(n.dataset.truss3dNode),x:n.cx.baseVal.value,y:n.cy.baseVal.value}))};
  });
  assert.equal(observed.studyKind,"truss_3d");
  assert.deepEqual(observed.selected,indices);
  assert.equal(observed.zoom,receipt.zoom);
  if (step==="focus") {
    assert.equal(observed.preset,scenario.view);
    assert.equal(observed.projection,"ortho");
    assert.deepEqual(observed.points.map(p=>p.i).sort(),indices);
    for (const [axis,center] of [["x",490],["y",256]]) {
      const points=observed.points.map(p=>p[axis]);
      assert.ok(Math.abs((Math.max(...points)+Math.min(...points))/2-center)<0.5);
    }
  } else if (step==="reset") {
    assert.equal(observed.preset,"iso");
    assert.equal(observed.zoom,1);
    assert.equal(observed.points.length,3);
  }
  views.push({target,step,...observed});
  await page.screenshot({path:path.join(out,target+"-"+step+".png")});
}

async function run({frontend,api}) {
  const browser=await launchStudyBrowser();
  const page=await browser.newPage({viewport:{width:1400,height:900},serviceWorkers:"block"});
  let bridge,carrier;
  const endpoint={window:"workbench",epoch:randomUUID()};
  let complete=false;
  try {
    await page.goto(frontend+"/?newProject=blank",{waitUntil:"networkidle"});
    await page.waitForFunction(()=>window.__kyuubikiSpatialLeseVisit && window.__kyuubikiGui?.state().projectCatalogLoaded);
    const s=await page.evaluate(async()=>{
      const g=window.__kyuubikiGui;
      await g.invoke("nav/setStudyKind",{studyKind:"truss_3d"});
      return g.state();
    });
    assert.equal(s.studyKind,"truss_3d");
    assert.ok(s.selectionModelToken && !s.selectedProjectId);
    await page.locator(".viewport-3d-shell").waitFor({state:"visible"});
    bridge=await routeLeselangBridge(page,page.url(),dist);
    carrier=createNodeAgentTransport({executable:leseWorker(root),catalog:raw=>raw});
    const reader=author ? await author.write({stage:"read",mission:"Inspect a 3D truss.",
      task:"Read the current receipt, no clicks.",available:{receipt:"observe"}}) : controlProgram(null);
    async function vm(controls,source,readOnly) {
      const execution=await runGrantedLese({controls,carrier,endpoint,sdk:bridge.sdk,program:source.program});
      const {receipt,ops}=checkLeseReceipt(execution,readOnly);
      events.push({file:source.file,sha256:source.sha256,receipt,ops});
      return {receipt,text:execution.report.result.value};
    }
    async function read(control) {
      try {return await vm(control,reader,true);}
      finally {await control.dispose();}
    }
    for (const scenario of scenarios) {
      const {target,view}=scenario;
      const session=await page.evaluateHandle(g=>window.__kyuubikiSpatialLeseVisit(g),{target,...(view && {view})});
      try {
        for (const step of view?["select","view","focus"]:["reset"]) {
          let checked, feedback;
          for (let retry=0;retry<2;retry++) {
            const visit=await session.evaluateHandle(s=>s.open());
            const controls=await visit.evaluateHandle(v=>v.controls);
            try {
              const {receipt}=await read(await controls.evaluateHandle(({receipt})=>({receipt})));
              assert.equal(receipt.step,step);
              const available=await controls.evaluate(c=>Object.fromEntries(Object.keys(c).map(k=>[k,k==="receipt"?"observe":"click"])));
              const expected=step==="view"?"view_"+view:step==="select"?"select_"+target:step;
              const card=await visit.evaluate(v=>v.card());
              assert.equal(card.step,step);
              assert.deepEqual(Object.keys(card.options).sort(),Object.keys(available).filter(n=>n!=="receipt").sort());
              const source=author ? await author.write({stage:step,task:card.task,mission:card.mission,available,
                observation:{options:card.options,selected:receipt.selected,loads:receipt.loads,supports:receipt.supports},feedback}) : controlProgram(expected);
              let prepared;
              try { prepared=await vm(controls,source,false); }
              catch(error) {
                // The worker may have prepared a proposal but can never confirm
                // it. Only a known name error *before* confirmation is repairable.
                if (!author || retry || error.message!=="node_worker_failed: unknown registered object") throw error;
                events.push({file:source.file,step,rejected:"unknown_control",dispatched:false});
                feedback='Unknown control name. Use a key from available. Return the value of "receipt" rather than the verb "observe". No action was dispatched.';
                continue;
              }
              if (author && prepared.receipt.phase==="mismatch" && !retry) {
                feedback=prepared.receipt.feedback;
                assert.match(feedback,/No action dispatched/);
                continue;
              }
              assert.equal(prepared.receipt.phase,"prepared");
              assert.equal(prepared.receipt.choice,expected);
              const committed=await visit.evaluate((v,value)=>v.confirm(value),prepared.text);
              checked=await read(await session.evaluateHandle(s=>s.observe()));
              assert.equal(checked.text,committed);
              assert.equal(checked.receipt.phase,"confirmed");
              assert.equal(checked.receipt.step,step);
              break;
            } finally {
              await visit.dispose();
              await controls.dispose();
            }
          }
          assert.ok(checked);
          await capture(page,scenario,step,checked.receipt);
          console.log(target,step,checked.receipt.selected,checked.receipt.orientation,checked.receipt.zoom);
        }
      } finally {
        await session.evaluate(s=>s.close());
        await session.dispose();
      }
    }
    const after=await page.evaluate(()=>window.__kyuubikiGui.state());
    assert.equal(after.selectionModelToken,s.selectionModelToken);
    for (const key of ["projects","jobs"]) {
      const res=await fetch(api+"/api/v1/"+key,{redirect:"error",signal:AbortSignal.timeout(5000)});
      assert.equal(res.status,200);
      assert.deepEqual((await res.json())[key],[]);
    }
    complete=true;
  } finally {
    const evidence={start,end:new Date(),version,complete,events,views,author:author?.summary()};
    await writeFile(path.join(out,"observed.json"),JSON.stringify(evidence,null,2)+"\n",{flag:"wx",mode:0o600});
    await carrier?.close(endpoint);
    await bridge?.close();
    await browser.close();
  }
}
await withStudyServices(run);
