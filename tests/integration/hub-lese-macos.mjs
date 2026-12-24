// Manual native exercise, never submits or fills credentials. The operator
// chooses the mode and approves in Hub. No interaction with installed services.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createInterface } from "node:readline";
import os from "node:os";
import path from "node:path";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { withStudyServices } from "./hub-research-live.shared.mjs";
import { bindEditorOrigin } from "./hub-isolated-origin.shared.mjs";
import { fixtureAuthor } from "./hub-lese-fixture.shared.mjs";
import { readbackTrussEdit } from "./workbench-takeover-readback.shared.mjs";
import { checkpointJournal, runInstalledTransaction } from "./workbench-installed-transaction.shared.mjs";
import { watchInstalledPool } from "./hub-lese-inspection.shared.mjs";
import { openTrial } from "./hub-lese-macos.shared.mjs";
import { standExample } from "./hub-lese-stand-receipts.shared.mjs";

const [flag,port,digest]=process.argv.slice(2);
const takeover = flag === "--fixture-stand-four-take-bind";
const transactionCut=flag==="--installed-transaction";
const interrupt=flag==="--installed-restart";
const changedInstallerPool=flag==="--installed-peer-changed";
const peerTrial=changedInstallerPool || flag==="--installed-peer";
if(peerTrial) assert.ok(port && digest,"provide the isolated forwarded peer port and executable SHA-256");
const installed=transactionCut || interrupt || flag==="--installed-pending" || peerTrial;
const pending=interrupt || flag==="--installed-pending" || flag==="--manual-pending";
const committed=Promise.withResolvers();
const mode = takeover ? "--fixture-stand-four-bind" : transactionCut || pending || peerTrial ? "--manual" : flag;
let marker;
const onSaveHeld = pending ? event => {
  // A read-only rendezvous for a timed native operator. Never disclose the port,
  // payload or credentials, and do not call any UI command from the relay.
  marker=save("held",{committed:event.committed,requestSha256:event.requestSha256}).catch(()=>false);
  committed.resolve();
  console.log("API committed; take over before release.",event);
} : undefined;
assert.ok(/^--(?:fixture|manual)(?:-full|-beam|-field|-held|-stand(?:-four)?)?(?:-bind)?$/.test(mode) &&
  [3,5].includes(process.argv.length));
const field=mode.includes("-field") ? "free" : mode.includes("-held") ? "held" : undefined;
const stand=mode.includes("-stand");
const envelope=stand && standExample(mode.includes("-stand-four")?"fourth":"control");
const beam=mode.includes("-beam");
const full=mode.includes("-full");
const peer=port ? {port:Number(port),sha256:digest} : undefined;
const home = await mkdtemp(path.join(os.tmpdir(),"kyuubiki-study-native-"));
const out = path.join(ROOT,"outputs");
await mkdir(out,{recursive:true});
const evidence = await mkdtemp(path.join(out,"hub-lese-"));
const save=(name,data)=>writeFile(path.join(evidence,name+".json"),JSON.stringify(data,null,2)+"\n",
  {flag:"wx",mode:0o600});
