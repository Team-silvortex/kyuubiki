// Hub and Workbench each check this contract before a new draft can be applied.
// Model output is data, never a host action, API destination or project ID.
export const trussStudy = {
  protocol: "kyuubiki.truss-editor/v1",
  path: "/research/truss?newProject=manual&study=truss-editor",
  maxCalls: 8, maxNodes: 12, maxBars: 32, maxLoads: 4,
} as const;

export type Pair = [number, number];
export type TrussBrief = {
  spanMm: number; displacementMm: number; stressMPa: number; forcesN: Pair[]; calls: number;
  loadPointMm?: Pair; otherJointsMm?: Pair[]; modulusGPa?: number;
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
  const optional = ["loadPointMm", "otherJointsMm", "modulusGPa"].filter(k => raw && typeof raw === "object" && Object.hasOwn(raw,k));
  const { spanMm, displacementMm, stressMPa, forcesN, calls, loadPointMm, otherJointsMm, modulusGPa } =
    object(raw, ["spanMm", "displacementMm", "stressMPa", "forcesN", "calls", ...optional]);
  if (!range(spanMm, 10, 10000) || !range(displacementMm, 0.00001, 100) ||
      !range(stressMPa, 0.01, 1000) || !range(calls, 1, trussStudy.maxCalls) || !Number.isInteger(calls) ||
      !Array.isArray(forcesN) || !range(forcesN.length, 2, trussStudy.maxLoads) ||
      !forcesN.every(p => pair(p, 10000) && Math.hypot(...p) >= 0.01) ||
      new Set(forcesN.map(p => p.join(","))).size !== forcesN.length) throw Error("brief");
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
  return brief;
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
    if (!range(area, 1, 10000)) throw Error("area");
    const key = [Math.min(i,j), Math.max(i,j)].join(":");
    if (pairs.has(key)) throw Error("duplicate");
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
      !index(p.criticalBar,draft.bars.length) || !Array.isArray(p.stressesMPa) ||
      p.stressesMPa.length !== draft.bars.length || !p.stressesMPa.every(s => range(s,-1e9,1e9)) ||
      Math.abs(p.stressesMPa[p.criticalBar]) !== p.peakMPa ||
      p.peakMPa !== Math.max(...p.stressesMPa.map(Math.abs))) throw Error("proof");
  return p as TrussProof;
}
