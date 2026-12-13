import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

// Live mode uses the official SDK process, including an ungraceful stop.
// Ordinary browser CI needs no installed solver, native dialog or Rust build.
function remounted(a,target,steps) {
  if (a.target_nm!==target)
    return steps.at(-1).history.find(h=>h.action.target_nm===a.target_nm && h.action.span_mm===a.span_mm && h.action.level===a.level).reading;
  const [t,e]=target===3701000 ? [3.704,196] : [3.724,202];
  const f=[0.7501,2.3998,3.0005][a.level-1], l=a.span_mm;
  const at=x=>Math.round(10*f*(2*x*x*(3*l-x)/(25*t**3*e)+6+10*l*x/250**2))/10;
  return {force_n:f,probe_um:at(l*a.probe_pct/100),tip_um:at(l)};
}

function host(input,steps,live) {
  const root = mkdtempSync(join(tmpdir(),"study-log-"));
  const directory = join(root,"Kyuubiki-sequence-test");
  const cli = "sdks/rust/target/debug/examples/cantilever_lab_pilot";
  const run = (mode,params) => JSON.parse(execFileSync(cli,["--sequence-"+mode,directory],
    {input:JSON.stringify(params),encoding:"utf8",timeout:10000}));
  let log, writer, lines, count=0, target;
  return {
    get count(){return count;},
    get current(){return log;},
    create({input:template,sensorNm,manual}) {
      assert.deepEqual(template,input);
      assert.equal(sensorNm,100);
      assert.deepEqual(manual.thickness_mm,input.specimens.map(s=>s.thickness_mm));
      if (live) {
        log = run("new",{input,sensor_nm:sensorNm,manual});
      } else {
        const plan = structuredClone(input);
        for (const s of plan.specimens) {
          s.source = "manual";
          for (const span of s.spans) {
            for (const key of ["loads_n","probe_um","tips_um"]) span[key].fill(0);
          }
        }
        log = {input:plan,report:steps[0],revision:"f".repeat(64),baseline:null,checks:[]};
      }
      assert.equal(log.input.specimens[0].source,"manual");
      assert.deepEqual(log.input.specimens[1].spans[0].tips_um,[0,0,0]);
      return {directory,log};
    },
    plan({revision,upgrade,stress}) {
      assert.equal(revision,log.revision);
      const flag=stress ? "--sequence-robust-supplement" : "--sequence-supplement";
      // Keep the browser event loop free while the SDK evaluates corners.
      return new Promise((resolve,reject)=>{
        const child=execFile(cli,[flag,directory,revision],{encoding:"utf8",timeout:60000},
          (err,stdout)=>err ? reject(err) : resolve(stdout));
        child.stdin.on("error",reject);
        child.stdin.end(JSON.stringify(stress ? {upgrade,stress} : upgrade));
      }).then(JSON.parse);
    },
    async append({entry}) {
      const check = entry.baseline;
      if (check) {
        assert.equal(entry.revision,log.revision);
        assert.equal(entry.after_step,count);
        assert.equal(check.kind,"same_mount");
      } else if (entry.restart || target) {
        const a=entry.restart ?? entry.supplement?.fit ?? log.report.next;
        if (entry.restart) {
          assert.deepEqual(a,log.baseline.restart.first);
          assert.equal(entry.after_step,count);
          target=a.target_nm;
        } else if (entry.supplement) {
          assert.deepEqual([a.span_mm,a.probe_pct,entry.supplement.sensor_nm,entry.supplement.top_up],[125,10,100,11]);
        } else assert.deepEqual(entry.action,a);
        assert.equal(entry.revision,log.revision);
        assert.deepEqual(entry.reading,remounted(a,target,steps));
      } else {
        assert.deepEqual(entry,{revision:log.revision,action:log.report.next,reading:steps[count+1].history[count].reading});
      }
      if (live) {
        if (!writer) {
          writer = spawn(cli,["--sequence-append",directory],{stdio:["pipe","pipe","inherit"]});
          lines = createInterface({input:writer.stdout})[Symbol.asyncIterator]();
        }
        writer.stdin.write(JSON.stringify(entry)+"\n");
        log = JSON.parse((await lines.next()).value);
      } else if (check) {
        const verdict=check.before_um[0] ? "rezero" : "compatible";
        const report={...log.report,spent:log.report.spent+8,remaining:log.report.remaining-8};
        const receipt={after_step:count,baseline:check,cost:8,spent:report.spent,verdict,residual_um:[0,0]};
        log={...log,report,revision:String(log.checks.length+1).repeat(64),checks:[...log.checks,receipt],
          baseline:verdict==="compatible" ? null : log.baseline};
      } else log = {...log,revision:"b".repeat(64),report:steps[count+1]};
      if (!check) count++;
      if (target) {
        assert.equal(count,log.report.history.length);
        assert.equal(log.report.batches.length,2);
        return log;
      }
      const expected=structuredClone(steps[count]);
      for (const c of log.checks) {
        expected.spent+=c.cost;
        expected.remaining-=c.cost;
        for (const h of expected.history.slice(c.after_step)) h.spent+=c.cost;
      }
      assert.deepEqual(log.report,expected);
      return log;
    },
    async interrupt() {
      if (!live) return;
      const exited = once(writer,"exit");
      assert.ok(writer.kill("SIGKILL"));
      const [code,signal] = await exited;
      assert.ok(signal==="SIGKILL" || (process.platform==="win32" && code!==0));
      writer = null;
    },
    open() {
      const saved = live ? run("resume") : {...log,baseline:{after_step:count,cost:8,reserve:47,shortfall:0,remount:false}};
      assert.deepEqual({...saved,baseline:null},{...log,baseline:null});
      if (saved.report.next) assert.equal(saved.baseline.after_step,count);
      log=saved;
      return {directory,log};
    },
    async close() {
      if (writer && writer.exitCode===null && writer.signalCode===null) {
        const exited=once(writer,"exit");
        writer.stdin.end();
        await exited;
      }
      rmSync(root,{recursive:true,force:true});
    },
  };
}

