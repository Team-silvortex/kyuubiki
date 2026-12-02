import type { installGuiAutomation } from "../../../../desktop-shared/src/gui-automation";
import type { PanelSession } from "../models/panel-check-session";

type Host = ReturnType<typeof installGuiAutomation>["host"];
type Observation = ReturnType<PanelSession["getSnapshot"]>;
type Profile = "reference" | "editor" | "refine";

// One short-lived grant, for the observed work only. No generic dispatch or model edits in the VM.
export function createLeselangPanelControls(host: Host, profile: Profile) {
  const read = () => (host.state() as { panelConvergence?: Observation | null }).panelConvergence;
  const captured = read();
  if (host.surface !== "workbench" || !captured || !["reference", "editor", "refine"].includes(profile)) {
    throw new Error("Expected Workbench structural panel and a known profile.");
  }
  const current = () => {
    const state = read();
    if (!state || state.contextId !== captured.contextId) throw new Error("Panel context changed.");
    return state;
  };
  const revision = captured.revision;
  let consumed = false;
  function enabled() {
    const s = current();
    return !consumed && s.revision === revision && (profile !== "refine" ? s.status === "idle" :
      s.status === "unstable" && s.next?.allowed === true);
  }
  return {
    panel_force_balance: { read() {
      const s = current(), last = s.rows.at(-1);
      const value = { checkStatus: s.status, jobId: last?.jobId ?? null,
        status: last?.forceBalance ? "available" : last?.boundaries ? "not_reported" : "not_checked",
        balance: last?.forceBalance ?? null };
      return { role: "text_field", title: "Latest grid force balance", value: JSON.stringify(value),
        enabled: true, editable: false, clicks: 0 };
    } },
    panel_support_issue: { read() {
      return { role: "text_field", title: "Panel support issue", value: current().supportIssue ?? "none",
        enabled: true, editable: false, clicks: 0 };
    } },
    panel_status: { read() {
      const s = current();
      const value = s.status === "unstable" && s.next?.allowed === false ? "budget_exhausted" : s.status;
      return { role: "text_field", title: "Panel check status", value, enabled: true, editable: false, clicks: 0 };
    } },
    advance_panel: {
      read: () => ({ role: "button", title: "Advance panel check", value: profile,
        enabled: enabled(), editable: false, clicks: Number(consumed) }),
      async click(context: { commit(mutation: () => void): void }) {
        let receipt: Promise<unknown> | undefined;
        context.commit(() => {
          if (!enabled()) throw new Error("Panel check not available for this observation.");
          consumed = true;
          const stamp = { contextId: captured.contextId, revision, wait: false };
          receipt = profile !== "refine"
            ? host.invoke("model/checkPanelMeshes", { ...stamp, source: profile })
            : host.invoke("model/refinePanelMesh", { ...stamp, afterJobId: captured.rows.at(-1)?.jobId });
        });
        await receipt;
      },
    },
  };
}
