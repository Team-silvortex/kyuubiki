import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { harnessDocument } from "../../apps/hub-gui/ui/hub-harness-report.js";
import { observeComparison, verifyComparison } from "./hub-harness-comparison.shared.mjs";
import { checkpointPrograms, dataProgram } from "../../apps/hub-gui/ui/shared/harness-checkpoint.js";
import { solverInput } from "../../apps/hub-gui/ui/shared/harness-tools.js";
import { auditCheckpoint, auditReport, offlineReadback, auditUnarchivedTrials, inputs, sizes } from "./hub-harness-cold-audit.shared.mjs";

// In-memory receipts for the six fixed inputs. No archived program is run.
function sample(input,i) {
  const [h,a,b]=sizes[i], d=Math.hypot(320,h), trial=i+1;
  const ux=120*320**2/(69000*a*h), uy=-120*(320**3/a+d**3/b)/(69000*h**2);
  const readings=[[0,0,0],[0,0,0],[ux/1000,uy/1000,0]];
  const payload=solverInput(input);
  const nodes=payload.nodes.map((p,index)=>{
    const [ux,uy,uz]=readings[index];
    return {...p,index,ux,uy,uz};
  });
  const elements=payload.elements.map(({node_i,node_j,area},index)=>{
    const axial_force=120*(index?-d:320)/h, stress=axial_force/area, strain=stress/69e9;
    return {index,node_i,node_j,length:(index?d:320)/1000,axial_force,stress,strain,strain_energy_density:stress*strain/2};
  });
  const metrics={max_displacement:Math.hypot(ux,uy)/1000,max_stress:Math.max(...elements.map(e=>Math.abs(e.stress)))};
  const result={input:payload,nodes,elements,...metrics,total_strain_energy:-120*uy/2000,
    max_strain_energy_density:Math.max(...elements.map(e=>e.strain_energy_density))};
  const row={trial,projectId:"p",modelId:"m"+trial,versionId:"v"+trial,jobId:"j"+trial,
    workerId:"rust-agent-rpc@test",input,metrics,readings,base:0,label:"sample",inspect:["view_iso"],inspected:["view_iso"]};
  return {row,result};
}

function unarchived() {
  const data={project:{project_id:"p"},lese:{scripts:[],bindings:[]},models:[],model_versions:[],jobs:[],results:[]};
  for (const {row,result} of inputs.slice(0,2).map(sample)) {
    const model={project_id:row.projectId,model_id:row.modelId,kind:"truss_3d"};
    const payload=structuredClone(result.input);
    result.elements.forEach((element,i)=>element.id=payload.elements[i].id);
    payload.materials=[{id:"mat",youngs_modulus:payload.elements[0].youngs_modulus}];
    for (const element of payload.elements) element.material_id="mat";
    data.models.push({...model,latest_version_id:row.versionId});
    data.model_versions.push({...model,version_id:row.versionId,version_number:1,payload});
    data.jobs.push({project_id:row.projectId,job_id:row.jobId,model_version_id:row.versionId,
      simulation_case_id:row.versionId,worker_id:row.workerId,status:"completed",has_result:true});
    data.results.push({job_id:row.jobId,result});
  }
  const jobs=structuredClone(data.jobs);
  return {jobs,data,check:()=>auditUnarchivedTrials(jobs,data)};
}

test("unarchived trials allow independently ordered records, resolved materials and a shared worker",()=>{
  const {jobs,data,check}=unarchived();
  jobs[0].message="updated note";
  data.models[0].payload=structuredClone(data.model_versions[0].payload);
  data.models[0].latest_version_number=1;
  data.jobs.reverse();
  data.models.reverse();
  check();
  data.results.reverse();
  data.model_versions.reverse();
  const {result}=data.results[0];
  Object.assign(result.input,{job_id:"j2",project_id:"p",model_version_id:"v2",simulation_case_id:"v2"});
  result.nodes.reverse();
  result.elements.reverse();
  const before=structuredClone(data);
  check();
  assert.deepEqual(data,before);
});

test("unarchived trials accept the Workbench result fields without optional energy columns",()=>{
  const {data,check}=unarchived();
  const {result}=data.results[0];
  delete result.total_strain_energy;
  delete result.max_strain_energy_density;
  for (const element of result.elements) delete element.strain_energy_density;
  check();
});

function swap(rows,key) {
  [rows[0][key],rows[1][key]]=[rows[1][key],rows[0][key]];
}

