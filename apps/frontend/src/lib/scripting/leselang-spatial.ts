import type { Truss3dJobInput } from "../api/fem-3d";
import type { WorkbenchProjectContext } from "../workbench/project-context";
import type { SpatialObservation } from "../workbench/spatial-observation";
import type { Adapter } from "../../../../desktop-shared/src/lese-bridge";
import type { installGuiAutomation } from "../../../../desktop-shared/src/gui-automation";
import type { WorkbenchScriptSnapshot } from "./workbench-script-runtime-types";
import { captureWorkbenchDocumentAuthority } from "../api/authority-document-lifecycle.ts";
import { canPrepareTrussStudy, prepareTrussStudy } from "../workbench/study-request.ts";

import { spatialAtoms, spatialCard, spatialScope, type SpatialAction, type SpatialGrant } from "./leselang-spatial-actions.ts";

export type { SpatialGrant } from "./leselang-spatial-actions.ts";
type Host = Pick<ReturnType<typeof installGuiAutomation>["host"], "surface" | "state" | "invoke">;
export type SpatialEditor = {
  model: Truss3dJobInput;
  context: WorkbenchProjectContext;
  scene: SpatialObservation | null;
  pristine: boolean;
  history: readonly unknown[];
  job: unknown;
  result: unknown;
};

function requireState(ok: unknown, reason = "context_changed"): asserts ok {
  if (!ok) throw Error("spatial:" + reason);
}
const same = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((n,i) => n === b[i]);

function targets(model: Truss3dJobInput, allowed: ReadonlySet<SpatialAction>) {
  const loads: number[] = [], supports: number[] = [];
  const load = allowed.has("select_loads"), support = allowed.has("select_supports");
  if (load || support) {
    for (const [i,n] of model.nodes.entries()) {
      if ((!load || loads.length > 256) && (!support || supports.length > 256)) break;
      if (load && loads.length <= 256) {
        requireState([n.load_x,n.load_y,n.load_z].every(Number.isFinite), "invalid_node");
        if (n.load_x !== 0 || n.load_y !== 0 || n.load_z !== 0) loads.push(i);
      }
      if (support && supports.length <= 256) {
        requireState([n.fix_x,n.fix_y,n.fix_z].every(b => typeof b === "boolean"), "invalid_node");
        if (n.fix_x || n.fix_y || n.fix_z) supports.push(i);
      }
    }
  }
  return {loads,supports};
}

