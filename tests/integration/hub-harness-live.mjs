// Opt-in. Only the model replies, Tauri IPC and app mailbox are fixtures.
// The editor, Lese VM, local database, Orchestra and two workers are real.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";
import { createDesktopShellRegressionEnvironment, ROOT } from "./desktop-shell-regression.shared.mjs";
import { withStudyServices } from "./hub-research-live.shared.mjs";
import { launchStudyBrowser, missionBrowser } from "./hub-research.shared.mjs";
import { studyCarrier } from "./hub-lese-carrier.shared.mjs";
import { inspectEditor } from "./hub-lese-trial.shared.mjs";
import { describeLeselang } from "./leselang-version.shared.mjs";
import { availableTools, solverInput } from "../../apps/desktop-shared/ui/harness-tools.js";
import { requirements, selectionConflict } from "../../apps/desktop-shared/ui/harness-assessment.js";
import { cases, coupled } from "./hub-harness-cases.shared.mjs";
import { conflictOnPoll, physicalInput, recoverConflict, verifyConflict } from "./hub-harness-readback.shared.mjs";
import { checkTetrahedron, tetrahedronReference } from "./spatial-tetrahedron.shared.mjs";
import { checkSpatialTrial } from "./hub-harness-spatial-audit.shared.mjs";
import { holdTerminal, checkLate, changeAfterExport, rejectInvalidArchive, checkLateArchive } from "./hub-harness-takeover.shared.mjs";

const root=process.env.KYUUBIKI_LESELANG_ROOT;
assert.ok(root);
const version=await describeLeselang(root);
const methods=cases.map(c=>c.input.tool).sort();
assert.equal(new Set(methods).size,methods.length);
assert.deepEqual(availableTools(methods).map(t=>t.id).sort(),methods);
const filter=process.argv.slice(2);
// A non-planar tetrahedron, not the collinear 3D solver smoke case.
const spatial={
  id:"spatial-review",goal:"Inspect the loaded joint from the front at 1500 N, then the supports from above at 3000 N.",
  input:{tool:"solve_truss_3d",nodes:[
    [0,0,0,true,true,true,0,0,0],[1.2,0,0,true,true,true,0,0,0],[.1,1,0,true,true,true,0,0,0],
    [.35,.3,1,false,false,false,0,0,-1500],
  ],members:[[0,1],[1,2],[2,0],[0,3],[1,3],[2,3]].map(pair=>[...pair,.01,70e9])},
  metric:"max_displacement",values:[1.2886160923808732e-6,2.5772321847617464e-6],
  change:["nodes",3,"load_z",-3000],
  reviews:[["select_loads","view_front","focus"],["view_top","select_supports","focus"]],
};
// Both meshes see the same load. Halving every area doubles displacement
// and stress, so only the first trial meets this displacement limit.
const earlier={
  ...spatial,id:"spatial-earlier",selection:1, expectedChecks:[true,false],
  goal:"Check 1500 N with half the area. Peak displacement ≤ 0.002 mm. Inspect the loaded joint and supports.",
  changes:spatial.input.members.map((_,i)=>["members",i,"area",.005]),
};
// The geometry, load and admissible readings are identical. A decimal in a
// conditional price clause is not unconditional permission to optimize volume.
const volumeCases=[false,true].map(binding=>({
  ...earlier,id:binding?"spatial-volume":"spatial-conditional",selection:binding?2:1,
  expectedChecks:[true,true],reviews:undefined,
  goal:"对比 1500 N 下原截面与半截面。峰值位移不超过 0.003 mm。"+
    (binding?"最小化杆件体积。":"若成本差不超过 0.50 元，最小化杆件体积。成本未知时选位移更小的方案。"),
}));
const handoffFaults=["takeover","superseded","pause","peer","lost","stale","late-edit","late-result","obsolete-choice"].map(fault=>({
  ...earlier,id:"selection-"+fault,fault,reviews:undefined,
}));
// Hold force, supports and section constant. For this 0.5 m bar the
// mechanical displacement is 1 µm; free thermal expansion adds 6 µm/K.
const thermalCases={
  ...cases.find(c=>c.id==="thermal_bar-1"),id:"thermal-load-cases", expectedChecks:[true,true],
  goal:"Raise the uniform temperature rise from 20 K to 40 K. Both load cases: peak displacement ≤ 0.25 mm.",
  values:[.000121,.000241],changes:[["nodes",0,"temperature_delta",40],["nodes",1,"temperature_delta",40]],
};
const scenarios=[...cases,thermalCases,coupled,{...coupled,id:"coupled-earlier",selection:1},
  {...coupled,id:"coupled-corrected",goal:coupled.goal+" Peak displacement ≤ 0.05 mm.",correct:true},
  spatial,earlier,...volumeCases,...handoffFaults,{...spatial,id:"spatial-takeover",takeDuring:true},
  {...spatial,id:"spatial-paused-takeover",takeDuring:"paused"},
  {...spatial,id:"spatial-lost-receipt",loseFocus:true},
  ...["current","version","other"].map(fault=>({...spatial,id:"selection-"+fault,fault,reviews:undefined})),
  ...["readback","node","metric","force"].map(pollConflict=>({...spatial,id:"solve-"+pollConflict,pollConflict,reviews:undefined})),
  ...["view","edit","overlap"].map(during=>({...spatial,id:"solve-"+during,during,reviews:undefined})),
  {...cases[0],id:"takeover",take:true},
  {...cases[0],id:"legacy-hub",legacy:true},
  {...cases[0],id:"journal-offline",noJournal:true}];
