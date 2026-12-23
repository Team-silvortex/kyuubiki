import { requestModelContent, ModelRequestError } from "./hub-model-protocol.js";
import { readStudyFailure } from "./shared/study-model-evidence.js";
import { trussSummary, trussLeseStudy, trussStudy, caseLoads, trussMountConstraints } from "./shared/truss-study.js";
import { trussRejection } from "./shared/truss-study-copy.js";
import { lesePrimer } from "./shared/lese-primer.js";

// Raised only at the local decision boundary, never by the transport or VM.
export class StudyCorrectionStop extends Error {
  constructor(reason) {
    super("lese:"+reason);
    this.reason = reason;
  }
}

const rounds = (brief,trials) => trials.map((trial,i) => ({
  round:i+1, ...trussSummary(brief,trial),
  areasMm2:trial.design.bars.map(b=>b[2]),
  peakPerMemberMPa:trial.design.bars.map((_,k) =>
    Math.max(...trial.results.map(r=>Math.abs(r.stressesMPa[k])))),
}));
const fix = {
  syntax:"Resubmit raw Lese. Match the example declarations and nested bind parentheses exactly. Bind every GUI operation separately.",
  readback:"The final expression must return the observed receipt text AFTER the last button press.",
  bars:"For nearby check the cumulative pair count and adjust the reach. Count segments, not rows for chains: n joint IDs create n-1 bars. Remove duplicate paths.",
  nearby:"Set nearby to a JSON pair [positive_reach_mm,stock_area_mm2].",
  chain:"Each row is a path: one stock area followed by at least two joint IDs.",
  nodes:"Copy nodes_mm exactly as an array of numeric pairs, without changing the joint order.",
  numeric_array:"Encode the array as a single JSON string. Use numbers, not expressions, comments or trailing commas.",
  duplicate:"Remove the duplicate; [i,j] and [j,i] name the same member. Recount and check rigidity.",
  indices:"Use two different zero-based joint indices in each row. Never use the physical x rank as a joint ID.",
  clearance_member:"At least one bar intersects the closed service window. Consider shorter diagonal members.",
  mechanism:"The members do not form a rigid truss. Triangulate each panel. Do not join collinear vertices through an intermediate node.",
  crossing_members:"Use a single plane. Diagonals must not cross except at a common joint.",
  joint_inside_member:"Split every bar at each intermediate joint.",
  section_stock:"Choose discrete areas from stock only.",
  repeat:"This vector was already tested. Choose another stock combination.",
  resize:"One area for every member, in original order.",
  edit_index:"Use a zero-based member index from memberOrder, not a joint ID.",
  edit_base:"The start of edits_mm2 is a one-based round number.",
  edit_wrapper:"For one change use exactly [baseRound,barIndex,newAreaMm2]. No outer array.",
  edit_pair:"Each edit must be a two-number row [member index, area].",
  edit_count:"Supply at least one edit, not more edits than members.",
  edit_duplicate:"Change each member index at most once.",
  select_feasible:"Select a passing round. Use 0 only if there is none.",
  select_lighter:"Select the least volume among passing rounds.",
  select_first:"Break ties by earliest round.",
};

// Work from the observed envelope, never a predicted or preselected winner.
// The scalar control is available only until a passing reference exists.
function revisionCard(brief,trials,goal) {
  const prior=rounds(brief,trials);
  const row=prior.at(-1);
  if (!row || trials.some(t=>t.results.length!==brief.forcesN.length)) throw Error("lese:incomplete");
  const best=prior.filter(r=>r.pass).sort((a,b)=>a.volumeCm3-b.volumeCm3)[0];
  const ratio=Math.max(row.maxMm/brief.displacementMm,row.peakMPa/brief.stressMPa);
  const uniform=r=>r.areasMm2.every(v=>v===r.areasMm2[0]);
  const used=prior.filter(uniform).map(r=>r.areasMm2[0]);
  const available=brief.sectionStockMm2.filter(v=>!used.includes(v));
  const scalar=!best && uniform(row) && available.some(v=>v>row.areasMm2[0]);
  const task=scalar ?
    "Workbench: choose a NEW stock size for the entire truss to pass all load cases. Use one put into uniform_mm2 (one number, not an array), submit run_cases then read receipt." :
    best ? "Workbench: minimize material volume. Try a local reduction on one lightly stressed bar of an already passing round. "+
    "Keep all other members. One put into edits_mm2: exactly THREE numbers as JSON text [baseRound,barIndex,newAreaMm2]. "+
    "Then submit run_cases and read receipt. No nested arrays. Do not repeat any tested design." :
    "Workbench: keep the topology. Increase stiffness. Use one put into areas_mm2 with a flat array of exactly "+
    row.areasMm2.length+" areas in memberOrder. Do not repeat a previous design. Submit run_cases then read receipt.";
  const goalLine="Goal: "+goal;
  const latest="Verified FEM across "+brief.forcesN.length+" cases. Displacement limit "+brief.displacementMm+
    " mm, stress limit "+brief.stressMPa+" MPa. Last measured/allowed ratio: "+ratio.toFixed(5)+".";
  const guidance=scalar ?
    "Measured with uniform area "+row.areasMm2[0]+" mm2. Increasing area by factor k divides both readings by k. "+
    "Choose a larger area from the untested stock (mm2): "+available.join(", ")+". Only field: uniform_mm2." :
    "Stock mm2: "+brief.sectionStockMm2.join(", ")+". "+
    (best ? "A passing reference is round "+best.round+". Verify displacement again. Round "+best.round+
      " bar measurements [zero-based barIndex,currentAreaMm2,maxAbsStressMPa]: "+
      JSON.stringify(best.areasMm2.map((a,i)=>[i,a,best.peakPerMemberMPa[i]])) :
      "No design passed yet. Increase stiffness before attempting weight reduction.");
  const data={memberOrder:trials[0].design.bars.map(([i,j])=>[i,j]),
    prior:prior.map(({peakPerMemberMPa,...r})=>r.round===row.round && r.round!==best?.round ?
      {...r,peakPerMemberMPa} : r)};
  return {task,context:[goalLine,latest,guidance,"Verified FEM observations: "+JSON.stringify(data)].join("\n")};
}

