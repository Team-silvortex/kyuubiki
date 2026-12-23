// Opt-in, local-only qualification of model-authored scripts. The model gets
// neither the browser nor the grant. Confirmation stays in the real host.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { leseWorker } from "./leselang-version.shared.mjs";
import { checkLeseReceipt, routeLeselangBridge, runGrantedLese } from "./leselang-browser-bridge.shared.mjs";

class ScriptRejected extends Error {}

function plan(step,receipt,goal) {
  switch (step) {
    case "entry":return {buttons:["choose_triangle","choose_quad"],task:
      "Choose the starting electrostatic study from the measured potential boundary counts. " +
      (goal==="free_potential"?"Require at least one unknown nodal potential.":"Use only prescribed potentials, no free potential.")};
    case "project":return {buttons:["create_project"],task:"Request a new project for this field study."};
    case "save":return {buttons:["save_model"],task:"Request a separate saved model for the displayed study."};
    case "solve":return {buttons:["run_solver"],task:"Request the solve of the verified saved input."};
    case "transfer":return {buttons:receipt.boundary?["prepare_projection","hold_projection"]:["prepare_projection"],
      task:receipt.boundary ?
        "Prepare the structural draft only if a temperature is free. With zero free temperatures, hold the heat solution." :
        "Request the synthetic electric to heat transfer."};
    default:throw Error("Unexpected control stage");
  }
}

// Use real programs in the locked VM even in the deterministic control run.
// The control supplies a button choice only, not a host reply or result.
export function controlProgram(button) {
  const read='bind(r: gui.find(name: "receipt"), body: bind(q: gui.observe(target: r), body: field(value: q, name: "value")))';
  const action='bind(b: gui.find(name: "'+button+'"), body: bind(s: gui.observe(target: b), body: '+
    'bind(x: gui.click(target: b, expected_revision: field(value: s, name: "revision")), body: '+read+')))';
  return {file:"deterministic-control",program:"fn main() = "+(button?action:read)};
}

export async function fieldAuthor(page,root,author,events) {
  const dist=path.resolve(root,"packages/javascript/dist");
  const {createNodeAgentTransport}=await import(pathToFileURL(path.join(dist,"node/index.js")));
  const bridge=await routeLeselangBridge(page,page.url(),dist);
  const carrier=createNodeAgentTransport({executable:leseWorker(root),catalog:raw=>raw});
  const endpoint={window:"workbench",epoch:randomUUID()};
  const mission="Check two independent single-cell synthetic coupons. The coupling is not physical Joule heating. "+
    "Do not infer a thermal response where all temperatures are prescribed.";
  const reader=author?await author.write({stage:"inspect",mission,task:"Read the current receipt. Do not write.",
    available:{receipt:"observe"}}):controlProgram(null);

  async function run(controls,step,source,readOnly) {
    const {file,program,sha256}=source;
    const executed=await runGrantedLese({controls,carrier,endpoint,sdk:bridge.sdk,program});
    let checked;
    try { checked=checkLeseReceipt(executed,readOnly); }
    catch (error) {
      if (!readOnly && error instanceof assert.AssertionError && !executed.trace.some(t=>t.op==="gui.click"))
        throw new ScriptRejected("no valid request");
      throw error;
    }
    const {receipt,ops}=checked;
    events.push({step,file,sha256,ops,receipt});
    return {receipt,text:executed.report.result.value};
  }
  async function observe(handle,step) {
    try {return (await run(handle,step,reader,true));}
    finally {await handle.dispose();}
  }
  async function turn(session,goal,previous,feedback,reuse) {
    const visit=await session.evaluateHandle(s=>s.open());
    const controls=await visit.evaluateHandle(({controls})=>{
      const {projection_report,...other}=controls;
      return projection_report?{...other,receipt:projection_report}:other;
    });
    try {
      const step=await visit.evaluate(v=>v.step);
      const {receipt}=await observe(await controls.evaluateHandle(c=>({receipt:c.receipt})),step+"_before");
      const {buttons:expectedButtons,task}=plan(step,receipt,goal);
      const buttons=await visit.evaluate(v=>v.available());
      assert.ok(buttons.length && buttons.every(b=>expectedButtons.includes(b)));
      const available={receipt:"observe",...Object.fromEntries(buttons.map(b=>[b,"click"]))};
      events.push({step,available:buttons,goal});
      const control=step==="entry" && goal==="prescribed_potentials" || receipt.boundary?.free===0?buttons.at(-1):buttons[0];
      // Reuse only accepted single-purpose programs in this same session.
      // Changes of step, authorization or boundary decisions never use this path.
      const cache=author && (step==="save" || step==="solve") && buttons.length===1;
      const cached=cache && !feedback && reuse.get(buttons[0]);
      const request=cached || (author?await author.write({stage:step,mission,
        task:task+" Choose one enabled button from available, then return the new receipt.",
        available,observation:{current:receipt,last:previous},feedback}):controlProgram(control));
      const prepared=await run(controls,step,request,false);
      if (prepared.receipt.phase==="boundary_mismatch") throw new ScriptRejected("Selected mask does not meet this goal");
      assert.ok(["prepared","hold_requested"].includes(prepared.receipt.phase));
      assert.notEqual(prepared.receipt.nonce,receipt.nonce);
      const expected=await visit.evaluate((v,text)=>v.confirm(text),prepared.text);
      const checked=await observe(await session.evaluateHandle(s=>s.observe()),step+"_after");
      assert.equal(checked.text,expected);
      assert.notEqual(checked.receipt.nonce,prepared.receipt.nonce);
      if (cache && !cached) reuse.set(buttons[0],request);
      console.log(goal,step,checked.receipt.phase);
      return {step,receipt:checked.receipt};
    } finally {
      await controls.dispose();
      await visit.dispose();
    }
  }
  async function study(goal,proof) {
    const maxJobs=goal==="free_potential"?3:2;
    const session=await page.evaluateHandle(grant=>window.__kyuubikiBeginFieldLese(grant),{goal,maxJobs});
    const reuse=new Map();
    try {
      let last,feedback;
      const transfers=[];
      for (let i=0;i<12;i++) {
        const progress=await session.evaluate(s=>s.status());
        assert.ok(!progress.closed && !progress.pending);
        if (progress.step==="done") {
          const rows=await session.evaluate(s=>s.results());
          assert.equal(rows.length,maxJobs);
          return {rows,transfers};
        }
        let next;
        try { next=await turn(session,goal,last,feedback,reuse); }
        catch (error) {
          if (!(error instanceof ScriptRejected) || feedback || !author) throw error;
          feedback=error.message;
          events.push({step:progress.step,correction:feedback});
          continue;
        }
        feedback=undefined;
        last=next.receipt;
        if (next.step==="transfer") transfers.push(last);
        if (next.step==="solve") await proof(last,await session.evaluate(s=>s.checkpoint().at(-1)));
      }
      throw Error("field:stage_budget");
    } catch (error) {
      const stop=await session.evaluate(s=>s.status()).catch(()=>null);
      events.push({goal,stop});
      throw error;
    } finally {
      await session.evaluate(s=>s.close()).catch(()=>{});
      await session.dispose();
    }
  }
  return {study,async close(){await carrier.close(endpoint);await bridge.close();}};
}