const tasks=!filter.length?[cases[0],coupled]:filter.includes("--all")?scenarios:scenarios.filter(t=>filter.includes(t.id));
assert.ok(tasks.length);
const out=path.join(ROOT,"outputs");
await mkdir(out,{recursive:true});
const folder=await mkdtemp(path.join(out,"harness-live-"));
console.log(path.relative(ROOT,folder),version.projectVersion);
function near(x,y){assert.ok(Number.isFinite(x) && Math.abs(x-y)<=1e-10*Math.abs(y),x+" vs "+y);}

async function exercise(browser,desktop,suite,task) {
  const {frontend}=suite;
  const selection=task.selection??2;
  const {page:hub,workbench,windows,context,open,configure,start,errors}=await missionBrowser(browser,{
    frontend,width:1320,height:920,language:task.id==="spring" || volumeCases.includes(task)?"zh":"en",
  });
  const installer=await browser.newPage({viewport:{width:1240,height:840}});
  const snap=(name,page=hub)=>page.screenshot({path:path.join(folder,task.id+"-"+name+".png")});
  const calls=[],views=[];
  const metric=i=>i && task.secondMetric ? task.secondMetric : task.metric;
  const editor=()=>workbench.frames().find(f=>f.url().includes("/research/harness"));
  const {writes,checkpoints}=await inspectEditor({workbench,windows,frontend,errors,calls,
    solvers:[task.input.tool,task.next??task.input.tool],separateModels:!task.during});
  const take=task.during && await holdTerminal({workbench,frontend,errors});
  const altered=task.pollConflict && await conflictOnPoll({workbench,frontend,errors},task.pollConflict);
  // Hold each submission at the network boundary: the new input is on
  // screen but there cannot yet be a result for this job.
  const submissions=[];
  let heldPreview=false;
  if (task.id==="spatial-earlier") {
    // Stall the pre-import history read for two paints. Only a committed
    // draft may enter preview, even on a slow connection.
    await workbench.route("http://127.0.0.1:3000/api/v1/model-versions/*",async route=>{
      try {
        if (!heldPreview && calls.length===2 && writes.length===3) {
          const pane=editor();
          const phase=await pane.evaluate(async()=>{
            await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
            const bar=document.querySelector("[data-harness-follow]");
            const s=window.__kyuubikiGui.state();
            return [bar.dataset.phase,bar.querySelector("[data-trial-ordinal]")?.dataset.trialOrdinal,
              s.hasResult,s.selectedTruss3dNodeIndices,bar.querySelector("[data-harness-viewing]")?.dataset.harnessViewing,
              bar.querySelectorAll("[data-harness-metric]").length];
          });
          assert.deepEqual(phase,["prepare","2",true,[3],"1",0]);
          await snap("checking-second",workbench);
          heldPreview=true;
        }
      } catch (error) {
        errors.push(String(error).slice(0,200));
      } finally { await route.fallback(); }
    });
  }
  await workbench.route("http://127.0.0.1:3000/api/v1/fem/*/jobs",async route=>{
    try {
      if (route.request().method()==="POST") {
        const bar=editor().locator("[data-harness-follow]");
        submissions.push(await bar.locator("bdi[title]").allTextContents());
        if (task.id==="spatial-earlier" && submissions.length===2) {
          assert.ok(heldPreview);
          const draft=await editor().evaluate(()=>{
            const s=window.__kyuubikiGui.state();
            return [s.hasResult,s.selectedTruss3dNodeIndices,s.truss3dViewPreset,
              Number(document.querySelector(".viewport-3d-shell").dataset.cameraZoom),
              document.querySelectorAll("[data-truss3d-node].node-base--active").length,
              document.querySelectorAll("[data-harness-viewing]").length];
          });
          assert.deepEqual(draft,[false,[],"iso",1,0,0]);
          await snap("second-solve",workbench);
        }
      }
    } catch (error) {
      errors.push(String(error).slice(0,200));
    } finally { await route.fallback(); }
  });
  let carrier,probes=0;
  const catalog=async()=>{
    const response=await fetch(suite.api+"/api/v1/projects");
    assert.equal(response.status,200);
    return (await response.json()).projects.map(p=>p.project_id).sort();
  };
  const before=task.noJournal || task.legacy ? await catalog() : null;
  if (task.legacy) windows.beforeAttach=page=>page.evaluate(()=>{
    const receive=window.receiveVisit;
    window.receiveVisit=message=>{
      if (message.type==="begin") {
        window.__grantKeys=Object.keys(message.grant);
        delete message.grant.selectionRules;
        window.receiveVisit=receive;
      }
      return receive(message);
    };
  });
  if (task.noJournal) {
    windows.journal.invoke=(_visit,request)=>{
      if (request.action==="list_checkpoint_intents") probes++;
      throw Error("checkpoint:journal_unavailable");
    };
  }
  let intercepted=0,revision;
  const late=task.fault==="late-edit";
  const delayedResult=task.fault==="late-result";
  // Interrupt the final read only. Both solves are already committed, and
  // nothing in the real service or the browser's previous receipts is edited.
  const savedIds=async()=> (await hub.locator("#mission-stage li details small:last-child").allTextContents())
    .map(note=>note.split(" · ").at(-1).split(" / "));
  async function interruptSelection() {
    const changed=task.fault==="other"?1:task.fault==="peer"?2:selection;
    const [,modelId,versionId,jobId]=(await savedIds())[changed-1];
    const resource=task.fault==="superseded" ? "models/"+modelId :
      task.fault==="version" ? "model-versions/"+versionId : "jobs/"+jobId;
    const url="/api/v1/"+resource;
    await workbench.route("http://127.0.0.1:3000"+url,async route=>{
      try {
        assert.equal(route.request().method(),"GET");
        const response=await route.fetch({url:frontend+url,maxRedirects:0});
        try {
          assert.equal(response.status(),200);
          const body=await response.json();
          intercepted++;
          if (task.fault==="takeover") {
            await editor().locator("[data-follow-take]").click({timeout:5000});
            await editor().locator('[data-editor-mode="manual"]').waitFor({timeout:5000});
          } else if (task.fault==="version") {
            assert.equal(body.version.version_id,versionId);
            assert.equal(body.version.payload.nodes[3].load_z,-3000);
            body.version.payload.nodes[3].load_z=-1500;
          } else if (task.fault==="superseded") {
            assert.equal(body.model.model_id,modelId);
            body.model.latest_version_id="new-version";
          } else if (task.fault==="pause" && intercepted===1) {
            const pause=editor().locator("[data-follow-pause]");
            await pause.click({timeout:5000});
            assert.equal(await pause.getAttribute("aria-pressed"),"true");
            await pause.click({timeout:5000});
            assert.equal(await pause.getAttribute("aria-pressed"),"false");
          } else {
            // Headline values and IDs still match; a member force does not.
            assert.equal(body.job.job_id,jobId);
            body.result.elements[0].axial_force+=1;
          }
          await route.fulfill({response,json:body}).catch(e=>{if(task.fault!=="takeover") throw e;});
        } finally { await response.dispose(); }
      } catch(error) {
        errors.push(String(error).slice(0,200));
        await route.abort().catch(()=>{});
      }
    },{times:task.fault==="pause"?2:1});
  }
  await hub.route("https://model.example/v1/chat/completions",async route=>{
    const req=route.request(),headers={"access-control-allow-origin":"http://tauri.localhost",
      "access-control-allow-methods":"POST","access-control-allow-headers":"authorization, content-type"};
    try {
      if (req.method()==="OPTIONS") return await route.fulfill({status:204,headers});
      const {messages}=req.postDataJSON(), card=JSON.parse(messages[1].content);
      assert.equal(card.goal,task.goal);
      assert.deepEqual(card.tools.map(t=>t.tool).sort(),methods);
      assert.ok(!/projectId|workerId|jobId|modelId|test-session-only/.test(req.postData()));
      const correcting=task.correct && calls.length===3;
      if (correcting) {
        assert.equal(card.lastRejectedBeforeExecution,"unmeasured_limit:1:max_displacement");
        assert.deepEqual(card.verified,calls[2].card.verified);
        assert.deepEqual([writes.length,checkpoints.length],[5,2]);
      } else assert.equal(card.verified.length,calls.length);
      if (card.verified.length && !correcting) {
        const row=card.verified.at(-1);
        near(row.metrics[metric(calls.length-1)],task.values[calls.length-1]);
        if (task.reviews) {
          assert.deepEqual(row.inspected,task.reviews[calls.length-1]);
          const observed=await editor().evaluate(()=>{
            const s=window.__kyuubikiGui.state(),shell=document.querySelector(".viewport-3d-shell");
            const labels=[...shell.querySelectorAll("[data-truss3d-label]")];
            const boxes=labels.map(label=>label.getBoundingClientRect());
            const separate=boxes.every((a,i)=>a.width>0 && a.height>0 && boxes.slice(i+1).every(b=>
              a.right<=b.left || b.right<=a.left || a.bottom<=b.top || b.bottom<=a.top));
            return {selected:s.selectedTruss3dNodeIndices,preset:s.truss3dViewPreset,projection:s.truss3dProjectionMode,
              nodes:Number(shell.dataset.lodNodes),members:Number(shell.dataset.lodElements),
              zoom:Number(shell.dataset.cameraZoom),labels:labels.map(label=>label.textContent).sort(),separate};
          });
          const {zoom,...visible}=observed;
          assert.ok(zoom>0 && zoom<1,"camera did not settle on this compact frame");
          assert.deepEqual(visible,{selected:calls.length===1?[3]:[0,1,2],
            preset:calls.length===1?"front":"top",projection:"ortho",nodes:4,members:6,
            labels:["n0","n1","n2","n3"],separate:true});
          views.push(observed);
        }
        await snap("trial-"+calls.length,workbench);
      }
      const answer=[
        {action:"solve",label:"Baseline",input:task.input},
        task.transfer && calls.length===1
          ? {action:"solve",label:"Use the measured temperatures",...task.transfer(card.verified[0])}
          : {action:"revise",label:"Change study inputs",base:1,changes:task.changes??[task.change]},
        // The thermal field alone cannot satisfy a displacement requirement.
        {action:"finish",selection:task.correct?1:selection,note:"Compare trial 2 with the baseline."},
        {action:"finish",selection,note:"Use measured expansion."},
      ][calls.length];
      assert.ok(answer);
      if (task.reviews && calls.length<2) {
        assert.match(messages[0].content,/select_loads/);
        answer.inspect=task.reviews[calls.length];
      }
      calls.push({card,answer});
      if (["takeover","superseded","pause","peer","current","version","other"].includes(task.fault) && answer.action==="finish") await interruptSelection();
      if (task.fault==="obsolete-choice" && answer.action==="finish") {
        // Only the final choice changes in transit. Workbench must reject the
        // ineligible last trial itself, not just rely on Hub withholding export.
        await workbench.evaluate(()=>{
          const receive=window.receiveVisit;
          window.receiveVisit=message=>{
            if (message.type==="choice" && message.choice?.action==="finish") {
              window.__selectionProbe={approved:message.choice.selection,delivered:2};
              message.choice.selection=window.__selectionProbe.delivered;
              window.receiveVisit=receive;
            }
            return receive(message);
          };
        });
        await hub.evaluate(()=>{
          const receive=window.receiveVisit;
          window.__editorDecision=[];
          window.receiveVisit=message=>{
            const data=message.data;
            if (message.type==="event" && (data?.type==="issue" || data?.type==="end"))
              window.__editorDecision.push(data.issue ?? data.phase);
            return receive(message);
          };
        });
      }
      if (task.take && calls.length===2) {
        await editor().locator("[data-follow-take]").click({timeout:5000});
        await editor().locator('[data-editor-mode="manual"]').waitFor({timeout:5000});
      }
      await route.fulfill({headers,json:{choices:[{message:{role:"assistant",content:JSON.stringify(answer)},finish_reason:"stop"}]}})
        .catch(error=>{if (!task.take || calls.length!==2) throw error;});
    } catch(error) {
      errors.push(String(error).slice(0,200));
      await route.abort().catch(()=>{});
    }
  });
  const at=Date.now();
  try {
    await installer.goto(desktop.installerUrl,{waitUntil:"networkidle"});
    await hub.bringToFront();
    await open(async page=>{
      await page.locator("#home-study-request").fill(task.goal);
      await snap("home");
      await page.locator("#hub-mission-open").click();
    });
    assert.ok(await hub.locator("#mission-room[data-harness]").isVisible());
    assert.equal(await hub.locator("#mission-modes").isVisible(),false);
    assert.equal(await hub.locator("#mission-request-text").textContent(),task.goal);
    const dropReceipt=task.loseFocus || task.fault==="lost" ? raw=>{
      const {result}=JSON.parse(raw);
      if (result?.type!=="string") return false;
      const read=JSON.parse(result.value);
      if (task.fault==="lost") return read?.trial===1 && !!read.jobId && !read.metrics;
      return read?.phase==="confirmed" && read.choice==="focus" && read.centered===true;
    } : undefined;
    carrier=await studyCarrier({root,hub,windows,installer,suite,kind:"harness",dropReceipt,inspect:async()=>{
      assert.equal(await hub.locator("#mission-stage .harness-head button").isVisible(),false);
      await snap("installer",installer);
    }});
    // A separate client advances the selected model in the isolated library
    // after the editor switched and before Hub receives its Lese observation.
    if (late) await hub.exposeFunction("reviseSavedTrial",async()=>{
      assert.equal(revision,undefined);
      const [[,modelId,versionId]]=await savedIds();
      const base=suite.api+"/api/v1";
      const {version}=await (await fetch(base+"/model-versions/"+versionId)).json();
      assert.equal(version.model_id,modelId);
      assert.equal(version.payload.nodes[3].load_z,-1500);
      version.payload.nodes[3].load_z=-1600;
      const response=await fetch(base+"/models/"+modelId+"/versions/after/"+versionId,{
        method:"POST",redirect:"error",headers:{"content-type":"application/json"},
        body:JSON.stringify({payload:version.payload,expected_version_id:versionId}),
      });
      assert.equal(response.status,201);
      revision=(await response.json()).version.version_id;
      assert.ok(revision && revision!==versionId);
    });
    if (delayedResult) await hub.exposeFunction("reviseSavedTrial",interruptSelection);
    if (task.fault==="stale" || late || delayedResult) await hub.evaluate(advance=>{
      // Keep the new transport envelope but replay the original solve's
      // observation. Identical job IDs alone do not prove an editor switch.
      const receive=window.receiveVisit;
      let first;
      window.receiveVisit=async message=>{
        if (message.type==="result" && typeof message.value==="string") {
          const row=JSON.parse(message.value);
          if (row?.trial===1 && row.jobId) {
            if (row.metrics) first=message.value;
            else if (advance) await window.reviseSavedTrial();
            else if (first) {
              window.__replayed=true;
              return receive({...message,value:first});
            }
          }
        }
        return receive(message);
      };
    },late || delayedResult);
    await configure();
    if (task.reviews) assert.match(await hub.locator("#mission-scope").textContent(),/select nodes and change 3D views/);
    assert.equal(calls.length+writes.length,0);
    await snap("review");
    await start();
    const observed=take && await take(editor,task.during,snap);
    if (task.takeDuring) {
      await workbench.frameLocator("iframe").locator('[data-harness-follow][data-phase="inspect"]').waitFor({timeout:30000});
      const pane=editor();
      await pane.waitForFunction(()=>window.__kyuubikiGui?.state().selectedTruss3dNodeIndices[0]===3,null,{timeout:5000});
      assert.equal(await pane.locator('[data-deformation-view="overlay"]').count(),1);
      assert.equal(await pane.locator("line.gizmo-line").count(),0);
      if (task.takeDuring==="paused") {
        await hub.waitForFunction(()=>document.querySelector("[data-view-progress]")?.textContent.endsWith("1/3"),
          null,{timeout:3000,polling:20});
        const pause=pane.locator("[data-follow-pause]");
        await pause.click({timeout:3000});
        await pane.locator('[data-harness-follow][data-paused="true"]').waitFor({timeout:3000});
        await pause.press("Escape",{timeout:3000});
      } else await pane.locator("[data-follow-take]").click({timeout:5000});
    }
    await hub.locator("#mission-new:visible").waitFor({timeout:90000});
    await snap("result");
    assert.deepEqual([...errors,...carrier.errors],[]);
    assert.deepEqual(submissions,writes.filter(url=>url.endsWith("/jobs")).map(()=>[]),
      "pending submissions must not display another trial's job or metrics");
    if (altered) {
      const evidence=await verifyConflict({api:suite.api,altered,hub,pane:editor(),calls,writes,checkpoints});
      await snap("unverified",workbench);
      if (evidence.fault==="readback") {
        evidence.late=await checkLateArchive({pane:editor(),workbench,frontend,errors,snap,job:evidence.job});
      } else {
        evidence.rejected=await rejectInvalidArchive({pane:editor(),workbench,snap,...evidence});
      }
      evidence.history=await recoverConflict({pane:editor(),hub,workbench,...evidence});
      await snap("recovered",workbench);
      assert.deepEqual([calls.length,writes.length,checkpoints.length],[1,3,1]);
      assert.deepEqual([...errors,...carrier.errors],[]);
      await writeFile(path.join(folder,task.id+".json"),JSON.stringify({...evidence,writes,trace:carrier.trace},null,2));
      console.log(task.id,"conflict; history restored without stale result, export or resubmission");
      return;
    }
    if (observed) {
      const evidence=await checkLate({api:suite.api,observed,hub,workbench,snap,writes,checkpoints,calls});
      assert.deepEqual([...errors,...carrier.errors],[]);
      assert.deepEqual(windows.journal.completed,checkpoints);
      assert.deepEqual(submissions,evidence.rerun?[[],[]]:[[]]);
      await writeFile(path.join(folder,task.id+".json"),JSON.stringify({...evidence,writes,trace:carrier.trace},null,2));
      console.log(task.id,"manual, late solver response, no export or automatic replay");
      return;
    }
    if (task.legacy) {
      assert.ok(await workbench.evaluate(()=>window.__grantKeys?.includes("selectionRules")));
      assert.equal(calls.length,1);
      assert.deepEqual(writes,[]);
      assert.deepEqual(await catalog(),before);
      assert.equal(await hub.locator("#mission-report").isVisible(),false);
      const hint=editor().locator('[data-editor-mode="failed"] [data-harness-follow]');
      await hint.waitFor({timeout:5000});
      assert.match(await hint.innerText(),/No changes made.*Hub.*runtime/);
      await snap("preflight",workbench);
      console.log(task.id,"incompatible request shown; 0 writes");
      return;
    }
    if (task.noJournal) {
      assert.ok(probes>0);
      assert.equal(calls.length,1);
      assert.deepEqual(writes,[]);
      assert.deepEqual(await catalog(),before);
      assert.match(await hub.locator("#mission-status").textContent(),/journal unavailable.*No project created/);
      assert.equal(await hub.locator("#mission-report").isVisible(),false);
      await editor().locator('[data-editor-mode="failed"]').waitFor({timeout:5000});
      assert.equal(await editor().locator("[data-write-unconfirmed]").count(),0);
      await snap("preflight",workbench);
      console.log(task.id,"stopped before creation; 0 writes");
      return;
    }
    if (task.fault) {
      const pane=editor(), manual=task.fault==="takeover", lost=task.fault==="lost";
      const mode=manual?"manual":"failed";
      const obsolete=task.fault==="obsolete-choice";
      let decision;
      if (obsolete) {
        const choices=await workbench.evaluate(()=>window.__selectionProbe);
        const replies=await hub.evaluate(()=>window.__editorDecision);
        assert.deepEqual(choices,{approved:1,delivered:2});
        assert.equal(replies[0],"selection_unconfirmed",
          "Workbench must reject an ineligible choice before indicating completion");
        assert.ok(!replies.includes("done"),"an unconfirmed choice must never complete");
        decision={...choices,replies};
      }
      if (late) assert.ok(revision,"the independent client must have saved a new version");
      const mismatch=["current","version","peer"].includes(task.fault)?2:
        ["other","pause","late-result"].includes(task.fault)?1:undefined;
      if (mismatch) assert.equal(intercepted,task.fault==="pause"?2:1,"expected readback interruption did not occur");
      if (mismatch) assert.equal(await hub.locator("#mission-report").isVisible(),false,
        "a changed trial must block export even if it was not selected");
      await pane.locator('[data-editor-mode="'+mode+'"]').waitFor({timeout:5000});
      assert.equal(await hub.locator("#mission-room").getAttribute("data-tone"),manual?"stopped":"failed");
      const switched=lost || task.fault==="stale" || late || delayedResult;
      if (task.fault==="stale") assert.equal(await hub.evaluate(()=>window.__replayed),true);
      if (!mismatch) assert.equal(intercepted,switched || obsolete?0:1);
      assert.equal(carrier.trace.filter(v=>v.dropped).length,Number(lost));
      assert.equal(await hub.locator("#mission-report").isVisible(),false);
      assert.equal(await hub.locator("#mission-stage li[data-selected]").count(),0);
      assert.equal(await pane.locator("[data-write-unconfirmed],[data-harness-metric]").count(),0);
      assert.deepEqual([calls.length,writes.length,checkpoints.length],[3,5,2]);
      const status=await hub.locator("#mission-status").textContent();
      const conflict=mismatch===(switched?1:2);
      const hint=task.fault==="superseded" || late ? /latest version in the library/ :
        mismatch ? new RegExp("Trial #"+mismatch+" result mismatch\\. Check the saved version and job history; do not resubmit") :
          /Selected trial not confirmed.*do not resubmit/;
      if (!manual) {
        assert.match(status,hint);
        assert.match(await pane.locator("[data-harness-follow]").textContent(),hint);
      }
      const ids=await savedIds();
      // Late edits and lost or stale returns occur after the visual switch.
      const [project,model,version,job]=ids[switched?0:1];
      const displayed=await pane.evaluate(()=>{
        const s=window.__kyuubikiGui.state();
        return [s.selectedProjectId,s.selectedModelId,s.selectedVersionId,s.jobStatus,s.hasResult];
      });
      if (late) {
        const head=await (await fetch(suite.api+"/api/v1/models/"+model)).json();
        assert.equal(head.model.latest_version_id,revision);
        const saved=await (await fetch(suite.api+"/api/v1/model-versions/"+revision)).json();
        assert.equal(saved.version.payload.nodes[3].load_z,-1600);
      }
      if (late || conflict) {
        assert.deepEqual(displayed,[project,model,version,null,false],"conflicting results must not stay pinned");
        const consoleText=await pane.locator('[data-workbench-panel="console"]').textContent();
        assert.ok(!ids.some(row=>consoleText.includes(row[3])),"old completed job in console");
      } else {
        assert.deepEqual(displayed,[project,model,version,"completed",true]);
        assert.ok((await pane.locator('[data-workbench-panel="console"]').textContent()).includes(job));
      }
      const {jobs}=await (await fetch(suite.api+"/api/v1/jobs")).json();
      const found=jobs.filter(j=>j.project_id===project);
      assert.deepEqual(found.map(j=>j.job_id).sort(),ids.map(a=>a[3]).sort());
      assert.ok(found.every(j=>j.status==="completed"));
      await snap(mode,workbench);
      await writeFile(path.join(folder,task.id+".json"),JSON.stringify({
        source:"fixture handoff interruption",status,mode,decision,ids,displayed,intercepted,revision,writes,found,trace:carrier.trace,
      },null,2));
      console.log(task.id,decision?.replies[0] ?? mode,"no export, 2 completed jobs, 5 study writes",late?"and 1 external edit":"");
      return;
    }
    if (task.take || task.takeDuring || task.loseFocus) {
      const mode=task.loseFocus?"failed":"manual";
      assert.equal(await hub.locator("#mission-room").getAttribute("data-tone"),task.loseFocus?"failed":"stopped");
      await editor().locator('[data-editor-mode="'+mode+'"]').waitFor({timeout:5000});
      if (task.takeDuring) {
        assert.equal(await editor().locator("[data-deformation-view]").count(),0);
        assert.equal(await editor().locator("line.gizmo-line").count(),3);
        if (task.takeDuring==="paused") {
          assert.equal(await editor().locator("[data-follow-pause]").count(),0);
          assert.equal(await hub.locator("[data-view-progress]").textContent(),"3D views confirmed 1/3");
        }
      }
      if (task.loseFocus) {
        assert.equal(carrier.trace.filter(v=>v.dropped).length,1);
        assert.equal(carrier.trace.at(-1).dropped,true);
        assert.equal(await hub.locator("[data-view-progress]").textContent(),"3D views confirmed 2/3");
        assert.match(await hub.locator("#mission-status").textContent(),/Result verified.*3D view not confirmed.*do not resubmit/);
        assert.equal(await editor().locator("[data-write-unconfirmed]").count(),0);
        assert.match(await editor().locator("[data-harness-follow]").textContent(),/Result verified.*3D inspection interrupted.*do not resubmit/);
      }
      assert.equal(calls.length,task.take?2:1);
      assert.equal(writes.length,3);
      assert.equal(checkpoints.length,1);
      assert.equal(await hub.locator("#mission-report").isVisible(),false);
      assert.equal(await hub.locator("#mission-stage li[data-selected]").count(),0);
      const note=await hub.locator("#mission-stage li details small:last-child").textContent();
      const [projectId,modelId,versionId,jobId]=note.split(" · ").at(-1).split(" / ");
      for (const id of [projectId,modelId,versionId,jobId]) assert.match(id,/^[\w-]+$/);
      const {jobs}=await (await fetch(suite.api+"/api/v1/jobs")).json();
      const found=jobs.filter(job=>job.project_id===projectId);
      assert.deepEqual(found.map(job=>job.job_id),[jobId]);
      const {model}=await (await fetch(suite.api+"/api/v1/models/"+modelId)).json();
      assert.equal(model.latest_version_id,versionId);
      assert.equal(found[0].status,"completed");
      assert.equal(found[0].model_version_id,versionId);
      await snap(mode,workbench);
      const source=task.loseFocus?"fixture loss after confirmed focus":"fixture takeover";
      const status=await hub.locator("#mission-status").textContent();
      await writeFile(path.join(folder,task.id+".json"),JSON.stringify({
        source,status,calls:calls.length,writes,found,model,trace:carrier.trace,
      },null,2));
      console.log(task.id,mode,calls.length+" planner calls",writes.length+" writes");
      return;
    }
    assert.equal(await hub.locator("#mission-room").getAttribute("data-tone"),"done");
    assert.equal(await hub.locator("#mission-stage li[data-selected]").getAttribute("data-trial"),String(selection));
    assert.deepEqual(await hub.locator("[data-view-progress]").allTextContents(),
      task.reviews?.map(plan=>"3D views confirmed "+plan.length+"/"+plan.length)??[]);
    assert.equal(writes.length,5);
    assert.equal(checkpoints.length,2);
    assert.equal(calls.length,task.correct?4:3);
    const visits=4+2*(task.reviews?.flat().length??0)+Number(selection!==2);
    assert.equal(carrier.trace.filter(v=>v.window==="workbench").length,visits);
    assert.ok(carrier.trace.every(v=>v.effects && !v.error));
    const result=await hub.locator("#mission-stage li details small:last-child").allTextContents();
    assert.equal(result.length,2);
    for(const kind of ["page","report"]) {
      await hub.locator("#mission-format").selectOption(kind,{timeout:3000});
      await hub.locator("#mission-report").click({timeout:3000});
      await hub.waitForFunction(k=>window.__studySaves?.at(-1)?.kind===k,kind,{timeout:3000});
    }
    const saves=await hub.evaluate(()=>window.__studySaves);
    assert.deepEqual(saves.map(s=>s.kind),["page","report"]);
    assert.equal(saves[0].content,saves[1].content);
    assert.doesNotMatch(saves[0].content,/test-session-only|model\.example|Compare trial 2|Baseline/);
    assert.ok(!saves[0].content.includes(task.goal));
    const report=JSON.parse(saves[0].content);
    assert.equal(report.format,"kyuubiki.harness-lese/v1");
    assert.equal(report.selection,selection);
    assert.deepEqual(report.readout.selectionRules,requirements(task.goal));
    assert.equal(report.readout.limitChange,undefined);
    const chosen=report.trials[selection-1], pane=editor();
    await pane.locator('[data-editor-mode="done"]').waitFor({timeout:5000});
    await snap("handoff",workbench);
    const committed=await pane.evaluate(()=>{
      const s=window.__kyuubikiGui.state();
      return [s.selectedProjectId,s.selectedModelId,s.selectedVersionId,s.studyKind,s.jobStatus,s.hasResult];
    });
    assert.deepEqual(committed,[chosen.projectId,chosen.modelId,chosen.versionId,chosen.input.tool.slice(6),"completed",true],
      "Workbench must hand back the model and version selected in Hub, not just the last solve");
    const displayed=pane.locator("[data-harness-follow] bdi[title]:not([data-harness-metric])");
    assert.equal(await displayed.getAttribute("title"),chosen.jobId);
    assert.match(await displayed.textContent(),new RegExp("^#"+selection+" · "));
    const units=report.tools.find(t=>t.tool===chosen.input.tool).results;
    for (const [key,value] of Object.entries(chosen.metrics).slice(0,2)) {
      const shown=pane.locator('[data-harness-metric="'+key+'"]');
      const [factor,display]=({m:[1000,"mm"],Pa:[1e-6,"MPa"],rad:[1000,"mrad"]})[units[key]]??[1,units[key]];
      assert.equal(await shown.getAttribute("title"),key+" · "+value+" "+units[key]);
      assert.equal(await shown.locator("data").getAttribute("value"),String(value));
      assert.equal(await shown.locator("data").textContent(),Number((value*factor).toPrecision(7))+" "+display);
    }
    if (task.reviews) {
      for (const [i,plan] of task.reviews.entries()) {
        assert.ok(report.readout.facts[i][1].endsWith("Confirmed views: "+plan.join(" → ")));
      }
      const finalView=await pane.evaluate(()=>{
        const s=window.__kyuubikiGui.state();
        return [s.selectedTruss3dNodeIndices,s.truss3dViewPreset,
          Number(document.querySelector(".viewport-3d-shell").dataset.cameraZoom)];
      });
      const last=views.at(-1);
      assert.deepEqual(finalView,selection===1 ? [[],"iso",1] : [last.selected,last.preset,last.zoom]);
    }
    const count=pane.locator("[data-workbench-node-count]");
    assert.equal(await count.textContent({timeout:5000}),String(chosen.input.nodes.length));
    if (task.expectedChecks)
      assert.deepEqual(calls[2].card.verified.map(r=>r.checks[0].within),task.expectedChecks);
    assert.equal(report.tools.length,task.next?2:1);
    assert.equal(report.modelCalls.length,calls.length);
    if (task.id==="torsion") {
      assert.deepEqual(calls[2].card.verified.map(r=>r.checks[0].within),[false,true]);
      assert.match(report.readout.facts[0][1],/Free-end rotation 2.5 > 2 mrad/);
      assert.match(report.readout.facts[1][1],/Free-end rotation 1.25 ≤ 2 mrad/);
      for (const value of [false,true])
        assert.equal(await hub.locator('#mission-stage [data-within="'+value+'"]').count(),1);
    }
    if (volumeCases.includes(task)) {
      const binding=task.id==="spatial-volume";
      const [full,half]=calls[2].card.verified;
      near(full.volumeMm3,2*half.volumeMm3);
      assert.ok(full.checks[0].value<half.checks[0].value);
      for (const rules of [calls[2].card.requirements,report.readout.selectionRules]) {
        assert.equal(rules.objective,binding?"min_member_volume":undefined);
        assert.equal(selectionConflict(report.trials,1,rules),binding?"volume_not_minimum:1:2":undefined);
      }
      assert.match(report.readout.language,/^zh/);
      assert.ok(report.readout.notes.includes("选择条件：仅所选工况"+(binding?" · 可比方案中杆件体积最小":"")));
      assert.ok(report.readout.facts.every(([,value])=>value.includes("最大位移") && value.includes("≤ 0.003 mm")));
    }
    if (task.id==="thermal-load-cases") {
      assert.equal(calls[2].card.requirements.minLoads,2);
      assert.deepEqual(report.trials.map(t=>t.input.nodes.map(n=>n[3])),[[20,20],[40,40]]);
      // Re-evaluate the very same exported rows. Neither selection can hide
      // the higher expansion when the limit is tightened after the run.
      const stricter=requirements("Both load cases: peak displacement ≤ 0.20 mm.");
      for (const pick of [1,2])
        assert.equal(selectionConflict(report.trials,pick,stricter),"limit_exceeded:2:max_displacement");
    }
    if (task.transfer) {
      for (const record of calls[2].card.verified) near(record.volumeMm3,20000);
      assert.match(report.readout.facts[1][1],/Member volume 20000 mm³/);
      assert.deepEqual(calls[0].card.temperatureConstraints,{fixed:{end:"left",celsius:20},referenceC:20});
      assert.deepEqual(report.trials[1].temperatureFrom,{trial:1,referenceC:20});
      assert.deepEqual(calls[2].card.verified[1].temperatureFrom,report.trials[1].temperatureFrom);
      assert.match(report.readout.facts[1][0],/ΔT ← #1 .*20 °C/);
      assert.equal(await pane.locator('[data-harness-temperature-from="1"]').count(),selection===2?1:0);
    }
    const jobs=[];
    for (const [index,note] of result.entries()) {
      const [projectId,modelId,versionId,jobId]=note.split(" · ").at(-1).split(" / ");
      for (const id of [projectId,modelId,versionId,jobId]) assert.match(id,/^[\w-]+$/);
      const read=async suffix=>{
        const res=await fetch(suite.api+"/api/v1/"+suffix,{redirect:"error",signal:AbortSignal.timeout(5000)});
        assert.equal(res.status,200);
        return res.json();
      };
      const {job,result}=await read("jobs/"+jobId);
      const {version}=await read("model-versions/"+versionId);
      const {model}=await read("models/"+modelId);
      assert.equal(job.status,"completed");
      assert.equal(job.model_version_id,versionId);
      assert.equal(model.latest_version_id,versionId);
      if (index+1===selection) {
        assert.ok((await pane.locator('[data-workbench-panel="viewport"]').textContent()).includes(model.name));
        assert.ok((await pane.locator('[data-workbench-panel="console"]').textContent()).includes(jobId));
      }
      assert.equal(version.project_id,projectId);
      assert.equal(job.project_id,projectId);
      const input=solverInput(calls[2].card.verified[index].input);
      for (const saved of [result.input,version.payload]) assert.deepEqual(physicalInput(saved),input);
      near(result[metric(index)],task.values[index]);
      const trial=report.trials[index];
      assert.deepEqual([trial.projectId,trial.modelId,trial.versionId,trial.jobId],[projectId,modelId,versionId,jobId]);
      assert.deepEqual(trial.input,calls[2].card.verified[index].input);
      assert.equal(trial.metrics[metric(index)],result[metric(index)]);
      assert.equal(trial.workerId,job.worker_id);
      assert.equal(trial.base,task.next?0:index);
      let balance;
      if (task.reviews) {
        const loadN=index===1 && !task.changes ? 3000 : 1500;
        const area=index===1 && task.changes ? 0.005 : 0.01;
        balance=checkTetrahedron(result.input,result,tetrahedronReference(result.input,loadN,area));
        const audit=checkSpatialTrial(trial,result);
        near(audit.energyJ,balance.energyJ);
        const edited=structuredClone(trial);
        edited.readings.at(-1)[2]*=1.002;
        assert.throws(()=>checkSpatialTrial(edited,result),assert.AssertionError);
      }
      jobs.push({job,version,result,balance});
    }
    assert.equal(jobs[0].job.project_id,jobs[1].job.project_id);
    assert.notEqual(jobs[0].job.job_id,jobs[1].job.job_id);
    if (task.next) {
      const [heat,bar]=jobs.map(x=>x.result);
      assert.deepEqual(bar.input.nodes.map(node=>node.temperature_delta),heat.nodes.map(n=>n.temperature-20));
      near(heat.max_heat_flux,20000);
      near(bar.nodes[1].ux,46e-6);
    }
    if (task.id==="spatial-earlier")
      await changeAfterExport({pane,hub,chosen,report:saves[0].content,snap,workbench});
    const dst=path.join(folder,task.id);
    await mkdir(dst);
    await writeFile(path.join(dst,"report.json"),saves[0].content,{flag:"wx"});
    await writeFile(path.join(folder,task.id+".json"),JSON.stringify({
      version,source:"fixture-model + browser carriers; real Lese, editor, Orchestra and Agent",calls,
      writes,trace:carrier.trace,jobs,views,elapsed:Date.now()-at,
    },null,2));
    console.log(task.id,task.values,carrier.trace.length+" visits",writes.length+" writes",Date.now()-at+"ms");
  } catch(error) {
    console.log({writes,calls:calls.length,errors,carrier:carrier?.errors,trace:carrier?.trace,
      status:await hub.locator("#mission-status").textContent({timeout:2000}).catch(()=>null)});
    await snap("failure").catch(()=>{});
    await snap("editor",workbench).catch(()=>{});
    throw error;
  } finally {
    await carrier?.close();
    await context.close();
    await installer.close();
  }
}

const desktop=await createDesktopShellRegressionEnvironment();
try {
  const browser=await launchStudyBrowser();
  try {
    await withStudyServices(async suite=>{
      const failures=[];
      for (const task of tasks) {
        try { await exercise(browser,desktop,suite,task); }
        catch(error) {
          console.error("FAILED",task.id,error.message.slice(0,320));
          failures.push(task.id);
        }
      }
      assert.deepEqual(failures,[]);
    },{requiredSolver:methods});
  } finally {await browser.close();}
} finally {await desktop.cleanup();}
