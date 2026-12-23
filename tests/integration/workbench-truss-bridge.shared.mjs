import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { leseWorker } from "./leselang-version.shared.mjs";
import { checkLeseReceipt, routeLeselangBridge, runGrantedLese } from "./leselang-browser-bridge.shared.mjs";
import { extractProgram, physicalCard, rejection, sha } from "./workbench-truss-author.shared.mjs";

async function grantBudget(page, frontend, mark, brief) {
  const writes = [], errors = [];
  let allowed = 0;
  page.on("pageerror", e => errors.push(e.name + ": " + e.message.slice(0,160)));
  page.on("dialog", async d => { errors.push("Unexpected dialog"); await d.dismiss(); });
  await page.route("**/*", route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== frontend) return route.abort();
    if (req.method()==="POST" && url.pathname==="/api/v1/security-events") {
      mark("audit",{});
      return route.continue();
    }
    if (!["GET","HEAD"].includes(req.method())) {
      const i = writes.length;
      const routePattern = i===0 ? /^projects$/ : i===1 ? /^projects\/[\w-]+\/models$/ :
        i%2===0 ? /^fem\/truss-2d\/jobs$/ : /^models\/[\w-]+\/versions\/after\/[\w-]+$/;
      if (req.method()!=="POST" || i>=allowed || !url.pathname.startsWith("/api/v1/") ||
          !routePattern.test(url.pathname.slice(8))) {
        errors.push("Unexpected write " + req.method() + " " + url.pathname);
        return route.abort();
      }
      writes.push({path:url.pathname,body:req.postDataJSON()});
      mark("write",{path:url.pathname});
    }
    return route.continue();
  });
  return { writes, errors,
    enable(round) {
      assert.equal(allowed,writes.length);
      assert.ok(round>=1 && round<=brief.calls);
      allowed = 1 + 2 * round * brief.forcesN.length;
    },
    check() { assert.deepEqual(errors,[]); assert.equal(writes.length,allowed); },
  };
}

function follow(session,page,snap,mark) {
  let last;
  const capture = new Set();
  return async function confirm(value) {
    const commit = session.evaluate((s,text)=>s.confirm(text),value);
    let observing = true;
    const watch = (async () => {
      while (observing) {
        const status = await session.evaluate(s=>s.status());
        if (status.step && JSON.stringify(status)!==last) {
          last = JSON.stringify(status);
          mark("editor",status);
          const {step,round,caseIndex} = status;
          if (status.phase==="confirmed" && caseIndex===0 && ["geometry","readback"].includes(step)) {
            const name = "design-"+round+"-"+step;
            if (!capture.has(name)) { capture.add(name); await snap(name); }
          }
        }
        await page.waitForTimeout(100);
      }
    })();
    await Promise.all([commit.finally(()=>{ observing=false; }), watch]);
  };
}

