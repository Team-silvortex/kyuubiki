// macOS-only, operator-approved trial. This witness reads the existing
// inspection, never supplies a ticket, simulates a GUI action or starts an Agent.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";
import { promisify } from "node:util";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { rackReceipts } from "./hub-lese-receipts.shared.mjs";

const exec = promisify(execFile);
const hash = x => createHash("sha256").update(JSON.stringify(x)).digest("hex");

export function poolDigest(observations) {
  // Mirror the native Pool struct's declaration order. The receipt is a hash
  // of the entire ordered pool, not an unordered list or a count of services.
  return hash({kind:"truss",members:observations.map(({id,port,executable_sha256:build})=>({
    id, address:"127.0.0.1:"+port, build,
  }))});
}

export function checkInspection({before,after,display},windows,changed) {
  assert.equal(before.length,changed ? 3 : 2);
  assert.deepEqual(before.map(b=>b.os),changed ? ["macos","linux","macos"] : ["macos","linux"]);
  assert.equal(new Set(before.map(b=>b.id)).size,before.length);
  assert.equal(new Set(before.map(b=>b.instance)).size,before.length);
  assert.ok(before.every(b=>b.verifiedSolver==="solve_truss_2d"));
  const identity = list => list.map(({starts,...agent})=>agent);
  assert.deepEqual(identity(after),identity(before),"no Agent was replaced or restarted");
  assert.equal(display.label,"Model control · 2/3 · Lese · 2 × solve_truss_2d");
  assert.deepEqual(windows.Installer,[display.pid]);
  assert.ok(display.visible < display.selected && display.selected < display.expires);
  if(changed) {
    assert.equal(display.status,"Installer could not match the approved Agents. Check their identities and builds in Services.");
    assert.ok(display.refused>=display.selected && display.refused<display.expires);
  } else {
    assert.equal(display.refused,undefined);
    assert.equal(display.status,undefined);
  }
  const authorized=poolDigest(before.slice(0,2));
  const inspected=poolDigest([before[0],before[changed?2:1]]);
  assert.equal(display.digest,inspected,"the visible inspection did not match these Agent builds");
  assert.equal(authorized!==display.digest,changed,"unexpected target binding");
  return {authorized,inspected};
}

export async function watchInstalledPool(home,trial,suite,save) {
  assert.ok(trial.installation && suite.builds[1]?.os==="linux");
  const binary = path.join(home,"observe-inspection");
  await exec("/usr/bin/swiftc",["-module-cache-path",path.join(home,"witness-cache"),
    path.join(ROOT,"tests/integration/fixtures/macos-lese-inspection/Observe.swift"),"-o",binary],
    {timeout:90000});
  const before=await suite.observeAgents();
  const pid=trial.builds.find(app=>app.product==="Hub").pid;
  const controller=new AbortController();
  const result=exec(binary,[String(pid),home,suite.replacement?"changed":"same"],{timeout:195000,signal:controller.signal})
    .then(async ({stdout})=>{
      const display=JSON.parse(stdout);
      await save("inspection",{before,display});
      console.log("Observed installed inspection",display.label);
      return {display};
    }).catch(error=>{
      if (!controller.signal.aborted) console.error("Inspection not witnessed; no credit.",error.code);
      return {error};
    });
  return {
    close(){controller.abort();},
    async verify(projects,jobs,windows) {
      const {error,display}=await result;
      if(error) throw error;
      const after=await suite.observeAgents();
      const changed=!!suite.replacement;
      if(changed) assert.equal(display.pid,trial.installation.preopenedInstallerPid);
      const binding=checkInspection({before,after,display},windows,changed);
      const record={before,after,display,windows,...binding,changed};
      const delta=before.map((b,i)=>after[i].starts-b.starts);
      if(changed) {
        assert.deepEqual(projects,[]);
        assert.deepEqual(jobs,[]);
        assert.deepEqual(delta,[0,0,0]);
        await save("deployment-check",{...record,delta,projects:[],jobs:[]});
        return;
      }
      // Re-read every project version and job; compare against the independent
      // truss implementation, not just the GUI's displayed total.
      const proof=await rackReceipts(suite.api);
      const receipts=proof.designs.flatMap(d=>d.results.map(({jobId,versionId,workerId,version,maxMm,peakMPa,energyJ})=>
        ({jobId,versionId,workerId,version,maxMm,peakMPa,energyJ})));
      assert.equal(receipts.length,24);
      assert.equal(new Set(receipts.map(j=>j.versionId)).size,24);
      assert.deepEqual(receipts.map(j=>j.jobId).sort(),jobs.map(j=>j.job_id).sort());
      const byAgent=before.map(b=>receipts.filter(j=>j.workerId==="rust-agent-rpc@"+b.id).length);
      assert.ok(byAgent.every(count=>count>0));
      assert.deepEqual(delta,byAgent);
      await save("deployment-check",{...record,delta,project:proof.jobGroup,jobs:receipts,
        maxError:proof.maxError,best:proof.best});
    },
  };
}
