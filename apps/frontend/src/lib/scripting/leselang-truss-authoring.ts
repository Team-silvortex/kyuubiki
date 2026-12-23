import {
  checkLeseTrussBrief, mountDistances, trussChoice, trussStudy, trussSummary, skipsTrussJoint, TrussMemberError,
  type TrussBrief, type TrussDraft, type TrussTrial,
} from "../../../../desktop-shared/src/truss-study.ts";
import type { createTrussSeries } from "./truss-study-run";

type Series = Pick<ReturnType<typeof createTrussSeries>,"advance" | "finish">;
type Commit = { commit(mutation: () => void): void };
type Proposal = TrussDraft | { areasMm2: number[] };
type Intent = { action: "run"; proposal: Proposal } | { action: "finish"; best: number };
type Stage = "build" | "read" | "revise" | "select" | "done";
type Lease = { receipt: string; intent?: Intent; issue?: string };
type Layout = "members" | "fan_mm2" | "chains_mm2";

class CrossingMembers extends Error {
  readonly edges: number[][];
  constructor(i: number, j: number, a: number, b: number) {
    super("crossing_members");
    this.edges = [[i,j],[a,b]];
  }
}

function numbers(value: string, field?: "edits_mm2") {
  let data: unknown;
  try { data = JSON.parse(value); } catch { throw Error("numeric_array"); }
  if (field==="edits_mm2" && Array.isArray(data) && data.length===1 && Array.isArray(data[0]))
    throw Error("edit_wrapper");
  if (!Array.isArray(data) || !data.every(v => typeof v === "number" ||
      Array.isArray(v) && v.every(n => typeof n === "number"))) throw Error("numeric_array");
  return data;
}

// A single-plane project cannot silently treat a member passing through a joint
// or another member as a connection. Require explicit, subdivided members.
function checkPlanar({ nodes, bars }: TrussDraft) {
  const side = (i: number, j: number, k: number) => {
    const [x,y] = nodes[i], [u,v] = nodes[j], [a,b] = nodes[k];
    return Math.sign((u-x)*(b-y) - (v-y)*(a-x));
  };
  for (const [index,[i,j]] of bars.entries()) {
    if (skipsTrussJoint(nodes,i,j)) throw new TrussMemberError("joint_inside_member",i,j);
    for (const [a,b] of bars.slice(0,index)) {
      if (side(i,j,a)*side(i,j,b) < 0 && side(a,b,i)*side(a,b,j) < 0) throw new CrossingMembers(a,b,i,j);
    }
  }
}

// A polygon sketch, not a template. Its vertex order, pivot and both sizes
// are supplied by the author. Concave or crossed layouts still need checking.
function fanMembers(text: string, count: number) {
  const [pivot,rim,brace,cycle,...extra] = numbers(text);
  if (extra.length || !Array.isArray(cycle) || count<4 || count>trussStudy.maxNodes || cycle.length!==count ||
      new Set(cycle).size!==count || !cycle.every(i=>Number.isInteger(i) && i>=0 && i<count))
    throw Error("fan_cycle");
  if (typeof pivot!=="number" || !cycle.includes(pivot)) throw Error("fan_pivot");
  if (typeof rim!=="number" || typeof brace!=="number") throw Error("area");
  const bars = cycle.map((node,i)=>[node,cycle[(i+1)%count],rim]);
  const start = cycle.indexOf(pivot);
  for (let offset=2;offset<count-1;offset++) bars.push([pivot,cycle[(start+offset)%count],brace]);
  return bars;
}

class ExpansionError extends Error {
  readonly segments: [number,number];
  constructor(bars: number[][]) {
    super("bars");
    const unique = new Set(bars.map(([i,j]) => Math.min(i,j)+":"+Math.max(i,j)));
    this.segments = [bars.length,unique.size];
  }
}

// Stroke order is member order for every later stress and area vector.
// No implicit closure, deduplication, triangulation or section choice.
function chainMembers(text: string, nodes: number) {
  const bars: number[][] = [];
  for (const row of numbers(text)) {
    if (!Array.isArray(row) || row.length < 3) throw Error("chain");
    for (let i=2; i<row.length; i++) bars.push([row[i-1],row[i],row[0]]);
  }
  // The whole input field is bounded to 4096 bytes before parsing. Count all
  // strokes for feedback, but never truncate, merge or dispatch an invalid set.
  if (bars.length < 2*nodes-3 || bars.length > trussStudy.maxBars) throw new ExpansionError(bars);
  return bars;
}

function nearbyMembers(text: string, nodes: unknown[]) {
  const [mm,area,...extra] = numbers(text);
  if (extra.length || typeof mm!=="number" || !Number.isFinite(mm) || mm<=0 ||
      typeof area!=="number" || !Number.isFinite(area) || area<=0)
    throw Error("nearby");
  const bars = mountDistances(nodes).filter(([,,length])=>length<=mm).map(([i,j])=>[i,j,area]);
  if (bars.length < 2*nodes.length-3 || bars.length > trussStudy.maxBars) throw new ExpansionError(bars);
  return bars;
}

