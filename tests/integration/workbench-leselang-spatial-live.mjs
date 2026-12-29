// The only setup is opening a blank workspace. Even the study selection
// must come through a scoped Lese proposal and independent scene readback.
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
const headless=mode==="--headless" && process.argv.length===3;
assert.ok(root && (headless || process.argv.length===2 || (mode==="--local-author" && process.argv.length===5)));
const version=await describeLeselang(root);
const dist=path.resolve(root,"packages/javascript/dist");
const {createNodeAgentTransport}=await import(pathToFileURL(path.join(dist,"node/index.js")));
await mkdir(path.join(ROOT,"outputs"),{recursive:true});
const out=await mkdtemp(path.join(ROOT,"outputs","lese-spatial-"));
console.log(path.relative(ROOT,out));
const author=mode==="--local-author" ? await localAuthor({model,port,out,limit:11,protocol:[]}) : undefined;
const events=[],views=[],handoffs=[],interruptions=[];
const scenarios=[
  {target:"loads",view:"front",indices:[3],steps:["study","select","view","focus"]},
  {target:"supports",view:"top",indices:[0,1,2],steps:["view","select","focus"]},
  ...author ? [] : [
    {target:"right",view:"right",indices:[0,1,2],steps:["view"]},
    {target:"iso",view:"iso",indices:[0,1,2],steps:["view"]},
  ],
  {target:"overview",indices:[0,1,2],steps:["reset"]},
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
  const prior = views.at(-1)?.selected ?? [];
  assert.deepEqual(observed.selected,step==="select" ? indices : prior);
  if (step==="view") {
    assert.equal(observed.preset,scenario.view);
    assert.equal(observed.projection,"ortho");
    assert.equal(receipt.orientation,scenario.view);
  }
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

async function run({frontend,api,ports,observeAgents}) {
  const browser=await launchStudyBrowser();
  const page=await browser.newPage({viewport:{width:1400,height:900},serviceWorkers:"block"});
  let bridge,carrier;
  let endpoint={window:"workbench",epoch:randomUUID()};
  let complete=false, comparison;
  try {
    await page.goto(frontend+"/?newProject=blank",{waitUntil:"networkidle"});
    await page.waitForFunction(()=>window.__kyuubikiSpatialLeseVisit && window.__kyuubikiGui?.state().projectCatalogLoaded);
    const blank=await page.evaluate(()=>window.__kyuubikiGui.state());
    assert.equal(blank.studyKind,"axial_bar_1d");
    assert.ok(!blank.selectedProjectId && !blank.selectedModelId);
    let modelToken;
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
      const {target,view,steps}=scenario;
      const actions=steps.map(step=>step==="study" ? "open_truss_3d" :
        step==="select" ? "select_"+target : step==="view" ? "view_"+view : step);
      const session=await page.evaluateHandle(g=>window.__kyuubikiSpatialLeseVisit(g),
        {actions:actions.slice().sort(),maxSteps:actions.length});
      try {
        for (const [index,step] of steps.entries()) {
          let checked, feedback;
          const expected=actions[index];
          for (let retry=0;retry<2;retry++) {
            const visit=await session.evaluateHandle(s=>s.open());
            const controls=await visit.evaluateHandle(v=>v.controls);
            try {
              const {receipt}=await read(await controls.evaluateHandle(({receipt})=>({receipt})));
              assert.equal(receipt.remaining,steps.length-index);
              const available=await controls.evaluate(c=>Object.fromEntries(Object.keys(c).map(k=>[k,k==="receipt"?"observe":"click"])));
              const card=await visit.evaluate(v=>v.card());
              assert.equal(card.step,receipt.step);
              assert.ok(Object.hasOwn(card.options,expected));
              assert.ok(Object.keys(card.options).every(name=>actions.includes(name)));
              if (step==="study") assert.deepEqual(Object.keys(card.options),["open_truss_3d"]);
              const task=step==="study" ? "Display the blank workspace's 3D truss." :
                step==="select" ? "Select the nodes with "+(target==="loads"?"applied loads.":"restrained axes.") :
                step==="view" ? "Choose the "+card.options[expected]+" view." :
                step==="focus" ? "Center the selected nodes." : "Restore the overview.";
              assert.deepEqual(Object.keys(card.options).sort(),Object.keys(available).filter(n=>n!=="receipt").sort());
              const source=author ? await author.write({stage:step,task:task+" "+card.task,mission:card.mission,available,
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
              if (author && prepared.receipt.choice!==expected && !retry) {
                feedback="No action dispatched. Check the current task and options.";
                assert.match(feedback,/No action dispatched/);
                continue;
              }
              assert.equal(prepared.receipt.phase,"prepared");
              assert.equal(prepared.receipt.choice,expected);
              const committed=await visit.evaluate((v,value)=>v.confirm(value),prepared.text);
              await assert.rejects(session.evaluate(s=>s.open()),/spatial:readback_required/);
              checked=await read(await session.evaluateHandle(s=>s.observe()));
              assert.equal(checked.text,committed);
              assert.equal(checked.receipt.phase,"confirmed");
              assert.equal(checked.receipt.step,step);
              assert.equal(checked.receipt.choice,expected);
              assert.equal(checked.receipt.remaining,steps.length-index-1);
              break;
            } finally {
              await visit.dispose();
              await controls.dispose();
            }
          }
          assert.ok(checked);
          if (step==="study") {
            await page.locator(".viewport-3d-shell").waitFor({state:"visible"});
            modelToken=await page.evaluate(()=>window.__kyuubikiGui.state().selectionModelToken);
            assert.ok(modelToken);
          }
          await capture(page,scenario,step,checked.receipt);
          if (target==="loads" && step==="select") {
            // Switch the executor, not the Workbench grant. The prior step is not replayed.
            await carrier.close(endpoint);
            endpoint={window:"workbench",epoch:randomUUID()};
            carrier=createNodeAgentTransport({executable:leseWorker(root),catalog:raw=>raw});
            const again=await read(await session.evaluateHandle(s=>s.observe()));
            assert.equal(again.text,checked.text);
            handoffs.push({after:step,remaining:again.receipt.remaining});
          }
          console.log(target,step,checked.receipt.selected,checked.receipt.orientation,checked.receipt.zoom);
        }
        await assert.rejects(session.evaluate(s=>s.open()),/spatial:step_limit/);
      } finally {
        await session.evaluate(s=>s.close());
        await session.dispose();
      }
    }
    if (!author) {
      const committed=events.filter(e=>e.receipt?.phase==="confirmed").map(e=>e.receipt.choice);
      assert.deepEqual([...new Set(committed)].sort(),["focus","open_truss_3d","reset","select_loads",
        "select_supports","view_front","view_iso","view_right","view_top"]);
      // Human input between proposal and confirmation must leave the overview intact.
      const session=await page.evaluateHandle(()=>window.__kyuubikiSpatialLeseVisit({actions:["view_right"],maxSteps:1}));
      const visit=await session.evaluateHandle(s=>s.open());
      const controls=await visit.evaluateHandle(v=>v.controls);
      try {
        const prepared=await vm(controls,controlProgram("view_right"),false);
        assert.equal(prepared.receipt.phase,"prepared");
        await page.keyboard.press("Shift");
        await assert.rejects(visit.evaluate((v,value)=>v.confirm(value),prepared.text),/spatial:context_changed/);
        await assert.rejects(session.evaluate(s=>s.observe()),/spatial:context_changed/);
        const state=await page.evaluate(()=>window.__kyuubikiGui.state());
        assert.equal(state.truss3dViewPreset,"iso");
        assert.deepEqual(state.selectedTruss3dNodeIndices,[0,1,2]);
        interruptions.push({proposal:prepared.receipt.choice,reason:"human_input",dispatched:false,preset:state.truss3dViewPreset});
      } finally {
        await session.evaluate(s=>s.close());
        await controls.dispose();
        await visit.dispose();
        await session.dispose();
      }
    }
    const after=await page.evaluate(()=>window.__kyuubikiGui.state());
    assert.equal(after.selectionModelToken,modelToken);
    assert.equal(views.length,author ? 8 : 10);
    assert.deepEqual(handoffs,[{after:"select",remaining:2}]);
    for (const key of ["projects","jobs"]) {
      const res=await fetch(api+"/api/v1/"+key,{redirect:"error",signal:AbortSignal.timeout(5000)});
      assert.equal(res.status,200);
      assert.deepEqual((await res.json())[key],[]);
    }
    if (headless) {
      // Separate host grant. No prior camera/selection session can release solver data.
      const session=await page.evaluateHandle(()=>window.__kyuubikiSpatialLeseVisit({actions:["prepare_headless"],maxSteps:1}));
      const visit=await session.evaluateHandle(s=>s.open());
      const controls=await visit.evaluateHandle(v=>v.controls);
      let request;
      try {
        const prepared=await vm(controls,controlProgram("prepare_headless"),false);
        assert.equal(prepared.receipt.phase,"prepared");
        const confirmed=await visit.evaluate((v,token)=>v.confirm(token),prepared.text);
        const checked=await read(await session.evaluateHandle(s=>s.observe()));
        assert.equal(checked.text,confirmed);
        assert.equal(checked.receipt.choice,"prepare_headless");
        assert.equal(checked.receipt.phase,"confirmed");
        assert.equal(checked.receipt.remaining,0);
        assert.doesNotMatch(checked.text,/youngs_modulus|load_z|elements/);
        request=await session.evaluate((s,token)=>s.takeStudy(token),confirmed);
        await assert.rejects(session.evaluate((s,t)=>s.takeStudy(t),confirmed),/spatial:context_changed/);
      } finally {
        await session.evaluate(s=>s.close());
        await controls.dispose();
        await visit.dispose();
        await session.dispose();
      }
      // Only the explicit fixture mode authorizes the independent test consumers.
      const {checkStudyExchange}=await import("./workbench-study-exchange.shared.mjs");
      comparison=await checkStudyExchange({page,vm,read,api,ports,observeAgents,request,out});
    }
    complete=true;
  } finally {
    const evidence={start,end:new Date(),version,complete,events,views,handoffs,interruptions,comparison,author:author?.summary()};
    await writeFile(path.join(out,"observed.json"),JSON.stringify(evidence,null,2)+"\n",{flag:"wx",mode:0o600});
    await carrier?.close(endpoint);
    await bridge?.close();
    await browser.close();
  }
}
await withStudyServices(run,headless ? {requiredSolver:["solve_truss_3d","solve_bar_1d"]} : {});
