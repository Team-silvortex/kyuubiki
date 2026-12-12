import type { installGuiAutomation } from "../../../../desktop-shared/src/gui-automation";

type Host = ReturnType<typeof installGuiAutomation>["host"];
type Observation = { token: string; name: string; kind: string; count: number; missing: number; selected: boolean };

// A script gets a one-shot choice fixed by the host, not arbitrary access to model edits.
export async function createSelectionSetControls(host: Host, name: string) {
  if (host.surface !== "workbench") throw new Error("Expected Workbench.");
  const current = () => (host.state() as { selectionModelToken?: string }).selectionModelToken;
  const token = current();
  if (!token) throw new Error("selection_set:unsupported_study");
  async function inspect() {
    const data = await host.invoke("selection/inspectSet", { name, token }) as Observation;
    if (data.token !== token || token !== current()) throw new Error("selection_set:stale_model");
    return { name: data.name, kind: data.kind, count: data.count, missing: data.missing, selected: data.selected };
  }
  let report = await inspect();
  let consumed = false;
  const enabled = () => !consumed && !report.missing && current() === token;
  return {
    set_report: { read() {
      if (current() !== token) throw new Error("selection_set:stale_model");
      return { role: "text_field", title: "Selection receipt", value: JSON.stringify(report),
        enabled: true, editable: false, clicks: 0 };
    } },
    recall_set: {
      read: () => ({ role: "button", title: "Recall selection", value: report.name, enabled: enabled(),
        editable: false, clicks: Number(consumed) }),
      async click(context: { commit(mutation: () => void): void }) {
        let sent: Promise<unknown> | undefined;
        context.commit(() => {
          if (!enabled()) throw new Error("selection_set:stale_model");
          consumed = true;
          sent = host.invoke("selection/recallSet", { name, token });
        });
        await sent;
        report = await inspect();
        if (!report.selected) throw new Error("selection_set:selection_changed");
      },
    },
  };
}