// [round, bar, area] for one change, or [round, [bar, area], ...].
// Both forms name an immutable base and pass the same member checks.
// The solver still receives and verifies an entire, self-contained design.
function editedAreas(text: string, trials: TrussTrial[]) {
  const [base,...changes] = numbers(text,"edits_mm2");
  if (typeof base !== "number" || !Number.isInteger(base) || base < 1 || base > trials.length)
    throw Error("edit_base");
  const edits = changes.length===2 && changes.every(x=>typeof x==="number") ? [changes] : changes;
  const areas = trials[base-1].design.bars.map(b=>b[2]);
  if (!edits.length || edits.length>areas.length) throw Error("edit_count");
  const seen = new Set<number>();
  for (const edit of edits) {
    if (!Array.isArray(edit) || edit.length !== 2) throw Error("edit_pair");
    const [index,area] = edit;
    if (!Number.isInteger(index) || index<0 || index>=areas.length) throw Error("edit_index");
    if (seen.has(index)) throw Error("edit_duplicate");
    seen.add(index);
    areas[index] = area;
  }
  return areas;
}

function resize(fields: Record<string,string>, trials: TrussTrial[]) {
  if (fields.edits_mm2) return editedAreas(fields.edits_mm2,trials);
  if (fields.uniform_mm2) {
    const values = numbers("["+fields.uniform_mm2+"]");
    if (values.length!==1 || typeof values[0]!=="number") throw Error("area");
    return trials[0].design.bars.map(()=>values[0]);
  }
  return numbers(fields.areas_mm2);
}

function design(fields: Record<string,string>, brief: TrussBrief, trials: TrussTrial[]): Proposal {
  if (trials.length) {
    const areasMm2 = resize(fields,trials);
    const draft = trussChoice({areasMm2},brief,trials);
    if (!draft) throw Error("empty_resize");
    return { areasMm2: draft.bars.map(b => b[2]) };
  }
  const boundary = numbers(fields.boundary);
  if (boundary.length !== 4) throw Error("boundary");
  const [pin,roller,loadNode,modulusGPa] = boundary;
  const nodes = numbers(fields.nodes_mm);
  const bars = fields.nearby ? nearbyMembers(fields.nearby,nodes) :
    fields.chains_mm2 ? chainMembers(fields.chains_mm2,nodes.length) :
    fields.fan_mm2 ? fanMembers(fields.fan_mm2,nodes.length) : numbers(fields.members);
  const draft = trussChoice({nodes,pin,roller,loadNode,modulusGPa,bars},brief,trials);
  if (!draft) throw Error("empty_design");
  checkPlanar(draft);
  return draft;
}

// Numeric evidence only. Project identifiers, full solver inputs and paths stay in Workbench.
function evidence(brief: TrussBrief, trials: TrussTrial[]) {
  const trial = trials.at(-1)!;
  const envelope = trial.design.bars.map((_,i) =>
    Math.max(...trial.results.map(r => Math.abs(r.stressesMPa[i]))));
  return {
    round: trials.length, ...trussSummary(brief,trial),
    areasMm2:trial.design.bars.map(b => b[2]), memberPeakMPa:envelope,
    cases:trial.results.map(({ maxMm,peakMPa,energyJ,criticalBar },i) =>
      ({ forceN:brief.forcesN[i], ...(brief.additionalLoadsN && {additionalLoadsN:brief.additionalLoadsN[i]}),
        maxMm,peakMPa,energyJ,criticalBar })),
  };
}

function selection(text: string, brief: TrussBrief, trials: TrussTrial[]) {
  if (!/^[0-9]$/.test(text)) throw Error("select_round");
  const summaries = trials.map(t => trussSummary(brief,t));
  const selected = summaries[Number(text)-1];
  if (!selected?.pass) {
    if (text === "0" && trials.length === brief.calls && !summaries.some(s => s.pass)) return 0;
    throw Error("select_feasible");
  }
  if (summaries.some(s => s.pass && s.volumeCm3 < selected.volumeCm3)) throw Error("select_lighter");
  if (summaries.find(s => s.pass && s.volumeCm3 === selected.volumeCm3) !== selected) throw Error("select_first");
  return Number(text);
}

