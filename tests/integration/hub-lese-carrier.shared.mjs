// Browser-only carrier for the opt-in study trial. Replace Tauri IPC and the
// native mailbox, not the registered Lese VM, visit registries or FEM backend.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { leseWorker } from "./leselang-version.shared.mjs";

export async function attach(page,root,windows,commands,invoke,trace,dropReceipt) {
  const { createNodeAgentTransport }=await import(pathToFileURL(path.resolve(root,"packages/javascript/dist/node/index.js")));
  const endpoints=new Map();
  const controller=new AbortController();
  const seen=new Set();
  let active;
  await page.exposeBinding("__studyTransport",async({frame},command,data)=>{
    assert.equal(frame,page.mainFrame());
    if (commands.includes(command)) return invoke(command,data);
    if (command==="lese_reply") {
      assert.equal(data.session,active?.session);
      return endpoints.get(active.window).carrier.reply(data.reply);
    }
    assert.equal(command,"lese_execute");
    const {scope,source}=data;
    assert.ok(!active && windows.includes(scope.window) && !seen.has(scope.session));
    // Disposable Hub drafts use independent epochs. Never send a new draft
    // over a worker pinned to another endpoint, or relax its scope checks.
    const previous=endpoints.get(scope.window);
    if (scope.window==="hub" && previous && previous.scope.epoch!==scope.epoch) {
      await previous.carrier.close(previous.scope);
      endpoints.delete(scope.window);
    }
    if (!endpoints.has(scope.window)) endpoints.set(scope.window,{
      scope,carrier:createNodeAgentTransport({executable:leseWorker(root),catalog:raw=>raw}),
    });
    const {carrier}=endpoints.get(scope.window);
    active=scope;
    seen.add(scope.session);
    const visit={window:scope.window,effects:0};
    trace.push(visit);
    try {
      const raw=await carrier.execute({scope,source,arguments:data.arguments??{},onRequest(request) {
        visit.effects++;
        void page.evaluate(req=>window.__studyEffect(req),request).catch(()=>controller.abort());
      }},controller.signal);
      const report=JSON.parse(raw);
      if (report.execution_failure) visit.failure=report.execution_failure.code;
      // Inject loss only at the return boundary, after the real VM finished.
      if (dropReceipt?.(raw)) {
        visit.dropped=true;
        return null;
      }
      return raw;
    } catch(e) {
      // Only exact pre-inventory errors from the pinned worker may be corrected.
      // Unlike Tauri, the stdio transport does not supply syntax spans.
      if (!visit.effects && scope.window==="hub") {
        const admission=e.message==="node_worker_failed: catalog expression control source rejected" ? "control" :
          e.message==="node_worker_failed: syntax rejected" ? "syntax" : null;
        if (admission) {
          visit.rejected=admission;
          return {admission};
        }
      }
      visit.error=e.code??e.name;
      throw e;
    } finally { active=undefined; }
  });
  function install(names) {
    if (window !== window.top) return;
    const core=(window.__TAURI__ ??= {core:{}}).core, original=core.invoke;
    core.Channel=class {};
    core.invoke=async(command,data)=>{
      if (command==="lese_execute") {
        const {effects,scope,source}=data;
        window.__studyEffect=request=>effects.onmessage(request);
        try {
          const raw=await window.__studyTransport(command,{scope,source,arguments:data.arguments});
          if (raw?.admission==="control" || raw?.admission==="syntax") throw "lese:admission:"+raw.admission;
          return raw;
        }
        finally { delete window.__studyEffect; }
      }
      if (command==="lese_reply" || names.includes(command)) return window.__studyTransport(command,data);
      return original(command,data);
    };
  }
  // Like native Tauri, provide the study VM before the shell captures invoke.
  // Do not install it in the editor iframe.
  if (windows.includes("workbench")) await page.addInitScript(install, commands);
  else await page.evaluate(install, commands);
  return async()=>{
    controller.abort();
    for (const {scope,carrier} of endpoints.values()) await carrier.close(scope);
  };
}

export async function studyCarrier({hub,windows,installer,root,suite,inspect,kind="stand",dropReceipt}) {
  const trace=[], errors=[];
  let visit,finish,claimed=false,checked=false;
  const handoff=new Promise(resolve=>{finish=resolve;});
  const solver=suite.builds[0]?.verifiedSolver;
  assert.ok(solver);
  for (const build of suite.builds) assert.deepEqual(build.verifiedSolver,solver);
  const methods=Array.isArray(solver)?{solvers:solver}:{solver};
  const detail=Array.isArray(solver)?solver.length+(kind==="harness"?" (Harness)":" (E → T → σ)"):solver;
  async function pool() {
    const res=await fetch(suite.api+"/api/health",{signal:AbortSignal.timeout(3000),redirect:"error"});
    assert.equal(res.status,200);
    const {transport:{solver_agents:agents}}=await res.json();
    assert.equal(agents.length,suite.builds.length);
    assert.equal(new Set(agents.map(a=>a.id)).size,agents.length);
    return {kind,...(kind==="harness" && methods),members:agents.map(({host,port,id})=>{
      const index=suite.builds.findIndex(b=>b.id===id);
      assert.ok(index>=0 && host==="127.0.0.1" && String(port)===suite.ports[index]);
      return {id,address:host+":"+port,build:suite.builds[index].executable_sha256};
    })};
  }
  const closeInstaller=await attach(installer,root,["installer"],
    ["claim_services_view","inspect_claimed_study","finish_services_view"],async(command,data)=>{
      if (command==="claim_services_view") {
        if (!visit || claimed) return null;
        claimed=true;
        return visit;
      }
      assert.ok(claimed && data.id===visit.id && Date.now()<visit.expires);
      if (command==="inspect_claimed_study") {
        assert.ok(!checked);
        checked=true;
        return {ticket:visit.inspection,...methods,count:(await pool()).members.length};
      }
      finish(data);
    },trace);
  let closeEditor;
  windows.beforeOpen=async editor=>{
    assert.equal(closeEditor,undefined);
    closeEditor=await attach(editor,root,["workbench"],[],()=>assert.fail("unexpected command"),trace,dropReceipt);
  };
  const closeHub=await attach(hub,root,["hub"],["check_study_pool","inspect_study_pool"],
    async(command,data)=>{
      try {
        assert.equal(data.kind,kind);
        if (command==="inspect_study_pool") {
          assert.ok(!visit && /^[a-f0-9]{32}$/.test(data.offer));
          visit={id:randomUUID(),inspection:"inspect-"+kind+"-"+data.offer,expires:Date.now()+18000,modelStep:[1,2]};
          await installer.bringToFront();
          await installer.locator('[data-panel="services"].panel-visible').waitFor({timeout:10000});
          await installer.locator(".desktop-model-step").filter({hasText:detail}).waitFor({timeout:8000});
          await inspect();
          const receipt=await Promise.race([handoff,delay(6000,null,{ref:false})]);
          assert.ok(checked && receipt?.visible && !receipt.stopPlan);
          await installer.locator(".desktop-model-step").waitFor({state:"detached",timeout:2000});
          await hub.bringToFront();
        }
        return await pool();
      } catch (e) { errors.push(e.message); throw e; }
    },trace);
  return {trace,errors,async close(){await closeEditor?.();await closeHub();await closeInstaller();}};
}