// The host holds the grant, context and budget. A VM visit can only propose
// one currently available control; it cannot advance the scene on its own.
export async function spatialVisit(host: Host, editor: () => SpatialEditor, grant: SpatialGrant, valid: () => boolean) {
  requireState(host.surface === "workbench", "grant");
  const scope = spatialScope(grant);
  const initial = {...editor()};
  const {model,context} = initial;
  const alive = captureWorkbenchDocumentAuthority(), bound = context.capture();
  const snapshot = () => host.state() as WorkbenchScriptSnapshot;
  const start = snapshot();
  let closed = false, busy = false, revision = 0, completed = 0;
  let last = "", needsRead = false;
  let prepared: ReturnType<typeof prepareTrussStudy> | undefined;
  let history = initial.history;
  let token = start.selectionModelToken;
  let view = start.truss3dViewPreset, projection = start.truss3dProjectionMode;
  let selected = start.selectedTruss3dNodeIndices.slice(), anchor = start.selectedNode, element = start.selectedElement;
  let before: SpatialObservation | null = initial.scene && {...initial.scene};

  function current() {
    requireState(!closed && alive() && valid() && bound() && !context.navigation.current());
    const s = snapshot(), e = editor();
    requireState(e.context === context && e.model === model && e.job === initial.job && e.result === initial.result &&
      s.selectedProjectId === start.selectedProjectId && s.selectedModelId === start.selectedModelId &&
      s.selectedVersionId === start.selectedVersionId && s.hasResult === start.hasResult &&
      s.activeMaterial === start.activeMaterial && s.frontendRuntimeMode === start.frontendRuntimeMode &&
      !s.truss3dLinkMode && !s.truss3dBoxSelectMode && !s.memberDraftNodeIndices.length);
    return {s,e};
  }

  function unbound(s: WorkbenchScriptSnapshot) {
    const row = context.current();
    return s.projectCatalogLoaded === true && !s.projectCatalogReadFailed &&
      !s.selectedProjectId && !s.selectedModelId && !s.selectedVersionId &&
      !row.projectId && !row.modelId && !row.versionId && !s.hasResult && !s.jobStatus &&
      !initial.job && !initial.result;
  }

  function capture() {
    const {s,e} = current();
    requireState(s.studyKind === "truss_3d" && token && s.selectionModelToken === token &&
      e.history === history && e.scene);
    return {scene:e.scene, state:s};
  }

  function unchanged() {
    if (!before) {
      const {s,e} = current();
      requireState(scope.allowed.has("open_truss_3d") && s.studyKind === "axial_bar_1d" &&
        unbound(s) && !e.scene && e.pristine && !e.history.length && e.history === history, "blank_required");
      return;
    }
    const {scene,state} = capture();
    requireState(state.truss3dViewPreset === view && state.truss3dProjectionMode === projection &&
      scene.camera === before.camera && scene.projection === before.projection &&
      scene.orientation === before.orientation && scene.focusRevision === before.focusRevision &&
      scene.resetRevision === before.resetRevision && state.selectedNode === anchor &&
      state.selectedElement === element && same(selected,state.selectedTruss3dNodeIndices) && same(selected,scene.selected));
  }
  unchanged();
  const groups = targets(model, scope.allowed);
  const inspected = new Map<string,number>();
  async function inspect(target: keyof typeof groups) {
    const indices = groups[target];
    requireState(indices.length, "empty");
    requireState(indices.length <= 256, "selection_limit");
    unchanged();
    const reply = await host.invoke("state/inspectModelBatch", {query:{kind:"indices",indices}, token}) as Record<string,unknown>;
    unchanged();
    requireState(reply?.ok && reply.action === "state/inspectModelBatch" && !reply.contextChanged &&
      reply.nodes === indices.length && Number.isSafeInteger(reply.touchingMembers) &&
      Number(reply.touchingMembers) >= 0 && Number(reply.touchingMembers) <= model.elements.length, "inspection");
    inspected.set(target,Number(reply.touchingMembers));
  }
  const first = scope.route && spatialAtoms[scope.route[0]];
  if (first?.step === "select") await inspect(first.group);

  async function enter() {
    const reply = await host.invoke("nav/setStudyKind", {studyKind:"truss_3d"}) as Record<string,unknown>;
    requireState(reply?.ok && reply.action === "nav/setStudyKind" && !reply.contextChanged &&
      reply.studyKind === "truss_3d", "unconfirmed");
    // The study selection can commit before the lazy viewport mounts.
    let enteredHistory: SpatialEditor["history"] | undefined;
    for (let wait = 0; wait < 100; wait++) {
      const {s,e} = current();
      enteredHistory ??= e.history;
      requireState(unbound(s) && s.studyKind === "truss_3d" && e.history === enteredHistory &&
        e.history.length === 1, "unconfirmed");
      if (e.scene && s.selectionModelToken) {
        history = e.history;
        before = {...e.scene};
        token = s.selectionModelToken;
        view = s.truss3dViewPreset;
        projection = s.truss3dProjectionMode;
        selected = s.selectedTruss3dNodeIndices.slice();
        anchor = s.selectedNode;
        element = s.selectedElement;
        unchanged();
        return {studyKind:s.studyKind};
      }
      await new Promise(resolve => setTimeout(resolve,20));
    }
    throw Error("spatial:unconfirmed");
  }

  async function commit(choice: SpatialAction) {
    const atom = spatialAtoms[choice];
    if (atom.step === "study") return enter();
    if (atom.step === "handoff") {
      requireState(unbound(snapshot()), "bound_study");
      prepared = prepareTrussStudy(model);
      return {studyKind:prepared.solve_kind,nodes:prepared.payload.nodes.length,members:prepared.payload.elements.length};
    }
    const prior = before;
    requireState(prior);
    const preset = atom.step === "view" ? atom.preset : prior.orientation;
    const action = atom.step === "select" ? "selection/query3d" : atom.step === "view" ? "viewport/set3dView" :
      atom.step === "focus" ? "viewport/focus3d" : "viewport/reset3d";
    if (atom.step === "select" && !inspected.has(atom.group)) await inspect(atom.group);
    unchanged();
    const args = atom.step === "select" ? {token, query:{kind:"indices",indices:groups[atom.group]}} :
      atom.step === "view" ? {preset,projection:"ortho"} : {};
    const response = await host.invoke(action,args) as Record<string,unknown>;
    requireState(response?.ok && response.action === action && !response.contextChanged, "unconfirmed");
    if (atom.step === "select") {
      selected = groups[atom.group];
      requireState(response.selectedNodes === selected.length, "unconfirmed");
      anchor = selected[0];
      element = null;
    }
    // Camera changes settle in a separate React effect. Poll the committed
    // scene, never replay a dispatch if the result is uncertain.
    for (let i = 0; i < 12; i++) {
      const {scene,state} = capture();
      const selection = state.selectedNode === anchor && state.selectedElement === element &&
        same(selected,state.selectedTruss3dNodeIndices) && same(selected,scene.selected);
      const oriented = state.truss3dViewPreset === preset && scene.orientation === preset &&
        state.truss3dProjectionMode === "ortho" && scene.projection === "ortho";
      // A request revision can arrive a render before the camera effect. Even
      // when the old frame already looks centered, wait for the new camera.
      const cameraCommitted = scene.camera !== prior.camera;
      const {zoom,panX,panY} = scene.camera;
      const ok = atom.step === "select" ? scene.camera === prior.camera && scene.projection === prior.projection &&
          scene.orientation === prior.orientation && scene.focusRevision === prior.focusRevision &&
          scene.resetRevision === prior.resetRevision && state.truss3dViewPreset === view &&
          state.truss3dProjectionMode === projection :
        atom.step === "view" ? oriented && (view === preset || cameraCommitted) :
        atom.step === "focus" ? cameraCommitted && oriented &&
          scene.focusRevision === prior.focusRevision + 1 && scene.centered(selected) :
        cameraCommitted && scene.resetRevision === prior.resetRevision + 1 && scene.orientation === "iso" &&
          state.truss3dViewPreset === "iso" && zoom === 1 && panX === 0 && panY === 0;
      if (selection && ok) {
        before = {...scene};
        view = state.truss3dViewPreset;
        projection = state.truss3dProjectionMode;
        return {
          ...(atom.step === "select" && {target:atom.group,touchingMembers:inspected.get(atom.group)}),
          ...(atom.step === "focus" && {centered:true}),
        };
      }
      await new Promise(resolve => setTimeout(resolve,16));
    }
    throw Error("spatial:unconfirmed");
  }

  function receipt(read: () => string): Adapter {
    return {read: () => ({role:"text_field",title:"Spatial inspection",value:read(),enabled:true,editable:false,clicks:0})};
  }
  function facts() {
    return {selected:selected.length, orientation:before?.orientation, projection:before?.projection,
      zoom:before?.camera.zoom,
      ...(before && scope.allowed.has("select_loads") &&
        (groups.loads.length > 256 ? {loadsOverLimit:true} : {loads:groups.loads.length})),
      ...(before && scope.allowed.has("select_supports") &&
        (groups.supports.length > 256 ? {supportsOverLimit:true} : {supports:groups.supports.length}))};
  }
  function open() {
    unchanged();
    requireState(!busy, "closed");
    requireState(!needsRead, "readback_required");
    const s = snapshot();
    const card = spatialCard(scope,completed,{
      blank:!before, loads:groups.loads.length, supports:groups.supports.length, selected:selected.length,
      canHandoff:scope.allowed.has("prepare_headless") && unbound(s) && canPrepareTrussStudy(model),
      orthographic:!!before?.orientation && before.orientation === s.truss3dViewPreset &&
        before.projection === "ortho" && s.truss3dProjectionMode === "ortho",
    });
    requireState(!prepared, "handoff_pending");
    const expected = scope.route?.[completed];
    const id = ++revision;
    const check = () => { requireState(id === revision && !busy, "expired"); unchanged(); };
    let chosen: SpatialAction | undefined;
    let value = JSON.stringify({step:card.step,phase:"ready",nonce:crypto.randomUUID(),remaining:card.remaining,...facts()});
    const controls: Record<string,Adapter> = {receipt:receipt(() => { check(); return value; })};
    for (const name of Object.keys(card.options) as SpatialAction[]) controls[name] = {
      read() { check(); return {role:"button",title:name,value:name,enabled:!chosen,editable:false,clicks:Number(chosen === name)}; },
      click(ctx) { ctx.commit(() => {
        check();
        requireState(!chosen, "duplicate");
        chosen = name;
        const mismatch = expected && name !== expected;
        const feedback = mismatch ?
          "No action dispatched. Proposed: " + card.options[name] + ". Requested: " + card.options[expected] + ". Choose a different option." : undefined;
        value = JSON.stringify({step:card.step,phase:mismatch ? "mismatch" : "prepared",choice:name,feedback,nonce:crypto.randomUUID()});
      }); },
    };
    return {controls,step:card.step,card:() => { check(); return {...card,options:{...card.options}}; },
      async confirm(observed:string) {
        check();
        revision++;
        requireState(chosen && (!expected || chosen === expected) && value === observed, "receipt");
        busy = true;
        try {
          const detail = await commit(chosen);
          unchanged();
          completed++;
          needsRead = !scope.route;
          last = JSON.stringify({step:spatialAtoms[chosen].step,phase:"confirmed",choice:chosen,
            nonce:crypto.randomUUID(),remaining:scope.maxSteps - completed,...facts(),...detail});
          return last;
        } catch (error) { closed = true; throw error; }
        finally { busy = false; }
      },
    };
  }
  function observe() {
    unchanged();
    const id = revision;
    requireState(!busy && last, "unconfirmed");
    return {receipt:receipt(() => {
      unchanged();
      requireState(id === revision && !busy, "expired");
      needsRead = false;
      return last;
    })};
  }
  // Only the trusted host can collect the payload. The VM sees counts and a
  // receipt, not the mesh, credentials, services or a way to submit a job.
  function takeStudy(observed: string) {
    unchanged();
    requireState(prepared && !busy && !needsRead && last === observed, "receipt");
    requireState(unbound(snapshot()) && JSON.stringify(prepareTrussStudy(model)) === JSON.stringify(prepared));
    const request = prepared;
    prepared = undefined;
    closed = true;
    return request;
  }
  return {open,observe,...(scope.allowed.has("prepare_headless") && {takeStudy}),close(){closed = true; prepared = undefined;}};
}