export function createTrussAuthoring(raw: TrussBrief, series: Series, requireActive: () => void) {
  const brief = checkLeseTrussBrief(structuredClone(raw));
  if (!brief.loadPointMm || !brief.modulusGPa) throw Error("truss:anchors_required");
  const trials: TrussTrial[] = [];
  let stage: Stage = "build", busy = false, closed = false;
  let current: Lease | undefined;
  let best: number | undefined;
  function active() {
    requireActive();
    if (closed || busy || stage === "done") throw Error("truss:inactive");
  }
  function controls(layout: Layout = "members") {
    active();
    if (layout!=="members" && (stage!=="build" || !["fan_mm2","chains_mm2"].includes(layout))) throw Error("truss:layout");
    const id = crypto.randomUUID();
    const lease: Lease = { receipt: JSON.stringify(stage === "read"
      ? { id, ...evidence(brief,trials) } : { id, stage, status:"ready" }) };
    current = lease;
    function check() {
      active();
      if (current !== lease) throw Error("truss:expired");
    }
    const receipt = { read() {
      check();
      return { role:"text_field", title:"receipt", value:lease.receipt, enabled:true, editable:false, clicks:0 };
    } };
    if (stage === "read") return { receipt };
    const values: Record<string,string> = {};
    const canRun = stage !== "select";
    const canFinish = stage === "select";
    const resizing = stage === "revise";
    const fields = resizing ? ["areas_mm2","edits_mm2"] : ["nodes_mm","boundary",layout];
    const sketch = stage === "build" && layout === "chains_mm2";
    if (sketch) fields.push("nearby");
    if (resizing && !trials.some(t=>trussSummary(brief,t).pass)) fields.push("uniform_mm2");
    let chosen = "";
    const editableField = (key: string) => !chosen && !values[key] &&
      (!resizing || Object.keys(values).length===0) &&
      !(sketch && (key === "chains_mm2" && values.nearby || key === "nearby" && values.chains_mm2));
    const field = (key: string) => ({
      read() {
        check();
        const editable = editableField(key);
        return { role:"text_field", title:key, value:values[key] ?? "", enabled:editable, editable, clicks:0 };
      },
      setText(value: string, ctx: Commit) {
        ctx.commit(() => {
          check();
          if (!editableField(key) || typeof value !== "string" || !value.trim() ||
              new TextEncoder().encode(value).length > 4096) throw Error("truss:field");
          values[key] = value;
        });
      },
    });
    function button(key: string, required: string[]) {
      const ready = () => !chosen && (sketch ? Boolean(values.nodes_mm && values.boundary &&
        (values.nearby || values.chains_mm2)) : resizing ? required.some(k=>values[k]) :
        Object.keys(values).length === required.length && required.every(k => values[k]));
      return {
        read() {
          check();
          return { role:"button", title:key, value:key, enabled:ready(), editable:false, clicks:Number(chosen === key) };
        },
        click(ctx: Commit) {
          ctx.commit(() => {
            check();
            if (!ready()) throw Error("truss:missing_fields");
            chosen = key;
            let crossing: number[][] | undefined;
            let member: number[] | undefined;
            let segments: [number,number] | undefined;
            try {
              lease.intent = key === "run_cases" ? { action:"run", proposal:design(values,brief,trials) }
                : { action:"finish", best:selection(values.winner,brief,trials) };
            } catch (e) {
              lease.issue = e instanceof Error ? e.message : "invalid";
              if (e instanceof CrossingMembers) crossing = e.edges;
              if (e instanceof TrussMemberError) member = e.member;
              if (e instanceof ExpansionError) segments = e.segments;
            }
            // No project or solver mutation until the VM has read back this fresh decision.
            lease.receipt = JSON.stringify({ id, stage, nonce:crypto.randomUUID(),
              status:lease.intent ? "prepared" : "invalid", issue:lease.issue, crossing, member, segments });
          });
        },
      };
    }
    return { receipt,
      ...(canRun && { ...Object.fromEntries(fields.map(k => [k,field(k)])), run_cases:button("run_cases",fields) }),
      ...(canFinish && { winner:field("winner"), finish:button("finish",["winner"]) }),
    };
  }

  async function confirm(observed: string) {
    active();
    const lease = current;
    current = undefined;
    if (!lease || observed !== lease.receipt) throw Error("truss:receipt");
    if (stage === "read") {
      stage = trials.length === brief.calls ? "select" : "revise";
      return;
    }
    if (!lease.intent) throw Error("truss:" + (lease.issue ?? "not_prepared"));
    const intent = lease.intent;
    busy = true;
    try {
      if (intent.action === "finish") {
        await series.finish();
        requireActive();
        best = intent.best;
        stage = "done";
      } else {
        const trial = await series.advance(async () => ({ call:trials.length+1, proposal:intent.proposal }));
        requireActive();
        if (!trial || trial.results.length !== brief.forcesN.length) throw Error("truss:unfinished");
        trials.push(trial);
        stage = "read";
      }
    } catch (e) {
      // Once a write may have started, require reconciliation, never another grant.
      closed = true;
      throw e;
    } finally { busy = false; }
  }
  return {
    controls, confirm, close() { closed = true; current = undefined; },
    preview(observed:string) {
      active();
      if (!current || current.receipt!==observed) throw Error("truss:receipt");
      return structuredClone(current.intent);
    },
    get next() { return closed || busy ? null : stage; },
    result() {
      if (closed || stage !== "done") throw Error("truss:unfinished");
      return structuredClone({ brief, best:best || null, designs:trials.map(t => ({ ...t,...trussSummary(brief,t) })) });
    },
  };
}
