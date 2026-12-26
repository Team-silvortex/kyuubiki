// A test-only, offline author. No result is simulated: all proposed designs
// still pass through the same VM, editor, solver and independent readback.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";

const edges = [[0,3],[3,4],[4,5],[5,6],[6,1],[1,10],[10,9],[9,2],[2,8],[8,7],[7,0],[7,3],[3,8],[8,4],[4,2],[2,5],[5,9],[9,6],[6,10]];
const stock = [16,60,40,32,30,25];

function fixtureProgram(stage, content, broken = false, full = false, decision) {
  const syntax = content.split("\n").filter(s=>s.startsWith("fn ") && !s.startsWith("fn main"));
  const fn = name => syntax.find(s=>s.startsWith("fn "+name+"("));
  const [put,press,get,submit] = ["put","press","get","submit"].map(fn);
  assert.ok(get);
  if (stage==="read") return get+'\nfn main() = get(key: "receipt")';
  assert.ok(press && submit);
  if (stage==="inspect") return [press,get,submit,'fn main() = submit(button: "inspect_services", result: "receipt")'].join("\n");
  assert.ok(put);
  const first = stage==="build", last=stage==="select";
  const values = first ? [
    ["nodes_mm",broken ? [] : [[0,0],[1200,0],...rackNodes]],
    ["boundary",[0,1,2,69]], ["chains_mm2",edges.map(([i,j])=>[stock[0],i,j])],
  ] : decision ? [decision] : last ? [["winner",full ? 4 : 5]] : stage==="1" ? [["uniform_mm2",stock[1]]] :
    [["areas_mm2",edges.map(()=>stock[Number(stage)])]];
  const action = 'submit(button: "'+(last?"finish":"run_cases")+'", result: "receipt")';
  const body = values.reduceRight((s,[key,v],i)=>{
    return 'bind(v'+i+': put(key: "'+key+'", v: "'+JSON.stringify(v)+'"), body: '+s+')';
  },action);
  return [put,press,get,submit,"fn main() = "+body].join("\n");
}

import { instrumentRack } from "../../apps/desktop-shared/ui/truss-study.js";
const rack = instrumentRack();
const rackNodes = [rack.loadPointMm,...rack.otherJointsMm];

// A cold planner for the compact sizing cards. No remembered topology, past
// scripts or hidden FEM data: the next edit comes from this turn's card.
function rackChoice(stage,messages) {
  const note=messages[2].content, task=messages[1].content;
  const data=JSON.parse(note.split("Verified FEM observations: ")[1]);
  if (stage==="select") {
    const best=data.filter(r=>r.pass).sort((a,b)=>a.volumeCm3-b.volumeCm3 || a.round-b.round)[0];
    return ["winner",best?.round??0];
  }
  const {prior}=data;
  if (task.includes("uniform_mm2")) {
    assert.ok(prior.every(r=>!r.pass));
    const row=prior.at(-1);
    const factor=Math.max(row.maxMm/rack.displacementMm,row.peakMPa/rack.stressMPa);
    const area=rack.sectionStockMm2.find(v=>v>=factor*row.uniformAreaMm2);
    assert.ok(area && note.includes("stock (mm2):"));
    return ["uniform_mm2",area];
  }
  assert.match(task,/edits_mm2/);
  const [,number,values]=note.match(/Round (\d+) bar measurements .*?: (\[\[.*\]\])/);
  const ref=prior[Number(number)-1], table=JSON.parse(values);
  assert.ok(ref.pass && table.every(([i,a])=>a===(ref.uniformAreaMm2??ref.areasMm2[i])));
  const candidates=table.filter(([,area])=>area>16).sort((a,b)=>a[2]-b[2]);
  for (const [i] of candidates) {
    const sizes=table.map(([j,a])=>j===i?16:a);
    if (!prior.some(r=>sizes.every((a,k)=>a===(r.uniformAreaMm2??r.areasMm2[k]))))
      return ["edits_mm2",[ref.round,i,16]];
  }
  assert.fail("no fresh edit");
}

