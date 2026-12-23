import type { installGuiAutomation } from "../../../../desktop-shared/src/gui-automation";
import { captureWorkbenchDocumentAuthority } from "../api/authority-document-lifecycle.ts";
import type { JobState } from "../api/fem-shared";
import type { WorkbenchProjectContext } from "../workbench/project-context";
import type { WorkbenchScriptSnapshot } from "./workbench-script-runtime-types";

export type ProjectionHost = Pick<ReturnType<typeof installGuiAutomation>["host"], "surface" | "state" | "invoke">;
type Cell = "plane_triangle_2d" | "plane_quad_2d";
export type ProjectionGrant = {
  projectId: string; versionId: string; jobId: string;
  from: `electrostatic_${Cell}` | `heat_${Cell}`;
  to: `heat_${Cell}` | `thermal_${Cell}`;
  objective?: "free_temperature_response";
};

export type ProjectionWorkspace = {
  projectContext: WorkbenchProjectContext;
  job: JobState | null; result: unknown;
  planeModel: unknown; heatPlaneModel: unknown; activeMaterial: unknown;
  history?: readonly unknown[];
  starter?: {
    pristine: boolean;
    choices: Readonly<Record<"triangle"|"quad",{nodes:readonly {fix_potential:boolean}[]}>>;
  };
};

function target(from: string) {
  const match = /^(electrostatic|heat)_(plane_(?:triangle|quad)_2d)$/.exec(from);
  return match && (match[1] === "heat" ? "thermal_" : "heat_") + match[2];
}

function requireGrant(grant: ProjectionGrant) {
  const fields = ["projectId","versionId","jobId","from","to"] as const;
  if (!grant || typeof grant !== "object" ||
      !fields.every(key=>Object.hasOwn(grant,key) && typeof grant[key]==="string" &&
        /^[A-Za-z0-9_-]{1,256}$/.test(grant[key])) || grant.to !== target(grant.from) ||
      Object.keys(grant).length !== fields.length + Number(Object.hasOwn(grant,"objective")) ||
      (Object.hasOwn(grant,"objective") && (grant.objective !== "free_temperature_response" || !grant.from.startsWith("heat_"))))
    throw Error("projection:invalid_grant");
  return { ...grant };
}

// This is a necessary condition only: imposed temperatures can be transferred
// but cannot demonstrate a temperature response to an applied heat load.
function heatBoundary({result,heatPlaneModel}: ProjectionWorkspace) {
  type Node = { id:string; fix_temperature:boolean; temperature:number; heat_load:number; x:number; y:number };
  const input = (result as {input?:{nodes?:Node[]}})?.input?.nodes;
  const working = (heatPlaneModel as {nodes?:Node[]})?.nodes;
  if (!Array.isArray(input) || !input.length || !Array.isArray(working) || working.length!==input.length)
    throw Error("projection:boundary_unverified");
  let fixed = 0;
  for (const [i,node] of input.entries()) {
    const live=working[i];
    if (!node || !live || typeof node.fix_temperature!=="boolean" || node.fix_temperature!==live.fix_temperature ||
        !node.id || node.id!==live.id || ![node.x,node.y,node.temperature,node.heat_load].every(Number.isFinite) ||
        node.x!==live.x || node.y!==live.y || node.temperature!==live.temperature || node.heat_load!==live.heat_load)
      throw Error("projection:boundary_unverified");
    if (node.fix_temperature) fixed++;
  }
  return { fixed, free:input.length-fixed };
}

