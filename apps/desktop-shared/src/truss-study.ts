// Hub and Workbench each check this contract before a new draft can be applied.
// Model output is data, never a host action, API destination or project ID.
export const trussStudy = {
  protocol: "kyuubiki.truss-editor/v1",
  path: "/research/truss?newProject=manual&study=truss-editor",
  maxCalls: 8, maxNodes: 12, maxBars: 32, maxLoads: 4,
} as const;

export const trussLeseStudy = {
  protocol:"kyuubiki.truss-lese/v1",
  path:"/research/truss?newProject=manual&study=truss-script",
  // One Hub inspection, a new design per round, one reusable read, one final
  // selection, and at most three corrections before any corresponding write.
  modelLimit:(rounds:number) => rounds + 6,
} as const;

// Mounts, supports and admissible sections, never a pre-authored topology.
export function instrumentRack(reverse = false):TrussBrief {
  // Preserve the original four cases (and numbering) before their mirrors.
  const cases = [[-140,90,90],[-140,260,260],[140,90,260],[140,260,90]];
  if (reverse) cases.push(...cases.map(([x,l,r])=>[-x,l,r]));
  return parseTrussBrief({
    spanMm:1200, loadPointMm:[600,260], modulusGPa:69,
    otherJointsMm:[[240,0],[480,0],[720,0],[960,0],[120,220],[360,250],[840,250],[1080,220]],
    forcesN:cases.map(([x])=>[x,-140]),
    additionalLoadsN:cases.map(([,l,r])=>[[8,0,-l],[9,0,-r]]),
    clearanceMm:[555,40,645,118], displacementMm:0.5, stressMPa:25, calls:6,
    sectionStockMm2:[10,12,16,20,25,30,32,40,50,60,80,100,120,150,180,220],
  }, cases.length);
}

export type Pair = [number, number];
export type TrussFeedback = { issue: string; crossing?: Pair[]; member?: Pair; segments?: Pair };

export class TrussMemberError extends Error {
  readonly member: Pair;
  constructor(issue: "clearance_member" | "joint_inside_member" | "duplicate", i: number, j: number) {
    super(issue);
    this.member = [i,j];
  }
}
export type JointLoad = [node: number, fx: number, fy: number];
type Clearance = [left: number, bottom: number, right: number, top: number];
export type TrussBrief = {
  spanMm: number; displacementMm: number; stressMPa: number; forcesN: Pair[]; calls: number;
  loadPointMm?: Pair; otherJointsMm?: Pair[]; modulusGPa?: number;
  sectionStockMm2?: number[];
  additionalLoadsN?: JointLoad[][];
  clearanceMm?: Clearance;
};
export type TrussDraft = {
  nodes: Pair[]; pin: number; roller: number; loadNode: number; modulusGPa: number;
  bars: [number, number, number][];
};
export type TrussProof = {
  projectId: string; modelId: string; versionId: string; jobId: string; workerId: string;
  version: number; maxMm: number; peakMPa: number; energyJ: number; criticalBar: number;
  stressesMPa: number[];
};
export type TrussTrial = { design: TrussDraft; results: TrussProof[] };
export type TrussStep = "project" | "geometry" | "save" | "solve" | "readback";

// Compare dimensionless demands, never the raw numbers in mm and MPa.
// Preserve the first governing case and prefer displacement on an exact tie.
export function axialDemand(
  limits:{limitMm:number;limitMPa:number},
  rows:readonly Pick<TrussProof,"maxMm"|"peakMPa">[],
  requested?:"deformation"|"stress",
) {
  if (!rows.length || ![limits.limitMm,limits.limitMPa].every(v=>Number.isFinite(v) && v>0))
    throw Error("study:review_scope");
  let utilization=-Infinity,load=0,field:"deformation"|"stress"="deformation";
  for (const [index,row] of rows.entries()) {
    const displacement=row.maxMm/limits.limitMm,stress=row.peakMPa/limits.limitMPa;
    if (!Number.isFinite(displacement) || !Number.isFinite(stress) || displacement<0 || stress<0)
      throw Error("study:review_measurement");
    const measure=requested ?? (stress>displacement?"stress":"deformation");
    const ratio=measure==="stress"?stress:displacement;
    if (ratio>utilization) {
      load=index+1;
      field=measure;
      utilization=ratio;
    }
  }
  return {load,field,utilization};
}