const beamStages=["inspect","project","section","geometry","support","load","load","save","solve","result","resize","resize"];
function beamProgram(messages,stage,n,force) {
  const card=JSON.parse(messages[1].content);
  assert.equal(card.stage,stage);
  const template=messages[0].content.split("\n").filter(s=>s.startsWith("fn ")&&!s.startsWith("fn main"));
  if (n===6 || n===11) assert.match(messages.at(-1).content,/Nothing was committed/);
  if (stage==="resize") {
    assert.ok(Math.abs(card.measured.tipMm-(force===-5?-3.019324:-1.811594))<1e-5);
    assert.ok(Math.abs(card.measured.peakStressMPa-(force===-5?31.25:18.75))<1e-6);
  } else assert.equal(card.measured,undefined);
  const thickness=force===-5?5.8:4.9;
  const data={project_name:"Fixture Cantilever",width_mm:12,depth_mm:stage!=="resize" ? 4 : n===10 ? 5.1 : thickness,
    modulus_gpa:69,span_mm:200,end:stage==="support"?"left":"right",fix_y:"yes",fix_rz:"yes",
    force_n:n===5?(force===-5?-3:-5):force};
  const action=card.button ? 'submit(button: "'+card.button+'", result: "receipt")' : 'get(key: "receipt")';
  const body=card.writable.reduceRight((s,k,i)=>{
    assert.ok(Object.hasOwn(data,k));
    return 'bind(v'+i+': put(key: "'+k+'", v: "'+data[k]+'"), body: '+s+')';
  },action);
  return [...template,"fn main() = "+body].join("\n");
}

const fieldStages=["inspect","read","entry","entry","project","save","solve","electric_transfer","heat_transfer"];
function fieldProgram(messages,field,n) {
  const card=JSON.parse(messages[1].content);
  assert.equal(card.stage,fieldStages[n]);
  if (card.stage==="read" || card.stage==="inspect") return fixtureProgram(card.stage,messages[0].content);
  const held=field==="held";
  if (n===3) assert.match(messages.at(-1).content,/boundary/);
  if (n>=7) {
    assert.equal(card.measured.metric,n===7?"max_electric_field":"max_temperature");
    assert.ok(Number.isFinite(card.measured.peak));
  }
  if (n===8) assert.equal(card.boundary.free,held?0:1);
  const key=card.stage==="entry" ? ((n===2)===held ? "choose_triangle" : "choose_quad") :
    n===8 && held ? "hold_projection" : card.buttons[0];
  assert.ok(card.buttons.includes(key));
  return fixtureProgram("inspect",messages[0].content).replace("inspect_services",key);
}

const standStages=["inspect","read","design","project","geometry","save","solve","design","design","design"];
export function standProgram(messages,n,expected) {
  const {current,observation}=JSON.parse(messages[1].content);
  assert.equal(current.stage,standStages[n]);
  const syntax=messages[0].content;
  if (n<2) return fixtureProgram(current.stage,syntax);
  const [button]=Object.keys(current.available).filter(k=>current.available[k]==="click");
  assert.ok(button);
  if (current.stage!=="design") return fixtureProgram("inspect",syntax).replace("inspect_services",button);
  if (n===8) assert.match(messages.at(-1).content,/outer list/);
  // Repeat a real authoring mistake; there must be no new job on the correction turn.
  const cases=expected?.loadsN.length??3;
  const values=cases===1 ? {2:[0,8,8,8],7:[0,8],8:[[0,8],[1,0]],9:[[0,8],[3,0]]} :
    {2:[16,16,16,16],7:[0,8],8:[[0,8],[1,0],[2,24],[3,12]],9:[[0,32],[1,32],[2,32],[3,32]]};
  assert.equal(observation.remaining,n===2?3:n===9?1:2);
  if (expected) assert.deepEqual(observation.brief,expected);
  if (n!==2) assert.equal(observation.base,n===9 && [2,4].includes(cases)?2:1);
  if (cases===1 && n!==2) {
    assert.equal(observation.minimumTotalMm2,24);
    assert.match(current.task,/same volume/);
    assert.doesNotMatch(current.task,/Reduce the SUM/);
  }
  const [key]=Object.keys(current.available).filter(k=>current.available[k]==="set_text");
  const defs=syntax.split("\n").filter(s=>s.startsWith("fn ")&&!s.startsWith("fn main"));
  return [...defs,'fn main() = bind(x: put(key: "'+key+'", v: "'+JSON.stringify(values[n])+
    '"), body: submit(button: "'+button+'", result: "receipt"))'].join("\n");
}

