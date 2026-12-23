// A bounded, keyless experiment. The model writes the whole program; this
// adapter never translates a JSON design into Lese or edits broken programs.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { requestModelContent } from "../../apps/hub-gui/ui/hub-model-protocol.js";

export const cards = JSON.parse(await readFile(new URL(
  "../../apps/frontend/examples/leselang/truss-authoring-cards.json", import.meta.url), "utf8"));
export const { brief } = cards;
export const sha = s => createHash("sha256").update(s).digest("hex");

// Cold-start control: never change the base experiment or carry over a result.
export function scaledBrief(factor) {
  assert.ok(Number.isFinite(factor) && factor>=0.1 && factor<=10,"load factor must be in [0.1, 10]");
  const copy = structuredClone(brief);
  copy.forcesN = copy.forcesN.map(v=>v.map(f=>f*factor));
  return copy;
}

const limit = 18;
const round = n => Number(n.toPrecision(7));
const missingFn = "The last declaration is missing the fn keyword before main()";
const fixes = {
  [missingFn]:'Your line starts with main() =. That is invalid. Start this line with exactly: fn main() = . Keep your intended numeric input.',
  area:"Use section sizes in mm^2, same units as areasMm2, no unit conversion.",
  section_stock:"These are discrete sizes. Choose available areas directly from sectionStockMm2, without interpolation.",
  edit_base:"The first entry must be an existing one-based round number, not a list or a bar.",
  edit_count:"Keep at least one change and at most one change per bar.",
  edit_pair:"After the base number give pairs, each containing one bar index and its new area.",
  edit_duplicate:"List each changed bar only once.",
  edit_index:"Bar indices start at 0. The last index is areasCount minus one.",
  "Return the actual receipt string after the last action":"A final press returns a bool, not the text. Define submit as in the chart example. After the last field use submit with the button name and result: \"receipt\".",
  boundary:"Use exactly one pair of brackets around the four boundary numbers. This is a flat array, not a list of arrays.",
  crossing_members:"Use the cyclic perimeter, then choose four diagonals all sharing ONE vertex, skipping that vertex and both its neighbors.",
  fan_cycle:"The last item of fan_mm2 must be the entire perimeterOrder array, not a node count or a list of pairs.",
  fan_pivot:"The pivot is one integer node index in the given cycle.",
  duplicate:"An unordered pair is allowed only once; reversing i and j still duplicates the same bar.",
  indices:"Use two different indices from 0 to 6.",
  bars:"Provide seven boundary bars and four diagonals as 11 numeric triples.",
  loadPoint:"Copy nodes_mm exactly in the given index order, not the perimeter order.",
  mechanism:"The proposed members leave a free mechanism. Keep the rim. Select one whole diagonal group, not one pair from each group.",
  resize:"One numeric area per member, in original order.",
  repeat:"Do not resubmit ANY previous vector. Change at least one value.",
  select_feasible:"Choose a passing design if any passed. Zero is allowed only if none passed.",
  select_lighter:"Among passing designs select the smallest volume, not the smallest displacement.",
  select_first:"Use the earliest passing round if volumes tie.",
  "node_worker_failed: control is disabled":"First set every required field once, then observe the button again before clicking.",
  "node_worker_failed: catalog expression operation signature rejected":"Use named arguments exactly as in the card, including expected_revision on writes. A handle is not a snapshot.",
  "node_worker_failed: task result must be scalar; native identities cannot leave the worker":"Return a string by extracting value from the final observation.",
  "node_worker_failed: syntax rejected":"No braces or statements. Only fn declarations, expressions and bind(name: EXPR, body: NEXT).",
};

// Explain only unambiguous delimiter mistakes *after* a VM rejection. Never
// amend a response, skip a compiler check or send browser exceptions upstream.
function syntaxPosition(source) {
  const opens = [];
  let quote = -1;
  for (let i=0;i<source.length;i++) {
    const ch = source[i];
    if (quote>=0) {
      if (ch==="\\") i++;
      else if (ch==='"') quote=-1;
    } else if (source.startsWith("//",i)) {
      const end = source.indexOf("\n",i);
      if (end<0) break;
      i=end;
    } else if (ch==='"') quote=i;
    else if (ch==="(") opens.push(i);
    else if (ch===")" && opens.pop()===undefined) return "unmatched ) at character "+(i+1);
  }
  if (quote>=0) return "unclosed string starting at character "+(quote+1);
  if (opens.length) return "unclosed ( at character "+(opens.at(-1)+1)+"; "+opens.length+" missing )";
}