function object(raw: unknown, keys: string[]) {
  if (raw && typeof raw === "object" && !Array.isArray(raw) && Object.keys(raw).length === keys.length &&
      keys.every(key => Object.hasOwn(raw, key))) return raw as Record<string, unknown>;
  throw Error("fields");
}
function range(v: unknown, min: number, max: number): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
}
function pair(p: unknown, bound: number): p is Pair {
  return Array.isArray(p) && p.length === 2 && range(p[0], -bound, bound) && range(p[1], -bound, bound);
}
function index(v: unknown, n: number): v is number {
  return range(v, 0, n - 1) && Number.isInteger(v);
}

export function checkTrussBrief(raw: unknown): TrussBrief {
  return parseTrussBrief(raw,trussStudy.maxLoads);
}

export function checkLeseTrussBrief(raw: unknown): TrussBrief {
  const brief = parseTrussBrief(raw,8);
  // Larger grants are valid only for the complete, ordered rack sweep.
  if (brief.forcesN.length > trussStudy.maxLoads &&
      JSON.stringify(brief) !== JSON.stringify(instrumentRack(true))) throw Error("brief");
  return brief;
}

function parseTrussBrief(raw: unknown, maxLoads:number): TrussBrief {
  const optional = ["loadPointMm", "otherJointsMm", "modulusGPa", "sectionStockMm2", "additionalLoadsN", "clearanceMm"]
    .filter(k => raw && typeof raw === "object" && Object.hasOwn(raw,k));
  const { spanMm, displacementMm, stressMPa, forcesN, calls, loadPointMm, otherJointsMm, modulusGPa, sectionStockMm2,
    additionalLoadsN, clearanceMm } =
    object(raw, ["spanMm", "displacementMm", "stressMPa", "forcesN", "calls", ...optional]);
  if (!range(spanMm, 10, 10000) || !range(displacementMm, 0.00001, 100) ||
      !range(stressMPa, 0.01, 1000) || !range(calls, 1, trussStudy.maxCalls) || !Number.isInteger(calls) ||
      !Array.isArray(forcesN) || !range(forcesN.length, 2, maxLoads) ||
      !forcesN.every(p => pair(p, 10000) && Math.hypot(...p) >= 0.01)) throw Error("brief");
  const brief: TrussBrief = { spanMm, displacementMm, stressMPa, forcesN, calls };
  if (optional.includes("loadPointMm")) {
    if (!pair(loadPointMm,10000)) throw Error("loadPoint");
    const [x,y] = loadPointMm;
    if (Math.hypot(x,y) < 1 || Math.hypot(x-spanMm,y) < 1) throw Error("loadPoint");
    brief.loadPointMm = loadPointMm;
  }
  if (optional.includes("otherJointsMm")) {
    if (!brief.loadPointMm || !Array.isArray(otherJointsMm) || !range(otherJointsMm.length,1,trussStudy.maxNodes-3))
      throw Error("loadPoint");
    const fixed: Pair[] = [[0,0],[spanMm,0],brief.loadPointMm];
    for (const node of otherJointsMm) {
      if (!pair(node,10000) || fixed.some(([x,y]) => Math.hypot(node[0]-x,node[1]-y) < 1)) throw Error("loadPoint");
      fixed.push(node);
    }
    brief.otherJointsMm = otherJointsMm;
  }
  if (optional.includes("modulusGPa")) {
    if (!range(modulusGPa,1,500)) throw Error("stiffness");
    brief.modulusGPa = modulusGPa;
  }
  if (optional.includes("sectionStockMm2")) {
    if (!Array.isArray(sectionStockMm2) || !range(sectionStockMm2.length,1,256) ||
        !sectionStockMm2.every(a => range(a,1,10000)) ||
        new Set(sectionStockMm2).size !== sectionStockMm2.length) throw Error("section_stock");
    brief.sectionStockMm2 = [...sectionStockMm2];
  }
  if (optional.includes("additionalLoadsN")) {
    // Indices are meaningful only with a locked nodal layout. Never allow
    // support loads, overwriting the primary force, or last-write-wins loads.
    const count = brief.otherJointsMm?.length;
    if (!count || !Array.isArray(additionalLoadsN) || additionalLoadsN.length !== forcesN.length)
      throw Error("joint_load");
    brief.additionalLoadsN = Array.from(additionalLoadsN, loads => {
      if (!Array.isArray(loads) || loads.length > count) throw Error("joint_load");
      const used = new Set<number>();
      return Array.from(loads, load => {
        if (!Array.isArray(load) || load.length !== 3 || !index(load[0],count+3) || load[0]<3 ||
            used.has(load[0]) || !pair(load.slice(1),10000) || Math.hypot(load[1],load[2]) < 0.01)
          throw Error("joint_load");
        used.add(load[0]);
        return [load[0],load[1],load[2]] as JointLoad;
      });
    });
  }
  const cases = forcesN.map((p,i) =>
    JSON.stringify([p,...(brief.additionalLoadsN?.[i] ?? []).slice().sort((a,b)=>a[0]-b[0])]));
  if (new Set(cases).size !== forcesN.length) throw Error("brief");
  if (optional.includes("clearanceMm")) {
    if (!Array.isArray(clearanceMm) || clearanceMm.length !== 4 ||
        !Array.from(clearanceMm).every(v=>range(v,-10000,10000)) ||
        clearanceMm[0]>=clearanceMm[2] || clearanceMm[1]>=clearanceMm[3]) throw Error("clearance");
    brief.clearanceMm = [...clearanceMm] as Clearance;
  }
  return brief;
}

