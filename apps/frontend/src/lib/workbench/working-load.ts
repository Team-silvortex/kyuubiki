import type { LoadCase, LoadCaseModel } from "./load-cases.ts";

type Boundary = LoadCase["conditions"][number];

function validOptional(value: number | undefined) {
  return value === undefined || Number.isFinite(value);
}

function equal(row: Boundary | undefined, node: Boundary) {
  return row?.id === node.id && row.fix_x === node.fix_x && row.fix_y === node.fix_y &&
    row.fix_z === node.fix_z && row.fix_rz === node.fix_rz && row.load_x === node.load_x &&
    row.load_y === node.load_y && row.load_z === node.load_z && row.moment_z === node.moment_z;
}

// Stored cases are sparse, in capture order. Avoid constructing a copy of a
// large mesh per case. Ambiguous or reordered rows do not get a name.
export function workingLoad(model: LoadCaseModel, cases: readonly LoadCase[]) {
  const active = cases.filter(c => c.missing === 0);
  if (!active.length) return null;
  let index = 0;
  for (const node of model.nodes as Boundary[]) {
    if (!Number.isFinite(node.load_y) || !validOptional(node.load_x) ||
      !validOptional(node.load_z) || !validOptional(node.moment_z)) return null;
    if (!(node.fix_x || node.fix_y || node.fix_z || node.fix_rz || node.load_x ||
      node.load_y || node.load_z || node.moment_z)) continue;
    for (let i=active.length-1; i>=0; i--) {
      if (!equal(active[i].conditions[index], node)) active.splice(i,1);
    }
    if (!active.length) return null;
    index++;
  }
  let members = 0;
  if (active.some(c => c.member_loads)) {
    for (const m of model.elements as {id:string; distributed_load_y?:number}[]) {
      if (!Number.isFinite(m.distributed_load_y)) return null;
      if (!m.distributed_load_y) continue;
      for (let i=active.length-1; i>=0; i--) {
        const expected = active[i].member_loads?.[members];
        if (expected?.id !== m.id || expected.distributed_load_y !== m.distributed_load_y) active.splice(i,1);
      }
      if (!active.length) return null;
      members++;
    }
  }
  const matches = active.filter(c=>c.conditions.length===index && (c.member_loads?.length ?? 0)===members);
  if (matches.length!==1) return null;

  const entry = matches[0];
  // Show signed components at the first loaded node/member, not a resultant.
  let count = 0;
  const parts: string[] = [];
  const display = (value: number) => String(Number(value.toPrecision(6)));
  for (const c of entry.conditions) {
    if (!(c.load_x || c.load_y || c.load_z || c.moment_z)) continue;
    count++;
    if (count > 1) continue;
    parts.push(c.id);
    if (c.load_x) parts.push("Fx " + display(c.load_x) + " N");
    if (c.load_y) parts.push("Fy " + display(c.load_y) + " N");
    if (c.load_z) parts.push("Fz " + display(c.load_z) + " N");
    if (c.moment_z) parts.push("Mz " + display(c.moment_z) + " N·m");
  }
  if (count>1) parts.push("+"+(count-1));
  const first = entry.member_loads?.[0];
  if (first) {
    parts.push(first.id, "qy " + display(first.distributed_load_y) + " N/m");
    if (members>1) parts.push("+"+(members-1));
  }
  if (!parts.length) parts.push("0 N");
  return {name:entry.name, details:parts.join(" · ")};
}