export function rejection(error,source) {
  const code = error.message.split("\n")[0];
  if (code==="node_worker_failed: syntax rejected") {
    const statement = /^\s*(let|var|const|return)\s+/m.exec(source);
    if (statement) return code+"; remove all "+statement[1]+" statements. Use nested bind(variable: EXPR, body: NEXT) instead.";
    const position = syntaxPosition(source);
    if (position) return code+"; "+position;
  }
  if (Object.hasOwn(fixes,code) ||
      /^(nodes|supports|span|modulus|stiffness|origin|area|spacing|numeric_array|boundary|empty_resize|empty_design|joint_inside_member|select_round)$/.test(code) ||
      /^node_worker_failed: [a-z ;_]{1,100}$/.test(code) ||
      ["Incorrect number of committed buttons","Return the actual receipt string after the last action",
        "Return only fn declarations including fn main() = ..."].includes(code)) return code;
  throw error;
}

// Allowlist the physical readback; no receipt IDs, credentials or job metadata.
export function physicalCard(row,brief=cards.brief) {
  const {round:number,areasMm2,volumeCm3,maxMm,peakMPa,pass,memberPeakMPa,cases} = row;
  assert.equal(cases.length,brief.forcesN.length);
  assert.equal(areasMm2.length,memberPeakMPa.length);
  assert.equal(pass,maxMm<=brief.displacementMm && peakMPa<=brief.stressMPa);
  return {
    round:number, pass, volumeCm3, maxMm:round(maxMm), peakMPa:round(peakMPa),
    ratiosToLimits:[round(maxMm/brief.displacementMm),round(peakMPa/brief.stressMPa)],
    areasMm2, memberPeakMPa:memberPeakMPa.map(round),
    cases:cases.map(({forceN,maxMm,peakMPa,energyJ,criticalBar},i) => {
      assert.deepEqual(forceN,brief.forcesN[i]);
      return {forceN,maxMm:round(maxMm),peakMPa:round(peakMPa),energyJ:round(energyJ),criticalBar};
    }),
  };
}

export function extractProgram(reply) {
  const trimmed = reply.trim();
  const fenced = /^\x60{3}(?:lese|leselang)?\s*\n([\s\S]+)\n\x60{3}$/i.exec(trimmed);
  const program = fenced ? fenced[1] : trimmed;
  if (/^\s*main\s*\(\s*\)\s*=/m.test(program)) throw Error(missingFn);
  if (Buffer.byteLength(program)>16384 || !/^fn\s/.test(program) || !/\bfn\s+main\(\s*\)/.test(program))
    throw Error("Return only fn declarations including fn main() = ...");
  return program;
}

// The lab specifies the rim, not an interior. On geometry errors show admissible
// neighbours, without picking a hub, entering any member, or setting its area.
function polygonCard(order,repair,fan) {
  const perimeter = order.map((i,k)=>[i,order[(k+1)%order.length]]);
  const geometryError = [repair?.reason,...(repair?.priorIssues??[])].some(issue=>
    ["duplicate","mechanism","crossing_members","indices","bars"].includes(issue));
  if (!geometryError && !fan) return {perimeter};
  const diagonalNeighbors = Object.fromEntries(order.map(i=>[i,order.filter(j=>
    j!==i && !perimeter.some(edge=>edge.includes(i) && edge.includes(j)))]));
  const groups = Object.entries(diagonalNeighbors).map(([v,neighbors])=>neighbors.map(n=>[+v,n]));
  const crossing = repair?.crossing;
  if (crossing!==undefined) {
    assert.equal(repair.reason,"crossing_members");
    assert.ok(Array.isArray(crossing) && crossing.length===2 && new Set(crossing.flat()).size===4 &&
      crossing.every(pair=>Array.isArray(pair) && pair.length===2 && pair.every(n=>order.includes(n))),
      "invalid crossing diagnostic");
  }
  if (fan) return {perimeterOrder:order,crossing};
  return {perimeter,groups,crossing,
    hint:"Alternative fans, not extra constraints. Replace the last four members. Pick ONE complete row from groups. All four pairs in that row have the same FIRST index. Supply your chosen areas. Do not mix groups."};
}

