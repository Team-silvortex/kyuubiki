// Interactive, macOS-only installed trial. All project authority changes,
// execution, inspection and acknowledgement must come from the visible UI.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import os from "node:os";
import path from "node:path";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { withStudyServices } from "./hub-research-live.shared.mjs";
import { bindEditorOrigin } from "./hub-isolated-origin.shared.mjs";
import { openTrial } from "./hub-lese-macos.shared.mjs";
import { dataRoot, installForEditor, observeExecution, operatorTrialPeer, pending, stageForEditor } from "./workbench-managed-operator.shared.mjs";

async function bindings(home,variant=false) {
  const folder=path.join(dataRoot(home),"operator-packages",variant?"variants/linux-x86_64":"","projects");
  const names=await readdir(folder).catch(e=>{if(e.code==="ENOENT")return [];throw e;});
  const files=names.filter(n=>/^[a-f0-9]{64}\.json$/.test(n));
  return Promise.all(files.map(async n=>JSON.parse(await readFile(path.join(folder,n),"utf8"))));
}

async function run(home,terminal,proof,suite) {
  const {api,ports,installed,builds,observeAgents}=suite;
  assert.equal(installed.digest,builds[0].executable_sha256);
  const target=peer ? 1 : 0;
  const expectedStarts=peer ? [0,1] : [1,0];
  if (peer) {
    proof.variant=await stageForEditor(home,peer);
    proof.plugin=proof.variant.package;
    assert.notEqual(proof.plugin.entrypoint_sha256,installed.receipt.entrypoint_sha256);
  } else {
    const local=await installForEditor(home);
    assert.notEqual(local.packages,installed.packages);
    assert.deepEqual(installed.receipt,local.receipt);
    proof.plugin=local.receipt;
  }
  const inspect=handle=>observeExecution(suite,handle,proof.plugin,target);
  const project=await fetch(api+"/api/v1/projects",{method:"POST",
    headers:{"Content-Type":"application/json"},redirect:"error",signal:AbortSignal.timeout(6000),
    body:JSON.stringify({name:"Installed operator trial"})});
  assert.equal(project.status,201);
  proof.project=(await project.json()).project.project_id;
  proof.baseline=await observeAgents();
  assert.deepEqual(proof.baseline.map(a=>a.starts),[0,0]);
  assert.deepEqual(await pending(home),[]);
  assert.deepEqual(await bindings(home),[]);
  if (peer) assert.deepEqual(await bindings(home,true),[]);
  const trial=await openTrial(home,suite,{install:true});
  try {
    assert.equal(trial.installation.version,installed.version);
    proof.desktop=trial.installation;
    proof.candidates=trial.builds;
    console.log("Workbench",(await trial.windows()).Workbench[0],"project",proof.project,"Agent","127.0.0.1:"+ports[target]);
    if (peer) console.log("Select Linux x86_64 explicitly. Do not run before upload, explicit activation and readiness.");
    console.log("Select Direct / Mesh, project, verify, enable and prepare {values:[2,4,8]}. Type prepared before running.");
    for await (const line of terminal) {
      const op=line.trim();
      if (op==="stop") return;
      if(!["check","prepared","uploaded","activated","restart","recovered","offline","online","rechecked","done"].includes(op))continue;
      const agents=await observeAgents();
      const handles=await pending(home);
      const states=await bindings(home,!!peer);
      if(peer)assert.deepEqual(await bindings(home),[]);
      const point={op,at:Date.now(),pid:(await trial.windows()).Workbench,
        enabled:states.flatMap(s=>s.packages).length,pending:handles.length,starts:agents.map(a=>a.starts)};
      proof.points.push(point);
      console.log(point);
      assert.equal(point.pid.length,1);
      if(op==="activated"){
        assert.ok(peer && proof.uploaded && !proof.activated);
        assert.equal(agents[0].instance,proof.baseline[0].instance);
        assert.notEqual(agents[1].instance,proof.baseline[1].instance);
        assert.deepEqual(agents.map(a=>a.executable_sha256),proof.baseline.map(a=>a.executable_sha256));
        proof.activated=agents;
      }
      assert.deepEqual(agents.map(a=>a.instance),(proof.activated??proof.baseline).map(a=>a.instance));
      if (op==="check") continue;
      if (op==="done") {
        assert.ok(proof.rechecked);
        assert.deepEqual(handles,[]);
        assert.equal(point.enabled,0);
        assert.deepEqual(await inspect(proof.handle),proof.first);
        assert.deepEqual(point.starts,expectedStarts);
        proof.passed=true;
        return;
      }
      assert.equal(states.length,1);
      assert.equal(states[0].project_id,proof.project);
      assert.equal(point.enabled,1);
      const [pin]=states[0].packages;
      for(const key of ["package_id","package_version","manifest_sha256","entrypoint_sha256"])
        assert.equal(pin[key],proof.plugin[key]);
      if(op==="prepared") {
        assert.ok(!proof.pin);
        proof.pin=pin;
        assert.deepEqual(handles,[]);
        assert.deepEqual(point.starts,[0,0]);
        console.log(peer?"Enabled, no execution. Inspect missing, upload once, verify restart required, then type uploaded.":
          "Enabled, no execution. Run once; leave the receipt unacknowledged, then type restart.");
        continue;
      }
      assert.deepEqual(pin,proof.pin);
      if (op==="uploaded" || op==="activated") {
        assert.ok(peer);
        assert.equal(point.pending,0);
        assert.deepEqual(point.starts,[0,0]);
        if(op==="uploaded") {
          assert.ok(!proof.uploaded);
          proof.uploaded=agents;
          console.log("No submission. Explicitly verify and restart only the owned Linux trial. Type activated after restart.");
        } else console.log("Inspect exact target readiness before one explicit submission. Then type restart.");
        continue;
      }
      if(peer)assert.ok(proof.activated);
      assert.equal(point.pending,1);
      assert.deepEqual(point.starts,expectedStarts);
      const [handle]=handles;
      if (op === "offline" || op === "online") {
        assert.ok(proof.recovered);
        assert.equal(point.pid[0],proof.restart.pid);
        assert.deepEqual(handle,proof.handle);
        if (op === "offline") {
          assert.ok(!proof.disconnected);
          proof.disconnected = await suite.gatewayTrial.disconnect();
          console.log("Gateway down. Inspect the same handle. Verify no stale result or active acknowledgement. Then type online.");
        } else {
          assert.ok(proof.disconnected && !proof.restored);
          proof.restored = await suite.gatewayTrial.restore();
          assert.notEqual(proof.restored,proof.disconnected);
          console.log("Gateway restored. Inspect the same handle and type rechecked.");
        }
        continue;
      }
      const observed=await inspect(handle);
      if(op==="restart") {
        assert.ok(!proof.restart);
        proof.handle=handle;
        proof.first=observed;
        proof.restart=await trial.restartWorkbench(async()=>{
          assert.deepEqual(await pending(home),[handle]);
        });
        console.log("Reopened Workbench",proof.restart.pid,". Inspect original, do NOT submit again; then type recovered.");
        continue;
      }
      assert.equal(point.pid[0],proof.restart.pid);
      assert.deepEqual(handle,proof.handle);
      assert.deepEqual(observed,proof.first);
      if (op === "recovered") {
        assert.ok(!proof.recovered);
        proof.recovered=observed;
        console.log("Type offline for the one gateway outage.");
      } else {
        assert.equal(op,"rechecked");
        assert.ok(proof.restored);
        proof.rechecked=observed;
        console.log("Acknowledge and disable, then type done.");
      }
    }
  } finally {await trial.close();}
}

assert.equal(process.platform,"darwin");
const peer=operatorTrialPeer(process.argv.slice(2));
assert.equal(process.stdin.isTTY,true);
const terminal=createInterface({input:process.stdin,terminal:false});
const out=path.join(ROOT,"outputs");
await mkdir(out,{recursive:true});
const evidence=await mkdtemp(path.join(out,"operator-installed-"));
const home=await mkdtemp(path.join(os.tmpdir(),"kyuubiki-study-native-"));
const proof={trial:path.basename(evidence),points:[],passed:false};
console.log("Evidence:",path.relative(ROOT,evidence));
try {
  await withStudyServices(suite=>run(home,terminal,proof,suite),{
    managedOperator:true,peer,prepareAssets:bindEditorOrigin.bind(null,home),requiredSolver:"run_operator_task_ir"
  });
} finally {
  terminal.close();
  await rm(home,{recursive:true,force:true});
  await writeFile(path.join(evidence,"receipt.json"),JSON.stringify(proof,null,2)+"\n",{flag:"wx",mode:0o600});
}
if(!proof.passed) process.exitCode=1;
