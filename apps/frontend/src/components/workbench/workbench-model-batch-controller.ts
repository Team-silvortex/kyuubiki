import type { Beam1dJobInput, Frame2dJobInput, Truss2dJobInput, Truss3dJobInput } from "@/lib/api";
import { applyModelBatch, type ModelBatchRequest } from "@/lib/workbench/model-batch-commands";
import { editLoadCases, isLoadStudy } from "@/lib/workbench/load-cases";
import { inspectBatchSelection, selectBatchNodes, ModelBatchError, type BatchModel, type BatchQuery } from "@/lib/workbench/model-batch-selection";

type BatchControllerDeps = {
  studyKind: string;
  trussModel: Truss2dJobInput;
  truss3dModel: Truss3dJobInput;
  frameModel: Frame2dJobInput;
  beam?: { model: Beam1dJobInput; set: (model: Beam1dJobInput) => void };
  selectedNode: number | null;
  selectedTruss3dNodes: number[];
  planarNodeRange?: number[];
  selectMembers?: (indices: number[]) => void;
  setTrussModel: (model: Truss2dJobInput) => void;
  setTruss3dModel: (model: Truss3dJobInput) => void;
  setFrameModel: (model: Frame2dJobInput) => void;
  setSelectedNode: (index: number | null) => void;
  setSelectedElement: (index: number | null) => void;
  setSelectedTruss3dNodes: (indices: number[]) => void;
  setMemberDraftNodes: (indices: number[]) => void;
  recordHistory: (label: string) => void;
  resetActiveResult: () => void;
  historyLabel: string;
};

export function createWorkbenchModelBatchController(deps: BatchControllerDeps) {
  const spatial = deps.studyKind === "truss_3d";
  const frame = deps.studyKind === "frame_2d";
  const model: BatchModel | null = spatial ? deps.truss3dModel : frame ? deps.frameModel
    : deps.studyKind === "truss_2d" ? deps.trussModel : null;
  const selection = spatial && deps.selectedTruss3dNodes.length > 0 ? deps.selectedTruss3dNodes
    : !spatial && deps.planarNodeRange ? deps.planarNodeRange
    : deps.selectedNode === null ? [] : [deps.selectedNode];
  let committed = false;
  function checkpoint(metadataOnly: boolean) {
    committed = true;
    deps.recordHistory(deps.historyLabel);
    if (!metadataOnly) deps.resetActiveResult();
  }
  function commit(next: BatchModel, metadataOnly: boolean) {
    checkpoint(metadataOnly);
    if (spatial) deps.setTruss3dModel(next as Truss3dJobInput);
    else if (frame) deps.setFrameModel(next as Frame2dJobInput);
    else deps.setTrussModel(next);
  }

  function planSelection3d(query: BatchQuery) {
    if (!model || !spatial) throw new ModelBatchError("unsupported_study");
    if (committed) throw new ModelBatchError("stale_model");
    const indices = selectBatchNodes(model, query, selection);
    return {
      anchor: indices[0] ?? null,
      apply() {
        if (committed) throw new ModelBatchError("stale_model");
        // Selection changes neither model history nor solver observations.
        committed = true;
        deps.setSelectedTruss3dNodes(indices);
        deps.setSelectedNode(indices[0] ?? null);
        deps.setSelectedElement(null);
        deps.setMemberDraftNodes([]);
        return { selectedNodes: indices.length };
      },
    };
  }

  return {
    model, spatial, frame, selection, studyKind: deps.studyKind,
    // Beams have no axial DOF. Share cases without enabling truss-only batch commands.
    caseModel: deps.studyKind === "beam_1d" ? deps.beam?.model : model,
    editCase(edit: Parameters<typeof editLoadCases>[2]) {
      if (committed) throw new ModelBatchError("stale_model");
      if (deps.studyKind === "beam_1d" && deps.beam) {
        const next = editLoadCases(deps.studyKind, deps.beam.model, edit);
        if (next === deps.beam.model) return false;
        checkpoint(edit.op !== "apply");
        deps.beam.set(next);
        return true;
      }
      if (!model || !isLoadStudy(deps.studyKind)) throw new ModelBatchError("unsupported_study");
      const next = editLoadCases(deps.studyKind, model, edit);
      if (next !== model) commit(next, edit.op !== "apply");
      return next !== model;
    },
    planSelection3d,
    select3d: (query: BatchQuery) => planSelection3d(query).apply(),
    inspect: (query: BatchQuery) => {
      if (!model) throw new ModelBatchError("unsupported_study");
      if (committed) throw new ModelBatchError("stale_model");
      return inspectBatchSelection(model, query, selection);
    },
    apply: (request: ModelBatchRequest) => {
      if (!model) throw new ModelBatchError("unsupported_study");
      if (committed) throw new ModelBatchError("stale_model");
      // Complete validation and construction before touching results or the single undo checkpoint.
      const result = applyModelBatch(model, request, selection);
      if (!result.summary.changed) return result.summary;
      // Overlapping script calls must not overwrite each other before React publishes the next model.
      commit(result.model, false);
      if (result.exactMembers && deps.selectMembers) {
        deps.selectMembers(result.exactMembers);
        return result.summary;
      }
      deps.setSelectedTruss3dNodes(spatial ? result.nextSelection : []);
      deps.setSelectedNode(result.nextSelection[0] ?? null);
      deps.setSelectedElement(null);
      deps.setMemberDraftNodes([]);
      return result.summary;
    },
  };
}

export type WorkbenchModelBatchController = ReturnType<typeof createWorkbenchModelBatchController>;
