import { captureWorkbenchDocumentAuthority } from "../api/authority-document-lifecycle.ts";
import type { WorkbenchScriptSnapshot } from "./workbench-script-runtime-types";
import type { ProjectionWorkspace, ProjectionHost } from "./leselang-projection";

type Shape = "triangle" | "quad";
type EntryGoal = "free_potential" | "prescribed_potentials";
type Commit = { commit(apply:()=>void):void };

// The model sees the available boundary counts, never a writable form,
// project names, internal identifiers or a general navigation dispatcher.
export function fieldEntries(host: ProjectionHost, editor: () => ProjectionWorkspace) {
  let owner: symbol | undefined;
  let busy=false;
  return (goal:EntryGoal) => {
    if (host.surface!=="workbench" || busy || !["free_potential","prescribed_potentials"].includes(goal))
      throw Error("field:unavailable");
    const before={...editor()}, {projectContext:context,starter}=before;
    if (!starter?.pristine) throw Error("field:blank_required");
    const current=context.capture();
    const alive=captureWorkbenchDocumentAuthority();
    const ticket=Symbol();
    const state=()=>host.state() as WorkbenchScriptSnapshot;
    const fresh=(projectId:string|null,kind:string)=>{
      const s=state(), e=editor(), selection=context.current();
      return alive() && e.projectContext===context && !context.navigation.current() &&
        e.heatPlaneModel===before.heatPlaneModel && e.activeMaterial===before.activeMaterial &&
        s.frontendRuntimeMode==="orchestrated_gui" && s.projectCatalogLoaded===true && !s.projectCatalogReadFailed &&
        s.studyKind===kind && !s.hasResult && !s.jobStatus && !e.job && !e.result &&
        s.selectedProjectId===projectId && selection.projectId===projectId && !s.selectedModelId &&
        !s.selectedVersionId && !selection.modelId && !selection.versionId;
    };
    const blank=()=>current() && fresh(null,"axial_bar_1d") && editor().starter?.pristine===true &&
      editor().history===before.history && editor().planeModel===before.planeModel;
    if (!blank()) throw Error("field:blank_required");
    const choices=(["triangle","quad"] as const).map(shape=>{
      const {nodes}=starter.choices[shape];
      if (!nodes.length || !nodes.every(n=>typeof n?.fix_potential==="boolean"))
        throw Error("field:unknown_boundary");
      const fixed=nodes.filter(n=>n.fix_potential).length;
      return {shape,fixed,free:nodes.length-fixed};
    });
    owner=ticket;
    let selected:Shape|undefined;
    let consumed=false;
    let after: (()=>boolean) | undefined;
    const ready=()=>owner===ticket && !consumed && blank();
    const issue=(phase:string)=>JSON.stringify({phase,choices,selected,nonce:crypto.randomUUID()});
    let value=issue("options");
    const choice=(shape:Shape)=>({
      read:()=>({role:"button",title:"Prepare "+shape,value:shape,enabled:!selected && !!ready(),
        editable:false,clicks:Number(selected===shape)}),
      click(ctx:Commit) {
        ctx.commit(()=>{
          if (!ready() || selected) throw Error("field:expired");
          selected=shape;
          const free=choices.find(option=>option.shape===shape)!.free;
          value=issue((free>0)===(goal==="free_potential")?"prepared":"boundary_mismatch");
        });
      },
    });
    return {
      controls:{
        choose_triangle:choice("triangle"),choose_quad:choice("quad"),
        receipt:{read(){
          if (owner!==ticket || !(after?after():ready())) throw Error("field:expired");
          return {role:"text_field",title:"Study selection",value,enabled:true,editable:false,clicks:0};
        }},
      },
      // Selecting a study never creates a project, saves a model or starts a job.
      async confirm(observed:string) {
        if (!ready()) throw Error("field:expired");
        consumed=true;
        if (!selected || value!==observed || JSON.parse(value).phase!=="prepared") throw Error("field:receipt");
        const studyKind=`electrostatic_plane_${selected}_2d`;
        busy=true;
        try {
          const reply=await host.invoke("nav/setStudyKind",{studyKind}) as {ok:boolean;studyKind:string;contextChanged?:boolean};
          const {history,planeModel}=editor();
          after=()=>current() && fresh(null,studyKind) && editor().history===history && editor().planeModel===planeModel;
          if (!reply?.ok || reply.contextChanged || reply.studyKind!==studyKind || owner!==ticket ||
              !after() || history===before.history || planeModel===before.planeModel) {
            after=undefined;
            throw Error("field:reconcile");
          }
          value=issue("selected");
          return value;
        } finally {busy=false;}
      },
      close(){if (owner===ticket) owner=undefined;},
    };
  };
}
