import { captureWorkbenchDocumentAuthority } from "../api/authority-document-lifecycle.ts";
import type { WorkbenchProjectContext } from "../workbench/project-context";
import type { ParameterVisit, ParameterAccess, ParameterField, ParameterLease } from "./leselang-workflow-parameters";

type Inspector = {
  workflow: string; instance: string; label: string;
  fields: ParameterField[];
  available(): boolean;
  open(field: ParameterField, access: ParameterAccess, lease: ParameterLease): ParameterVisit;
};
type Grant = { binding: string; name: string; access: ParameterAccess };
type Ticket = { binding: string; current(): boolean };
const panels = new WeakMap<Window, Inspector>();

declare global {
  interface Window {
    __kyuubikiWorkflowParameterLese?: ReturnType<typeof workflowParameterHost>;
  }
}

// Only a committed inspector is addressable. Removing and recreating an
// identical instance must not revive a previous field selection.
export function mountWorkflowInspector(owner: Window, panel: Inspector) {
  const mounted = { ...panel };
  panels.set(owner, mounted);
  return () => { if (panels.get(owner) === mounted) panels.delete(owner); };
}

export function workflowParameterHost(owner: Window, project: () => WorkbenchProjectContext,
  active: () => boolean, foreground: () => ParameterLease) {
  // A reinstalled host must not consume the previous host's grants even if
  // the React inspector stayed mounted throughout the change.
  const tickets = new WeakMap<Inspector, Ticket>();
  function describe() {
    const panel = panels.get(owner);
    if (!active() || !panel?.available() || owner.document.hidden) return null;
    const context = project();
    if (context.navigation.current()) return null;
    let ticket = tickets.get(panel);
    if (!ticket?.current()) {
      const captured = context.capture(), alive = captureWorkbenchDocumentAuthority();
      const current = () => active() && alive() && project() === context && captured()
        && !context.navigation.current() && panels.get(owner) === panel && panel.available() && !owner.document.hidden;
      if (!current()) return null;
      ticket = { binding: crypto.randomUUID(), current };
      tickets.set(panel, ticket);
    }
    return { binding: ticket.binding, workflow: panel.workflow, instance: panel.instance,
      label: panel.label, fields: structuredClone(panel.fields) };
  }

  function open({ binding, name, access }: Grant) {
    const panel = panels.get(owner);
    const snapshot = panel && tickets.get(panel);
    if (!active() || !panel || !snapshot || binding !== snapshot.binding || !snapshot.current())
      throw Error("parameter:stale");
    const field = panel.fields.find(item => item.name === name);
    if (!field || (access !== "read" && access !== "propose")) throw Error("parameter:grant");
    // Consume before handing control to the VM. Reacquire from the visible
    // inspector, never retarget a late grant by matching a public name.
    tickets.delete(panel);
    const lease = foreground();
    try {
      return panel.open(field, access, {
        ...lease, valid: () => lease.valid() && snapshot.current(),
      });
    } catch (error) {
      lease.stop();
      throw error;
    }
  }
  return { describe, open };
}