for (const [name,mutate] of Object.entries({
  "reassigned versions with matching results":({jobs,results})=>{
    swap(jobs,"model_version_id");
    swap(jobs,"simulation_case_id");
    swap(results,"result");
  },
  "different version in job list":(_,jobs)=>swap(jobs,"model_version_id"),
  "different worker in job list":(_,jobs)=>jobs[1].worker_id="rust-agent-rpc@other",
  "different case in job list":(_,jobs)=>swap(jobs,"simulation_case_id"),
  "foreign model":b=>b.models[0].project_id="other",
  "foreign version":b=>b.model_versions[1].project_id="other",
  "swapped heads":b=>swap(b.models,"latest_version_id"),
  "swapped owners":b=>swap(b.model_versions,"model_id"),
  "conflicting head number":b=>b.models[0].latest_version_number=2,
  "conflicting payload kind":b=>b.model_versions[1].payload.kind="other",
  "duplicate model":b=>b.models[1].model_id="m1",
  "wrong kind":b=>b.models[1].kind=b.model_versions[1].kind="other",
  "later version":b=>b.model_versions[0].version_number=2,
  "missing job identity":(b,jobs)=>jobs[0].job_id=b.jobs[0].job_id=b.results[0].job_id="",
  "reused version":(b,jobs)=>jobs[1].model_version_id=b.jobs[1].model_version_id="v1",
  "duplicate result":b=>b.results[1].job_id="j1",
  "missing result body":b=>delete b.results[1].result,
  "foreign result job":b=>b.results[0].result.input.job_id="j2",
  "foreign result project":b=>b.results[0].result.input.project_id="other",
  "foreign result version":b=>b.results[0].result.input.model_version_id="v2",
  "foreign result case":b=>b.results[0].result.input.simulation_case_id="v2",
  "wrong result node":b=>b.results[0].result.nodes[0].id="n1",
  "wrong result element":b=>b.results[0].result.elements[1].id="e0",
  "duplicate result index":b=>b.results[0].result.nodes[1].index=0,
  "exchanged results":b=>swap(b.results,"result"),
  "exchanged version payloads":b=>swap(b.model_versions,"payload"),
  "exchanged versions and results contradicting the model heads":b=>{
    b.models.forEach((model,i)=>model.payload=structuredClone(b.model_versions[i].payload));
    swap(b.model_versions,"payload");
    swap(b.results,"result");
  },
  "other output under the correct input":b=>{
    swap(b.results,"result");
    swap(b.results.map(r=>r.result),"input");
  },
  "stale reading with the same summary":b=>b.results[1].result.nodes[2].uy=0,
  "duplicate input and output with distinct IDs":b=>{
    b.model_versions[1].payload=structuredClone(b.model_versions[0].payload);
    b.results[1].result=structuredClone(b.results[0].result);
  },
  "third trial substituted for second":b=>{
    const {result}=sample(inputs[2],2);
    b.model_versions[1].payload=structuredClone(result.input);
    b.results[1].result=result;
  },
  "unfinished job":b=>b.jobs[0].status="running",
  "missing result flag":(_,jobs)=>jobs[1].has_result=false,
  "premature checkpoint":b=>b.lese.scripts.push({name:"Study-checkpoint.lese"}),
  "premature binding":b=>b.lese.bindings.push({script_guid:"g1",model_id:null}),
})) test("unarchived trials reject "+name,()=>{
  const {jobs,data,check}=unarchived();
  mutate(data,jobs);
  assert.throws(check,assert.AssertionError);
});