async function bind(page,server,id) {
  await page.exposeFunction(id,(name,args)=>server[name](args));
  await page.evaluate(id=>{
    const core=window.__TAURI__.core, saved=core.invoke;
    core.invoke=(cmd,args)=>{
      const name={create_study_log:"create",append_study_log:"append",open_study_log:"open",plan_study_supplement:"plan"}[cmd];
      if (name) return window[id](name,args);
      if (id==="logFresh" && cmd==="study_agent") throw new Error("offline");
      return saved(cmd,args);
    };
  },id);
}

async function enter(page,steps,n) {
  const s=id=>page.locator("#sequence-"+id);
  const u=steps[n].history.at(-1).reading;
  for (const [id,v] of [["probe",u.probe_um],["tip",u.tip_um],["force",u.force_n]]) {
    assert.equal(await s(id).inputValue(),"");
    await s(id).fill(String(v));
  }
  await s("submit").click();
  await s("status").getByText("#"+n+" ·",{exact:false}).waitFor();
}

async function measureBaseline(page,reference,drift,loose=false) {
  const b=id=>page.locator("#baseline-"+id);
  await b("same").check();
  await b("force").fill(String(reference.force_n));
  for (const point of ["probe","tip"]) {
    const offset=drift ? (point==="probe" ? 0.6 : -0.4) : 0;
    for (const row of ["before","after"]) await b(row+"-"+point).fill(String(offset));
    const extra=loose ? (point==="probe" ? 0.4 : 1) : 0;
    await b("loaded-"+point).fill(String(+(reference[point+"_um"]+offset+extra).toFixed(6)));
  }
  await page.locator("#sequence-verify").click();
}

async function newBatch(page,server,steps,n) {
  const s=id=>page.locator("#sequence-"+id);
  const {report,baseline:{restart}}=server.current;
  assert.deepEqual([restart.retained,restart.excluded],[3,1]);
  await s("restart").click();
  await s("cancel").click();
  assert.equal(server.count,n);
  await s("restart").click();
  assert.ok(await s("begin").isDisabled());
  await page.locator("#baseline-new").check();
  const target=restart.first.target_nm;
  let a=restart.first;
  while (a) {
    const u=remounted(a,target,steps), count=server.count;
    for (const [id,v] of [["force",u.force_n],["probe",u.probe_um],["tip",u.tip_um]]) await s(id).fill(String(v));
    await s(count===n ? "begin" : "submit").click();
    await s("status").getByText("#"+(count+1)+" ·",{exact:false}).waitFor();
    a=server.current.report.next;
  }
  const final=server.current.report;
  assert.deepEqual(final.history.slice(0,n),report.history);
  assert.equal(final.remaining,2);
  assert.equal(final.state,n===9 ? "budget_stop" : "complete");
  assert.match(await s("decision").innerText(),n===9 ? /\+11.*0\.16705 < 0\.2 GPa/s : /满足约束/);
  await server.interrupt();
  await s("back").click();
  await page.locator("#sweep-resume").click();
  await s("history").click();
  const fixtures=s("ledger").locator(".sequence-fixture");
  assert.equal(await fixtures.count(),2);
  assert.match(await fixtures.first().innerText(),/批次 1.*保留组数 3.*仅留档 1/s);
  assert.match(await fixtures.last().innerText(),n===9 ? /批次 2.*5\.795.*6\.226/s : /批次 2.*5\.678.*6\.363/s);
  const dialog=page.locator("#first-study");
  assert.ok(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1));
  if (n===9 && process.env.KYUUBIKI_LOG_BATCH_IMAGE) await dialog.screenshot({path:process.env.KYUUBIKI_LOG_BATCH_IMAGE});
  if (n===9) await supplement(page,server,dialog);
}

