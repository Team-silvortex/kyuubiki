// Post-study control, not a model proposal. Never writes to the studied library.
// node tests/integration/hub-lese-holdout.mjs outputs/hub-lese-XXXXXX [forwarded-port peer-sha256]
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { withStudyServices } from "./hub-research-live.shared.mjs";
import { checkInput, mixedSolution, uniformBenchmark } from "./hub-truss-check.shared.mjs";

const [folder, port, sha256] = process.argv.slice(2);
assert.match(folder, /^outputs\/hub-lese-[a-zA-Z0-9]{6}$/);
assert.equal(Boolean(port), Boolean(sha256));
const parent = path.join(ROOT,folder);
assert.equal(await realpath(parent),path.join(await realpath(ROOT),folder));
const source = JSON.parse(await readFile(path.join(parent,"independent.json"),"utf8"));
const html = await readFile(path.join(parent,"truss-study.html"),"utf8");
assert.equal(createHash("sha256").update(html).digest("hex"),source.meta.sha256);
const raw = html.split("<pre>")[1].split("</pre>")[0];
const doc = JSON.parse(raw.replaceAll("&quot;",'"').replaceAll("&lt;","<")
  .replaceAll("&gt;",">").replaceAll("&amp;","&"));
const {brief, designs} = doc;
assert.equal(doc.format,"kyuubiki.truss-lese/v1");
assert.equal(doc.jobGroup,source.jobGroup);
assert.deepEqual(brief,source.brief);
assert.equal(doc.best,source.best);
assert.deepEqual(designs.map(d=>d.design),source.designs.map(d=>d.design));
assert.equal(designs.length,6);
assert.equal(brief.forcesN.length,4);
assert.ok(brief.additionalLoadsN.every(loads=>loads.length===2));
const sweep = {...brief,forcesN:[...brief.forcesN,...brief.forcesN.map(([x,y])=>[-x,y])],
  additionalLoadsN:[...brief.additionalLoadsN,...brief.additionalLoadsN]};
const corners = sweep.forcesN.map(([x],i)=>[x,...sweep.additionalLoadsN[i].map(load=>load[2])]);
assert.equal(new Set(corners.map(String)).size,8);
for (const index of [0,1,2]) assert.equal(new Set(corners.map(c=>c[index])).size,2);
const out = await mkdtemp(path.join(parent,"holdout-"));
const full = uniformBenchmark(designs[0].design,sweep);
const stocks = [...new Set([source.uniformOnFirstTopology.stockAreaMm2, full.stockAreaMm2].filter(Boolean))];
const variants = designs.map(d=>({label:"proposal-"+d.number, design:d.design, volumeCm3:d.volumeCm3,
  declared:d.results.map(({jobId, maxMm,peakMPa,energyJ},i)=>({case:i+1,jobId,maxMm,peakMPa,energyJ}))}));
for (const area of stocks) {
  assert.ok(brief.sectionStockMm2.includes(area));
  const base = designs[0].design;
  const design = {...base,bars:base.bars.map(([i,j])=>[i,j,area])};
  const volumeCm3 = design.bars.reduce((v,[i,j])=>v+area*Math.hypot(
    base.nodes[i][0]-base.nodes[j][0],base.nodes[i][1]-base.nodes[j][1])/1000,0);
  variants.push({label:"uniform-"+area,design,volumeCm3,declared:[]});
}

function inputFor(design,force,added) {
  const nodes = design.nodes.map(([x,y],i)=>{
    const [load_x,load_y] = i===design.loadNode ? force : added.find(([k])=>k===i)?.slice(1) ?? [0,0];
    return {id:"N"+i,x:x/1000,y:y/1000,load_x,load_y,fix_x:i===design.pin,fix_y:i===design.pin||i===design.roller};
  });
  const elements = design.bars.map(([node_i,node_j,area],i)=>({
    id:"B"+i,node_i,node_j,area:area/1e6,youngs_modulus:design.modulusGPa*1e9,
  }));
  return {nodes,elements};
}