function fixture(revision=.44,rounds=10,split=4,tokens=true,language="en",
  goal="Peak displacement ≤ 0.45 mm. Peak stress ≤ 50 MPa.") {
  const n=revision===.47?3:6, selection=n===3?3:revision?4:6;
  const samples=inputs.slice(0,n).map(sample), history=samples.map(s=>s.row);
  const ledger=Array.from({length:rounds},(_,i)=>({round:i+1,status:200,ms:100,...(tokens && {tokens:{input:20,output:10}})}));
  const start={history:history.slice(0,3),goal,model:"first",usage:ledger.slice(0,split)};
  const programs=checkpointPrograms(start,{activate:"a",observe:"b"},["1","2","3"]);
  const bundle=count=>{
    const scripts=programs.map((p,i)=>({...p,guid:"g"+i}));
    const rows=history.slice(0,count);
    return {project:{project_id:"p"},lese:{scripts,bindings:scripts.map(p=>({script_guid:p.guid,model_id:null}))},
      models:rows.map(r=>({project_id:"p",kind:"truss_3d",model_id:r.modelId,latest_version_id:r.versionId})),
      model_versions:rows.map((r,i)=>({project_id:"p",kind:"truss_3d",model_id:r.modelId,
        version_id:r.versionId,version_number:1,payload:samples[i].result.input})),
      jobs:rows.map(r=>({project_id:"p",job_id:r.jobId,model_version_id:r.versionId,
        worker_id:r.workerId,status:"completed",has_result:true})),
      results:rows.map((r,i)=>({job_id:r.jobId,result:samples[i].result}))};
  };
  const before=auditCheckpoint(bundle(3));
  const change=revision?{metric:"max_displacement",unit:"mm",limit:.45,next:revision}:undefined;
  programs.push(dataProgram("Study-resumed.lese",{claim:"claim",after:3,...(change && {digest:before.fingerprint,change})}),
    {name:"Study-next-activate.lese",source:"c"},{name:"Study-next-observe.lese",source:"d"});
  for (const row of history.slice(3)) programs.push({name:"Study-trial-"+row.trial+".lese",source:String(row.trial)},
    dataProgram("Study-receipt-"+row.trial+".lese",row));
  programs.push({name:"Study-finish.lese",source:"finish"},dataProgram("Study-completed.lese",{selection,count:n}));
  const done=bundle(n), proof=auditCheckpoint(done,before,undefined,revision || undefined);
  const report=JSON.parse(harnessDocument({history,selection,jobs:n,phase:"done",previous:{...start,count:3,change}},
    ledger.slice(split).map(c=>({...c,model:"second"})),language,["test"]));
  return {done,before,report,check:()=>auditReport(done,proof,report,"second"),
    recheck:()=>auditCheckpoint(done,before,undefined,revision || undefined)};
}

test("six saved trials without a final decision are readable but cannot qualify an export",async()=>{
  const {done,before,report,recheck}=fixture(null,10,5);
  const interrupted=()=>auditCheckpoint(done,before,6);
  assert.throws(interrupted,assert.AssertionError);
  for (const field of ["scripts","bindings"]) done.lese[field].splice(-2);
  const proof=interrupted();
  assert.deepEqual(proof.passing,[1,2,4,5,6]);
  assert.equal(proof.interruptedAt,6);
  assert.equal(proof.best,6);
  assert.throws(recheck,assert.AssertionError);
  assert.throws(()=>auditReport(done,proof,report,"second"),/no confirmed selection/);
  assert.deepEqual(await observeComparison("p",done.lese,[]),{projectId:"p",status:"incomplete"});
  for (const field of ["scripts","bindings"]) done.lese[field].pop();
  assert.throws(interrupted,assert.AssertionError);
});

for (const [label,mutate] of Object.entries({
  "different saved type":b=>b.model_versions[5].payload={...b.model_versions[5].payload,kind:"spring_1d"},
  "different current type":b=>b.models[5].payload={...b.model_versions[5].payload,kind:"spring_1d"},
  "different head revision":b=>b.models[5].latest_version_number=2,
  "stale current geometry":b=>b.models[5].payload=b.model_versions[4].payload,
  "foreign result version":b=>b.results[5].result.input={...b.results[5].result.input,model_version_id:"v5"},
  "different result type":b=>b.results[5].result.input={...b.results[5].result.input,kind:"spring_1d"},
})) test("archived trial 6 rejects "+label+" even with matching extrema",()=>{
  const {done,recheck}=fixture();
  mutate(done);
  assert.throws(recheck,assert.AssertionError);
});