// A hint about a rejected program, never a parser, grant or source rewriter.
function syntaxHint(source, fields) {
  if (!source) return "";
  const body=source.replace(/"(?:[^"\\]|\\.)*"/g,'""');
  const writes=body.match(/\bput\s*\(\s*key\s*:\s*""/g)?.length ?? 0;
  const balance=(body.match(/\(/g)?.length??0)-(body.match(/\)/g)?.length??0);
  return [writes>fields ? " Found "+writes+" put calls; only "+fields+" fields exist." : "",
    balance ? " Parenthesis count outside strings: "+Math.abs(balance)+" more "+(balance>0?"opening":"closing")+"." : ""].join("");
}

// Local drawing information only. A skipped mount in the same band can
// explain a crossing even if it does not lie on the offending line.
function crossingHint(nodes, pairs) {
  if (!Array.isArray(pairs) || pairs.length!==2 || !pairs.every(pair=>
    Array.isArray(pair) && pair.length===2 && pair[0]!==pair[1] &&
      pair.every(i=>Number.isInteger(i) && i>=0 && i<nodes.length))) return "";
  const notes=[];
  for (const [i,j] of pairs) {
    const [x,y]=nodes[i], [u,v]=nodes[j];
    if ((y===0)!==(v===0)) continue;
    const skipped=nodes.flatMap(([a,b],k)=>(b===0)===(y===0) &&
      a>Math.min(x,u) && a<Math.max(x,u) ? ["N"+k+" ("+a+","+b+")"] : []);
    if (skipped.length) notes.push("N"+i+"-N"+j+" spans past "+skipped.join(", ")+" on the "+
      (y===0 ? "base" : "elevated")+" side. Check where to break this path.");
  }
  return notes.length ? " "+notes.join(" ")+" Check counts and remove duplicates before submitting." : "";
}

