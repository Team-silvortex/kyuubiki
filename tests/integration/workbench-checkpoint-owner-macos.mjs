// Opt-in installed trial. Only real Workbench input may save, open and clear.
// The test owns a disposable project and independently reads the server ledger.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import os from "node:os";
import path from "node:path";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { withStudyServices } from "./hub-research-live.shared.mjs";
import { isolatedEditor } from "./hub-isolated-origin.shared.mjs";
import { openTrial } from "./hub-lese-macos.shared.mjs";
import { checkpointReservations } from "./workbench-installed-transaction.shared.mjs";
import { readbackFreshBar } from "./workbench-takeover-readback.shared.mjs";

const digest = value => createHash("sha256").update(value).digest("hex");
const reference = r => digest(JSON.stringify([
  "checkpoint-recovery/v1", r.scope, r.operation, r.parentId, r.key, r.requestId, r.createdAt,
]));
const route = r => "/api/v1/checkpoints/model/"+r.parentId+"/"+r.requestId;
const inFlight = process.argv.includes("--inflight");
const steps = ["cut", "second", "both", "released", "replacement", "stale", "checked", "opened", "rechecked", "done"];

async function run(suite,home,terminal,proof) {
  const { api, transit, observeAgents } = suite;
  const trace = proof.trace = transit.trace;
  proof.opens = transit.opens;
  const writes = () => trace.filter(x => x.method !== "GET" && x.path !== "/api/v1/security-events");
  const reads = () => trace.filter(x => x.method === "GET");
  const opts = () => ({redirect:"error",signal:AbortSignal.timeout(6000)});
  async function get(url) {
    const res = await fetch(api+url,opts());
    assert.equal(res.status,200);
    return res.json();
  }
  const project = await fetch(api+"/api/v1/projects",{
    ...opts(),method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({name:"Checkpoint owner trial"}),
  });
  assert.equal(project.status,201);
  const id = proof.project = (await project.json()).project.project_id;
  const models = "/api/v1/projects/"+id+"/models";
  const journal = () => checkpointReservations(home);
  const baseline = proof.baseline = await observeAgents();
  assert.deepEqual(baseline.map(a=>a.starts),[0,0]);
  assert.deepEqual(await journal(),[]);
  const trial = await openTrial(home,suite,{install:true, checkpointOwner:true});
  const ids = [];
  async function audit(count) {
    const bundle = await get("/api/v1/projects/"+id+"/bundle");
    assert.equal(bundle.models.length,count);
    assert.equal(bundle.model_versions.length,count);
    assert.deepEqual((await get("/api/v1/jobs")).jobs,[]);
    assert.equal(new Set(ids.map(x=>x.requestId)).size,count);
    const committed = [];
    for (const [index,r] of ids.entries()) {
      const event = writes()[index];
      assert.equal(r.parentId,id);
      assert.equal(r.operation,"model");
      assert.equal(event.requestIdSha256,digest(r.requestId));
      assert.match(event.payloadSha256,/^[0-9a-f]{64}$/);
      assert.equal(event.payloadSha256,writes()[0].payloadSha256);
      assert.ok(event.committed && event.receiptSha256);
      const {checkpoint} = await get(route(r));
      assert.equal(checkpoint.status,"committed");
      assert.equal(checkpoint.project_id,id);
      const v = bundle.model_versions.find(v=>v.version_id===checkpoint.version_id);
      const m = bundle.models.find(m=>m.model_id===checkpoint.model_id);
      assert.ok(v && m);
      assert.equal(m.latest_version_id,v.version_id);
      assert.equal(v.model_id,m.model_id);
      assert.equal(v.project_id,id);
      assert.deepEqual(v.payload,bundle.model_versions[0].payload);
      committed.push({ref:reference(r),model:m.model_id,version:v.version_id,
        payload:digest(JSON.stringify(v.payload))});
    }
    assert.equal(new Set(committed.map(x=>x.model)).size,count);
    assert.equal(new Set(committed.map(x=>x.version)).size,count);
    assert.equal(new Set(committed.map(x=>x.ref)).size,count);
    return committed;
  }
  try {
    proof.desktop = trial.installation;
    proof.candidates = trial.builds;
    console.log("Workbench",(await trial.windows()).Workbench[0],"project",id);
    console.log("Save As the default model once. Type cut only after the real commit signal.");
    let step = 0;
    for await (const line of terminal) {
      const [op,prefix,...rest] = line.trim().split(/\s+/);
      if (op==="stop") return;
      if (inFlight && op==="stale") {
        assert.match(prefix ?? "",/^[a-f0-9]{8}$/);
        assert.equal(rest.length,0);
        proof.unchecked = prefix;
      } else assert.equal(prefix,undefined);
      if (op!=="check" && op!==steps[step]) {
        console.log("Expected:",steps[step]);
        continue;
      }
      const agents = await observeAgents(), entries = await journal();
      assert.deepEqual(agents.map(a=>a.instance),baseline.map(a=>a.instance));
      assert.deepEqual(agents.map(a=>a.starts),[0,0]);
      const point = {op,at:Date.now(),pid:(await trial.windows()).Workbench,
        refs:entries.map(r=>reference(r).slice(0,8)),reads:reads().length,writes:writes().length};
      proof.points.push(point);
      console.log(point);
      if (op==="check") continue;
      const n = step++;
      const count = n<4?1:2;
      assert.deepEqual(writes().map(x=>[x.method,x.path,x.status]),
        Array.from({length:count},()=>["POST",models,201]));
      if (n>0) assert.ok(point.pid.includes(proof.restart.pid));
      if (n>=2) assert.deepEqual(new Set(point.pid),new Set([proof.restart.pid,proof.second]));
      if (op==="cut" || op==="replacement") {
        assert.equal(entries.length,1);
        ids.push(entries[0]);
      }
      assert.deepEqual(entries,["released","done"].includes(op)?[]:[ids.at(-1)]);
      if (inFlight && op==="stale") {
        assert.equal(prefix,reference(ids[1]).slice(0,8));
        assert.notEqual(prefix,reference(ids[0]).slice(0,8));
      }
      const extra = Number(inFlight && n >= 3);
      const expected = [0,1,2,3,3,3,4,5,6,7][n]+extra;
      assert.equal(reads().length,expected,"expected check, open or acknowledge exactly once when requested");
      for (const [i,e] of reads().entries()) {
        assert.equal(e.path,route(ids[i<3+extra?0:1]));
        assert.equal(e.status,200);
        assert.equal(e.checkpoint,"committed");
      }
      point.committed = await audit(count);
      if (n<7) assert.deepEqual(transit.opens,[]);
      else {
        const [catalog,version] = transit.opens;
        assert.equal(transit.opens.length,2);
        assert.equal(catalog.path,"/api/v1/projects");
        assert.equal(version.path,"/api/v1/model-versions/"+point.committed[1].version);
        assert.ok(catalog.at>=reads()[4+extra].at && version.at>=catalog.at);
        assert.deepEqual(transit.opens.map(e=>e.status),[200,200]);
      }
      if (op==="cut") {
        const first = writes()[0];
        assert.equal(first.released,undefined);
        proof.restart = await trial.restartWorkbench(async()=>{
          assert.deepEqual(await journal(),ids);
          assert.ok(transit.release("workbench-exited"));
        });
        const {killed,reopened} = proof.restart;
        assert.ok(first.committed<=killed && killed<=first.released && first.released<=reopened);
        assert.equal(first.reason,"workbench-exited");
        console.log("Restart",proof.restart.pid,"Check receipt in W1; type second.");
      } else if (op==="second") {
        proof.second = await trial.secondWorkbench();
        console.log("Second",proof.second,"Check the same receipt in W2; type both.");
      } else if (op==="both") {
        if (inFlight) {
          const path="/api/v1/model-versions/"+point.committed[0].version;
          transit.holdVersionUntilReplacement(path, event=>{
            proof.inFlight=event;
            console.log("Old 200 held. W2: Clear, Save As once, then type replacement.");
          });
          // Do not wait for a terminal round trip between the two UI actions.
          // The receipt lookup and new reservation prove release independently.
          transit.dropNextCreateReply(models);
          assert.equal(steps[step++],"released");
          console.log("W1: Open saved version now. Wait for the old 200 before W2 clears.");
          continue;
        }
        console.log("Clear confirmed receipt in W2; type released.");
      } else if (op==="released") {
        transit.dropNextCreateReply(models);
        console.log("W2: Save As the identical draft again once; type replacement.");
      } else if (op==="replacement") {
        const [first,next] = ids;
        assert.equal(next.key,first.key);
        assert.equal(next.scope,first.scope);
        assert.ok(next.createdAt>first.createdAt);
        assert.ok(writes()[1].disconnected>=writes()[1].committed);
        assert.ok(writes()[1].at>=proof.points.find(p=>p.op===(inFlight?"both":"released")).at);
        proof.sameSlot = true;
        if (inFlight) {
          const old=proof.inFlight;
          assert.ok(old.held>=reads()[2].at && old.held<=reads()[3].at);
          assert.ok(reads()[3].at<=writes()[1].at);
          assert.equal(old.reason,"replacement-committed");
          assert.equal(old.clientClosed,false);
          assert.ok(writes()[1].committed<=old.released && old.released<=old.sent);
          assert.ok(old.sent-old.at<15_000, "old version response must beat the normal editor timeout");
          console.log("W1: confirm unchanged draft; enter stale and visible unchecked reference prefix.");
        } else console.log("W1: try the stale clear. No new lookup allowed. Type stale.");
      } else if (op==="done") {
        assert.deepEqual(point.committed,proof.points.find(p=>p.op==="replacement").committed);
        assert.equal(writes().length,2);
        assert.equal(reads().length,7+extra);
        // Closing the panel during navigation retires its previous check. Keep
        // native lookup counts separate from the clean editor's independent GETs.
        proof.nativeOpenCount = transit.opens.length;
        const bundle = await get("/api/v1/projects/"+id+"/bundle");
        assert.deepEqual(bundle.models.map(m=>m.name),["73103","73103"]);
        proof.exports = [];
        for (const row of point.committed) {
          const fresh = await readbackFreshBar(suite.frontend,bundle,row.model);
          assert.equal(fresh.latest,row.version);
          assert.equal(fresh.versionCount,2);
          proof.exports.push(fresh);
        }
        assert.deepEqual(await journal(),[]);
        assert.equal(writes().length,2);
        assert.equal(reads().length,7+extra);
        assert.deepEqual(await audit(2),point.committed);
        proof.passed = true;
        return;
      } else console.log("W1: check, open, return to Library, recheck, then clear. Next:",steps[step]);
    }
  } finally { await trial.close(); }
}

assert.equal(process.platform,"darwin");
assert.deepEqual(process.argv.slice(2),inFlight?["--installed","--inflight"]:["--installed"]);
assert.equal(process.stdin.isTTY,true);
const terminal=createInterface({input:process.stdin,terminal:false});
const out=path.join(ROOT,"outputs");
await mkdir(out,{recursive:true});
const evidence=await mkdtemp(path.join(out,"checkpoint-owner-"));
const home=await mkdtemp(path.join(os.tmpdir(),"kyuubiki-study-native-"));
const proof={trial:path.basename(evidence),points:[],passed:false};
console.log("Evidence:",path.relative(ROOT,evidence));
try {
  await withStudyServices(suite=>run(suite,home,terminal,proof),{
    onSaveHeld: event=>console.log("Commit held:",event.status,"type cut now."),
    prepareAssets: (assets,frontend)=>isolatedEditor(home,assets,frontend,proof),
  });
} finally {
  terminal.close();
  await writeFile(path.join(evidence,"receipt.json"),JSON.stringify(proof,null,2)+"\n",{flag:"wx",mode:0o600});
  await rm(home,{recursive:true,force:true});
}
if(!proof.passed) process.exitCode=1;