// Directional feedback, not an area proposal. Only for a linear fixed-geometry
// truss: scaling the entire section vector by k divides both responses by k.
function revisionFeedback(history,edit,brief) {
  const last = history.at(-1);
  const [move,stress] = last.ratiosToLimits;
  const factor = Math.max(move,stress);
  const quiet = last.memberPeakMPa.flatMap((s,i)=>s<=1e-9*last.peakMPa ? [i] : []);
  const best = history.filter(r=>r.pass).sort((a,b)=>a.volumeCm3-b.volumeCm3)[0];
  if (edit && best) {
    const spare = quiet.filter(i=>best.areasMm2[i]>(brief.sectionStockMm2 ? Math.min(...brief.sectionStockMm2) : 1));
    return [
      "Remaining trials: "+(brief.calls-history.length)+". Lightest feasible so far: round "+best.round+" at "+best.volumeCm3+" cm^3.",
      "Change only a few sections relative to a feasible base. Check BOTH limits again.",
      spare.length ? "Almost unloaded bar IDs in the latest test with trimming room on that base: "+spare.join(", ")+
        ". Their base areas in mm^2: "+spare.map(i=>best.areasMm2[i]).join(", ")+". You choose which to reduce and by how much." :
        "Inspect the loads and reduce a lightly stressed section. Do not copy stresses into areas.",
      "Use exactly one put into edits_mm2. Its text starts with [ then the base number, then a comma and one or more [bar,area] pairs. No duplicated bar ID. Use submit with run_cases and receipt.",
    ].join("\n");
  }
  const cap = brief.sectionStockMm2 ? Math.max(...brief.sectionStockMm2) : 10000;
  const atCap = last.areasMm2.flatMap((a,i)=>a>=cap ? [i] : []);
  const room = last.areasMm2.flatMap((a,i)=>a<cap && !quiet.includes(i) ? [i] : []);
  let resize;
  if (!last.pass && last.areasMm2.some(a=>a*factor>=cap)) {
    resize = [
      "A common increase would exceed the area limit. Never exceed "+cap+" mm^2.",
      atCap.length ? "Bars already at the limit (zero based): "+atCap.join(", ")+". Do not increase them." : "",
      room.length ? "Loaded bars with room for larger sizes (zero based): "+room.join(", ")+
        ". Choose new available areas for those bars. A nonuniform change requires another solve." :
        "There is no room to grow loaded bars. A feasible solution is not guaranteed. Do not claim success without a passing measurement.",
    ].filter(Boolean).join(" ");
  } else if (!last.pass) {
    resize = "Too flexible or overstressed! Consider a common increase by more than "+factor+
      " (factor, not percent). Use only available sizes. Only measured results count.";
  } else {
    resize = "Large reserve. Reduce the size of the loaded bars as well. If multiplying ALL areas by the same factor, a trial just above "+factor+
      " times their current values is predicted to pass. Choose your own factor, multiply each area, then choose available sizes. The prediction is exact only for common scaling, not rounding. The solver decides.";
  }
  const note = [
    "Decide a NEW areas_mm2 vector now. Remaining trials: "+(brief.calls-history.length)+".",
    "Governing limit: "+(move>=stress?"displacement":"stress")+"; observed / limit = "+factor+".",
    "Use ONLY areasMm2 for resizing. Never copy memberPeakMPa into areas; stress and area have different units.",
    quiet.length ? "Nearly unloaded bar indices (zero based): "+quiet.join(",")+". Increasing only these will NOT fix a violation." : "",
    best ? "Lightest feasible so far: round "+best.round+" at "+best.volumeCm3+" cm^3. Try to beat it while satisfying BOTH limits."
      : "No feasible result yet. PRIORITY: reach feasibility before reducing material.",
    resize,
    "You choose the numbers, not formulas. Give all "+last.areasMm2.length+" values in existing bar order. Submit run_cases and read receipt.",
  ];
  return note.filter(Boolean).join("\n");
}

