import {archivedSeed,assembleSolidStudy,studyArtifacts,type StudyResult} from "./solid-study-graph";
import {bendingAxes,compareBendingAxes,type BendingGrid} from "./solid-bending-axes";
import {bendingFaces,bendingProfile,observeCantilever} from "./solid-cantilever-study";
import {faceCase,parseSolidFaceCase} from "./solid-face-case";
import {prepareSolidWorkflow} from "./solid-face-workflow";
import {observeSolidLevel} from "./solid-mesh-observation";
import {checkSupportBalance} from "./solid-support-balance";
import type {SolidReferenceOutput} from "./solid-reference-elements";

export const directionalStudyId="workflow.solid-cantilever-axes-v1";
const key=(grid:BendingGrid)=>grid.join("x");

export function prepareDirectionalStudy() {
  const faces=bendingFaces(),support=bendingProfile.support;
  return assembleSolidStudy(directionalStudyId,"Cantilever: length vs thickness","study_case/solid_cantilever_axes",
    faceCase(faces,support),bendingAxes.map(({grid})=>{
      const plan=prepareSolidWorkflow(faces,grid,support);
      for (const e of plan.input_artifacts.seed.elements) {
        e.youngs_modulus=bendingProfile.young;e.poisson_ratio=bendingProfile.poisson;
      }
      return {key:key(grid),plan};
    }));
}

export function recoverDirectionalStudy(runId:string,result:StudyResult) {
  const artifacts=studyArtifacts(result,directionalStudyId),record=parseSolidFaceCase(artifacts["case_output.case"]);
  const [face]=record.faces,expected=bendingFaces()[0];
  if (record.support!==bendingProfile.support || record.faces.length!==1 || face.side!==expected.side ||
      !("total_force_n" in face) || !("total_force_n" in expected) ||
      !expected.total_force_n.every((v,i)=>face.total_force_n[i]===v)) throw new Error("Directional cantilever case mismatch.");
  type Row={grid:BendingGrid;parent:number|null;nodes:number;elements:number;bending:ReturnType<typeof observeCantilever>};
  const rows:Row[]=[];
  for (const {grid,parent} of bendingAxes) {
    const name=key(grid),mesh=archivedSeed(artifacts["seed_"+name+".model"],grid);
    // Equal-cost X and Z refinements have identical counts. Verify the actual reference lattice.
    const positions=new Set<string>();
    for (const n of mesh.nodes) {
      const indices=[n.x/2*grid[0],n.y*grid[1],n.z*2*grid[2]];
      if (!indices.every((v,i)=>Number.isInteger(v) && v>=0 && v<=grid[i]) ||
          ![n.fix_x,n.fix_y,n.fix_z].every(v=>v===(n.x===0))) throw new Error("Directional mesh or clamp mismatch: "+name);
      positions.add(indices.join(","));
    }
    if (positions.size!==mesh.nodes.length) throw new Error("Duplicate directional mesh point: "+name);
    if (new Set(mesh.elements.map(e=>e.id)).size!==mesh.elements.length ||
        mesh.elements.some(e=>typeof e.id!=="string" || e.youngs_modulus!==bendingProfile.young ||
          e.poisson_ratio!==bendingProfile.poisson || new Set([e.node_a,e.node_b,e.node_c,e.node_d]).size!==4))
      throw new Error("Invalid archived directional element or material: "+name);
    const solved=artifacts["output_"+name+".result"] as SolidReferenceOutput|undefined;
    observeSolidLevel(mesh,solved);
    checkSupportBalance(mesh.nodes,record.faces,solved!);
    const bending=observeCantilever(mesh,solved!,parent===null?undefined:rows[parent].bending);
    if ([bending.tipChange,bending.energyChange].some(v=>v!==null && !Number.isFinite(v)))
      throw new Error("Unrepresentable directional change: "+name);
    rows.push({grid,parent,nodes:mesh.nodes.length,elements:mesh.elements.length,bending});
  }
  return {runId,status:"compared" as const,study:"cantilever_axes" as const,rows,axisComparison:compareBendingAxes(rows)};
}
