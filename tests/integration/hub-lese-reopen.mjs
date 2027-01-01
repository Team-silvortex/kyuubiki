// Run while hub-lese-macos still owns its isolated services, after using
// Save report in Hub. Never supplies a model credential or issues a write.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { leseLock } from "./leselang-version.shared.mjs";
import { launchStudyBrowser } from "./hub-research.shared.mjs";
import { rackReceipts } from "./hub-lese-receipts.shared.mjs";
import { standReceipts, standExample } from "./hub-lese-stand-receipts.shared.mjs";
import { fieldReceipts } from "./hub-lese-field-receipts.shared.mjs";
import { beamReceipts } from "./hub-lese-beam-receipts.shared.mjs";

const [folder, api, previous] = process.argv.slice(2);
assert.match(folder,/^outputs\/hub-lese-[A-Za-z0-9]+$/);
if (previous) {
  assert.match(previous,/^outputs\/hub-lese-[A-Za-z0-9]{6}$/);
  assert.notEqual(previous,folder);
}
const dir = path.join(ROOT,folder);
const session = previous ? path.join(ROOT, previous) : dir;
const trial = JSON.parse(await readFile(path.join(session,"trial.json"),"utf8"));
const full = trial.mode.includes("-full");
const beam = trial.mode.includes("-beam");
const stand=trial.mode.includes("-stand");
const fourth=trial.mode.includes("-stand-four");
const tight=trial.mode.includes("-stand-tight");
const single=trial.mode.includes("-stand-single");
const envelope=stand && standExample(fourth?"fourth":tight?"tight":single?"single":"control");
assert.ok(!stand || !previous);
const held=trial.mode.includes("-held");
const field=held || trial.mode.includes("-field");
assert.ok(!field || (!previous && !beam && !full));
const file = path.join(dir,stand ? "stand-study.html" : field ? "field-transfer.html" : beam ? "beam-editor.html" : "truss-study.html");
assert.ok(!beam || (!full && !previous));
const baseline = previous && JSON.parse(await readFile(path.join(session,"project-original.json"),"utf8"));
const browser = await launchStudyBrowser();
try {
  const reopenBrowser={engine:browser.browserType().name(),version:browser.version()};
  if (trial.browser) assert.deepEqual(trial.browser,reopenBrowser);
  // WebKit's offline emulation also blocks file: navigation. Admit the exact
  // local document only, then enable offline emulation for the readback.
  const reportUrl=pathToFileURL(file).href;
  const webkit=reopenBrowser.engine==="webkit";
  const context = await browser.newContext({offline:!webkit,javaScriptEnabled:false,serviceWorkers:"block"});
  await context.route("**/*",route=>{
    const req=route.request();
    return req.url()===reportUrl && req.isNavigationRequest() && req.method()==="GET"
      ? route.continue() : route.abort("blockedbyclient");
  });
  const page = await context.newPage();
  const resources = [];
  context.on("request", r => resources.push(r.url()));
  await page.goto(reportUrl);
  if (webkit) await context.setOffline(true);
  assert.deepEqual(resources,[reportUrl]);
  assert.equal(await page.locator("script,iframe,object,embed").count(),0);
  const doc = JSON.parse(await page.locator("details pre").textContent());
  assert.equal(doc.format,stand ? "kyuubiki.stand-lese/v1" : field ? "kyuubiki.field-lese/v1" : beam ? "kyuubiki.beam-lese/v1" : "kyuubiki.truss-lese/v1");
  assert.equal(doc.progress.jobs,stand ? envelope.loadsN.length*3 : field ? (held ? 2 : 3) : beam ? 2 : full ? 48 : 24);
  assert.equal(doc.progress.phase,"done");
  assert.equal(doc.lese.version,leseLock.projectVersion);
  const stages = stand ? ["inspect","read","design","project","geometry","save","solve","design","design"] :
    field ? ["inspect","read","entry","project","save","solve","electric_transfer","heat_transfer"] : beam
    ? ["inspect","project","section","geometry","support","load","save","solve","result","resize"]
    : ["inspect","build","read",...Array(5).fill("revise"),"select"];
  assert.deepEqual(doc.lese.programs.map(p=>p.stage),stages);
  assert.ok(doc.modelCalls.length>=stages.length && doc.modelCalls.length<=stages.length+3);
  let prior=0;
  for (const {stage,round,source} of doc.lese.programs) {
    assert.ok(round>prior && doc.modelCalls[round-1]?.stage===stage);
    assert.match(source,/\bfn main\(/);
    prior=round;
  }
  assert.equal(prior,doc.modelCalls.length);
  assert.equal(await page.locator("footer code").textContent(),doc.jobGroup);
  const visible = await page.locator("main").innerText();
  for (const [label,value] of doc.readout.facts) {
    assert.ok(visible.includes(label) && visible.includes(value));
  }
  const bind = trial.mode.endsWith("-bind");
  const proof = stand ? await standReceipts(api,doc,bind,fourth||tight||single?envelope:undefined) :
    field ? await fieldReceipts(api,doc,bind,held) : beam ? await beamReceipts(api,doc,bind) : await rackReceipts(api,doc,baseline,full,bind);
  if (trial.partner) {
    const count=stand?7:beam?10:field?7:4;
    const delegated=stand?2:beam||field?2:6;
    const expected=Array(count).fill(trial.author).concat(Array(delegated).fill(trial.partner));
    if (stand) expected.push(trial.author);
    assert.deepEqual(trial.calls.map(c=>c.model),expected);
    assert.deepEqual(doc.modelCalls.map(c=>c.model),expected);
    assert.ok(visible.includes(trial.author+" × "+count+" → "+trial.partner+" × "+delegated+
      (stand?" → "+trial.author+" × 1":"")));
    assert.ok(!doc.lese.programs.some(p=>p.source.includes("@next-model")));
  }
  if (stand && trial.mode.startsWith("--fixture")) {
    assert.equal(doc.modelCalls.length,10);
    assert.equal(doc.modelCalls[8].repair,"sections");
    assert.equal(doc.best,tight?null:fourth?3:1);
    assert.deepEqual(doc.designs.map(d=>d.passes),[!tight && !fourth,single,!tight]);
    if (tight) assert.equal(proof.oracle.feasible,0);
    if (single) {
      assert.deepEqual(doc.designs.map(d=>d.volumeCm3),[6,6,6]);
      assert.equal(proof.overheadPercent,0);
    }
  } else if (field && trial.mode.startsWith("--fixture")) {
    assert.equal(doc.modelCalls.length,9);
    assert.equal(doc.modelCalls[3].repair,"boundary_mismatch");
  } else if (beam && trial.mode.startsWith("--fixture")) {
    assert.equal(doc.input.forceN,trial.entry==="home-request"?-5:-3);
    assert.equal(proof.best,trial.entry==="home-request"?5.8:4.9);
    assert.equal(doc.modelCalls.length,12);
  } else if (trial.partner) {
    assert.equal(doc.modelCalls.length,10);
    assert.equal(doc.best,proof.best);
    assert.ok(doc.best && doc.designs[doc.best-1].pass);
    assert.equal(doc.designs[0].pass,false);
    assert.equal(doc.designs[1].pass,true);
    assert.equal(doc.designs[1].design.bars[0][2],full?32:30);
    assert.ok(doc.designs[doc.best-1].volumeCm3<doc.designs[1].volumeCm3);
    for (const program of doc.lese.programs.slice(4,8)) assert.match(program.source,/edits_mm2/);
  } else if (trial.mode.startsWith("--fixture")) {
    assert.equal(doc.best,full ? 4 : 5);
    assert.equal(doc.designs[4].pass,!full);
    assert.equal(doc.designs[3].pass,true);
  }
  assert.deepEqual(Object.keys(proof.workers).sort(),trial.builds.map(w=>"rust-agent-rpc@"+w.id).sort());
  const planner = beam || field || stand ? doc.lese : doc.planner;
  const meta = {
    reopenBrowser,
    ...(trial.partner && {partner:trial.partner,models:doc.modelCalls.map(c=>c.model)}),
    mode:trial.mode,model:planner.model,protocol:planner.protocol,version:doc.lese.version,
    sha256:createHash("sha256").update(await readFile(file)).digest("hex"),
    jobs:doc.progress.jobs,accepted:doc.lese.programs.length,calls:doc.modelCalls.length,bound:proof.archived,
    requestMs:doc.modelCalls.reduce((s,c)=>s+c.ms,0),
    workers:proof.workers,errors:proof.maxError,best:proof.best,unchangedProject:proof.unchangedProject,
  };
  await page.screenshot({path:path.join(dir,"reopened.png"),fullPage:true});
  assert.deepEqual(resources,[reportUrl]);
  await writeFile(path.join(dir,"independent.json"),JSON.stringify({...proof,meta},null,2)+"\n",
    {flag:"wx",mode:0o600});
  console.log(meta);
} finally {
  await browser.close();
}
