// Manual native exercise, never submits or fills credentials. The operator
// chooses the mode and approves in Hub. No interaction with installed services.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import os from "node:os";
import path from "node:path";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { withStudyServices } from "./hub-research-live.shared.mjs";
import { bindEditorOrigin } from "./hub-isolated-origin.shared.mjs";
import { fixtureAuthor } from "./hub-lese-fixture.shared.mjs";
import { openTrial } from "./hub-lese-macos.shared.mjs";

const [mode,port,digest]=process.argv.slice(2);
assert.ok(/^--(fixture|manual)(-full|-beam|-field|-held|-stand)?(-bind)?$/.test(mode) && [3,5].includes(process.argv.length));
const field=mode.includes("-field") ? "free" : mode.includes("-held") ? "held" : undefined;
const stand=mode.includes("-stand");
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
    const trial=await openTrial(home,suite);
    let fixture;
    try {
      if (mode.startsWith("--fixture")) fixture=await fixtureAuthor(api,full,beam,undefined,field,stand);
      await save("trial",{mode,builds,candidates:trial.builds,started:new Date().toISOString()});
      console.log({home,api,frontend:suite.frontend,fixture:fixture?.base});
      console.log("Trial ready. Use Hub → AI study → Lese.",stand ? "3D stand" : field ? "Field transfer: "+field : beam ? "Cantilever" : "Instrument support. Reverse loads: "+full,
        "Save scripts:",mode.endsWith("-bind"),"Type check, done, or stop here.");
      const get=async name=>{
        const r=await fetch(api+"/api/v1/"+name,{redirect:"error",signal:AbortSignal.timeout(6000)});
        assert.equal(r.status,200);
        return (await r.json())[name];
      };
      for await (const line of terminal) {
        if (line.trim()==="stop") break;
        if (!["check","done"].includes(line.trim())) continue;
        const projects=await get("projects"), jobs=await get("jobs");
        const ids=jobs.map(j=>j.job_id), workers={};
        for (const job of jobs) workers[job.worker_id]=(workers[job.worker_id]??0)+1;
        console.log({projects:projects.length,jobs:jobs.length,workers});
        if (line.trim()!=="done") continue;
        await save("receipts",{projects:projects.map(p=>p.project_id),ids,workers,
          fixture:fixture?.calls,ended:new Date().toISOString()});
        assert.equal(projects.length,1);
        assert.equal(ids.length,stand ? 9 : field==="free" ? 3 : beam || field ? 2 : full ? 48 : 24);
        assert.equal(new Set(ids).size,ids.length);
        assert.ok(jobs.every(j=>j.status==="completed"));
        assert.deepEqual(Object.keys(workers).sort(),builds.map(b=>"rust-agent-rpc@"+b.id).sort());
        if (fixture) {
          assert.equal(fixture.calls.length,stand ? 10 : field ? 9 : beam ? 12 : 10);
          assert.deepEqual(fixture.errors,[]);
        }
        passed=true;
        break;
      }
    } finally {
      fixture?.close();
      await trial.close();
    }
  },{peer,prepareAssets:bindEditorOrigin.bind(null,home)});
} finally {
  terminal.close();
  await rm(home,{recursive:true,force:true});
}
if (!passed) process.exitCode=1;