async function supplement(page,server,dialog) {
  const s=id=>page.locator("#sequence-"+id);
  const before=server.current;
  await s("return").click();
  for (const cancel of [true,false]) {
    await s("supplement").click();
    if (!cancel) {
      await s("stress").check();
      await s("noise").fill("101");
      await s("forecast").click();
      assert.equal(await s("forecast-summary").count(),0);
      await s("noise").fill("100");
      await s("forecast").click();
      await s("choose-0").waitFor({timeout:60000});
      assert.match(await s("forecast-summary").innerText(),/0 \/ 90.*无方案全通过/s);
      assert.equal(await s("comparison").locator("button:enabled").count(),0);
      await s("edit-quote").click();
      assert.equal(server.current,before);
      await s("noise").fill("50");
      await s("drift").fill("0.25");
    }
    await s("forecast").click();
    await s("choose-0").waitFor({timeout:60000});
    const summary=await s("forecast-summary").innerText();
    assert.match(summary,/原测点方案.*225 mm.*45 mm.*0\.16705.*13.*\+11/s);
    assert.match(summary,cancel ? /11 \/ 90/ : /4 \/ 90/);
    if (!cancel) {
      const row=s("comparison").locator("tbody tr").first();
      assert.match(await row.innerText(),/125\s+12\.5\s+100\s+0\.2288\s+129 \/ 129\s+\+11/);
      await s("edit-quote").click();
      await s("dl").fill("0.025");
      await s("forecast").click();
      await s("choose-0").waitFor({timeout:60000});
      assert.match(await s("forecast-summary").innerText(),/0\.025 mm.*2 \/ 90.*13.*\+11/s);
      assert.match(await row.innerText(),/125\s+12\.5\s+100\s+0\.2280\s+257 \/ 257\s+\+11/);
      if (process.env.KYUUBIKI_LOG_STRESS_IMAGE) await dialog.screenshot({path:process.env.KYUUBIKI_LOG_STRESS_IMAGE});
    }
    assert.ok(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1));
    if (cancel) {
      if (process.env.KYUUBIKI_LOG_SUPPLEMENT_IMAGE) await dialog.screenshot({path:process.env.KYUUBIKI_LOG_SUPPLEMENT_IMAGE});
      await s("all").click();
      await s("more").click();
      assert.ok(await s("choose-11").isDisabled());
      await s("all").click();
    }
    await s("choose-0").click();
    assert.ok(await s("submit").isDisabled());
    if (cancel) await s("cancel").click();
    assert.equal(server.current,before);
  }
  await page.locator("#baseline-new").check();
  for (const [n,f,x,t] of [[16,2.3998,16,92.3],[17,3.0005,20.1,115.4]]) {
    for (const [id,v] of [["force",f],["probe",x],["tip",t]]) await s(id).fill(String(v));
    await s("submit").click();
    await s("status").getByText("#"+n+" ·",{exact:false}).waitFor();
    assert.match(await s("status").innerText(),n===16 ? /187 \/ 4/ : /191 \/ 0/);
    assert.equal(server.current.report.evidence[1].passed,n===17);
  }
  await server.interrupt();
  await s("back").click();
  await page.locator("#sweep-resume").click();
  assert.match(await s("decision").innerText(),/满足约束.*0\.42902/s);
  assert.deepEqual(server.current.report.history.slice(0,15),before.report.history);
  assert.equal(server.current.report.supplements.length,1);
}