export function fixtureCards(api,{full=false,beam=false,beamForce=-3,field,stand=false,envelope,delegateAfter}={}) {
  const count=full ? 8 : 4;
  const calls=[], errors=[];
  const stages = stand ? standStages : field ? fieldStages : beam ? beamStages : ["inspect","build","build","read","1","2","3","4","5","select"];
  async function respond(body) {
    const {model,messages}=JSON.parse(body);
    const delegated=delegateAfter && calls.length>=delegateAfter;
    assert.equal(model,delegated?"design-fixture":"offline-fixture");
    assert.ok(!/job_id|worker_id|model_version_id|project(Id|_id)/.test(body));
    const n=calls.length, stage=stages[n];
    assert.ok(stage);
    const request=messages[1].content;
    const sizing=/^\d$/.test(stage);
    if (!beam && !field && !stand && !sizing) assert.ok(request.includes(({inspect:"inspect_services",
      build:"chains_mm2",read:"read-only",select:"winner"})[stage]));
    if (stage==="build") {
      const spec=messages[2].content.split("\n").find(line=>line.startsWith('{"nodes_mm"'));
      const sweep=instrumentRack(full);
      assert.deepEqual(JSON.parse(spec).cases,sweep.forcesN.map(([x,y],i)=>[[2,x,y],...sweep.additionalLoadsN[i]]));
    } else if (sizing) {
      const received=JSON.parse(messages[2].content.split("Verified FEM observations: ")[1]);
      assert.equal(received.memberOrder,undefined);
      assert.equal(received.prior.length,+stage);
      assert.equal(received.prior[0].uniformAreaMm2,stock[0]);
      assert.equal(received.prior[0].areasMm2,undefined);
      if (!delegated) {
        assert.ok(request.includes(stage==="1"?"uniform_mm2":"edits_mm2"));
        assert.deepEqual(received.prior.map(r=>r.uniformAreaMm2),stock.slice(0,Number(stage)));
      }
      assert.doesNotMatch(messages[2].content,/nodes_mm|clearance_mm/);
    }
    const get=async name=>{
      const r=await fetch(api+"/api/v1/"+name,{redirect:"error",signal:AbortSignal.timeout(5000)});
      assert.equal(r.status,200);
      return (await r.json())[name].length;
    };
    const saved = await get("projects"), jobs = await get("jobs");
    assert.equal(saved, n<(stand?4:field?5:beam?2:3) ? 0:1);
    assert.equal(jobs,stand ? (n<7?0:n===9?2:1)*(envelope?.loadsN.length??3) : field ? Math.max(0,n-6) : beam ? Number(n>=9) : n<3 ? 0:count*Math.max(1,n-3));
    if (!beam && !field && !stand && n===2) assert.ok(messages.at(-1).content.includes("Rejected before project writes"));
    const decision=delegated && (sizing||stage==="select") ? rackChoice(stage,messages) : undefined;
    const content=stand ? standProgram(messages,n,envelope) : field ? fieldProgram(messages,field,n) :
      beam ? beamProgram(messages,stage,n,beamForce) : fixtureProgram(stage,messages[0].content,n===1,full,decision);
    if (delegateAfter) {
      const checkpoint=JSON.parse(messages[0].content.split("Hub handoff (outside Lese): ")[1].split("\n")[0]);
      assert.equal(checkpoint.role,delegated?"partner":"primary");
      assert.equal(checkpoint.remainingCallsIncludingThis,(beam?13:field?11:12)-n);
      if (delegated) assert.equal(checkpoint.verifiedJobs,jobs);
      if (n===delegateAfter) {
        assert.ok(checkpoint.acceptedPrograms.length>0);
        assert.ok(messages.every(m=>m.role!=="assistant"));
        assert.ok(!body.includes("@next-model partner\\nfn"));
      }
    }
    calls.push({stage,saved,jobs,...(delegateAfter && {model})});
    console.log("fixture",n+1,stage,{saved,jobs});
    return (n+1===delegateAfter ? "// @next-model partner\n" : "")+content;
  }
  return {calls,errors,respond};
}

export async function fixtureAuthor(api, full = false, beam = false, origin = "tauri://localhost",field,stand=false,envelope,beforeSend) {
  const {calls,errors,respond}=fixtureCards(api,{full,beam,field,stand,envelope});
  const server = createServer(async (req,res)=>{
    if (req.headers.origin!==origin || req.url!=="/v1/chat/completions" || req.headers.authorization ||
        !["POST","OPTIONS"].includes(req.method)) return res.writeHead(403).end();
    const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST",
      "Access-Control-Allow-Headers":"content-type","Content-Type":"application/json"};
    if (req.method==="OPTIONS") return res.writeHead(204,headers).end();
    try {
      let body="";
      for await (const part of req) {
        body+=part;
        assert.ok(body.length<=120000);
      }
      const n=calls.length;
      const content=await respond(body);
      if (beforeSend) await beforeSend(n, res);
      res.writeHead(200,headers).end(JSON.stringify({choices:[{message:{role:"assistant",content},finish_reason:"stop"}]}));
    } catch(e) {
      errors.push(e.code ?? "request");
      console.error("fixture: unexpected request or writes",calls.length+1,e.code);
      res.writeHead(400,headers).end();
    }
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  return {base:"http://127.0.0.1:"+server.address().port+"/v1",calls,errors,
    close(){server.close();server.closeAllConnections();}};
}