async function runPrograms({session,bridge,carrier,endpoint,author,confirm,fence,snap,mark}) {
  const {brief} = author;
  const history = [], assets = [];
  let reader, repair, failures = 0;
  for (let i=0; i<24; i++) {
    const stage = await session.evaluate(s=>s.next);
    if (stage==="done") break;
    assert.ok(stage,"Grant lost; reconcile before proceeding");
    const fan = stage==="build" && (repair?.reason==="crossing_members" || repair?.priorIssues.includes("crossing_members"));
    const controls = await session.evaluateHandle(async (s,fan)=>{
      await s.ready();
      return s.controls(fan ? "fan_mm2" : "members");
    },!!fan);
    try {
      const available = await controls.evaluate(group => Object.fromEntries(Object.entries(group)
        .map(([name,c])=>[name,c.click ? "click" : c.setText ? "set_text" : "read"])));
      const read = stage==="read", reuse = read && !!reader;
      if (!reuse) mark("request",{stage,attempt:failures+1});
      const source = reuse ? reader : await author.write({
        stage,available,history,repair,
      });
      const call = author.usage.length;
      await session.evaluate(s=>s.ready());
      let program, verified;
      try {
        program = extractProgram(source);
        const execution = await runGrantedLese({controls,carrier,endpoint,sdk:bridge.sdk,program});
        verified = checkLeseReceipt(execution,read);
        const {receipt,ops} = verified;
        if (receipt.status==="invalid") throw Error(receipt.issue);
        if (!read) {
          assert.equal(receipt.status,"prepared");
          assert.equal(receipt.stage,stage);
          assert.equal(ops.find(([op])=>op==="gui.click")[1],stage==="select" ? "finish" : "run_cases");
        }
        verified.text = execution.report.result.value;
      } catch (error) {
        fence.check();
        const reason = rejection(error,program??source);
        const repeated = source===repair?.source;
        mark("rejected",{stage,call,reason,repeated,writes:fence.writes.length});
        if (reuse || ++failures>=5 || (repeated && repair.repeated) ||
            !(await session.evaluate(s=>s.status().active))) throw error;
        const crossing = reason==="crossing_members" ? verified?.receipt.crossing : undefined;
        repair = {reason,source,repeated,crossing,priorIssues:repair ? [...repair.priorIssues,repair.reason] : []};
        continue;
      }
      repair = undefined;
      failures = 0;
      const {receipt,ops,text} = verified;
      fence.check();
      if (!reuse) {
        const name = "Stage"+String(assets.length+1).padStart(2,"0")+"-"+stage+".lese";
        assets.push({name,source:program});
        if (read) reader = program;
      }
      // Save only the numeric fields the accepted script actually set. Do
      // not infer edits from its source, or persist the grant's nonce.
      const fields = await controls.evaluate(group=>Object.fromEntries(Object.entries(group)
        .filter(([,c])=>c.setText && c.read().value)
        .map(([k,c])=>[k,JSON.parse(c.read().value)])));
      mark("program",{stage,call:reuse ? null : call,sha256:sha(program),reuse,ops,fields});
      if (!read && stage!=="select") fence.enable(history.length+1);
      // A failure past this point can mean a committed write. Never retry.
      await confirm(text);
      fence.check();
      if (read) {
        assert.equal(receipt.round,history.length+1);
        const evidence = physicalCard(receipt,brief);
        history.push(evidence);
        mark("measured",evidence);
        await snap("design-"+history.length+"-complete");
      }
    } finally { await controls.dispose(); }
  }
  assert.equal(history.length,brief.calls);
  const doc = await session.evaluate(s=>s.result());
  assert.deepEqual(doc.brief,brief);
  assert.equal(doc.designs.length,history.length);
  doc.jobGroup = doc.designs[0].results[0].projectId;
  doc.designs.forEach((d,i)=>{ d.number=i+1; });
  return {doc,assets,writes:fence.writes,history};
}

export async function authorStudy(page,frontend,root,author,snap,mark) {
  const {brief} = author;
  const dist = path.join(root,"packages/javascript/dist");
  const { createNodeAgentTransport } = await import(pathToFileURL(path.join(dist,"node/index.js")));
  const fence = await grantBudget(page,frontend,mark,brief);
  const bridge = await routeLeselangBridge(page,frontend,dist);
  const carrier = createNodeAgentTransport({executable:leseWorker(root),catalog:raw=>raw});
  const endpoint = {window:"workbench",epoch:randomUUID()};
  let session;
  try {
    await page.goto(frontend+"/research/truss?newProject=manual&study=truss-lese&desktopLanguage=zh",
      {waitUntil:"networkidle",timeout:45000});
    await page.waitForFunction(()=>window.__kyuubikiBeginTrussLese &&
      window.__kyuubikiGui?.state().projectCatalogLoaded && window.__kyuubikiGui.state().healthStatus==="ok");
    await snap("00-blank");
    session = await page.evaluateHandle(spec=>window.__kyuubikiBeginTrussLese(spec),brief);
    fence.check();
    mark("blank",{projects:await page.evaluate(()=>window.__kyuubikiGui.state().projectCount)});
    const confirm = follow(session,page,snap,mark);
    const result = await runPrograms({session,bridge,carrier,endpoint,author,confirm,fence,snap,mark});
    const winner = page.locator('[data-editor-mode="done"] [data-truss-best]');
    await winner.waitFor({timeout:5000});
    assert.equal(await winner.getAttribute("data-truss-best"),String(result.doc.best??"none"));
    await snap("completed");
    return result;
  } catch (error) {
    mark("stopped",{writes:fence.writes.length,errors:fence.errors,
      state:await session?.evaluate(s=>s.status()).catch(()=>null)});
    throw error;
  } finally {
    await session?.evaluate(s=>s.close()).catch(()=>{});
    await carrier.close(endpoint);
    await bridge.close();
  }
}
