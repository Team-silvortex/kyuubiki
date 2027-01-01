// Opt in: fresh GUI contexts and separate service lifetimes. The two planners
// and desktop IPC are fixtures. Lese, SQLite, Orchestra and both Agents are real.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";
import { createDesktopShellRegressionEnvironment, ROOT } from "./desktop-shell-regression.shared.mjs";
import { withStudyRestart } from "./hub-research-live.shared.mjs";
import { launchStudyBrowser, missionBrowser } from "./hub-research.shared.mjs";
import { studyCarrier } from "./hub-lese-carrier.shared.mjs";
import { describeLeselang } from "./leselang-version.shared.mjs";
import { raceClaims, lateSelection, stopAtClaim, fillLimitReview, supersede, verifyHeldReview, verifyManualReview, verifyRejectedReview, verifyRetiredReview } from "./hub-harness-project-review.shared.mjs";
import { interruptInstallerReceipt, verifyInterruptedInspection } from "./hub-harness-project-review.shared.mjs";
import { driver, proposal } from "./hub-harness-author.shared.mjs";
import { inputs, changeBundleCopy, assertRetainedTrials, auditCheckpoint, bundle, unarchivedTrials, auditReport, offlineReadback, inspectFromReader } from "./hub-harness-cold-audit.shared.mjs";
import { observeComparison, verifyComparison } from "./hub-harness-comparison.shared.mjs";

const fault=process.env.KYUUBIKI_COLD_PROBE;
const preCheckpoint=fault==="pre-checkpoint-transport";
const finishBudget=fault==="finish-budget";
const corrections=finishBudget?3:fault==="resume-budget"?2:["exact-budget","repair-budget","finish-transport","installer-unconfirmed"].includes(fault)?1:0;
const firstRounds=4+corrections+Number(finishBudget); // finish-budget also repairs the initial driver
const lostWrites=new Map([["lost-claim",1],["lost-record",2],["lost-final",5]]);
const lostEffects=new Map([["lost-model","/models"],["lost-solve","/jobs"]]);
const closed=finishBudget || ["limit-finish","limit-write","limit-late"].includes(fault);
const preferVolume=fault==="limit-volume";
const revision=closed ? .47 : ["limit","limit-conflict","limit-volume"].includes(fault) ? .44 : undefined;
assert.ok(revision || [undefined,"limit-keep","claimed-take","claim-stop","claim-stopped","early","superseded","race","syntax","duplicate","transport","portable","detached","detached-planning"].includes(fault) ||
  preCheckpoint || corrections>0 || lostWrites.has(fault) || lostEffects.has(fault));
const root=process.env.KYUUBIKI_LESELANG_ROOT;
assert.ok(root);
const leseVersion=await describeLeselang(root);
const key="kyuubiki.hub.harness-bookmarks.v1";
const goal="Compare " + (closed?"the first three":"the six") + " XY brackets at 120 N. Peak displacement ≤ 0.45 mm. Peak stress ≤ 50 MPa. Minimize member volume." +
  (finishBudget ? " Run at least 3 trials." : corrections>0 || fault==="early" || fault==="limit" || preferVolume ? " Run at least 6 trials." : "");

function answer(i) {
  if (i===6) return proposal("finish",{selection:"6",note:"Six trials compared."});
  const {tool,nodes,members}=inputs[i];
  const inspect=i%2?"select_supports,view_iso,focus":"select_loads,view_top,focus";
  return proposal(tool,{nodes:JSON.stringify(nodes),members:JSON.stringify(members),inspect});
}

const portable=fault==="portable";
let reference;
const out=process.env.DEV_EVIDENCE_DIR || path.join(ROOT,"outputs");
await mkdir(out,{recursive:true});
const folder=await mkdtemp(path.join(out,"cold-resume-"));
const save=(name,info)=>writeFile(path.join(folder,name+".json"),JSON.stringify(info,null,2)+"\n",{flag:"wx"});
await save("lese-version",leseVersion);
console.log(path.relative(ROOT,folder));

