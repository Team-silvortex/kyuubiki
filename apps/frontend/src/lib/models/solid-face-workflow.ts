import template from "../../../../../sdks/rust/fixtures/solid-tetra-adjacent-faces.workflow.json";
import box from "../../../../../sdks/rust/fixtures/solid-tetra-unloaded-box.json";
import type { WorkflowGraphDefinition } from "../api/workflow-types";
import type { FaceDeclaration } from "./solid-face-case";

export const solidLevels = [1, 2, 4] as const;
export type SolidLevel = typeof solidLevels[number];

function boxMesh(n: SolidLevel): typeof box {
  if (n === 1) return structuredClone(box);
  if (!solidLevels.includes(n)) throw new RangeError("Unsupported reference solid refinement.");
  const nodes: typeof box.nodes = [], elements: typeof box.elements = [];
  const index = (i:number,j:number,k:number) => (i*(n+1)+j)*(n+1)+k;
  const origin = box.nodes[0], far = box.nodes[7];
  for (let i=0; i<=n; i++) for (let j=0; j<=n; j++) for (let k=0; k<=n; k++) {
    const corner = [i,j,k].every(q=>q===0 || q===n) ? box.nodes[(4*i+2*j+k)/n] : undefined;
    nodes.push({id:corner?.id ?? `n:${i}:${j}:${k}`, x:origin.x+(far.x-origin.x)*i/n,
      y:origin.y+(far.y-origin.y)*j/n, z:origin.z+(far.z-origin.z)*k/n,
      fix_x:corner?.fix_x ?? false, fix_y:corner?.fix_y ?? false, fix_z:corner?.fix_z ?? false,
      load_x:0,load_y:0,load_z:0});
    if (i===n || j===n || k===n) continue;
    // Tile the same six tetrahedra: neighboring cells must agree on their face diagonals.
    const local = (c:number) => index(i+(c>>2),j+((c>>1)&1),k+(c&1));
    for (const e of box.elements) elements.push({...e,id:`${i}:${j}:${k}:${e.id}`,
      node_a:local(e.node_a),node_b:local(e.node_b),node_c:local(e.node_c),node_d:local(e.node_d)});
  }
  return {nodes,elements};
}

export function prepareSolidWorkflow(faces: FaceDeclaration[], level: SolidLevel = 1) {
  if (!faces.length) throw new Error("solid_face_case: declare at least one face before preparing a solve");
  const graph: WorkflowGraphDefinition = structuredClone(template);
  const bridge = graph.nodes.find(n => n.operator_id === "bridge.solid_tetra_face_loads")!;
  bridge.config = {faces:structuredClone(faces)};
  return {graph, input_artifacts:{seed:boxMesh(level)}};
}