export function messagesFor({stage,available,history,repair},brief=cards.brief) {
  const {spanMm,loadPointMm,otherJointsMm,forcesN,modulusGPa,displacementMm,stressMPa} = brief;
  // Avoid spending the entire budget trimming idle bars when all constraints
  // have ample headroom. A failed trial can still branch off the prior best.
  const last = history.at(-1);
  const duplicate = repair?.reason==="repeat" || repair?.priorIssues?.includes("repeat");
  const reserve = stage==="revise" && !duplicate && last?.pass && Math.max(...last.ratiosToLimits)<0.8;
  const feasible = history.some(r=>r.pass);
  const edit = stage==="revise" && available.edits_mm2==="set_text" && feasible && !reserve;
  // Before any feasible result, a one-parameter reference is easier to specify
  // than a nonuniform move. Never claim a size works without solving it.
  const tried = history.filter(r=>r.areasMm2?.every(a=>a===r.areasMm2[0])).map(r=>r.areasMm2[0]);
  const uniform = stage==="revise" && !feasible && available.uniform_mm2==="set_text" &&
    brief.sectionStockMm2?.some(a=>a>Math.max(0,...tried));
  const fan = stage==="build" && available.fan_mm2==="set_text";
  const task = {
    stage, task:cards.stages[edit?"edit":uniform?"uniform":fan?"fan":stage], available, displacementMm, stressMPa,
    ...((stage==="build" || stage==="revise") && brief.sectionStockMm2 &&
      {sectionStockMm2:brief.sectionStockMm2,stockRule:"Every bar area MUST be a number from sectionStockMm2, no units or scaling in code."}),
    ...(stage==="build" && {nodes_mm:[[0,0],[spanMm,0],loadPointMm,...otherJointsMm],boundary:[0,1,2,modulusGPa],
      ...polygonCard(cards.perimeterOrder,repair,fan),forcesN}),
    ...(stage==="revise" && {verified:history.at(-1), areasCount:history.at(-1).areasMm2.length}),
    ...(stage==="revise" && {prior:history.map(({round,pass,volumeCm3,areasMm2,maxMm,peakMPa})=>
      ({round,pass,volumeCm3,areasMm2,maxMm,peakMPa}))}),
    ...(stage==="select" && {prior:history.map(({round,pass,volumeCm3})=>({round,pass,volumeCm3}))}),
  };
  const syntax = stage==="select" || edit || uniform ? [...cards.syntaxReference.slice(0,-1),cards.oneFieldExample] : cards.syntaxReference;
  const messages = [
    { role:"system",content:[cards.title,cards.mission,...cards.protocol,...syntax,
      stage==="read" ? "Read only: define get and use it to read the receipt. Do NOT define or call put, press or submit."
        : "Include the four helper declarations, then write main using one nested bind per field. The final expression must be submit with result: \"receipt\". Do not stop at press."].join("\n") },
    { role:"user",content:JSON.stringify(task) },
  ];
  if (repair) {
    if (!repair.repeated && !task.groups && !fan && !["area","section_stock","repeat"].includes(repair.reason) && stage!=="select")
      messages.push({role:"assistant",content:repair.source.slice(0,3600)});
    const explanation = fan && task.crossing ? "Conflicting bars: "+task.crossing.map(pair=>pair.join("-")).join(" and ")+
      ". Choose your own pivot instead of specifying individual bars." : fixes[repair.reason];
    messages.push({role:"user",content:(repair.repeated ? "Start from scratch. The identical invalid program was returned twice. " : "")+
      "Rejected before writing. "+repair.reason+" "+(explanation??"")+
      " Rewrite the entire current-stage Lese program, no explanations."});
  }
  if (uniform) {
    messages.push({role:"user",content:[
      "All previous trials failed. Remaining trials: "+(brief.calls-history.length)+". Choose a uniform reference size now.",
      tried.length ? "Failed uniform areas: "+tried.join(", ")+". Choose a larger area." : "Prioritize passing all cases, not saving material yet.",
      "Use ONE put into uniform_mm2, then submit with run_cases and receipt.",
    ].join("\n")});
  } else if (stage==="revise") messages.push({role:"user",content:revisionFeedback(history,edit,brief)});
  if (task.sectionStockMm2 && !edit && !reserve) messages.push({role:"user",content:
    "Use ONLY these allowed bar areas in mm^2: "+task.sectionStockMm2.join(", ")+
    (uniform ? ". Choose one value for ALL bars." : ". Choose for each bar.")+" Return the full Lese program."});
  if (stage==="build") messages.push({role:"user",content:[
    fan ? "Write nodes_mm then boundary then fan_mm2. In fan_mm2 give three numbers then the array "+JSON.stringify(task.perimeterOrder)+". No member triples." :
      "Count the members before you answer: seven rim triples followed by four diagonal triples in ONE flat list of ELEVEN triples. You may start with a uniform section.",
    "Copy the chart helper syntax exactly. Use x,y,z as the three bind names. End main with exactly FOUR closing parentheses including the one for submit.",
  ].join("\n")});
  if (task.crossing && !fan) {
    const [first,second] = task.crossing;
    messages.push({role:"user",content:"Your diagonals "+first.join("-")+" and "+second.join("-")+
      " intersect. Remove that conflict. Choose a pivot yourself. Find ONE matching row in groups. "+
      "Copy all four pairs in that row and attach an available area to each. "+
      "The first number of EACH of the last four triples must be that SAME pivot, not a chain of different nodes."});
  }
  if (stage==="select") {
    const candidates = history.filter(r=>r.pass).map(r=>'"'+r.round+'" = '+r.volumeCm3+" cm^3");
    messages.push({role:"user",content:[
      "Choose the smallest of these valid options NOW: "+(candidates.join("; ")||'"0" = none passed')+".",
      "Use your choice as a LITERAL string digit in the winner field. No code to calculate it. No prior variable, no if, no min, no comparisons.",
      "Write all five fn definitions from the one-field chart example. Replace caption with winner, May with your chosen digit, draw with finish and legend with receipt.",
    ].join("\n")});
  }
  if (stage==="revise") messages.push({role:"user",content:
    "Return exactly five complete Lese declarations, starting with fn put, fn press, fn get, fn submit, fn main. The last one starts with fn main() = bind("});
  if (repair?.reason===missingFn) messages.push({role:"user",content:fixes[missingFn]});
  return messages;
}