export function caseLoads(brief: TrussBrief, loadNode: number, caseIndex: number): JointLoad[] {
  if (!index(caseIndex,brief.forcesN.length)) throw Error("load_case");
  return [[loadNode,...brief.forcesN[caseIndex]], ...(brief.additionalLoadsN?.[caseIndex] ?? [])];
}

// Clip the segment parameter against both slabs of a closed service window.
// Contact, even just at a corner, violates the declared centreline clearance.
function intersectsWindow(a: Pair, b: Pair, window: Clearance) {
  let enter = 0, leave = 1;
  for (const k of [0,1]) {
    const delta = b[k] - a[k];
    if (!delta) {
      if (a[k]<window[k] || a[k]>window[k+2]) return false;
    } else {
      const t = (window[k]-a[k])/delta, u = (window[k+2]-a[k])/delta;
      enter = Math.max(enter,Math.min(t,u));
      leave = Math.min(leave,Math.max(t,u));
    }
  }
  return enter <= leave;
}

export function skipsTrussJoint(nodes: Pair[], i: number, j: number) {
  const [x,y] = nodes[i], [u,v] = nodes[j];
  return nodes.some(([a,b],k) => k !== i && k !== j && (u-x)*(b-y) === (v-y)*(a-x) &&
    (a-x)*(a-u) <= 0 && (b-y)*(b-v) <= 0);
}

export class CrossingMembers extends Error {
  readonly edges: number[][];
  constructor(i: number, j: number, a: number, b: number) {
    super("crossing_members");
    this.edges = [[i,j],[a,b]];
  }
}