export function authorMessages({stage,brief,goal,trials,feedback,last}) {
  const nodes = [[0,0],[brief.spanMm,0],brief.loadPointMm,...brief.otherJointsMm];
  const minimum=2*nodes.length-3;
  const stock = brief.sectionStockMm2;
  const revision=stage==="revise" ? revisionCard(brief,trials,goal) : null;
  const spec = {
    nodes_mm:nodes, boundary:[0,1,2,brief.modulusGPa], stock_mm2:stock,
    cases:brief.forcesN.map((_,i)=>caseLoads(brief,2,i)),
    limits:{maxDisplacementMm:brief.displacementMm, absoluteStressMPa:brief.stressMPa},
    clearance_mm:brief.clearanceMm, designs:brief.calls,
  };
  const task = {
    inspect:"Hub: request a read-only check of the already running solver pool in Installer. No fields. Use exactly one press on inspect_services, then return receipt. Do not set text.",
    build:"Workbench: design a planar truss. Copy nodes_mm and boundary exactly. Choose ONE drawing method:\n"+
      "nearby: JSON [reach_mm,stock_area_mm2]. Connect EVERY pair at distance <= reach, including any forbidden pairs (these invalidate the drawing). "+
      "pairsWithinMm lists [reach_mm, cumulative bar count]; choose your own reach.\n"+
      "chains_mm2: JSON rows [[area_mm2,i,j,k,...],...]. Connect consecutive joint IDs only, NOT last to first. Draw independent paths, one stock size for the initial test.\n"+
      `Use ${minimum}-${trussStudy.maxBars} bars TOTAL. No duplicates, crossings or skipping intermediate joints. `+
      "No contact with the service window. Exactly one submit of run_cases then read receipt. "+
      "One physical assembly. Resize later from measurements.",
    read:"Workbench: read-only inspection. Only receipt is granted. Define get and main, no other functions. No writes or clicks. Return the entire value of receipt. This read program will be reused after later rounds.",
    revise:revision?.task,
    select:"Workbench: set winner to the one-based round number of the passing design with smallest volumeCm3, earliest on ties. "+
      "Only if none pass set winner to 0. One click on finish, then return receipt.",
  }[stage];
  if (!task) throw Error("lese:stage");
  const fields = stage==="build" ? 3 : stage==="read" || stage==="inspect" ? 0 : 1;
  const messages = [
    {role:"system",content:lesePrimer(fields,stage!=="read").join("\n")},
    {role:"user",content:task},
  ];
  if (stage==="build") messages.push({role:"user",content:[
    "Synthetic tabletop instrument support, 2D pin-jointed linear statics. Minimize volume (length times area) under all cases.",
    "Boundary indices: pin xy, roller y, primary load joint, Young modulus GPa. Each case: simultaneous [joint,fx_N,fy_N] forces.",
    "clearance_mm is a closed no-cross rectangle [left,bottom,right,top] for bar centerlines.",
    "Reference data only. The cases, limits, stock, clearance and budget are NOT controls.",
    JSON.stringify(spec), "Design goal: "+goal,
    "Joint IDs sorted by x. Pairs in throughWindow or throughJoint are FORBIDDEN (both directions).",
    JSON.stringify(trussMountConstraints(nodes,brief.clearanceMm)),
    "Joint IDs by physical x: "+nodes.map((_,i)=>i).sort((i,j)=>nodes[i][0]-nodes[j][0]).join(",")+
      ". Use exactly three put calls: nodes_mm, boundary, then either nearby OR chains_mm2. "+
      "Immediately submit run_cases and get receipt. No other fields exist.",
  ].join("\n")});
  if (revision) messages.push({role:"user",content:revision.context});
  if (stage==="select") {
    const data=rounds(brief,trials).map(({round,volumeCm3,pass})=>({round,volumeCm3,pass}));
    messages.push({role:"user",content:"Verified FEM observations: "+JSON.stringify(data)});
  }
  if (feedback) {
    const {code,label} = trussRejection("en",feedback.issue,feedback.crossing,feedback.member,feedback.segments);
    if (last) messages.push({role:"assistant",content:last});
    const tip = (Object.hasOwn(fix,code) ? " "+fix[code] : "") +
      (code==="crossing_members" ? crossingHint(nodes,feedback.crossing) : "")+
      (code==="syntax" ? syntaxHint(last,fields) : "");
    messages.push({role:"user",content:"Rejected before project writes. "+code+": "+label+"."+tip+
      " Return the entire corrected program."});
  }
  return messages;
}

export function createLeseAuthor(options) {
  return studyAuthor(options,authorMessages,trussLeseStudy.modelLimit(options.brief.calls),["read"]);
}

export function studyAuthor({brief,connection,goal,signal,active,record,onAttempt,request = requestModelContent},
  cards,limit,reusable) {
  let count=0, repairs=0, last="", lastStage;
  const cached = new Map();
  const sent = new Set();
  const programs = [];
  const live = () => { if (signal.aborted || !active()) throw Error("lese:closed"); };
  async function write(stage,trials,feedback) {
    live();
    if (cached.has(stage)) {
      if (feedback) throw new StudyCorrectionStop("replay_rejected");
      return cached.get(stage);
    }
    if (feedback && stage!==lastStage) throw Error("lese:unconfirmed");
    if (count>=limit || (feedback && ++repairs>3)) throw new StudyCorrectionStop("budget");
    const messages = cards({stage,brief,goal,trials,feedback,last});
    const fingerprint=JSON.stringify(messages);
    if (sent.has(fingerprint)) throw new StudyCorrectionStop("repeat");
    sent.add(fingerprint);
    const round=++count;
    lastStage=stage;
    onAttempt(round,stage,!!feedback,feedback?.issue);
    const controller=new AbortController(), stop=()=>controller.abort();
    signal.addEventListener("abort",stop,{once:true});
    const timer=setTimeout(stop,120_000), at=performance.now();
    const entry={round,stage,...(feedback && {repair:feedback.issue})};
    try {
      const response = await request({...connection,signal:controller.signal,messages,output:"lese",
        onResponse(status,id){ entry.status=status; entry.requestId=id; },onUsage(tokens){ entry.tokens=tokens; }});
      live();
      if (controller.signal.aborted) throw Error("timeout");
      if (response.length>8192 || new TextEncoder().encode(response).length>8192)
        throw new ModelRequestError("proposal_size");
      last=response.trim().replace(/^```(?:lese)?\s*\n([\s\S]*?)\n```$/i,"$1").trim();
      return {round,source:last,stage};
    } catch (err) {
      live();
      const code=controller.signal.aborted ? "timeout" : err instanceof ModelRequestError ? err.code : "transport";
      const failure=readStudyFailure({protocol:connection.protocol,status:entry.status,providerCode:err.providerCode,code});
      throw Object.assign(Error("lese:provider"),{failure});
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort",stop);
      record({...entry,ms:Math.round(performance.now()-at)});
    }
  }
  return {write,programs, accept(program) {
    if (cached.has(program.stage)) {
      if (program!==cached.get(program.stage)) throw Error("lese:wrong_program");
      return;
    }
    if (reusable.includes(program.stage)) cached.set(program.stage,program);
    programs.push(program);
  }};
}