// Bind the grant to the actual editor, not a copy of a possibly large mesh.
// A new visit supersedes the previous one. Never dispatch another projection
// while the prior commit is unresolved, even from a different VM session.
export function projectionVisits(host: ProjectionHost, editor: () => ProjectionWorkspace) {
  let owner: symbol | null = null;
  let busy = false;
  return (grant: ProjectionGrant) => {
    const {projectId, versionId, jobId, from, to, objective} = requireGrant(grant);
    if (busy || host.surface !== "workbench") throw Error("projection:unavailable");
    const currentDocument = captureWorkbenchDocumentAuthority();
    const view = () => host.state() as WorkbenchScriptSnapshot;
    const before = view();
    const ticket = Symbol();
    function capture(draft: boolean) {
      const workspace = editor();
      const {projectContext, job, result, planeModel, heatPlaneModel, activeMaterial, history} = workspace;
      const current = projectContext.capture();
      return () => {
        const state = view(), latest = editor(), selection = projectContext.current();
        if (!currentDocument() || !current() || projectContext.navigation.current() ||
            state.frontendRuntimeMode !== before.frontendRuntimeMode ||
            latest.projectContext !== projectContext || latest.history !== history || latest.job !== job || latest.result !== result ||
            latest.planeModel !== planeModel || latest.heatPlaneModel !== heatPlaneModel ||
            latest.activeMaterial !== activeMaterial || state.selectedProjectId !== projectId ||
            selection.projectId !== projectId || selection.modelId !== state.selectedModelId ||
            selection.versionId !== state.selectedVersionId) return false;
        if (draft) return state.studyKind === to && state.selectedModelId === null &&
          state.selectedVersionId === null && state.jobStatus === null && !state.hasResult && !job && !result;
        return state.studyKind === from && !!state.selectedModelId && state.selectedModelId === before.selectedModelId &&
          state.selectedVersionId === versionId && state.hasResult && state.jobStatus === "completed" &&
          !!result && job?.status === "completed" && job.job_id === jobId && job.project_id === projectId &&
          job.model_version_id === versionId;
      };
    }
    const source = capture(false);
    if (!source()) throw Error("projection:source_changed");
    const boundary = objective ? heatBoundary(editor()) : undefined;
    owner = ticket;
    let prepared = "", dispatched = false, holding = false;
    let draft: (() => boolean) | undefined;
    const ready = () => owner === ticket && !dispatched && source();
    const receipt = (phase: string) => JSON.stringify({ phase, from, to, objective, boundary, nonce: crypto.randomUUID() });
    let value = receipt("ready");
    const decision = (hold: boolean) => ({
      read: () => ({ role:"button", title:hold ? "Retain source field" : "Prepare field projection", value:hold ? from : to,
        editable:false, enabled:!prepared && ready() && (hold || boundary?.free!==0),
        clicks:Number(!!prepared && holding===hold) }),
      click(ctx: { commit(mutation: () => void): void }) {
        ctx.commit(() => {
          if (prepared || !ready()) throw Error("projection:expired");
          if (!hold && boundary?.free===0) throw Error("projection:all_temperatures_imposed");
          holding = hold;
          value = prepared = receipt(hold ? "hold_requested" : "prepared");
        });
      },
    });
    const controls = {
      prepare_projection: decision(false),
      ...(objective ? {hold_projection:decision(true)} : {}),
      projection_report: {
        read() {
          if (owner!==ticket || !(draft ? draft() : ready())) throw Error("projection:expired");
          return {role:"text_field",title:"Projection receipt",enabled:true,editable:false,clicks:0,value};
        },
      },
    };
    return {
      controls,
      // Only the observing host can confirm the VM's exact, fresh receipt.
      async confirm(observed: string) {
        if (!ready()) throw Error("projection:expired");
        if (!prepared || observed!==prepared) {
          owner=null;
          throw Error("projection:receipt");
        }
        dispatched = true;
        if (boundary && heatBoundary(editor()).free!==boundary.free) throw Error("projection:boundary_changed");
        if (holding) {
          draft = source;
          value = receipt("held");
          return value;
        }
        busy = true;
        try {
          const response = await (from.startsWith("heat_")
            ? host.invoke("state/projectHeatToThermo")
            : host.invoke("state/projectElectrostaticToHeat")) as {ok: boolean; studyKind: string};
          const matches = capture(true);
          if (owner!==ticket || !response?.ok || response.studyKind!==to || !matches())
            throw Error("projection:reconcile_draft");
          draft = matches;
          value = receipt("draft");
          return value;
        } finally {
          busy = false;
        }
      },
      close() { if (owner===ticket) owner=null; },
    };
  };
}
