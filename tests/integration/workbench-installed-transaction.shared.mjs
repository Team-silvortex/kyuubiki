import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { readbackFreshBar } from "./workbench-takeover-readback.shared.mjs";
import path from "node:path";

export async function checkpointReservations(home) {
  let entries=[];
  try {
    const file=path.join(home,"Library/Application Support/kyuubiki/desktop-checkpoint-recovery.json");
    entries=JSON.parse(await readFile(file,"utf8")).pending;
  } catch(error) { if(error.code!=="ENOENT") throw error; }
  assert.ok(Array.isArray(entries) && entries.length <= 64);
  for (const item of entries) assert.deepEqual(Object.keys(item).sort(),
    ["createdAt","key","operation","parentId","requestId","scope"]);
  return entries;
}

export async function checkpointJournal(home) {
  return (await checkpointReservations(home)).map(({operation,parentId,requestId})=>({operation,parentId,requestId}));
}

// Do not infer "failed" from a missing receipt. Only the independent test
// observer knows that the service died before commit, not the editor.
export async function runInstalledTransaction({home, suite, trial, terminal, save}) {
  const {cut,transit:{trace},api}=suite;
  const exec=promisify(execFile);
  const binary=path.join(home,"observe-receipt");
  await exec("/usr/bin/swiftc",["-module-cache-path",path.join(home,"witness-cache"),
    path.join(ROOT,"tests/integration/fixtures/macos-lese-inspection/ObserveReceipt.swift"),"-o",binary],{timeout:90000});
  const abort=new AbortController();
  const stop=()=>abort.abort();
  const cancel=line=>{if(line.trim()==="stop") stop();};
  const evidence={passed:false,service:cut.proof,restarts:[],observations:[],trace};
  const journal=()=>checkpointJournal(home);
  terminal.once("close",stop);
  terminal.on("line",cancel);
  try {
    console.log("Waiting for native save inside the SQLite transaction; type stop to abort.");
    try {
      await cut.entered(abort.signal);
    } catch (error) {
      if (!abort.signal.aborted || error?.name !== "AbortError") throw error;
      evidence.stoppedBeforeCut=true;
      console.log("Stopped before the transaction cut. No recovery credit.");
      return false;
    }
    const before=evidence.before=await journal();
    assert.equal(before.length,1);
    const [intent]=before;
    assert.equal(intent.operation,"model");
    const {parentId,requestId}=intent;
    const modelPath="/api/v1/projects/"+parentId+"/models";
    const checkPath="/api/v1/checkpoints/model/"+parentId+"/"+requestId;
    const interrupted=trace.find(r=>r.method==="POST"&&r.path===modelPath);
    assert.equal(interrupted?.requestIdSha256, createHash("sha256").update(requestId).digest("hex"));
    const first=await trial.restartWorkbench(cut.stop);
    evidence.restarts.push(first);
    assert.ok(first.killed >= cut.proof.inserted && first.killed <= cut.proof.stopped);
    assert.ok(first.reopened >= cut.proof.stopped);
    assert.deepEqual(await journal(),before);
    console.log("Service down, Workbench",first.pid,". Open Unconfirmed saves and type check. Then use its inline Refresh while offline.");
    let restored=false;
    console.log("Type check again, then restore after 60 seconds offline. No automatic request replay.");
    const get=async route=>{
      const r=await fetch(api+route,{redirect:"error",signal:AbortSignal.timeout(5000)});
      assert.equal(r.status,200);
      return r.json();
    };
    async function verifyFollowup() {
      const writes=()=>trace.filter(e=>e.method!=="GET" && e.path!=="/api/v1/security-events");
      assert.equal(writes().length,3);
      const [,,fresh]=writes();
      assert.equal(fresh.path,modelPath);
      assert.equal(fresh.method,"POST");
      assert.equal(fresh.status,201);
      assert.ok(fresh.at>=evidence.confirmedBoundaryAt && fresh.requestIdSha256 && fresh.requestSha256);
      assert.notEqual(fresh.requestSha256,interrupted.requestSha256);
      assert.ok(fresh.payloadSha256 && interrupted.payloadSha256);
      assert.notEqual(fresh.payloadSha256,interrupted.payloadSha256);
      assert.notEqual(fresh.requestIdSha256,interrupted.requestIdSha256);
      assert.deepEqual(await journal(),before);
      assert.deepEqual(await get(checkPath),{checkpoint:{status:"unknown"}});
      const bundle=await get("/api/v1/projects/"+parentId+"/bundle");
      assert.equal(bundle.models.length,1);
      assert.equal(bundle.model_versions.length,1);
      assert.deepEqual((await get("/api/v1/jobs")).jobs,[]);
      const reopened=await readbackFreshBar(suite.frontend,bundle);
      assert.equal(reopened.latest,bundle.model_versions[0].version_id);
      assert.equal(reopened.versionCount,1);
      assert.equal(writes().length,3);
      assert.deepEqual(await journal(),before);
      evidence.followup={reopened,counts:cut.outside([1,1,1,1]),pending:1,original:"unknown"};
      evidence.passed=true;
    }
    for await (const line of terminal) {
      const op=line.trim();
      if(op==="stop") return false;
      if(evidence.confirmedBoundaryAt) {
        if(op==="check") {
          const count=trace.filter(e=>e.method==="POST" && e.path===modelPath && e.at>=evidence.confirmedBoundaryAt).length;
          console.log("Distinct saves:",count);
        }
        if(op!=="verify") continue;
        await verifyFollowup();
        return true;
      }
      if(!["check","restore","restart","done"].includes(op)) continue;
      const windows=await trial.windows();
      const current=evidence.restarts.at(-1);
      assert.deepEqual(windows.Workbench,[current.pid]);
      const entries=await journal();
      assert.deepEqual(entries,before);
      const checks=trace.filter(r=>r.method==="GET" && r.path===checkPath && r.at>=current.reopened);
      const display=JSON.parse((await exec(binary,[String(current.pid),home],{timeout:8000})).stdout);
      const safe=display.one && display.open===false && display.clear===false;
      const outage=!restored && safe && display.offline===true && display.refresh===true && !display.check && checks.length===0;
      const replies=checks.filter(r=>r.at>=cut.proof.restored && r.status===200 && r.checkpoint==="unknown").length;
      evidence.observations.push({op,at:Date.now(),windows,display,outage,replies,pending:entries.length,counts:cut.outside()});
      console.log(evidence.observations.at(-1));
      if(op==="check") continue;
      if(op==="restore") {
        // Validate both the user-visible refusal and the actual service
        // loss. The inline health refresh cannot look up or resend a save.
        assert.ok(outage && evidence.observations.filter(o=>o.outage).length>=2,
          "verify the guarded offline state before restoring");
        const seen=evidence.observations.find(o=>o.outage);
        assert.ok(trace.some(r=>r.at>seen.at && r.path==="/api/health" && r.method==="GET" &&
          r.transport==="ECONNREFUSED"),"check real health while offline, after the first observation");
        assert.ok(Date.now()-cut.proof.stopped>=60_000);
        await assert.rejects(fetch(api+checkPath,{redirect:"error",signal:AbortSignal.timeout(3000)}),
          e=>e.cause?.code==="ECONNREFUSED");
        evidence.independentOutage="ECONNREFUSED";
        await cut.restore();
        restored=true;
        console.log("API restored; use inline Refresh, then explicitly Check receipt and type restart.");
        continue;
      }
      assert.ok(safe && display.check && display.unknown && !display.guarded && !display.offline,"unexpected receipt status or enabled actions");
      assert.ok(restored && replies>0,"first use Check receipt in this Workbench while API is up");
      if(op==="restart") {
        assert.equal(evidence.restarts.length,1);
        assert.ok(trace.some(r=>r.at>=cut.proof.restored && r.method==="GET" && r.path==="/api/health" &&
          r.status===200 && r.at<checks[0].at),"check health before checking the receipt");
        assert.equal(checks.length,1);
        const second=await trial.restartWorkbench(async ()=>{});
        evidence.restarts.push(second);
        assert.equal(second.old,first.pid);
        assert.equal(second.sha256,first.sha256);
        assert.deepEqual(await journal(),before);
        console.log("Second restart, Workbench",second.pid,". Check the same receipt, then type done.");
        continue;
      }
      assert.equal(evidence.restarts.length,2);
      assert.deepEqual(await get(checkPath),{checkpoint:{status:"unknown"}});
      const bundle=await get("/api/v1/projects/"+parentId+"/bundle");
      assert.deepEqual(bundle.models,[]);
      assert.deepEqual(bundle.model_versions,[]);
      assert.deepEqual((await get("/api/v1/jobs")).jobs,[]);
      const writes=trace.filter(e=>e.method!=="GET" && e.path!=="/api/v1/security-events");
      assert.deepEqual(writes.map(e=>[e.method,e.path]),[["POST","/api/v1/projects"],["POST",modelPath]]);
      assert.equal(writes[0].status,201);
      assert.ok(!interrupted.status);
      assert.deepEqual(await journal(),before);
      evidence.readback={checkpoint:"unknown",models:0,versions:0,jobs:0,replays:0};
      assert.equal(checks.length,1);
      assert.equal(trace.filter(r=>r.path.includes("/checkpoints/")).length,2);
      evidence.confirmedBoundaryAt=Date.now();
      await save("boundary",evidence);
      console.log("No replay. Explicitly save a DISTINCT fresh draft from the relaunched editor; then type verify.");
    }
    return false;
  } finally {
    terminal.removeListener("line",cancel);
    terminal.removeListener("close",stop);
    await save("transaction",evidence);
  }
}
