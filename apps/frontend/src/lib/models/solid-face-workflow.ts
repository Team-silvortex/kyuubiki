import template from "../../../../../sdks/rust/fixtures/solid-tetra-adjacent-faces.workflow.json";
import quadratic from "../../../../../sdks/rust/fixtures/solid-tetra-p2-faces.workflow.json";
import box from "../../../../../sdks/rust/fixtures/solid-tetra-unloaded-box.json";
import type { WorkflowGraphDefinition } from "../api/workflow-types";
import { clampBoundary, type FaceDeclaration, type ProjectSolidSupport, type SolidSide } from "./solid-face-case";
import { rotatedReferenceFace, type specimenRotation } from "./solid-reference-rotation";

export const solidLevels = [1, 2, 4] as const;
export function elementOrder(value:unknown):"P1"|"P2" {
  if (value===undefined || value==="P1") return "P1";
  if (value==="P2") return value;
  throw new RangeError("Expected elementOrder P1 or P2.");
}
export type SolidLevel = typeof solidLevels[number];
export type SolidSupport = ProjectSolidSupport | "symmetry_min_planes";
type ReferenceGrid = readonly [number,number,number];
const referenceNodeBudget = 225;
type TetSplit = "reference" | "mirror_y" | "symmetric_y";
export function referenceTetSplit(value:unknown): TetSplit {
  if (value==="reference" || value==="mirror_y" || value==="symmetric_y") return value;
  throw new RangeError("Expected tetrahedral split reference, mirror_y or symmetric_y.");
}

export function referenceGrid(value:unknown): ReferenceGrid {
  if (!Array.isArray(value) || value.length !== 3)
    throw new RangeError("Expected three solid grid divisions [nx,ny,nz].");
  const [nx,ny,nz]=value;
  if (![nx,ny,nz].every(n=>[1,2,4,8].includes(n)) || (nx+1)*(ny+1)*(nz+1)>referenceNodeBudget)
    throw new RangeError(`Unsupported reference solid refinement (1,2,4,8 divisions per axis; at most ${referenceNodeBudget} nodes).`);
  return [nx,ny,nz];
}

function boxMesh(level: SolidLevel|ReferenceGrid, split:TetSplit): typeof box {
  const [nx,ny,nz]=referenceGrid(typeof level==="number"?[level,level,level]:level);
  if (split==="reference" && nx===1 && ny===1 && nz===1) return structuredClone(box);
  if (split==="symmetric_y" && ny%2!==0) throw new RangeError("symmetric_y requires an even number of width divisions.");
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
    // Flip only the local y bit. Swapping two vertices restores the signed volume;
    // the two halves still share the same x-z face diagonals on their interface.
    const flip=split==="mirror_y" || (split==="symmetric_y" && j>=ny/2);
    const local = (c:number) => index(i+(c>>2),j+(((c>>1)&1)^Number(flip)),k+(c&1));
    for (const e of box.elements) elements.push({...e,id:nx===1&&ny===1&&nz===1 ? e.id : `${i}:${j}:${k}:${e.id}`,
      node_a:local(e.node_a),node_b:local(flip?e.node_c:e.node_b),node_c:local(flip?e.node_b:e.node_c),node_d:local(e.node_d)});
  }
  return {nodes,elements};
}

export function prepareSolidWorkflow(faces: FaceDeclaration[], level: SolidLevel|ReferenceGrid = 1,
  support:SolidSupport = "three_points", rotate?:ReturnType<typeof specimenRotation>,split:TetSplit="reference",order:"P1"|"P2"="P1") {
  if (!faces.length) throw new Error("solid_face_case: declare at least one face before preparing a solve");
  if (rotate && (support === "three_points" || support === "symmetry_min_planes"))
    throw new Error("Rotation requires a fully clamped face; directional support constraints cannot rotate with this model.");
  const graph: WorkflowGraphDefinition = structuredClone(template);
  const bridge = graph.nodes.find(n => n.operator_id === "bridge.solid_tetra_face_loads")!;
  bridge.config = {faces:rotate ? faces.map(face=>rotatedReferenceFace(face,rotate)) : structuredClone(faces)};
  const seed=boxMesh(level,split);
  if (support==="symmetry_min_planes") {
    for (const n of seed.nodes) { n.fix_x=n.x===0; n.fix_y=n.y===0; n.fix_z=n.z===0; }
  } else if (support!=="three_points") {
    const {axis,coordinate}=clampBoundary(support);
    for (const n of seed.nodes) n.fix_x=n.fix_y=n.fix_z=(n[axis]===coordinate);
  }
  if (rotate) for (const n of seed.nodes) [n.x,n.y,n.z]=rotate([n.x,n.y,n.z]);
  if (order==="P2") {
    const faceSupport=(side:SolidSide,fix:boolean[])=>({side:rotate?rotatedReferenceFace({side,pressure_pa:0},rotate).side:side,fix});
    const supports=support==="three_points"?[]:support==="symmetry_min_planes"
      ? (["x_min","y_min","z_min"] as const).map((s,i)=>faceSupport(s,[0,1,2].map(a=>a===i)))
      : [faceSupport(clampBoundary(support).side,[true,true,true])];
    const graph:WorkflowGraphDefinition=structuredClone(quadratic);
    return {graph,input_artifacts:{seed:{...seed,element_order:order,faces:rotate?faces.map(f=>rotatedReferenceFace(f,rotate)):structuredClone(faces),supports}}};
  }
  return {graph, input_artifacts:{seed}};
}
