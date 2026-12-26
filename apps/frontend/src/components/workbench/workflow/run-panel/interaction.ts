import type { WorkflowGraphDefinition as Graph, WorkflowResultPanel } from "@/lib/api/workflow-types";
import { validResultPanel } from "@/lib/workbench/workflow-result-panel";
import { applyParameterChange, type ParameterChange } from "../subgraph/parameter-action";
import type { RunCheckpoint } from "./journal";
import { publicGroups, replacementInputs, type RunSource } from "./model";

export type RunDraft = {
  graph: Graph;
  texts: RunSource["texts"];
  active?: string;
  layout?: WorkflowResultPanel;
  submission?: symbol;
  before?: { graph: Graph; groupId: string };
  badFile?: boolean;
};

export function beginDraft(source: RunSource, resume?: RunCheckpoint): RunDraft {
  return {
    graph: source.graph, texts: source.texts,
    layout: resume ? resume.layout : source.graph.editor_results,
    active: resume?.group ?? publicGroups(source.graph)[0]?.id,
    submission: resume?.key,
  };
}

type Action =
  | { kind: "select"; group: string }
  | ParameterChange
  | { kind: "inputs"; data: unknown }
  | { kind: "editing" | "undo" }
  | { kind: "layout"; panel?: WorkflowResultPanel }
  | { kind: "submitted"; key: symbol };

// Editing a physical input detaches this view from the receipt. Changing
// groups or units does not. Undo is an edit, not a license to reuse evidence.
export function editDraft(state: RunDraft, action: Action): RunDraft {
  const { graph } = state;
  switch (action.kind) {
    case "select":
      if (!publicGroups(graph).some(g => g.id === action.group)) throw Error("parameter:private");
      return { ...state, active: action.group };
    case "set":
      if (state.active !== action.group || !publicGroups(graph).some(g => g.id === action.group))
        throw Error("parameter:stale");
      return { ...state, graph: applyParameterChange(graph, action),
        before: { graph, groupId: action.group }, submission: undefined };
    case "undo":
      return state.before ? { ...state, active: state.before.groupId, graph: state.before.graph,
        before: undefined, submission: undefined } : state;
    case "editing":
      return state.submission ? { ...state, submission: undefined } : state;
    case "inputs": {
      const texts = replacementInputs(graph, action.data);
      return { ...state, texts: texts || {}, badFile: !texts, submission: undefined };
    }
    case "layout":
      if (!validResultPanel(graph, action.panel)) throw Error("workflow:invalid_layout");
      return { ...state, layout: action.panel };
    case "submitted":
      return { ...state, submission: action.key };
  }
}