for (const language of ["en","zh-CN"]) {
  test(language+" the six-support tutorial retains axial stress and minimum volume in the independent audit",()=>{
    const page=readFileSync(new URL("../../docs/tutorial-first-research.html",import.meta.url),"utf8");
    const goal=page.match(/id="optical-cold-handoff"[^]*?<blockquote>([^]*?)<\/blockquote>/)?.[1]?.trim();
    assert.ok(goal);
    const {report,check}=fixture(null,10,5,true,language,goal);
    const {selectionRules:rules,facts}=report.readout;
    assert.equal(rules.objective,"min_member_volume");
    assert.equal(rules.minTrials,6);
    assert.equal(rules.upper[1].stress,"axial");
    assert.deepEqual(check().calls,[5,5]);
    delete rules.objective;
    assert.throws(check,assert.AssertionError);
    rules.objective="min_member_volume";
    delete rules.upper[1].stress;
    assert.throws(check,assert.AssertionError);
    rules.upper[1].stress="axial";
    facts[5][1]=facts[5][1].replace(/Peak axial stress|最大轴向应力/,language==="en"?"Peak stress":"最大应力");
    assert.throws(check,assert.AssertionError);
  });

  test(language+" a retained receipt cannot silently change the decision for trial 4",async()=>{
    const {done,report}=fixture(.44,10,4,true,language);
    const {jobs}=offlineReadback(done,report);
    const script=done.lese.scripts.find(s=>s.name==="Study-receipt-4.lese");
    const row=JSON.parse(JSON.parse(script.source.slice("fn main() = ".length)));
    assert.ok(row.metrics.max_displacement<.00044 && report.trials[2].metrics.max_displacement>.00044);
    const observe=()=>observeComparison("p",done.lese,jobs);
    // Key order is not evidence; a different value with unchanged IDs is.
    const reordered=Object.fromEntries(Object.entries(row).reverse());
    Object.assign(script,dataProgram(script.name,reordered));
    assert.equal(verifyComparison(report,[await observe()]),"confirmed-project");
    row.metrics.max_displacement=report.trials[2].metrics.max_displacement;
    Object.assign(script,dataProgram(script.name,row));
    const proof=await observe();
    assert.throws(()=>verifyComparison(report,[proof]),/receipt.*trial 4/);
  });

  test(language+" a visible scope cannot be omitted or contradicted",async()=>{
    const {done,report}=fixture(.44,10,4,true,language);
    const {jobs}=offlineReadback(done,report);
    const proof=await observeComparison("p",done.lese,jobs);
    const {notes}=report.readout;
    const scope=notes.splice(3,1)[0];
    assert.match(scope,/Selection criteria|选择条件/);
    assert.throws(()=>verifyComparison(report,[proof]),/visible comparison/);
    notes.splice(3,0,scope,language==="en"?"Selection criteria: All cases":"选择条件：所有工况");
    assert.throws(()=>verifyComparison(report,[proof]),/visible comparison/);
  });

  test(language+" printed trial identities, provenance and readings agree with the archived evidence",async()=>{
    const {done,report}=fixture(.44,10,4,true,language);
    const {jobs}=offlineReadback(done,report);
    const proof=await observeComparison("p",done.lese,jobs);
    for (const mutate of [
      f=>f[0][0]=f[0][0].replace("#1","#3"),
      f=>f[0][0]=f[0][0].replace(/Reused reading|沿用读数/,"New trial"),
      f=>f[0][1]=f[0][1].replace(/(Member volume|杆件体积) [^ ]+/,"$1 999"),
      f=>f[0][1]=f[0][1].replace("view_iso","view_top"),
      f=>f.unshift(f[0]),
    ]) {
      const copy=structuredClone(report);
      mutate(copy.readout.facts);
      assert.notDeepEqual(copy,report);
      assert.throws(()=>verifyComparison(copy,[proof]),assert.AssertionError);
    }
    const script=done.lese.scripts.find(s=>s.name==="Study-receipt-4.lese");
    script.source=script.source.replaceAll("view_iso","view_top");
    const wrongViews=await observeComparison("p",done.lese,jobs);
    assert.throws(()=>verifyComparison(report,[wrongViews]),assert.AssertionError);
  });

  test(language+" project conclusion identifies a confirmed change independently of the report",async()=>{
    for (const [limit,total] of [[.44,10],[.47,6],[null,9]]) {
      const {done,report}=fixture(limit,total,4,true,language);
      const {jobs}=offlineReadback(done,report);
      const proof=await observeComparison("p",done.lese,[...jobs].reverse());
      assert.deepEqual(proof.order,report.trials.map(r=>r.jobId));
      assert.doesNotMatch(JSON.stringify(proof),/goal|source|program|claim|label|API|sample/);
      assert.equal(verifyComparison(report,[proof]),"confirmed-project");
      for (const other of [[],[proof,proof],[{...proof,status:"incomplete"}],
        [{...proof,projectId:"another"}],[{...proof,selection:1}],[{...proof,order:[...proof.order].reverse()}]])
        assert.throws(()=>verifyComparison(report,other));
      const simple=await observeComparison("p",{scripts:[],bindings:[]},jobs);
      const pending=await observeComparison("p",{...done.lese,scripts:done.lese.scripts.slice(0,-1)},jobs);
      assert.equal(pending.status,"incomplete");
      assert.throws(()=>verifyComparison(report,[pending]));
      if (limit) {
        for (const records of [undefined,[simple]]) assert.throws(()=>verifyComparison(report,records));
        const bad=structuredClone(report);
        bad.readout.notes=bad.readout.notes.filter(n=>!n.includes(" → ≤ "));
        assert.throws(()=>verifyComparison(bad,[proof]));
      }
    }
  });
}