export async function localAuthor(model,port,save,brief=cards.brief) {
  assert.match(model,/^[a-zA-Z0-9_.:-]{1,80}$/);
  assert.match(port,/^\d{5}$/);
  assert.ok(+port>=11000 && +port<=65535);
  const baseUrl = "http://127.0.0.1:"+port;
  const identity = async () => {
    const res = await fetch(baseUrl+"/api/tags",{redirect:"error",signal:AbortSignal.timeout(5000)});
    assert.equal(res.status,200);
    const tag = (await res.json()).models.find(x=>x.name===model);
    assert.match(tag?.digest,/^[a-f0-9]{64}$/);
    return {model,digest:tag.digest,parameters:tag.details.parameter_size,quantization:tag.details.quantization_level};
  };
  const profile = await identity();
  const usage = [];
  const requested = new Set();
  async function write(args) {
    assert.ok(usage.length<limit,"model call budget exhausted");
    const messages = messagesFor(args,brief);
    // A deterministic model needs new evidence, not a replay of an identical prompt.
    const fingerprint = sha(JSON.stringify(messages));
    assert.ok(!requested.has(fingerprint),"no new feedback; repeated model request stopped");
    requested.add(fingerprint);
    const call = {call:usage.length+1,stage:args.stage};
    usage.push(call);
    const start = performance.now();
    const source = await requestModelContent({
      protocol:"ollama",baseUrl,model,messages,output:"lese",signal:AbortSignal.timeout(180000),
      onResponse:status=>{ call.http=status; },onUsage:tokens=>{ call.tokens=tokens; },
    });
    Object.assign(call,{ms:Math.round(performance.now()-start),sha256:sha(source)});
    await save("call-"+String(call.call).padStart(2,"0"),{...call,messages,source});
    assert.equal(call.http,200);
    assert.ok(call.tokens?.input>0 && call.tokens?.output>0);
    return source;
  }
  return {profile,usage,write,brief, async verify() { assert.deepEqual(await identity(),profile); }};
}
