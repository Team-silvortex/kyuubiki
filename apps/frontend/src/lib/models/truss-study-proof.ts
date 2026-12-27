import type { Truss2dJobInput, Truss2dResult } from "../api/fem-2d-line";
import type { Truss3dJobInput, Truss3dNodeInput, Truss3dResult } from "../api/fem-3d";
import type { JobEnvelope } from "../api/fem-shared";
import type { JointLoad, Pair, TrussDraft, TrussProof } from "../../../../desktop-shared/src/truss-study";

export function trussInput(design: TrussDraft, force: Pair, additional: JointLoad[] = []): Truss2dJobInput {
  const loads = new Map<number,Pair>([[design.loadNode,force]]);
  for (const [i,x,y] of additional) {
    if (loads.has(i) || !design.nodes[i] || i===design.pin || i===design.roller)
      throw Error("joint_load");
    loads.set(i,[x,y]);
  }
  return {
    nodes: design.nodes.map(([x,y], i) => ({
      id: "N" + i, x:x / 1000, y:y / 1000, fix_x:i === design.pin,
      fix_y:i === design.pin || i === design.roller,
      load_x:loads.get(i)?.[0] ?? 0, load_y:loads.get(i)?.[1] ?? 0,
    })),
    elements: design.bars.map(([node_i,node_j,area], i) => ({
      id:"B" + i, node_i, node_j, area:area / 1e6, youngs_modulus:design.modulusGPa * 1e9,
    })),
  };
}

function close(a: number, b: number, floor = 1e-12) {
  return Number.isFinite(a) && Number.isFinite(b) &&
    Math.abs(a - b) <= floor + 1e-8 * Math.max(Math.abs(a),Math.abs(b));
}

function assert(ok: unknown): asserts ok {
  if (!ok) throw Error("truss:readback_mismatch");
}
function isSpatial(node:Truss2dJobInput["nodes"][number]):node is Truss3dNodeInput {
  return "fix_z" in node;
}

export function sameTrussInput(raw: unknown, expected: Truss2dJobInput | Truss3dJobInput) {
  const actual = raw as Truss2dJobInput;
  if (!Array.isArray(actual?.nodes) || !Array.isArray(actual?.elements) ||
      actual.nodes.length !== expected.nodes.length || actual.elements.length !== expected.elements.length) return false;
  const matches = (row: object, wanted: object) => Object.entries(wanted).every(([k,v]) => {
    const a = row?.[k as keyof typeof row];
    return typeof v === "number" ? Number.isFinite(a) && Math.abs(v-a) <= Math.abs(v) * 1e-13 : a === v;
  });
  return expected.nodes.every((n,i) => matches(actual.nodes[i],n)) &&
    expected.elements.every((e,i) => matches(actual.elements[i],e) &&
      !actual.elements[i].material_id);
}

export type TrussIdentity = Pick<TrussProof,"projectId"|"modelId"|"versionId"|"version"|"jobId">;

// Reconstruct members from returned nodal motion, not from a summary metric.
// All calculations here are SI. Only the final receipt uses mm and MPa.
export function trussProof(ids: TrussIdentity, input: Truss2dJobInput | Truss3dJobInput, envelope: JobEnvelope): TrussProof {
  const {job} = envelope;
  assert(job?.job_id === ids.jobId && job.worker_id && job.status === "completed" && job.has_result !== false &&
    job.project_id === ids.projectId && job.model_version_id === ids.versionId);
  return { ...ids, workerId:job.worker_id, ...trussReading(input, envelope.result) };
}

// A direct solve has no project identity. Share the physical checks, not a fabricated identity.
export function trussReading(input: Truss2dJobInput | Truss3dJobInput, result: unknown) {
  const r = result as (Truss2dResult | Truss3dResult) & {total_strain_energy?:number};
  assert(sameTrussInput(r?.input,input) && Array.isArray(r.nodes) && Array.isArray(r.elements) &&
    r.nodes.length === input.nodes.length && r.elements.length === input.elements.length);
  // The approved input decides the dimension, never the returned envelope.
  const spatial = !!input.nodes.length && "fix_z" in input.nodes[0];
  const residual: [number,number,number][] = [];
  const z: number[] = [], uz: number[] = [];
  let max = 0, energyJ = 0, work = 0, magnitude = 0;
  for (const [i,n] of input.nodes.entries()) {
    const a = r.nodes[i];
    assert(a?.index === i && a.id === n.id && close(a.x,n.x) && close(a.y,n.y) &&
      Number.isFinite(a.ux) && Number.isFinite(a.uy));
    assert((!n.fix_x || a.ux === 0) && (!n.fix_y || a.uy === 0));
    assert(spatial === ("fix_z" in n));
    let height=0, dz=0, fz=0;
    if (isSpatial(n)) {
      assert("z" in a && close(a.z,n.z) && Number.isFinite(a.uz) && (!n.fix_z || a.uz === 0));
      height=a.z;
      dz=a.uz;
      fz=n.load_z;
    }
    z.push(height);
    uz.push(dz);
    max = Math.max(max,Math.hypot(a.ux,a.uy,dz));
    residual.push([n.load_x,n.load_y,fz]);
    work += n.load_x * a.ux + n.load_y * a.uy + fz * dz;
    magnitude += Math.hypot(n.load_x,n.load_y,fz);
  }
  const stressesMPa = input.elements.map((b,k) => {
    const {node_i:i,node_j:j} = b, a = r.elements[k], p = r.nodes[i], q = r.nodes[j];
    const dx = q.x-p.x, dy = q.y-p.y, dz=z[j]-z[i], length = Math.hypot(dx,dy,dz);
    const strain = ((q.ux-p.ux)*dx+(q.uy-p.uy)*dy+(uz[j]-uz[i])*dz)/(length*length);
    const stress = strain*b.youngs_modulus, force = stress*b.area;
    assert(a?.index === k && a.id === b.id && a.node_i === i && a.node_j === j &&
      close(a.length,length) && close(a.strain,strain) && close(a.stress,stress,1e-4) &&
      close(a.axial_force,force,1e-7));
    residual[i][0] += force*dx/length;
    residual[i][1] += force*dy/length;
    residual[i][2] += force*dz/length;
    residual[j][0] -= force*dx/length;
    residual[j][1] -= force*dy/length;
    residual[j][2] -= force*dz/length;
    energyJ += force*strain*length/2;
    return a.stress / 1e6;
  });
  input.nodes.forEach((n,i) => {
    const [x,y,zForce] = residual[i];
    const tol = magnitude*1e-7;
    assert((n.fix_x || Math.abs(x) < tol) && (n.fix_y || Math.abs(y) < tol) &&
      (!("fix_z" in n) || n.fix_z || Math.abs(zForce)<tol));
  });
  const peakMPa = Math.max(...stressesMPa.map(Math.abs));
  assert(close(energyJ,work/2,0) && energyJ > 0 && close(max,r.max_displacement,0) &&
    close(peakMPa * 1e6, r.max_stress,0));
  if (r.total_strain_energy !== undefined) assert(close(energyJ,r.total_strain_energy,0));
  return { maxMm:max*1000, peakMPa, energyJ, stressesMPa,
    criticalBar:stressesMPa.findIndex(s => Math.abs(s) === peakMPa) };
}