test("a different approved limit must not be inferred from an otherwise identical HTML and JSON",async()=>{
  const {done,report}=fixture();
  const {jobs}=offlineReadback(done,report);
  const proof=await observeComparison("p",done.lese,jobs);
  const altered=structuredClone(report);
  altered.readout.limitChange.next=.46;
  altered.readout.selectionRules.upper[0].limit=.46;
  altered.readout.notes=altered.readout.notes.map(n=>n.replace("0.44","0.46"));
  altered.readout.facts=altered.readout.facts.map(([k,v])=>[k,v.replace("0.44 mm","0.46 mm")]);
  assert.throws(()=>verifyComparison(altered,[proof]),/selection rules/);
  assert.throws(()=>verifyComparison({...report,readout:{...report.readout,facts:altered.readout.facts}},[proof]),
    /visible limits/);
  const swapped=structuredClone(done.lese);
  swapped.scripts[0].source=swapped.scripts[0].source.replace("0.45 mm","0.46 mm");
  await assert.rejects(observeComparison("p",swapped,jobs));
  const detached=structuredClone(done.lese);
  detached.bindings[0].model_id="another";
  await assert.rejects(observeComparison("p",detached,jobs));
});

test("numeric evidence without a recorded decision is not a confirmed comparison",async()=>{
  const {report}=fixture(null,9);
  const empty=await observeComparison("p",{scripts:[],bindings:[]},[]);
  assert.equal(verifyComparison(report,[empty]),"not-observed");
  assert.equal(verifyComparison(report,undefined),"not-observed");
});

test("offline evidence joins observer records by identity, not by row position or report order",()=>{
  const {done,report}=fixture();
  const baseline=offlineReadback(done,report);
  done.model_versions.reverse();
  done.results.push(done.results.shift());
  done.jobs[0].message="not part of the proof";
  assert.deepEqual(offlineReadback(done,report),baseline);
  assert.equal(baseline.jobs[0].version.version_id,"v1");
  assert.deepEqual(baseline.jobs[0].result,done.results.at(-1).result);
  assert.ok(!("lese" in baseline));
  done.results[0].job_id=done.results[1].job_id;
  assert.throws(()=>offlineReadback(done,report));
});

test("an edited report changes its fingerprint but cannot rewrite observed inputs and readings",()=>{
  const {done,report}=fixture(.47,6);
  const baseline=structuredClone(offlineReadback(done,report));
  report.trials[0].readings[2][1]+=1;
  report.trials[1].input.nodes[0][0]+=1;
  const changed=offlineReadback(done,report);
  assert.notEqual(changed.reportSha256,baseline.reportSha256);
  assert.deepEqual(changed.jobs,baseline.jobs);
  assert.equal(changed.jobs.length,3);
});

for (const language of ["en","zh-CN"]) test(language+" accepts revised, unchanged, repaired and restored-only reports",()=>{
  for (const [limit,total,split] of [[.44,10,4],[.44,9,4],[.44,10,5],[null,9,4],[null,10,4],[.47,6,4]]) {
    const {check}=fixture(limit,total,split,true,language);
    assert.deepEqual(check(),{first:"first",second:"second",calls:[split,total-split],
      totalMs:100*total,input:20*total,output:10*total});
  }
  assert.equal(fixture(.44,10,4,false,language).check().input,null);
  const {report,check}=fixture(.44,10,4,true,language);
  delete report.modelCalls[5].tokens;
  report.readout.notes[0]=report.readout.notes[0].split(" · ↑")[0];
  assert.equal(check().input,null);
});