const seen = new Set(designs.flatMap(d=>d.results.map(r=>r.jobId)));
assert.equal(seen.size,24);
async function solve(api,design,k) {
  const force=sweep.forcesN[k], added=sweep.additionalLoadsN[k];
  const input=inputFor(design,force,added);
  checkInput(input,design,force,added);
  const options={redirect:"error",credentials:"omit",signal:AbortSignal.timeout(30000)};
  const response=await fetch(api+"/api/v1/fem/truss-2d/jobs",{...options,method:"POST",
    headers:{"content-type":"application/json"},body:JSON.stringify(input)});
  assert.equal(response.status,202);
  const {job:{job_id:id}}=await response.json();
  assert.ok(id && !seen.has(id));
  seen.add(id);
  for (let i=0;i<150;i++) {
    const receipt=await fetch(api+"/api/v1/jobs/"+encodeURIComponent(id),options);
    assert.equal(receipt.status,200);
    const {job,result}=await receipt.json();
    assert.equal(job.job_id,id);
    if (job.status==="completed") {
      assert.match(job.worker_id,/^rust-agent-rpc@owned-live-(agent|peer)$/);
      checkInput(result.input,design,force,added);
      const values={maxMm:result.max_displacement*1000,peakMPa:result.max_stress/1e6,
        energyJ:result.total_strain_energy,stressesMPa:result.elements.map(e=>e.stress/1e6)};
      const error=mixedSolution(design,force,values,result,added);
      return {case:k+1,jobId:id,worker:job.worker_id,...values,error};
    }
    assert.ok(["queued","preprocessing","partitioning","solving","postprocessing"].includes(job.status),job.status);
    await delay(100);
  }
  throw Error("No completion receipt. Submission will not be retried: "+id);
}

await withStudyServices(async({api,builds})=>{
  const workers={}, maxError={displacementMm:0,stressMPa:0,energyJ:0};
  const comparisons=[];
  for (const {label,design,volumeCm3,declared} of variants) {
    const rows=declared.slice();
    for (let k=declared.length;k<8;k++) {
      const row=await solve(api,design,k);
      rows.push(row);
      workers[row.worker]=(workers[row.worker]??0)+1;
      for(const key of Object.keys(maxError)) maxError[key]=Math.max(maxError[key],row.error[key]);
    }
    const summary = cases=>{
      const maxMm=Math.max(...cases.map(r=>r.maxMm)), peakMPa=Math.max(...cases.map(r=>r.peakMPa));
      return {maxMm,peakMPa,pass:maxMm<=brief.displacementMm&&peakMPa<=brief.stressMPa,
        worstDisplacement:cases.find(r=>r.maxMm===maxMm).case,worstStress:cases.find(r=>r.peakMPa===peakMPa).case};
    };
    const initial=summary(rows.slice(0,4)), complete=summary(rows);
    comparisons.push({label,volumeCm3,initial,complete,design,rows});
    console.log(label,volumeCm3.toFixed(3),initial.pass,complete.pass,complete.maxMm.toFixed(6),complete.peakMPa.toFixed(6));
  }
  assert.equal(Object.keys(workers).length,2);
  assert.equal(seen.size-24,24+8*stocks.length);
  const report={format:"kyuubiki.test.truss-holdout/v1",source:source.meta.sha256,originalProject:doc.jobGroup,
    builds,workers,newJobs:seen.size-24,maxError,brief:sweep,declaredCases:[1,2,3,4],heldOutCases:[5,6,7,8],comparisons};
  await writeFile(path.join(out,"results.json"),JSON.stringify(report,null,2)+"\n",{flag:"wx",mode:0o600});
  console.log(JSON.stringify({output:path.relative(ROOT,out),workers,maxError}));
},{peer:port ? {port:Number(port),sha256} : undefined});