export async function checkLog(page,steps,input,narrow) {
  const live = process.env.KYUUBIKI_RESOURCE_LIVE==="1";
  const server = host(input,steps,live);
  let fresh;
  try {
    await bind(page,server,narrow ? "logSmall" : "logWide");
    const s=id=>page.locator("#sequence-"+id);
    await s("manual").click();
    await s("create").click();
    assert.equal(await s("setup").count(),1);
    for (const [i,sample] of input.specimens.entries()) {
      await s("thickness-"+i).fill(String(sample.thickness_mm));
    }
    await s("error").fill(String(input.specimens[0].force_error_n));
    await s("create").click();
    await s("submit").click();
    assert.equal(server.count,0);
    const loose=live && process.env.KYUUBIKI_LOG_LOOSE==="1";
    const n=live ? (loose && narrow ? 4 : 9) : 1;
    for (let i=1;i<=n;i++) await enter(page,steps,i);
    const status = await s("status").innerText();
    await server.interrupt();
    await s("back").click();
    fresh = await page.context().browser().newPage({viewport:page.viewportSize()});
    fresh.setDefaultTimeout(5000);
    await fresh.goto(page.url(),{waitUntil:"domcontentloaded"});
    if (await fresh.locator(".viewer__back-button").isVisible()) await fresh.locator(".viewer__back-button").click();
    await fresh.locator("#desktop-settings-open").click();
    await fresh.locator("#shell-language-select").selectOption("zh");
    await fresh.locator("#desktop-settings > button").click();
    await bind(fresh,server,"logFresh");
    await fresh.locator("#open-study").click();
    await fresh.locator("#study-sweep").click();
    await fresh.locator("#sweep-resume").click();
    const dialog=fresh.locator("#first-study");
    assert.equal(await dialog.locator("#sequence-status").innerText(),status);
    const decision=dialog.locator("#sequence-decision");
    assert.match(await decision.innerText(),/基准复测/);
    assert.equal(await dialog.locator("#sequence-submit").count(),0);
    await fresh.locator("#sequence-changed").click();
    await fresh.locator("#sequence-cancel").click();
    assert.ok(await fresh.locator("#sequence-verify").isDisabled());
    assert.equal(server.count,n);
    assert.match(await dialog.innerText(),/手工读数/);
    assert.ok(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1));
    const image=narrow ? process.env.KYUUBIKI_LOG_NARROW : process.env.KYUUBIKI_LOG_IMAGE;
    if (image) await dialog.screenshot({path:image});
    const ref=steps[n].history.at(-1).reading;
    if (loose) {
      await measureBaseline(fresh,ref,false,true);
      await decision.getByText("不能沿用",{exact:false}).waitFor();
      await server.interrupt();
      await fresh.locator("#sequence-back").click();
      await fresh.locator("#sweep-resume").click();
      await decision.getByText("不能沿用",{exact:false}).waitFor();
      assert.equal(server.count,n);
      assert.match(await dialog.innerText(),narrow ? /114 \/ 66.*0.4 \/ 1 µm/s : /144 \/ 36.*0.4 \/ 1 µm/s);
      assert.equal(await dialog.locator("#sequence-verify, #sequence-submit").count(),0);
      if (!narrow && process.env.KYUUBIKI_LOG_STOP_IMAGE) await dialog.screenshot({path:process.env.KYUUBIKI_LOG_STOP_IMAGE});
      await newBatch(fresh,server,steps,n);
      return;
    }
    if (!narrow) {
      await measureBaseline(fresh,ref,true);
      await decision.getByText("零点偏移",{exact:false}).waitFor();
      if (process.env.KYUUBIKI_LOG_DRIFT_IMAGE) await dialog.screenshot({path:process.env.KYUUBIKI_LOG_DRIFT_IMAGE});
      assert.equal(await dialog.locator("#sequence-submit").count(),0);
      assert.equal(server.count,n);
    }
    await measureBaseline(fresh,ref,false);
    await dialog.getByText("与原装夹相符",{exact:false}).waitFor();
    if (!narrow && process.env.KYUUBIKI_LOG_PASS_IMAGE) await dialog.screenshot({path:process.env.KYUUBIKI_LOG_PASS_IMAGE});
    if (live) assert.match(await decision.innerText(),/3.728 mm.*2.4 N/s);
    const draft = fresh.locator("#sequence-force");
    await draft.fill("2.39");
    await fresh.locator("#sequence-history").click();
    assert.equal(await fresh.locator("#sequence-ledger details").count(),narrow ? 1 : 2);
    assert.equal(await fresh.locator("#sequence-ledger > div").count(),n);
    await fresh.locator("#sequence-return").click();
    assert.equal(await draft.inputValue(),"2.39");
    await draft.fill("");
    assert.equal(server.count,n);
    if (live) {
      await enter(fresh,steps,10);
      await enter(fresh,steps,11);
      assert.match(await dialog.innerText(),narrow ? /152 \/ 28.*第三档相符/s : /160 \/ 20.*第三档相符/s);
      assert.equal(await dialog.locator("#sequence-submit").count(),0);
    }
  } finally {
    await fresh?.close();
    await server.close();
  }
}