for (const [language,other] of [["en","zh-CN"],["zh-CN","en"]]) {
  test(language+" rejects swapped original and current readings for both limit changes",()=>{
    for (const [limit,total,trial] of [[.44,10,2],[.47,6,3]]) {
      const {report,check}=fixture(limit,total,4,true,language);
      const fact=report.readout.facts[trial-1];
      const [marker,original,current,...rest]=fact[1].split(" · ");
      assert.ok(original.endsWith(" 0.45 mm") && current.endsWith(" "+limit+" mm"));
      fact[1]=[marker,current,original,...rest].join(" · ");
      assert.throws(check,assert.AssertionError);
    }
  });

  test(language+" rejects mixed-language titles, notes, origins and individual readings",()=>{
    const {report,check}=fixture(.44,10,4,true,language);
    const local=report.readout, foreign=fixture(.44,10,4,true,other).report.readout;
    function reject(target,key,replacement) {
      const saved=target[key];
      assert.notEqual(replacement,saved);
      target[key]=replacement;
      assert.throws(check,assert.AssertionError);
      target[key]=saved;
    }
    reject(local,"title",foreign.title);
    for (const i of [1,2]) reject(local.notes,i,foreign.notes[i]);
    for (const i of [1,3]) {
      const fact=local.facts[i], alternate=foreign.facts[i];
      reject(fact,0,alternate[0]);
      const parts=fact[1].split(" · ");
      for (const [k,text] of alternate[1].split(" · ").entries()) {
        reject(fact,1,parts.map((part,j)=>j===k?text:part).join(" · "));
      }
    }
  });
}

test("a matching report and replacement receipt do not supersede the audited version",()=>{
  const {done,report,check}=fixture();
  const receipt=done.lese.scripts.find(s=>s.name==="Study-receipt-4.lese");
  receipt.source=receipt.source.replace("j4","j3");
  report.trials[3].jobId="j3";
  assert.throws(check,assert.AssertionError);
});

for (const [name,mutate] of Object.entries({
  "foreign model":b=>b.models[3].project_id="other",
  "foreign version":b=>b.model_versions[3].project_id="other",
  "foreign job":b=>b.jobs[3].project_id="other",
  "wrong model kind":b=>b.models[3].kind="other",
  "wrong version kind":b=>b.model_versions[3].kind="other",
  "stale head":b=>b.models[3].latest_version_id="v3",
  "duplicate job":b=>b.jobs[3].job_id="j3",
  "extra job":b=>b.jobs.push({...b.jobs[3],job_id:"extra"}),
})) test("checkpoint rejects "+name,()=>{
  const {done,recheck}=fixture();
  mutate(done);
  assert.throws(recheck,assert.AssertionError);
});

for (const [name,mutate] of Object.entries({
  "stale selection":r=>r.selection=6,
  "stale title":r=>r.readout.title="Trial record · model selection #6",
  "wrong version":r=>r.trials[3].versionId="v3",
  "duplicate job":r=>r.trials[3].jobId="j3",
  "swapped new readings":r=>r.readout.facts[4][1]=r.readout.facts[5][1],
  "stale trial number":r=>r.readout.facts[3][0]=r.readout.facts[3][0].replace("#4","#6"),
  "old limit presented as current":r=>r.readout.facts[1][1]=r.readout.facts[1][1]
    .replace(/≤ 0\.45 mm|> 0\.44 mm/g,s=>s.startsWith("≤")?"> 0.44 mm":"≤ 0.45 mm"),
  "missing scope":r=>delete r.readout.selectionRules,
  "invented load coverage":r=>r.readout.selectionRules.allLoads=true,
  "unrequested trial floor":r=>r.readout.selectionRules.minTrials=6,
  "different numeric rule":r=>r.readout.selectionRules.upper[0].limit=.45,
  "stale change":r=>r.readout.limitChange.next=.47,
  "dropped visible scope":r=>r.readout.notes.splice(3,1),
  "wrong change metric":r=>r.readout.notes[2]=r.readout.notes[2].replace("displacement","stress"),
  "wrong reuse count":r=>r.readout.notes[1]="2 read back from project · 4 new solves",
  "stale API count":r=>r.readout.notes[0]=r.readout.notes[0].replace("API × 10","API × 9"),
  "contradictory planner":r=>r.planner="first",
  "conflicting resumed model":r=>r.modelCalls[6].model="first",
  "missing round":r=>r.modelCalls[5].round=7,
  "rewritten first call":r=>r.modelCalls[0].ms++,
  "extra call":r=>r.modelCalls.push({...r.modelCalls[9],round:11}),
  "stale elapsed time":r=>r.modelCalls[6].ms+=100,
  "negative token count":r=>r.modelCalls[6].tokens.output=-1,
  "stale token total":r=>r.modelCalls[6].tokens.input++,
  "partial token total":r=>delete r.modelCalls[6].tokens,
})) test("report rejects "+name,()=>{
  const {report,check}=fixture();
  mutate(report);
  assert.throws(check,assert.AssertionError);
});
