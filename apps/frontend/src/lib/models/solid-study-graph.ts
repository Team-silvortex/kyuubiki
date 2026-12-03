import type { WorkflowGraphDefinition } from "../api/workflow-types";
import { boxFaceResultant,faceCase,parseSolidFaceCase,clampBoundary,type FaceDeclaration,type ProjectSolidSupport } from "./solid-face-case";
import { prepareSolidWorkflow,solidLevels } from "./solid-face-workflow";
import { observeSolidLevel,probeVerdict,SOLID_CHANGE_LIMIT,type ProbeReading } from "./solid-mesh-observation";
import { checkSupportBalance,type SupportResult } from "./solid-support-balance";
import type { SolidLevelOutput } from "./solid-mesh-observation";

export const solidStudyId="workflow.solid-refinement-v1";

export function prepareSolidStudy(faces:FaceDeclaration[],support:ProjectSolidSupport) {
  const loaded=faces.filter(f=>boxFaceResultant(f).some(v=>v!==0));
  if (!loaded.length || (support!=="three_points" && loaded.every(f=>f.side===clampBoundary(support).side)))
    throw new Error("Declare a nonzero load outside the fixed support first.");
  return assembleSolidStudy(solidStudyId,"Three-grid solid refinement","study_case/solid_refinement",faceCase(faces,support),
    solidLevels.map(level=>({key:String(level),plan:prepareSolidWorkflow(faces,level,support)})));
}

export function assembleSolidStudy(id:string,name:string,caseType:string,record:unknown,
  branches:{key:string;plan:ReturnType<typeof prepareSolidWorkflow>}[]) {
  const port={id:"case",artifact_type:caseType};
  const graph:WorkflowGraphDefinition={schema_version:"kyuubiki.workflow-graph/v1",id,version:"1.0.0",
    name,entry_nodes:["case_input"],output_nodes:["case_output"],
    nodes:[{id:"case_input",kind:"input",inputs:[],outputs:[port]},{id:"case_output",kind:"output",inputs:[port],outputs:[]}],
    edges:[{id:"case_record",from:{node:"case_input",port:"case"},to:{node:"case_output",port:"case"},artifact_type:port.artifact_type}]};
  const input_artifacts:Record<string,unknown>={case_input:record};
  for (const {key,plan} of branches) {
    const name=(id:string)=>id+"_"+key;
    graph.defaults=plan.graph.defaults;
    graph.entry_nodes!.push(name("seed")); graph.output_nodes!.push(name("output"));
    graph.nodes.push(...plan.graph.nodes.map(n=>({...n,id:name(n.id)})));
    graph.edges!.push(...plan.graph.edges!.map(e=>({...e,id:name(e.id),from:{...e.from,node:name(e.from.node)},to:{...e.to,node:name(e.to.node)}})));
    input_artifacts[name("seed")]=plan.input_artifacts.seed;
  }
  return {graph,input_artifacts};
}

type Seed=ReturnType<typeof prepareSolidWorkflow>["input_artifacts"]["seed"];
export function archivedSeed(value:unknown,level:number|readonly [number,number,number]):Seed {
  const [nx,ny,nz]=typeof level==="number"?[level,level,level]:level;
  const count=(nx+1)*(ny+1)*(nz+1);
  const seed=value as Partial<Seed>|null;
  if (!Array.isArray(seed?.nodes) || seed.nodes.length!==count ||
      !Array.isArray(seed.elements) || seed.elements.length!==6*nx*ny*nz ||
      !seed.nodes.every(n=>n && typeof n.id==="string" && [n.x,n.y,n.z].every(Number.isFinite) &&
        [n.fix_x,n.fix_y,n.fix_z].every(b=>typeof b==="boolean")) ||
      new Set(seed.nodes.map(n=>n.id)).size!==seed.nodes.length ||
      !seed.elements.every(t=>t && [t.node_a,t.node_b,t.node_c,t.node_d].every(i=>
        Number.isInteger(i) && i>=0 && i<count)))
    throw new Error("Missing or invalid archived solid mesh: level "+level+".");
  return seed as Seed;
}

export type StudyResult={workflow_id?:string;artifacts?:Record<string,unknown>;failed_nodes?:string[];skipped_nodes?:string[]};
export function studyArtifacts(result:StudyResult|undefined,id:string) {
  if (result?.workflow_id!==id || !result.artifacts) throw new Error("Not a complete solid study of the requested type.");
  if (result.failed_nodes?.length || result.skipped_nodes?.length) throw new Error("Incomplete solid workflow: failed or skipped nodes.");
  return result.artifacts;
}
export function recoverSolidStudy(runId:string,result:StudyResult|undefined) {
  const artifacts=studyArtifacts(result,solidStudyId), record=parseSolidFaceCase(artifacts["case_output.case"]), support=record.support??"three_points";
  let probe:ProbeReading|undefined, previous:number|undefined;
  const rows=solidLevels.map(level=>{
    const output="output_"+level+".result";
    const solved=artifacts[output] as (SolidLevelOutput & SupportResult)|undefined;
    const mesh=archivedSeed(artifacts["seed_"+level+".model"],level);
    const observation=observeSolidLevel(mesh,solved,probe);
    const balance=checkSupportBalance(mesh.nodes,record.faces,solved!);
    const change=previous===undefined?null:Math.abs(observation.displacement-previous)/observation.displacement;
    if (change!==null && !Number.isFinite(change)) throw new Error("Unrepresentable displacement change.");
    previous=observation.displacement; probe=observation.probe;
    return {output,nodes:mesh.nodes.length,elements:mesh.elements.length,displacement:previous,change,
      peak:observation.peak,probe,reaction:balance.reaction,reactionMoment:balance.reactionMoment};
  });
  return {runId,status:rows.slice(1).every(r=>r.change!==null && r.change<=SOLID_CHANGE_LIMIT)?"stable" as const:"unstable" as const,
    support,probeStatus:probeVerdict(rows),rows};
}
