// Interactive fault trial. Only the installed Workbench is allowed to
// prepare, submit, cancel or acknowledge. This harness only reads receipts.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import os from "node:os";
import path from "node:path";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { withStudyServices } from "./hub-research-live.shared.mjs";
import { isolatedEditor } from "./hub-isolated-origin.shared.mjs";
import { openTrial } from "./hub-lese-macos.shared.mjs";
import { installForEditor, inspectTrialExecution, observeExecution, pending } from "./workbench-managed-operator.shared.mjs";

const steps = ["ready","restart","cancelled","restore","second","both","released","followup","stale","done"];
const submit = "submit_durable_agent_task", cancel = "cancel_durable_agent_execution";
const lookup = "fetch_durable_agent_execution";

async function run(suite,home,terminal,proof) {
  const {api,ports,installed,builds,observeAgents,directTrial:relay} = suite;
  const {trace}=relay;
  proof.trace=trace;
  const events=method=>trace.filter(x=>x.method===method);
  assert.equal(installed.digest,builds[0].executable_sha256);
  const local=await installForEditor(home,installed.source);
  assert.notEqual(local.packages,installed.packages);
  assert.deepEqual(installed.receipt,local.receipt);
  proof.plugin=local.receipt;
  const project=await fetch(api+"/api/v1/projects",{method:"POST",
    headers:{"Content-Type":"application/json"},redirect:"error",signal:AbortSignal.timeout(6000),
    body:JSON.stringify({name:"Direct ownership trial"})});
  assert.equal(project.status,201);
  proof.project=(await project.json()).project.project_id;
  proof.baseline=await observeAgents();
  assert.deepEqual(proof.baseline.map(a=>a.starts),[0,0]);
  assert.deepEqual(await pending(home),[]);
  const trial=await openTrial(home,suite,{install:true});
  try {
    assert.equal(trial.installation.version,installed.version);
    proof.desktop=trial.installation;
    proof.candidates=trial.builds;
    console.log("Workbench",(await trial.windows()).Workbench[0],"project",proof.project,"Agent","127.0.0.1:"+ports[0]);
    console.log('Prepare {"values":[2,4,8],"hold_for_cancel":true} in Project operators. Type ready before approving.');
    let step=0;
    for await (const line of terminal) {
      const op=line.trim();
      if(op==="stop") return;
      if(op!=="check" && op!==steps[step]) {
        console.log("Expected:",steps[step]);
        continue;
      }
      relay.check();
      const agents=await observeAgents(), handles=await pending(home);
      assert.deepEqual(agents.map(a=>a.instance),proof.baseline.map(a=>a.instance));
      const point={op,at:Date.now(),pid:(await trial.windows()).Workbench,events:trace.length,
        pending:handles.map(h=>h.execution_id),starts:agents.map(a=>a.starts),probes:relay.probes};
      proof.points.push(point);
      console.log(point);
      if (op==="check") continue;
      const n=step++;
      const submissions=n===0?0:n<7?1:2;
      assert.deepEqual(point.starts,[submissions,0]);
      assert.equal(events(submit).length,submissions);
      assert.equal(events(cancel).length,n<2?0:1);
      if(n>=2) assert.ok(point.pid.includes(proof.restart.pid));
      if(n>4) assert.deepEqual(new Set(point.pid),new Set([proof.restart.pid,proof.second]));
      if(["ready","released","done"].includes(op)) assert.deepEqual(handles,[]);
      else assert.equal(handles.length,1);
      const [handle]=handles;
      if (op==="ready") {
        console.log("Submit once. Type restart when the admission reply has been lost.");
        continue;
      }
      if (op==="restart") {
        const [event]=events(submit);
        assert.ok(event.dropped && event.ok);
        assert.equal(event.execution,handle.execution_id);
        assert.equal(event.expectedStore,handle.store_id);
        const running=await inspectTrialExecution(suite,handle);
        assert.equal(running.status,"running");
        assert.equal(running.process_instance_id,agents[0].instance);
        proof.handle=handle;
        proof.digest=running.request_digest;
        proof.restart=await trial.restartWorkbench(async()=>{
          assert.deepEqual(await pending(home),[handle]);
        });
        console.log("Reopened",proof.restart.pid,"System recovery: inspect original task, request cancellation once, then type cancelled.");
        continue;
      }
      if (n<6) assert.deepEqual(handle,proof.handle);
      if (op==="cancelled") {
        const [event]=events(cancel);
        assert.ok(event.dropped && event.ok);
        assert.equal(event.execution,handle.execution_id);
        assert.equal(event.expectedStore,handle.store_id);
        assert.equal(event.status,"requested");
        const checked = trace.at(-2);
        assert.equal(checked.method, lookup);
        assert.ok(checked.at >= proof.restart.reopened && checked.at <= event.at);
        assert.equal(checked.execution, handle.execution_id);
        assert.equal(checked.returnedStore, handle.store_id);
        assert.equal(checked.status, "running");
        assert.ok(checked.ok && !checked.dropped);
        const failed=await inspectTrialExecution(suite,handle);
        assert.equal(failed.request_digest,proof.digest);
        assert.equal(failed.process_instance_id,agents[0].instance);
        assert.equal(failed.status,"failed");
        assert.equal(failed.response.error.code,"cancelled");
        proof.cancelled={status:failed.status,code:failed.response.error.code,id:failed.execution_id,
          digest:failed.request_digest,process:failed.process_instance_id,store:failed.store_id};
        relay.foreign(true);
        console.log("Alternate ledger at same endpoint. Inspect original handle in Project operators. Do NOT rerun. Type restore.");
        continue;
      }
      if (op==="restore") {
        const rejected=events(lookup).filter(e=>e.which===1);
        assert.equal(rejected.length,1);
        assert.equal(rejected[0].execution,handle.execution_id);
        assert.equal(rejected[0].expectedStore,handle.store_id);
        assert.equal(rejected[0].ok,false);
        assert.equal(rejected[0].storeMismatch,true);
        relay.foreign(false);
        console.log("Original ledger restored. Inspect once in Project operators, leave unacknowledged. Type second.");
        continue;
      }
      if (op==="second" || op==="both") {
        const event=trace.at(-1);
        assert.equal(event.method,lookup);
        assert.equal(event.status,"failed");
        assert.equal(event.returnedStore,handle.store_id);
        assert.equal(event.execution,handle.execution_id);
        if (op==="second") {
          proof.second=await trial.secondWorkbench();
          console.log("Second Workbench",proof.second,"inspect the same pending task there, then type both.");
        } else {
          assert.ok(point.events>proof.points.find(p=>p.op==="second").events);
          console.log("Acknowledge in the second window only. Type released.");
        }
        continue;
      }
      if (op==="released") {
        console.log('In the second window submit a NEW authorized {"values":[2,4,8]} once. Inspect it, then type followup.');
        continue;
      }
      if (op==="followup") {
        assert.notEqual(handle.execution_id,proof.handle.execution_id);
        for(const field of ["scope","endpoint","study_kind","store_id"]) {
          assert.equal(handle[field],proof.handle[field]);
        }
        assert.ok(!events(submit)[1].dropped && events(submit)[1].ok);
        proof.followup=handle;
        proof.result=await observeExecution(suite,handle);
        console.log("Use the stale acknowledgement in the first window, then type stale.");
        continue;
      }
      if (op==="stale") {
        assert.deepEqual(handle,proof.followup);
        assert.deepEqual(await observeExecution(suite,handle),proof.result);
        console.log("Acknowledge the healthy task in the second window. Type done.");
        continue;
      }
      assert.equal(op,"done");
      assert.deepEqual(await observeExecution(suite,proof.followup),proof.result);
      const old=await inspectTrialExecution(suite,proof.handle);
      assert.equal(old.status,"failed");
      assert.equal(old.response.error.code,"cancelled");
      assert.equal(old.request_digest,proof.digest);
      assert.equal(events(submit).length,2);
      assert.equal(events(cancel).length,1);
      relay.check();
      proof.passed=true;
      return;
    }
  } finally {await trial.close();}
}

assert.equal(process.platform,"darwin");
assert.deepEqual(process.argv.slice(2),["--installed"]);
assert.equal(process.stdin.isTTY,true);
const terminal=createInterface({input:process.stdin,terminal:false});
const out=path.join(ROOT,"outputs");
await mkdir(out,{recursive:true});
const evidence=await mkdtemp(path.join(out,"direct-owner-"));
const home=await mkdtemp(path.join(os.tmpdir(),"kyuubiki-study-native-"));
const proof={trial:path.basename(evidence),points:[],passed:false};
console.log("Evidence:",path.relative(ROOT,evidence));
try {
  await withStudyServices(suite=>run(suite,home,terminal,proof),{
    managedOperator:"owner-interruption", requiredSolver:"run_operator_task_ir",
    prepareAssets: (assets,frontend)=>isolatedEditor(home,assets,frontend,proof),
  });
} finally {
  terminal.close();
  await writeFile(path.join(evidence,"receipt.json"),JSON.stringify(proof,null,2)+"\n",{flag:"wx",mode:0o600});
  await rm(home,{recursive:true,force:true});
}
if(!proof.passed) process.exitCode=1;