async function visit(browser,desktop,suite,stage,index,barrier) {
  const {frontend}=suite;
  const {page:hub,context,workbench,windows,errors,open,configure,start}=await missionBrowser(browser,{
    frontend,width:1390,height:920,language:"en",
  });
  const installer=await browser.newPage({viewport:{width:1240,height:840}});
  const resume=stage!=="before", lost=lostWrites.get(stage);
  let dropped=false;
  const syntax=stage==="syntax", duplicate=fault==="duplicate" && stage==="after";
  const unaffordableRepair=stage==="repair-budget";
  const noInspection=stage==="installer-unconfirmed";
  const early=fault==="early" && stage==="after";
  const effect=lostEffects.get(stage);
  const cancel=stage==="cancel-review";
  const discard=stage==="after" && fault==="limit-keep";
  const stale=stage==="limit-conflict";
  const staleWrite=stage==="limit-write";
  const late=stage==="old-plan";
  let displayedBefore;
  const review=!!revision && (stage==="after" || stale || staleWrite || cancel);
  const rejectOld=review && !closed;
  const transportAt=stage==="finish-transport"?5:4;
  const transport=stage==="transport" || stage==="finish-transport" || (preCheckpoint && !resume);
  const detached=stage==="detached";
  const planning=stage==="detached-planning";
  const interrupt=stage==="claim-stop" || stage==="claim-stopped";
  const take=interrupt || stage==="claimed-take";
  const block=resume && !take && stage!=="after" && !lost && !effect && !barrier && !syntax && !transport && !detached && !planning;
  let conflict=false;
  const model=resume?"second-planner":"first-planner";
  const writes=[],reads=[],calls=[];
  let carrier;
  const editor=()=>workbench.frames().find(frame=>frame.url().includes("/research/harness"));
  const snap=(name,page)=>page.screenshot({path:path.join(folder,stage+"-"+name+".png")});
  const displayed=()=>editor().evaluate(()=>{
    const {selectedProjectId,selectedModelId,selectedVersionId}=window.__kyuubikiGui.state();
    return [selectedProjectId,selectedModelId,selectedVersionId];
  });
  async function detachEditor() {
    assert.equal(await editor().evaluate(()=>window.__kyuubikiGui?.surface),"workbench");
    assert.ok(await editor().evaluate(()=>delete window.__kyuubikiGui));
  }
  if (detached) windows.beforeSettle=async phase=>{
    assert.equal(phase,"done");
    // Remove only the host registration between durable completion and acknowledgement.
    await detachEditor();
  };
  if (resume && !portable) await hub.addInitScript(([key,value])=>{
    if (location.origin==="http://tauri.localhost") localStorage.setItem(key,value);
  },[key,index]);
  try {
    await workbench.route("http://127.0.0.1:3000/**",async route=>{
      const req=route.request(),{pathname,search}=new URL(req.url());
      try {
        assert.ok(!req.headers().authorization && !req.postData()?.includes("test-session-only"));
        if (req.method()==="GET") reads.push(pathname);
        else if (pathname!=="/api/v1/security-events") {
          writes.push(pathname);
          assert.ok(!block && calls.length>0,"write before planning");
          assert.match(pathname,/^\/api\/v1\/(projects(\/[\w-]+\/(models|lese))?|fem\/truss-3d\/jobs)$/);
        }
        const patch=req.method()==="PATCH" && pathname.endsWith("/lese") ? req.postDataJSON().base_revision : null;
        const claim=patch===1;
        if (claim && barrier && !stale && !late) await barrier(stage);
        const response=await route.fetch({url:frontend+pathname+search,maxRedirects:0});
        try {
          if (stage==="head-contents" && /^\/api\/v1\/models\/[\w-]+$/.test(pathname)) {
            const data=await response.json();
            // Keep the model, version and exported bundle intact. Only the
            // independent editor read disagrees about the current model.
            assert.equal(data.model.payload.nodes[2].load_y,-120);
            data.model.payload.nodes[2].load_y=-120.12;
            await route.fulfill({response,json:data});
            return;
          }
          if (stage.startsWith("bundle-") && pathname.endsWith("/bundle")) {
            const data=await response.json();
            changeBundleCopy(data,stage);
            await route.fulfill({response,json:data});
            return;
          }
          if (claim && staleWrite) {
            const stored=await bundle(suite,JSON.parse(index)[0].projectId);
            const disposition={status:response.status(),programs:stored.lese.scripts.map(s=>s.name),jobs:stored.jobs.length};
            await save("contested",disposition);
            console.log("competing change",disposition.status,disposition.programs.at(-1));
          }
          if (claim && barrier && response.status()===409) {
            assert.equal((await response.json()).error,staleWrite?"project_script_head_changed":"project_scripts_conflict");
            conflict=true;
          }
          if (effect && req.method()==="POST" && pathname.endsWith(effect)) {
            // The write reached the real service. Only lose its response to the editor.
            assert.ok(!dropped,"ambiguous write was submitted again");
            assert.ok(response.ok(),"service did not accept the write");
            dropped=true;
            await route.abort("connectionclosed");
          } else if (lost && patch===lost) {
            assert.ok(!dropped,"unexpected write retry");
            assert.ok(response.ok());
            assert.equal((await response.json()).script_set.revision,lost+1);
            dropped=true;
            await route.abort("connectionclosed");
          } else await route.fulfill({response});
        } finally {await response.dispose();}
      } catch(error) { errors.push(pathname+" "+error.message.slice(0,180));await route.abort().catch(()=>{}); }
    });
    await hub.route("https://model.example/v1/chat/completions",async route=>{
      const headers={"access-control-allow-origin":"http://tauri.localhost","access-control-allow-methods":"POST",
        "access-control-allow-headers":"authorization, content-type"};
      try {
        if (route.request().method()==="OPTIONS") return await route.fulfill({status:204,headers});
        if (transport) assert.ok(calls.length<transportAt,"retried a planner request with unknown delivery");
        const request=route.request().postDataJSON();
        assert.equal(request.model,model);
        const turn=calls.length-Number(!resume && finishBudget);
        const draft=!resume && turn>0 && turn<=2*corrections;
        const repair=(syntax && calls.length===4) || ((duplicate || early) && calls.length===2) ||
          (rejectOld && calls.length===5) || (draft && turn%2===0) || (!resume && finishBudget && turn===0);
        assert.deepEqual(request.messages.map(m=>m.role),repair?["system","user","assistant","user"]:["system","user"]);
        assert.ok(!block || calls.length<(unaffordableRepair?2:Number(noInspection)),"unexpected planner call after a blocked handoff");
        assert.doesNotMatch(JSON.stringify(request.messages),/first-planner|projectId|jobId|workerId|test-session-only/);
        const body=request.messages[1].content;
        let content;
        if (turn<=0) {
          assert.match(body,/two complete independent Lese programs/);
          if (resume) {
            assert.equal(new Set(reads.filter(p=>p.includes("/jobs/"))).size,3);
            assert.equal(new Set(reads.filter(p=>p.includes("/model-versions/"))).size,3);
            assert.equal(writes.length,0);
            await snap("verified",workbench);
          }
          content=turn<0 ? "{}" : JSON.stringify(driver);
        } else {
          const rejected=resume?Number(repair || ((duplicate || early) && calls.length>2)):
            Math.min(corrections,Math.floor(turn/2));
          const i=(resume?3:0)+turn-1-rejected;
          const card=JSON.parse(body);
          assert.equal(card.goal,review?goal.replace("0.45",String(revision)):goal);
          if (review) {
            assert.equal(card.requirements.upper[0].limit,revision);
            for (const row of card.verified) {
              const check=row.checks.find(c=>c.metric==="max_displacement");
              assert.equal(check.limit,revision);
              assert.equal(check.within,closed || [1,4].includes(row.trial));
            }
          }
          assert.equal(card.verified.length,i);
          assert.equal(card.limits.solvesLeft,6-i);
          assert.equal(card.limits.callsIncludingThis,10-(resume?firstRounds:0)-calls.length);
          assert.deepEqual(card.verified.map(r=>r.input),inputs.slice(0,i));
          if (resume) assert.deepEqual(card.projectCheckpoint,{verifiedThrough:i,lastVerifiedLese:answer(i-1)});
          else assert.equal(card.projectCheckpoint,undefined);
          content=answer(i);
          if (review && closed) content=proposal("finish",{selection:"3",note:"Three saved trials compared."});
          if (late) {
            assert.equal(i,3);
            content=proposal("finish",{selection:"2",note:"Conclude under the original limit."});
            displayedBefore=await displayed();
            assert.ok(displayedBefore.every(Boolean));
            await barrier();
          }
          if (rejectOld && i===6) {
            const feasible=proposal("finish",{selection:"1",note:"A feasible choice."});
            if (preferVolume && !repair) {
              displayedBefore=await displayed();
              assert.ok(displayedBefore.every(Boolean));
              content=feasible;
            }
            if (repair) {
              assert.equal(card.lastRejectedBeforeExecution,preferVolume?"volume_not_minimum:1:4":"limit_exceeded:6:max_displacement");
              assert.equal(request.messages[2].content,preferVolume?feasible:answer(6));
              assert.equal(writes.filter(w=>w.endsWith("/lese")).length,4,"rejected conclusion must not be saved");
              if (preferVolume) assert.deepEqual(await displayed(),displayedBefore,"rejected selection displaced the live result");
              content=proposal("finish",{selection:"4",note:"Six trials compared against the revised limit."});
            }
          }
          if (corrections || early || fault==="limit" || preferVolume) assert.equal(card.requirements.minTrials,finishBudget?3:6);
          if ((draft && !repair) || unaffordableRepair) content='fn main() = bind(one, "a", body: one)';
          if (draft && repair) assert.match(request.messages[3].content,/Rejected locally before dispatch/);
          if (early && calls.length===1) content=proposal("finish",{selection:"2",note:"Second trial meets both limits."});
          if (early && repair) {
            assert.equal(card.lastRejectedBeforeExecution,"incomplete_trials:3:6");
            assert.equal(writes.length,0,"a premature conclusion must not claim the checkpoint");
          }
          if (duplicate && calls.length===1) content=answer(0);
          if (duplicate && repair) {
            assert.equal(card.lastRejectedBeforeExecution,"duplicate:1");
            assert.equal(request.messages[2].content,answer(0));
            assert.equal(writes.length,0,"a rejected duplicate must not consume the claim or create a job");
          }
          if (syntax && i===5) {
            if (repair) assert.match(request.messages[3].content,/Rejected locally before dispatch/);
            content=repair?'fn main() = bind(one: "a", body: one':'fn main() = bind(one, "a", body: one)';
          }
        }
        calls.push({model,round:calls.length+1});
        if (planning && calls.length===1) {
          // Leave this request unanswered until the old editor disconnects.
          // A stale visit must not require a planner reply to notice the loss.
          await detachEditor();
          await workbench.locator('#study-state[data-phase="disconnected"]').waitFor({timeout:8000});
        }
        if (transport && calls.length===transportAt) return await route.abort("connectionclosed");
        await route.fulfill({headers,json:{choices:[{message:{role:"assistant",content},finish_reason:"stop"}]}});
      } catch(error) { errors.push(error.message.slice(0,260));await route.abort().catch(()=>{}); }
    });
    await installer.goto(desktop.installerUrl,{waitUntil:"networkidle"});
    await open(async page=>{
      if (resume && portable) {
        assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),null);
        const button=page.locator("#home-study-resume");
        assert.ok(await button.isHidden());
        await page.locator("#home-study-settings").click();
        const field=page.locator("#home-study-reference");
        assert.equal(await field.inputValue(),"");
        await field.fill(reference.slice(0,-1));
        assert.equal(await field.getAttribute("aria-invalid"),"true");
        assert.ok(await button.isDisabled());
        const review=page.locator("#hub-mission-open");
        assert.ok(await review.isHidden());
        await field.press("Enter");
        assert.ok(await page.locator("#mission-room").isHidden());
        await field.clear();
        assert.ok(await review.isVisible());
        const {projectId,digest}=JSON.parse(index)[0];
        await field.fill(stage==="wrong-digest" ? projectId+"#"+digest : reference);
        assert.equal(await field.getAttribute("aria-invalid"),"false");
        assert.ok(await button.isEnabled());
        assert.equal(await page.locator("#home-study-request").inputValue(),"");
        assert.ok(await review.isHidden());
        if (stage==="after") {
          await snap("reference",page);
          if (process.env.KYUUBIKI_UPDATE_DOC_SCREENSHOTS==="1") {
            await page.locator("#home-study").screenshot({
              path:path.join(ROOT,"docs/assets/screenshots/hub-study-reference.png"),
            });
          }
          return field.press("Enter");
        }
      }
      if (resume) return page.locator("#home-study-resume").click();
      await page.locator("#home-study-request").fill(goal);
      await page.locator("#hub-mission-open").click();
    });
    carrier=await studyCarrier({root,hub,windows,installer,suite,kind:"harness",inspect:async()=>{}});
    if (noInspection) await interruptInstallerReceipt(hub);
    await configure();
    await hub.locator("#assistant-model-name").fill(model);
    if (resume) {
      assert.ok(await hub.locator("#mission-author").isChecked());
      if (review || discard) {
        assert.ok(!await hub.locator("#mission-review").isChecked());
        await hub.locator("#mission-review").check();
        assert.match(await hub.locator("#mission-intro").textContent(),/No model calls until/);
      }
      assert.match(await hub.locator("#mission-title").textContent(),/Resume/);
      if (portable) {
        const {projectId,digest}=JSON.parse(index)[0];
        const text=await hub.locator("#mission-request-text").textContent();
        assert.ok(text.includes(projectId) && text.includes(digest.slice(0,12)),text);
        assert.equal(await hub.evaluate(k=>localStorage.getItem(k),key),null);
      }
    } else {
      await hub.locator("#mission-author").check();
      await hub.locator("#mission-checkpoint").check();
    }
    assert.equal(writes.length+calls.length,0);
    if (interrupt) await stopAtClaim(hub,stage==="claim-stop"?"before":"after");
    await start();
    if (take && !interrupt) {
      const frame=workbench.frameLocator("iframe[src*='/research/harness']");
      const trial=frame.locator('[data-harness-follow][data-phase="preview"]').filter({has:frame.locator('[data-trial-ordinal="4"]')});
      await trial.locator("[data-follow-take]").click({timeout:35000});
      await frame.locator('[data-editor-mode="manual"]').waitFor({timeout:5000});
    }
    if (review || discard) {
      const view=workbench.frameLocator("iframe[src*='/research/harness']");
      const project=preferVolume ? await bundle(suite,JSON.parse(index)[0].projectId) : undefined;
      const {form,limit,apply,draft}=await fillLimitReview(view,discard ? .44 : revision,firstRounds,project);
      await snap("review",workbench);
      if (stage==="after" && fault==="limit" && process.env.KYUUBIKI_UPDATE_DOC_SCREENSHOTS==="1") {
        await view.locator("[data-harness-follow]").screenshot({
          path:path.join(ROOT,"docs/assets/screenshots/workbench-resume-limit.png"),
        });
      }
      const pause=view.locator("[data-follow-pause]");
      await pause.click();
      assert.ok(await apply.isDisabled());
      assert.equal(writes.length+calls.length,0);
      await pause.click();
      assert.equal(await limit.inputValue(),draft);
      if (discard) {
        await form.locator("[data-keep-limit]").click();
      } else if (cancel) {
        await limit.press("Escape");
      } else {
        if (stale) await barrier();
        if (closed) await limit.press("Enter");
        else await apply.click();
      }
      await form.waitFor({state:"detached",timeout:5000});
    }
    await hub.locator("#mission-new:visible").waitFor({timeout:90000});
    const status=await hub.locator("#mission-status").textContent();
    const tone=await hub.locator("#mission-room").getAttribute("data-tone");
    const latest=await hub.evaluate(k=>localStorage.getItem(k),key);
    assert.deepEqual([...errors,...carrier.errors],[]);
    assert.equal(dropped,!!lost || !!effect);
    if (lost>1 || stage==="claim-stop" || noInspection || stage==="finish-transport") {
      await hub.setViewportSize({width:980,height:680});
      const notice=hub.locator("#mission-status");
      assert.ok(await notice.isVisible());
      assert.ok(await notice.evaluate(el=>{
        const r=el.getBoundingClientRect();
        return r.left>=0 && r.top>=0 && r.right<=innerWidth && r.bottom<=innerHeight &&
          el.scrollHeight<=el.clientHeight+1 && el.scrollWidth<=el.clientWidth+1 &&
          el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      }),"the receipt must remain readable after a window resize");
      await snap("receipt",hub);
    }
    if (cancel || stale || late) {
      assert.equal(tone,cancel?"stopped":"failed",status);
      assert.equal(calls.length,late?2:0);
      assert.equal(writes.length,0);
      if (late) {
        const view=editor().locator("[data-harness-follow]");
        assert.equal(await view.locator("[data-checked-trials]").getAttribute("data-checked-trials"),"3");
        assert.doesNotMatch(await view.innerText(),/#2 · truss_3d/);
        assert.deepEqual(await displayed(),displayedBefore,"an obsolete plan replaced the visible trial");
      }
      assert.equal(latest,index);
      assert.ok(await hub.locator("#mission-report").isHidden());
      await save(stage,{fixture:"planners + desktop IPC",calls,writes,status});
      if (stale) {
        assert.match(status,/Project changed.*latest version/i);
        await verifyHeldReview({hub,projectId:JSON.parse(index)[0].projectId,calls,writes,notice:status});
        await snap("review-only",hub);
      }
      console.log(stage,{calls:calls.length,writes:writes.length,status});
      return;
    }
    if (take) {
      assert.equal(tone,"stopped",status);
      if (interrupt) assert.equal(await hub.evaluate(()=>window.stoppedAtClaim),true);
      assert.equal(calls.length,2);
      const id=JSON.parse(index)[0].projectId;
      assert.deepEqual(writes,["/api/v1/projects/"+id+"/lese"]);
      const claimed=await bundle(suite,id);
      assert.equal(claimed.lese.scripts.at(-1).name,"Study-resumed.lese");
      assert.equal(claimed.jobs.length,3);
      assert.ok(await hub.locator("#mission-report").isHidden());
      await save(stage,{fixture:"planners + desktop IPC",calls,writes,status,shortcuts:JSON.parse(latest)});
      assert.deepEqual(JSON.parse(latest),[],"confirmed checkpoint claim still offered on the home page");
      assert.match(status,/Archived through trial 3.*do not replay/i);
      if (stage==="claim-stop") assert.match(status,/Resume confirmed; automation stopped\. 3 trials verified/);
      return;
    }
    if (detached || planning) {
      assert.equal(tone,"failed",status);
      assert.equal(calls.length,planning ? 1 : 5);
      assert.equal(writes.filter(w=>w.endsWith("/jobs")).length,planning ? 0 : 3);
      assert.equal(writes.filter(w=>w.endsWith("/lese")).length,planning ? 0 : 5);
      if (planning) {
        assert.deepEqual(writes,[]);
        assert.equal(latest,index);
      }
      assert.ok(await hub.locator("#mission-report").isHidden());
      assert.equal(windows.departures,1,"the old editor must disconnect rather than time out");
      assert.equal(await workbench.locator("#study-state").getAttribute("data-phase"),"disconnected");
      await save(stage,{fixture:"planners + desktop IPC + host detachment",calls,writes,status,
        departures:windows.departures});
      return;
    }
    if (effect) {
      assert.equal(tone,"failed",status);
      assert.equal(calls.length,2,status);
      assert.equal(writes.filter(w=>w.endsWith("/models")).length,1);
      assert.equal(writes.filter(w=>w.endsWith("/jobs")).length,Number(stage==="lost-solve"));
      assert.equal(writes.filter(w=>w.endsWith("/lese")).length,1);
      assert.equal(await hub.locator("#mission-report").isHidden(),true);
      assert.match(status,stage==="lost-solve" ? /Solve not confirmed.*job history.*do not resubmit/ :
        /Model save not confirmed.*pending saves.*do not save again/);
      await save(stage,{fixture:"planners + desktop IPC",calls,writes,status,unconfirmed:effect});
      console.log(stage,{calls:calls.length,writes:writes.length,status});
      return;
    }
    if (lost>1) {
      const extra=lost===2?1:3;
      assert.equal(tone,"failed",status);
      assert.equal(calls.length,lost===2?2:5,status);
      assert.match(status,lost===2 ? /4 trials verified; archive receipts for 3\. Trial #4: receipt unconfirmed/ :
        /6 trials verified; archive receipts for 6\. Final decision: receipt unconfirmed/);
      assert.match(status,/Do not resubmit or replay/i);
      assert.equal(writes.filter(w=>w.endsWith("/jobs")).length,extra);
      assert.equal(writes.filter(w=>w.endsWith("/models")).length,extra);
      assert.equal(writes.filter(w=>w.endsWith("/lese")).length,lost);
      assert.equal(await hub.locator("#mission-report").isHidden(),true);
      await save(stage,{fixture:"planners + desktop IPC",calls,writes,status,droppedRevision:lost+1});
      return;
    }
    if (preCheckpoint) {
      assert.equal(tone,"failed",status);
      assert.equal(calls.length,4,status);
      const first=await unarchivedTrials(suite);
      const projectId=first.project.project_id;
      const models="/api/v1/projects/"+projectId+"/models",jobs="/api/v1/fem/truss-3d/jobs";
      assert.deepEqual(writes,["/api/v1/projects",models,jobs,models,jobs]);
      const prefix="2 verified results; no resume checkpoint. Check Workbench project "+projectId+"; do not resubmit.";
      assert.ok(await hub.locator("#mission-status").isVisible());
      assert.ok(status.startsWith(prefix),status);
      assert.match(status.slice(prefix.length),/Delivery unknown.*\busage\b/);
      assert.ok(await hub.locator("#mission-report").isHidden());
      assert.equal(await hub.locator("#mission-stage li[data-selected]").count(),0);
      const bookmarks=JSON.parse(latest ?? "[]"),pending=windows.journal.pending.size;
      const exports=await hub.evaluate(()=>window.__studySaves?.length ?? 0);
      assert.deepEqual({bookmarks,pending,exports},{bookmarks:[],pending:0,exports:0});
      await snap("hub",hub);
      const review=await verifyManualReview({hub,suite,projectId,archive:first,snap,status,calls,writes});
      assertRetainedTrials(first,await unarchivedTrials(suite));
      assert.deepEqual([...errors,...carrier.errors],[]);
      await save(stage,{fixture:"planners + desktop IPC",calls,writes,status,projectId,bookmarks,pending,exports,review,
        jobs:first.jobs.map(j=>j.job_id),scripts:first.lese.scripts.length});
      return {first,projectId};
    }
    if (syntax || transport) {
      assert.equal(tone,"failed",status);
      const extra=transportAt-2;
      assert.match(status,syntax ? /Archived through trial 5.*Proposal script/ :
        new RegExp("Archived through trial "+(3+extra)+".*do not replay.*Delivery unknown.*usage"));
      assert.equal(calls.length,syntax ? 5 : transportAt);
      assert.equal(writes.filter(w=>w.endsWith("/jobs")).length,extra);
      assert.equal(writes.filter(w=>w.endsWith("/models")).length,extra);
      assert.equal(writes.filter(w=>w.endsWith("/lese")).length,1+extra);
      assert.equal(await hub.locator("#mission-report").isHidden(),true);
      assert.equal(await hub.locator("#mission-stage li[data-selected]").count(),0);
      if (stage==="finish-transport") {
        assert.match(status,/No final trial selected.*Delivery unknown/);
        const follow=editor().locator('[data-editor-mode="failed"] [data-harness-follow]');
        await follow.locator('[data-checked-trials="6"]').waitFor({timeout:5000});
        assert.match(await follow.innerText(),/Planning interrupted. No final trial selected/);
        assert.ok(await follow.locator('[data-harness-viewing="6"]').isVisible());
        await snap("hub",hub);
        await snap("editor",workbench);
      }
      // Six confirmed trials need a new, decision-only approval. An
      // incomplete archive must still retire the original trial shortcut.
      assert.deepEqual(JSON.parse(latest),stage==="finish-transport"?JSON.parse(index):[]);
      if (transport) await verifyRetiredReview({hub,projectId:JSON.parse(index)[0].projectId,status,calls,writes,
        pendingDecision:stage==="finish-transport"});
      else assert.ok(await hub.locator("#mission-project").isHidden());
      assert.deepEqual([...errors,...carrier.errors],[]);
      await save(stage,{fixture:"planners + desktop IPC",calls,writes,status});
      return;
    }
    if (staleWrite) assert.ok(conflict,"saved a conclusion after its input changed during the write");
    if (lost || conflict) {
      assert.equal(tone,"failed",status);
      assert.equal(calls.length,2,status);
      assert.deepEqual(writes,["/api/v1/projects/"+JSON.parse(index)[0].projectId+"/lese"]);
      assert.equal(latest,index);
      await save(stage,{fixture:"planners + desktop IPC",calls,writes,status,conflict});
      console.log(stage,{calls:calls.length,writes:writes.length,status,conflict});
      return;
    }
    assert.equal(tone,block?"failed":resume?"done":"stopped",status);
    const extra=review && closed ? 0 : 3;
    const rounds=duplicate || early || rejectOld ? 6 : extra+2;
    assert.equal(calls.length,unaffordableRepair?2:block?Number(noInspection):resume?rounds:firstRounds,status);
    assert.equal(writes.filter(w=>w.endsWith("/jobs")).length,block?0:extra);
    assert.equal(writes.filter(w=>w.endsWith("/models")).length,block?0:extra);
    assert.equal(writes.filter(w=>w.endsWith("/projects")).length,resume?0:1);
    assert.equal(writes.filter(w=>w.endsWith("/lese")).length,block?0:resume && extra?5:1);
    await save(stage,{fixture:"planners + desktop IPC",calls,writes,status});
    console.log(stage,{calls:calls.length,writes:writes.length,status});
    if (block) {
      if (noInspection) await verifyInterruptedInspection({hub,projectId:JSON.parse(index)[0].projectId,status,calls,writes});
      if (stage.startsWith("bundle-") || stage==="head-contents") {
        assert.match(status,/Workbench: Trial #1 result mismatch.*do not resubmit/i);
        assert.match(await editor().locator("[data-harness-follow]").innerText(),/Review saved results[\s\S]+Trial #1 result mismatch/);
        assert.ok(await hub.locator("#mission-report").isHidden());
        await snap("hub",hub);
        await verifyHeldReview({hub,projectId:JSON.parse(index)[0].projectId,calls,writes});
        await snap("review-only",hub);
        assert.deepEqual([...errors,...carrier.errors],[]);
      }
      assert.equal(writes.length,0);
      if (stage==="resume-budget" || unaffordableRepair) {
        assert.match(status,unaffordableRepair ? /Correction not sent.*4 model calls; 3 remain/ :
          /at least 5 model calls; 4 remain.*No new request.*checkpoint is unchanged/);
        assert.equal(new Set(reads.filter(p=>p.includes("/jobs/"))).size,3);
        assert.equal(new Set(reads.filter(p=>p.includes("/model-versions/"))).size,3);
        assert.ok(await hub.locator("#mission-report").isHidden());
        await snap("hub",hub);
        await verifyRejectedReview({hub,projectId:JSON.parse(index)[0].projectId,snap,status,calls,writes});
        await verifyHeldReview({hub,projectId:JSON.parse(index)[0].projectId,calls,writes,
          remaining:unaffordableRepair?3:4});
        assert.deepEqual([...errors,...carrier.errors],[]);
      }
      assert.equal(latest,portable?null:index);
      return;
    }
    await editor().locator('[data-editor-mode="done"]').waitFor({timeout:5000});
    await snap("hub",hub);
    await snap("editor",workbench);
    if (!resume) {
      assert.match(status,/3 trials saved/);
      if (fault==="resume-budget") {
        assert.match(status,/at least 5 model calls; 4 remain/);
        assert.doesNotMatch(status,/approve the next model/i);
        await verifyHeldReview({hub,projectId:JSON.parse(latest)[0].projectId,calls,writes,remaining:4});
        await snap("review-only",hub);
      }
      assert.ok(await hub.locator("#mission-report").isHidden());
      assert.equal(JSON.parse(latest).length,1);
      assert.deepEqual(Object.keys(JSON.parse(latest)[0]).sort(),["digest","projectId"]);
      if (portable) {
        await hub.locator("#mission-new").click();
        await hub.locator("#home-study-settings").click();
        reference=await hub.locator("#home-study-reference").inputValue();
        const {projectId,digest}=JSON.parse(latest)[0];
        assert.equal(reference,projectId+"#"+digest);
        await snap("reference",hub);
      }
      return latest;
    }
    if (portable) assert.equal(latest,null);
    else assert.deepEqual(JSON.parse(latest),[]);
    assert.equal(await hub.locator("[data-restored]").count(),3);
    await hub.locator("#mission-format").selectOption("page");
    await hub.locator("#mission-report").click();
    await hub.waitForFunction(()=>window.__studySaves?.length===1,null,{timeout:5000});
    const report=JSON.parse(await hub.evaluate(()=>window.__studySaves[0].content));
    assert.equal(report.trials.length,3+extra);
    assert.equal(report.modelCalls.length,firstRounds+rounds);
    assert.ok(report.readout.notes[0].startsWith("first-planner × "+firstRounds+" → second-planner × "+rounds+" · "));
    assert.equal(report.selection,closed?3:review?4:6);
    if (discard) {
      assert.equal(await editor().locator("[data-harness-change]").count(),0);
      assert.ok(!report.readout.notes.some(note=>note.includes("0.44 mm")));
    }
    if (review) {
      assert.ok((await editor().locator("[data-harness-change]").textContent()).includes("0.45 → ≤ "+revision+" mm"));
      assert.match(await editor().locator("[data-harness-follow]").innerText(),new RegExp("#"+report.selection+" · truss_3d"));
    }
    assert.equal(report.jobGroup,JSON.parse(index)[0].projectId);
    const selected=report.trials[report.selection-1];
    assert.deepEqual(await displayed(),[report.jobGroup,selected.modelId,selected.versionId]);
    await save("report",report);
    return report;
  } catch(error) {
    console.error(stage,{calls,writes,errors,carrier:carrier?.errors,
      status:await hub.locator("#mission-status").textContent({timeout:1200}).catch(()=>null),
      visible:await editor()?.locator("[data-harness-follow]").textContent({timeout:1200}).catch(()=>null)});
    await snap("failure",hub).catch(()=>{});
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
    await withStudyRestart(async suite=>{
      const initial=await visit(browser,desktop,suite,"before");
      if (preCheckpoint) return initial;
      const index=initial;
      const {projectId}=JSON.parse(index)[0];
      const first=await bundle(suite,projectId);
      assert.equal(first.jobs.length,3);
      assert.equal(first.lese.scripts.length,6);
      return {index,first,projectId,proof:auditCheckpoint(first)};
    },async(suite,{index,first,projectId,proof})=>{
      if (preCheckpoint) {
        const retained=await unarchivedTrials(suite);
        assertRetainedTrials(first,retained);
        const starts=(await suite.observeAgents()).map(a=>a.starts);
        assert.deepEqual(starts,[0,0]);
        await save("retained",{projectId,jobs:retained.jobs.map(j=>j.job_id),scripts:retained.lese.scripts.length,starts});
        return;
      }
      const prior=await bundle(suite,projectId);
      assertRetainedTrials(first,prior);
      assert.deepEqual(auditCheckpoint(prior),proof);
      if (["claimed-take","claim-stop","claim-stopped"].includes(fault)) {
        await visit(browser,desktop,suite,fault,index);
        await visit(browser,desktop,suite,"already-claimed",index);
        const after=await bundle(suite,projectId);
        assert.deepEqual(after.jobs,prior.jobs);
        assert.deepEqual(after.models,prior.models);
        assert.deepEqual((await suite.observeAgents()).map(a=>a.starts),[0,0]);
        return;
      }
      if (["resume-budget","repair-budget","installer-unconfirmed"].includes(fault)) {
        assert.equal(proof.usage.length,firstRounds);
        await visit(browser,desktop,suite,fault,index);
        const after=await bundle(suite,projectId);
        // The two exports have separate timestamps, not separate project versions.
        assert.ok(Date.parse(after.exported_at)>=Date.parse(prior.exported_at));
        assert.deepEqual(after,{...prior,exported_at:after.exported_at});
        const starts=(await suite.observeAgents()).map(a=>a.starts);
        assert.deepEqual(starts,[0,0]);
        await save("retained",{projectId,starts,jobs:after.jobs.map(j=>j.job_id),scripts:proof.scripts});
        return;
      }
      if (portable) {
        const preview=await inspectFromReader(suite,reference);
        assert.equal(preview.project,projectId);
        assert.deepEqual(preview.jobs,proof.audit.map(row=>row.job));
        await save("reader",preview);
      }
      if (fault==="limit-conflict" || fault==="limit-write") {
        let changed;
        await visit(browser,desktop,suite,fault,index,async()=>{changed=await supersede(suite,first);});
        const after=await bundle(suite,projectId);
        assert.ok(after.models.some(m=>m.latest_version_id===changed));
        assert.deepEqual(after.lese,prior.lese);
        assert.deepEqual(after.jobs,prior.jobs);
        return;
      }
      if (fault==="limit") {
        await visit(browser,desktop,suite,"cancel-review",index);
        const after=await bundle(suite,projectId);
        assert.deepEqual(after.lese,prior.lese);
        assert.deepEqual(after.jobs,prior.jobs);
        assert.deepEqual(after.models,prior.models);
      }
      if (fault==="detached-planning") {
        await visit(browser,desktop,suite,fault,index);
        const stopped=await bundle(suite,projectId);
        assert.deepEqual(stopped.jobs,prior.jobs);
        assert.deepEqual(stopped.lese,prior.lese);
        assert.deepEqual(stopped.models,prior.models);
        // No claim or solve. Only a fresh, independently approved visit may resume below.
      }
      if (lostEffects.has(fault)) {
        await visit(browser,desktop,suite,fault,index);
        const solved=fault==="lost-solve";
        const stopped=await bundle(suite,projectId);
        assert.equal(stopped.lese.scripts.length,7);
        assert.equal(stopped.lese.scripts.at(-1).name,"Study-resumed.lese");
        assert.equal(stopped.models.length,4);
        assert.equal(stopped.model_versions.length,4);
        assert.equal(stopped.jobs.length,solved?4:3);
        assertRetainedTrials(first,stopped);
        const newVersion=stopped.model_versions.find(v=>!prior.models.some(m=>m.model_id===v.model_id));
        assert.ok(newVersion);
        // Reopening with the old bookmark must not regenerate even a missing job.
        await visit(browser,desktop,suite,"already-claimed",index);
        const after=await bundle(suite,projectId);
        assert.deepEqual(after.models,stopped.models);
        assert.deepEqual(after.lese,stopped.lese);
        assert.equal(after.jobs.length,stopped.jobs.length);
        assert.equal(after.results.length,after.jobs.length);
        const jobs=after.jobs.filter(j=>j.model_version_id===newVersion.version_id);
        assert.equal(jobs.length,Number(solved));
        if (solved) assert.equal(jobs[0].status,"completed");
        await save("reconciled",{projectId,jobs:after.jobs.map(j=>j.job_id),version:newVersion.version_id});
        console.log(fault+" · retained 3 + "+jobs.length+" jobs without retry or export");
        return;
      }
      if (["syntax","transport","finish-transport","detached"].includes(fault) || lostWrites.get(fault)>1) {
        await visit(browser,desktop,suite,fault,index);
        const stopped=await bundle(suite,projectId);
        const at=fault==="lost-final" || fault==="detached"?undefined:fault==="lost-record"?4:fault==="finish-transport"?6:5;
        assertRetainedTrials(first,stopped);
        const retained=auditCheckpoint(stopped,proof,at);
        if (at===6) {
          assert.throws(()=>auditCheckpoint(stopped,proof),assert.AssertionError);
          assert.throws(()=>auditReport(stopped,retained,{}),/no confirmed selection/);
          assert.deepEqual(await observeComparison(projectId,stopped.lese,[]),{projectId,status:"incomplete"});
        }
        await save("retained",retained);
        await visit(browser,desktop,suite,"already-claimed",index);
        const attempted=await bundle(suite,projectId);
        assertRetainedTrials(stopped,attempted);
        assert.equal((await suite.observeAgents()).reduce((n,a)=>n+a.starts,0),stopped.jobs.length-3);
        assert.deepEqual(attempted.jobs,stopped.jobs);
        assert.deepEqual(attempted.lese,stopped.lese);
        console.log(fault+" · "+retained.audit.length+" verified trials on disk · no replay or premature export");
        return;
      }
      if (fault==="superseded" || fault==="lost-claim") {
        if (fault==="superseded") {
          const newId=await supersede(suite,first);
          await visit(browser,desktop,suite,fault,index);
          const after=await bundle(suite,projectId);
          assert.ok(after.models.some(m=>m.latest_version_id===newId));
          assert.deepEqual(after.lese,prior.lese);
          assert.deepEqual(after.jobs,prior.jobs);
        } else {
          await visit(browser,desktop,suite,fault,index);
          const claimed=await bundle(suite,projectId);
          assert.deepEqual(claimed.jobs,prior.jobs);
          assert.equal(claimed.lese.scripts.length,7);
          assert.equal(claimed.lese.scripts.at(-1).name,"Study-resumed.lese");
          await visit(browser,desktop,suite,"already-claimed",index);
          const after=await bundle(suite,projectId);
          assert.deepEqual(after.lese,claimed.lese);
          assert.deepEqual(after.jobs,prior.jobs);
        }
        console.log(fault+": original three jobs retained, no duplicate solve");
        return;
      }
      if (preferVolume) {
        const text=projectId+"#"+JSON.parse(index)[0].digest;
        await save("reader",await inspectFromReader(suite,text,false,save));
        for (const variant of ["bundle-version","bundle-result","head-contents"]) await visit(browser,desktop,suite,variant,index);
        const unchanged=await bundle(suite,projectId);
        assert.deepEqual(unchanged.jobs,first.jobs);
        assert.deepEqual(unchanged.lese,first.lese);
        assert.deepEqual(unchanged.results,first.results);
        assertRetainedTrials(first,unchanged);
        assert.deepEqual((await suite.observeAgents()).map(a=>a.starts),[0,0]);
      }
      const wrong=JSON.parse(index);
      wrong[0].digest=wrong[0].digest.replace(/^./,s=>s==="0"?"1":"0");
      await visit(browser,desktop,suite,"wrong-digest",JSON.stringify(wrong));
      const reopen=(stage,barrier)=>visit(browser,desktop,suite,stage,index,barrier);
      const report=fault==="race"?await raceClaims(reopen):
        fault==="limit-late"?await lateSelection(suite,reopen):await reopen("after");
      const done=await bundle(suite,projectId);
      assertRetainedTrials(first,done);
      const result=auditCheckpoint(done,proof,undefined,revision);
      if (fault==="exact-budget") assert.throws(()=>auditCheckpoint(done,proof,6),assert.AssertionError);
      for (let i=0;i<result.audit.length;i++) {
        const source=done.lese.scripts.find(p=>p.name==="Study-trial-"+(i+1)+".lese").source;
        assert.equal(source,answer(i));
      }
      const usage=auditReport(done,result,report,"second-planner");
      if (portable || revision) {
        const digest=JSON.parse(index)[0].digest;
        await save("reader-reused",await inspectFromReader(suite,reference ?? projectId+"#"+digest,true));
      }
      await visit(browser,desktop,suite,"reused",index);
      assert.deepEqual((await bundle(suite,projectId)).jobs,done.jobs);
      const observed=offlineReadback(done,report);
      const comparisons=[await observeComparison(projectId,done.lese,observed.jobs)];
      assert.equal(verifyComparison(report,comparisons),"confirmed-project");
      await save("audit",{...result,usage,...observed,comparisons,source:portable?"Hub reference, fresh profile":"local bookmark"});
      console.log(result.audit.length+" verified unique jobs · independent optical equilibrium",result.passing,"best",result.best);
    },{requiredSolver:["solve_truss_3d"]});
  } finally { await browser.close(); }
} finally { await desktop.cleanup(); }
