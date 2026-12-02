import type { installGuiAutomation } from "../../../../desktop-shared/src/gui-automation";
import { panelSide, type PanelEdgeEdit, type PanelEdgeReceipt, type PanelSide } from "../models/panel-edge.ts";

type Host = ReturnType<typeof installGuiAutomation>["host"];
export async function createLeselangEdgeControls(host: Host, edge: PanelSide, edit?: PanelEdgeEdit) {
  if (host.surface !== "workbench") throw new Error("Expected Workbench.");
  panelSide(edge);
  const operation = edit === undefined ? undefined : structuredClone(edit);
  const modelId = () => (host.state() as { panelEdgeModelId?: string }).panelEdgeModelId;
  const captured = modelId();
  if (!captured) throw new Error("Expected a structural panel.");
  const { boundary } = await host.invoke("model/inspectPanelEdge",
    operation && "atM" in operation ? { edge, atM: operation.atM } : { edge }) as {
    boundary: PanelEdgeReceipt & { edgeToken: string };
  };
  if (modelId() !== captured || boundary.edgeToken !== captured + ":" + edge) throw new Error("Panel edge changed.");
  const { edgeToken, ...before } = boundary;
  let consumed = false, after: PanelEdgeReceipt | undefined;
  const observation = { read() {
    const id = modelId(); // Also fences a disposed GUI host when reading an applied receipt.
    if (!id || (!after && id !== captured)) throw new Error("Panel edge changed.");
    return { role: "text_field", title: "Boundary condition", value: JSON.stringify({
      phase: after ? "applied" : "observed", ...(after ?? before),
    }), enabled: true, editable: false, clicks: 0 };
  } };
  if (!operation) return { edge_report: observation };
  const enabled = () => !consumed && modelId() === captured;
  return { edge_report: observation, apply_edge: {
    read: () => ({ role: "button", title: "Apply boundary condition", value: edge, enabled: enabled(), editable: false, clicks: Number(consumed) }),
    async click(context: { commit(mutation: () => void): void }) {
      let dispatched: Promise<unknown> | undefined;
      context.commit(() => {
        if (!enabled()) throw new Error("Stale panel edge grant.");
        consumed = true;
        dispatched = host.invoke("model/applyPanelEdge", { edge, edgeToken, edit: operation });
      });
      const result = await dispatched as { boundary: PanelEdgeReceipt };
      after = result.boundary;
    },
  } };
}