console.log("Evidence:",path.relative(ROOT,evidence));
const terminal=createInterface({input:process.stdin,terminal:false});
let passed=false;
try {
  await withStudyServices(async suite=>{
    const {api,builds}=suite;
    const trial=await openTrial(home,suite,{install:installed});
    let fixture,witness;
    try {
      let held, before, resumed;
      const afterRepair = takeover ? async (n, response) => {
        if (n !== 8) return;
        const [project] = await get("projects");
        before = await fingerprint(project.project_id);
        const gate = Promise.withResolvers();
        held = gate;
        console.log("Correction ready. Take over in Workbench, then type release.");
        await gate.promise;
        resumed = { at: Date.now(), cancelledByClient: response.destroyed };
        console.log("Late correction released.", resumed);
      } : undefined;
      if (mode.startsWith("--fixture")) fixture=await fixtureAuthor(api,full,beam,undefined,field,stand,envelope,afterRepair);
      if(peerTrial) witness=await watchInstalledPool(home,trial,suite,save);
      await save("trial",{mode:flag,builds,installation:trial.installation,candidates:trial.builds,started:new Date().toISOString()});
      console.log({home,api,frontend:suite.frontend,fixture:fixture?.base});
      if (stand) console.log("Approved 3D dimensions, limits, stock and vectors (N):",envelope);
      console.log("Trial ready. Use Hub → AI study → Lese.",stand ? "3D stand" : field ? "Field transfer: "+field : beam ? "Cantilever" : "Instrument support. Reverse loads: "+full,
        "Save scripts:",mode.endsWith("-bind"),"Type check, done, or stop here.");
      const get=async name=>{
        const r=await fetch(api+"/api/v1/"+name,{redirect:"error",signal:AbortSignal.timeout(6000)});
        assert.equal(r.status,200);
        return (await r.json())[name];
      };
      async function fingerprint(project) {
        const response = await fetch(api+"/api/v1/projects/"+encodeURIComponent(project)+"/bundle",
          {redirect:"error",signal:AbortSignal.timeout(6000)});
        assert.equal(response.status,200);
        const { model_versions: versions, models } = await response.json();
        assert.equal(versions.length,envelope.loadsN.length);
        assert.ok(models.length);
        const jobs = (await get("jobs")).map(j=>[j.job_id,j.status]).sort();
        assert.equal(jobs.length,versions.length);
        return createHash("sha256").update(JSON.stringify([project,models,versions,jobs])).digest("hex");
      }
      if (transactionCut) {
        passed=await runInstalledTransaction({home, suite, trial, terminal, save});
        return;
      }
      if (pending) {
        console.log("First model receipt held up to 45s. Type check, release, done, or stop.");
        const snapshots=[];
        let original, restart;
        const journal=()=>checkpointJournal(home);
        try {
          if (interrupt) {
            // No business action or reply is injected here. End only our own
            // editor while the real API's commit is held by the test transport.
            const deadline=setTimeout(()=>committed.resolve(false),900_000);
            const cancel=()=>committed.resolve(false);
            terminal.once("close",cancel);
            terminal.on("line",line=>{if(line.trim()==="stop") cancel();});
            try {
              if(await committed.promise===false) throw Error("No committed save in the restart window");
            } finally {
              clearTimeout(deadline);
              terminal.removeListener("close",cancel);
            }
            const windows=await trial.windows();
            const held=suite.transit.trace.find(row=>row.committed);
            assert.ok(held && !held.released);
            const before=await journal();
            const proc=await trial.restartWorkbench(async ()=>{
              assert.ok(!held.released && suite.transit.release());
            });
            assert.equal(proc.old,windows.Workbench[0]);
            assert.ok(proc.killed>=held.committed && proc.killed<=held.released);
            restart={windows,before,after:await journal(),...proc};
            await save("restart",restart);
            console.log("Reopened installed Workbench",proc.pid,"Pending before/after:",before.length,restart.after.length);
          }
          for await (const line of terminal) {
            const op=line.trim();
            if (op==="stop") break;
            if (!["release","check","done"].includes(op)) continue;
            const projects=await get("projects");
            const windows=await trial.windows();
            const jobs=await get("jobs");
            assert.ok(projects.length<=1);
            const data=projects.length && await (await fetch(api+"/api/v1/projects/"+projects[0].project_id+
              "/bundle",{redirect:"error",signal:AbortSignal.timeout(5000)})).json();
            const versions=data ? [...data.model_versions].sort((a,b)=>a.version_number-b.version_number) : [];
            const rows=versions.map(v=>({id:v.version_id,model:v.model_id,project:v.project_id,n:v.version_number,
              hash:createHash("sha256").update(JSON.stringify(v.payload)).digest("hex"),
              loads:v.payload.nodes?.map(n=>n.load_y).filter(Boolean)}));
            const snapshot={op,at:Date.now(),windows,rows,jobs:jobs.length,
              ...(installed && {pending:await journal()})};
            snapshots.push(snapshot);
            console.log(JSON.stringify(snapshot));
            if (op==="check") continue;
            const {trace}=suite.transit;
            const held=trace.find(row=>row.committed);
            if (op==="release") {
              assert.ok(!interrupt);
              assert.ok(held && !held.released);
              assert.equal(rows.length,1);
              original=snapshot;
              assert.ok(suite.transit.release());
              continue;
            }
            if (installed) {
              const prefix="/api/v1/checkpoints/model/"+rows[0].project+"/";
              const matching=trace.filter(r=>r.method==="GET" && r.status===200 && r.path.startsWith(prefix) &&
                createHash("sha256").update(r.path.slice(prefix.length)).digest("hex")===held.requestIdSha256);
              const since=interrupt ? restart.reopened : held.committed;
              assert.ok(matching.some(r=>r.at>=since && (interrupt || r.at<held.released)),
                "reconcile the exact save before continuing");
              assert.deepEqual(snapshot.pending,[]);
            }
            if (interrupt) {
              assert.equal(held?.reason,"operator");
              assert.equal(restart.before.length,1);
              assert.deepEqual(restart.before,restart.after);
              const [intent]=restart.before;
              assert.equal(intent.parentId,rows[0].project);
              assert.equal(intent.operation,"model");
              const route="/api/v1/checkpoints/model/"+intent.parentId+"/"+intent.requestId;
              assert.ok(trace.some(r=>r.method==="GET" && r.at>=restart.reopened && r.path===route && r.status===200));
              assert.equal(windows.Workbench[0],restart.pid);
              assert.ok(held.released<=restart.reopened);
              assert.equal(rows.length,1);
              assert.equal(jobs.length,0);
              const writes=trace.filter(e=>e.method!=="GET" && e.path!=="/api/v1/security-events");
              assert.deepEqual(writes.map(e=>[e.method,e.path]),[
                ["POST","/api/v1/projects"],["POST","/api/v1/projects/"+rows[0].project+"/models"]]);
              const reopened=await readbackTrussEdit(suite.frontend,data);
              assert.equal(reopened.latest,rows[0].id);
              assert.deepEqual(reopened.forcesY_N,rows[0].loads);
              await save("reopen",reopened);
              passed=true;
              break;
            }
            assert.ok(original && held?.reason==="operator" && held.sent && !held.clientClosed);
            assert.deepEqual(Object.keys(original.windows).sort(),["Hub","Installer","Workbench"]);
            assert.equal(new Set(Object.values(original.windows).flat()).size,3);
            assert.equal(jobs.length,0);
            assert.equal(data.models.length,1);
            assert.equal(rows.length,2);
            assert.deepEqual(original.rows[0],rows[0]);
            assert.equal(rows[1].model,rows[0].model);
            assert.equal(rows[1].project,rows[0].project);
            assert.equal(rows[1].n,2);
            assert.notDeepEqual(rows[1].loads,rows[0].loads);
            assert.equal(data.models[0].latest_version_id,rows[1].id);
            const writes=trace.filter(e=>e.method!=="GET" && e.path!=="/api/v1/security-events");
            assert.deepEqual(writes.map(e=>[e.method,e.path]),[
              ["POST","/api/v1/projects"],["POST","/api/v1/projects/"+rows[0].project+"/models"],
              ["POST","/api/v1/models/"+rows[0].model+"/versions/after/"+rows[0].id]]);
            assert.ok(writes.every(e=>e.status>=200 && e.status<300) && writes[2].at>=held.released);
            const reopened=await readbackTrussEdit(suite.frontend,data);
            assert.equal(reopened.latest,rows[1].id);
            assert.deepEqual(reopened.forcesY_N,rows[1].loads);
            await save("reopen",reopened);
            passed=true;
            break;
          }
        } finally {
          await save("pending",{passed,snapshots,trace:suite.transit.trace});
          assert.notEqual(await marker,false,"could not persist commit marker");
        }
        return;
      }
      for await (const line of terminal) {
        if (line.trim()==="stop") { held?.resolve(); break; }
        if (takeover && line.trim()==="release" && held && !resumed) {
          held.resolve();
          continue;
        }
        if (!["check","done"].includes(line.trim())) continue;
        const projects=await get("projects"), jobs=await get("jobs");
        const ids=jobs.map(j=>j.job_id), workers={};
        for (const job of jobs) workers[job.worker_id]=(workers[job.worker_id]??0)+1;
        const windows=await trial.windows();
        console.log({projects:projects.length,jobs:jobs.length,workers,windows,fixture:fixture?.calls.length});
        if (line.trim()!=="done") continue;
        let handback;
        if (takeover) {
          assert.ok(resumed && before && held);
          const elapsed = Date.now()-resumed.at;
          if (elapsed < 3000) { console.log("Wait for the late response before comparing."); continue; }
          const after = await fingerprint(projects[0].project_id);
          assert.equal(after,before);
          handback = {before,after,elapsed,...resumed};
        }
        await save("receipts",{handback,projects:projects.map(p=>p.project_id),ids,workers,windows,
          fixture:fixture?.calls,ended:new Date().toISOString()});
        assert.equal(projects.length,changedInstallerPool?0:1);
        assert.deepEqual(Object.keys(windows).sort(),["Hub","Installer","Workbench"]);
        assert.equal(new Set(Object.values(windows).flat()).size,3);
        if (witness) await witness.verify(projects,jobs,windows);
        if (changedInstallerPool) {passed=true;break;}
        assert.equal(ids.length,takeover ? envelope.loadsN.length : stand ? envelope.designs*envelope.loadsN.length : field==="free" ? 3 : beam || field ? 2 : full ? 48 : 24);
        assert.equal(new Set(ids).size,ids.length);
        assert.ok(jobs.every(j=>j.status==="completed"));
        assert.deepEqual(Object.keys(workers).sort(),builds.map(b=>"rust-agent-rpc@"+b.id).sort());
        if (fixture) {
          assert.equal(fixture.calls.length,takeover ? 9 : stand ? 10 : field ? 9 : beam ? 12 : 10);
          assert.deepEqual(fixture.errors,[]);
        }
        passed=true;
        break;
      }
    } finally {
      witness?.close();
      fixture?.close();
      await trial.close();
    }
  },{peer,onSaveHeld,changedInstallerPool,transactionCut,prepareAssets:bindEditorOrigin.bind(null,home),requiredSolver:stand?"solve_truss_3d":transactionCut || pending || peerTrial?"solve_truss_2d":undefined});
} finally {
  terminal.close();
  await rm(home,{recursive:true,force:true});
}
if (!passed) process.exitCode=1;
