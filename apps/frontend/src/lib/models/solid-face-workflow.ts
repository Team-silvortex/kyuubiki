import template from "../../../../../sdks/rust/fixtures/solid-tetra-adjacent-faces.workflow.json";
import box from "../../../../../sdks/rust/fixtures/solid-tetra-unloaded-box.json";
import type { WorkflowGraphDefinition } from "../api/workflow-types";
import { clampBoundary, type FaceDeclaration, type ProjectSolidSupport } from "./solid-face-case";
import type { BendingGrid } from "./solid-bending-axes";
import { rotatedReferenceFace, type specimenRotation } from "./solid-reference-rotation";

export const solidLevels = [1, 2, 4] as const;
export type SolidLevel = typeof solidLevels[number];
export type SolidSupport = ProjectSolidSupport | "symmetry_min_planes";

function boxMesh(level: SolidLevel|BendingGrid): typeof box {
  if (level === 1) return structuredClone(box);
  const [nx,ny,nz]=typeof level==="number"?[level,level,level]:level;
  if (![nx,ny,nz].every(n=>[1,2,4,8].includes(n)) || (nx+1)*(ny+1)*(nz+1)>125)
    throw new RangeError("Unsupported reference solid refinement.");
  const nodes: typeof box.nodes = [], elements: typeof box.elements = [];
  const index = (i:number,j:number,k:number) => (i*(ny+1)+j)*(nz+1)+k;
  const origin = box.nodes[0], far = box.nodes[7];
  for (let i=0; i<=nx; i++) for (let j=0; j<=ny; j++) for (let k=0; k<=nz; k++) {
    const corner = (i===0||i===nx) && (j===0||j===ny) && (k===0||k===nz)
      ? box.nodes[4*i/nx+2*j/ny+k/nz] : undefined;
    nodes.push({id:corner?.id ?? `n:${i}:${j}:${k}`, x:origin.x+(far.x-origin.x)*i/nx,
      y:origin.y+(far.y-origin.y)*j/ny, z:origin.z+(far.z-origin.z)*k/nz,
      fix_x:corner?.fix_x ?? false, fix_y:corner?.fix_y ?? false, fix_z:corner?.fix_z ?? false,
      load_x:0,load_y:0,load_z:0});
    if (i===nx || j===ny || k===nz) continue;
    // Tile the same six tetrahedra: neighboring cells must agree on their face diagonals.
    const local = (c:number) => index(i+(c>>2),j+((c>>1)&1),k+(c&1));
    for (const e of box.elements) elements.push({...e,id:`${i}:${j}:${k}:${e.id}`,
      node_a:local(e.node_a),node_b:local(e.node_b),node_c:local(e.node_c),node_d:local(e.node_d)});
  }
  return {nodes,elements};
}

export function prepareSolidWorkflow(faces: FaceDeclaration[], level: SolidLevel|BendingGrid = 1,
  support:SolidSupport = "three_points", rotate?:ReturnType<typeof specimenRotation>) {
  if (!faces.length) throw new Error("solid_face_case: declare at least one face before preparing a solve");
  if (rotate && (support === "three_points" || support === "symmetry_min_planes"))
    throw new Error("Rotation requires a fully clamped face; directional support constraints cannot rotate with this model.");
  const graph: WorkflowGraphDefinition = structuredClone(template);
  const bridge = graph.nodes.find(n => n.operator_id === "bridge.solid_tetra_face_loads")!;
  bridge.config = {faces:rotate ? faces.map(face=>rotatedReferenceFace(face,rotate)) : structuredClone(faces)};
  const seed=boxMesh(level);
  if (support==="symmetry_min_planes") {
    for (const n of seed.nodes) { n.fix_x=n.x===0; n.fix_y=n.y===0; n.fix_z=n.z===0; }
  } else if (support!=="three_points") {
    const {axis,coordinate}=clampBoundary(support);
    for (const n of seed.nodes) n.fix_x=n.fix_y=n.fix_z=(n[axis]===coordinate);
  }
  if (rotate) for (const n of seed.nodes) [n.x,n.y,n.z]=rotate([n.x,n.y,n.z]);
  return {graph, input_artifacts:{seed}};
}