// A single-plane project cannot silently treat a member passing through a joint
// or another member as a connection. Require explicit, subdivided members.
export function checkPlanar({ nodes, bars }: TrussDraft) {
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

// Integer reach breakpoints, not a shape recommendation. Run the same geometry
// and rigidity checks as the editor; no loads are solved and no members omitted.
export function trussReachMenu(nodes: Pair[], brief: TrussBrief, counts: number[][]) {
  const distances = mountDistances(nodes);
  const stock = brief.sectionStockMm2;
  if (!stock?.length || !brief.modulusGPa) return [];
  const reaches: number[] = [];
  for (const [reach, count] of counts) {
    if (count < 2 * nodes.length - 3 || count > trussStudy.maxBars) continue;
    const bars = distances.filter(([,,length]) => length <= reach).map(([i,j]) => [i,j,stock[0]]);
    try {
      checkPlanar(checkTrussDraft({nodes, pin:0, roller:1, loadNode:2, modulusGPa:brief.modulusGPa, bars},brief));
      reaches.push(reach);
    } catch (error) {
      if (!(error instanceof CrossingMembers || error instanceof TrussMemberError ||
          (error instanceof Error && error.message === "mechanism"))) throw error;
    }
  }
  return reaches;
}

// Stable member indices for section edits. Include all pairs, even ones
// through obstacles: deciding to omit a member belongs to the author.
export function mountDistances(nodes: unknown): [number,number,number][] {
  if (!Array.isArray(nodes) || !range(nodes.length,3,trussStudy.maxNodes) ||
      !nodes.every(p => pair(p,10000))) throw Error("nodes");
  const distances: [number,number,number][] = [];
  for (let i=0; i<nodes.length; i++) {
    for (let j=i+1; j<nodes.length; j++) {
      const dx=nodes[i][0]-nodes[j][0], dy=nodes[i][1]-nodes[j][1];
      distances.push([i,j,Math.sqrt(dx*dx + dy*dy)]);
    }
  }
  return distances;
}

// Geometry facts only. The author still chooses all connections and sections.
export function trussMountConstraints(nodes: Pair[], window?: Clearance) {
  const throughWindow: Pair[] = [], throughJoint: Pair[] = [];
  const counts = new Map<number,number>();
  const ids = nodes.map((_,i) => i).sort((i,j) => nodes[i][0]-nodes[j][0]);
  for (const [i,j,length] of mountDistances(nodes)) {
    const mm = Math.ceil(length);
    counts.set(mm,(counts.get(mm) ?? 0)+1);
    if (window && intersectsWindow(nodes[i],nodes[j],window)) throughWindow.push([i,j]);
    if (skipsTrussJoint(nodes,i,j)) throughJoint.push([i,j]);
  }
  let total = 0;
  const pairsWithinMm = [...counts].sort(([a],[b])=>a-b).map(([mm,count])=>[mm,total+=count]);
  return {baseByX:ids.filter(i=>nodes[i][1]===0), offBaseByX:ids.filter(i=>nodes[i][1]!==0),
    throughWindow, throughJoint, pairsWithinMm};
}

// Reject mechanisms before creating a project. Columns are the free translations
// and rows are unit extensions. This is a kinematic screen, not a second solver.
function hasFullRank({ nodes, bars, pin, roller }: TrussDraft) {
  const columns = nodes.flatMap((_, i) => i === pin ? [] : i === roller ? [2*i] : [2*i, 2*i+1]);
  const matrix = bars.map(([i, j]) => {
    const dx = nodes[j][0] - nodes[i][0], dy = nodes[j][1] - nodes[i][1];
    const length = Math.hypot(dx, dy);
    return columns.map(col => (Math.floor(col / 2) === i ? -1 : Math.floor(col / 2) === j ? 1 : 0) *
      (col % 2 ? dy : dx) / length);
  });
  for (let c = 0; c < columns.length; c++) {
    let pivot = c;
    for (let k = c + 1; k < matrix.length; k++)
      if (Math.abs(matrix[k][c]) > Math.abs(matrix[pivot][c])) pivot = k;
    if (Math.abs(matrix[pivot][c]) < 1e-7) return false;
    [matrix[c], matrix[pivot]] = [matrix[pivot], matrix[c]];
    for (let k = c + 1; k < matrix.length; k++) {
      const f = matrix[k][c] / matrix[c][c];
      for (let j = c + 1; j < columns.length; j++) matrix[k][j] -= f * matrix[c][j];
    }
  }
  return true;
}

export function checkTrussDraft(raw: unknown, brief: TrussBrief): TrussDraft {
  const { nodes, pin, roller, loadNode, modulusGPa, bars } =
    object(raw, ["nodes", "pin", "roller", "loadNode", "modulusGPa", "bars"]);
  if (!Array.isArray(nodes) || !range(nodes.length, 3, trussStudy.maxNodes) ||
      !nodes.every(p => pair(p, 10000))) throw Error("nodes");
  const n = nodes.length;
  if (!index(pin,n) || !index(roller,n) || !index(loadNode,n) || new Set([pin,roller,loadNode]).size !== 3)
    throw Error("supports");
  if (Math.abs(Math.abs(nodes[pin][0] - nodes[roller][0]) - brief.spanMm) > 1e-8 ||
      Math.abs(nodes[pin][1] - nodes[roller][1]) > 1e-8) throw Error("span");
  if (!range(modulusGPa, 1, 500)) throw Error("modulus");
  if (brief.modulusGPa !== undefined && modulusGPa !== brief.modulusGPa) throw Error("stiffness");
  if (brief.loadPointMm) {
    const [x,y] = brief.loadPointMm;
    if (nodes[pin][0] !== 0 || nodes[pin][1] !== 0 || nodes[roller][0] !== brief.spanMm || nodes[roller][1] !== 0)
      throw Error("origin");
    if (nodes[loadNode][0] !== x || nodes[loadNode][1] !== y) throw Error("loadPoint");
    if (brief.otherJointsMm && (pin !== 0 || roller !== 1 || loadNode !== 2 ||
        nodes.length !== brief.otherJointsMm.length+3 ||
        brief.otherJointsMm.some(([u,v],k) => nodes[k+3][0] !== u || nodes[k+3][1] !== v)))
      throw Error("loadPoint");
  }
  if (!Array.isArray(bars) || !range(bars.length, 2*n-3, trussStudy.maxBars)) throw Error("bars");
  const pairs = new Set<string>();
  const elements: TrussDraft["bars"] = [];
  for (const bar of bars) {
    if (!Array.isArray(bar) || bar.length !== 3) throw Error("bars");
    const [i,j,area] = bar;
    if (!index(i,n) || !index(j,n) || i === j) throw Error("indices");
    if (brief.clearanceMm && intersectsWindow(nodes[i],nodes[j],brief.clearanceMm))
      throw new TrussMemberError("clearance_member",i,j);
    if (!range(area, 1, 10000)) throw Error("area");
    if (brief.sectionStockMm2 && !brief.sectionStockMm2.includes(area)) throw Error("section_stock");
    const key = [Math.min(i,j), Math.max(i,j)].join(":");
    if (pairs.has(key)) throw new TrussMemberError("duplicate",i,j);
    pairs.add(key);
    elements.push([i,j,area]);
  }
  for (let i=0; i<n; i++) {
    const [x,y] = nodes[i];
    for (let j=0; j<i; j++) if (Math.hypot(x-nodes[j][0], y-nodes[j][1]) < 1) throw Error("spacing");
  }
  const draft = { nodes, pin, roller, loadNode, modulusGPa, bars:elements };
  if (!hasFullRank(draft)) throw Error("mechanism");
  return draft;
}

export function trussChoice(raw: unknown, brief: TrussBrief, trials: TrussTrial[]): TrussDraft | null {
  const base = trials.at(-1)?.design;
  if (!base) return checkTrussDraft(raw,brief);
  const { areasMm2 } = object(raw, ["areasMm2"]);
  if (!Array.isArray(areasMm2)) throw Error("resize");
  if (!areasMm2.length) return null;
  if (areasMm2.length !== base.bars.length) throw Error("resize");
  if (trials.some(t => t.design.bars.every((bar, i) => bar[2] === areasMm2[i]))) throw Error("repeat");
  return checkTrussDraft({ ...base, bars:base.bars.map(([i,j], k) => [i,j,areasMm2[k]]) }, brief);
}

export function volumeCm3(design: TrussDraft) {
  const {nodes} = design;
  return design.bars.reduce((s,[i,j,area]) => s + area *
    Math.hypot(nodes[j][0]-nodes[i][0], nodes[j][1]-nodes[i][1]), 0) / 1000;
}

// A component-wise envelope need not occur in a single load case. Keep the
// first governing saved version for each quantity independently, also on ties.
export function trussEnvelopeLabel({results}: TrussTrial) {
  if (!results.length) throw Error("truss:missing_evidence");
  const movement = results.reduce((a,b)=>b.maxMm>a.maxMm ? b : a);
  const stress = results.reduce((a,b)=>b.peakMPa>a.peakMPa ? b : a);
  return "|u| " + movement.maxMm.toFixed(5) + " mm (V" + movement.version + ") · |σ| " +
    stress.peakMPa.toFixed(4) + " MPa (V" + stress.version + ")";
}

export function trussSummary(brief: TrussBrief, trial: TrussTrial) {
  const {design,results} = trial;
  const volume = volumeCm3(design);
  const peakMPa = Math.max(...results.map(row => row.peakMPa));
  const maxMm = Math.max(...results.map(row => row.maxMm));
  const pass = results.length === brief.forcesN.length && peakMPa <= brief.stressMPa && maxMm <= brief.displacementMm;
  return { volumeCm3:volume, maxMm, peakMPa, pass };
}

// IDs never go back to the planner. Require one ordered, distinct version and
// one terminal job for every load. The editor independently checks the physics.
export function checkTrussProof(raw: unknown, draft: TrussDraft, prior: TrussProof[]): TrussProof {
  return checkAxialProof(raw,draft.bars.length,prior);
}

export function checkAxialProof(raw: unknown, members:number, prior: readonly TrussProof[]): TrussProof {
  const p = object(raw, ["projectId","modelId","versionId","jobId","workerId","version",
    "maxMm","peakMPa","energyJ","criticalBar","stressesMPa"]);
  if (![p.projectId,p.modelId,p.versionId,p.jobId].every(x =>
      typeof x === "string" && /^[a-zA-Z0-9_-]{1,160}$/.test(x)) ||
      // Native dispatch names the executor as transport@agent, not a resource ID.
      typeof p.workerId !== "string" || p.workerId.length > 160 ||
      !/^[a-zA-Z0-9_.:-]+(?:@[a-zA-Z0-9_.:-]+)?$/.test(p.workerId) ||
      p.version !== prior.length + 1 || prior.some(r => p.projectId !== r.projectId || p.modelId !== r.modelId ||
        p.versionId === r.versionId || p.jobId === r.jobId) ||
      !range(p.maxMm,0,1e6) || !range(p.peakMPa,0,1e9) || !range(p.energyJ,0,1e12) ||
      !(p.maxMm > 0 && p.peakMPa > 0 && p.energyJ > 0) ||
      !index(p.criticalBar,members) || !Array.isArray(p.stressesMPa) ||
      p.stressesMPa.length !== members || !p.stressesMPa.every(s => range(s,-1e9,1e9)) ||
      Math.abs(p.stressesMPa[p.criticalBar]) !== p.peakMPa ||
      p.peakMPa !== Math.max(...p.stressesMPa.map(Math.abs))) throw Error("proof");
  return p as TrussProof;
}
