"use client";

import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import type { Truss2dJobInput } from "@/lib/api/fem-2d-line";
import type { BeamEditor } from "@/lib/workbench/beam-editor";
import { installWorkbenchPwdtBrowserBridge, type WorkbenchScriptSnapshot } from "@/lib/scripting/workbench-script-runtime";
import { installWorkbenchGuiHost } from "@/lib/scripting/workbench-gui-host";
import { listenForProjectHandoff } from "@/lib/scripting/workbench-project-handoff";
import type { WorkbenchScriptInvoker } from "./workbench-script-commit-boundary";

export type EditorFollowHandle = {
  editor: BeamEditor & { truss?: Truss2dJobInput };
  revealInspector(result: boolean): void;
  invalidateSelection(reason: "uncertain" | "superseded"): void;
};

export type EditorObservation = Pick<BeamEditor, "beam" | "job" | "result"> & {
  projectId: string | null;
  versionId: string | null;
};

export type WorkbenchFollowProps = {
  follow?: RefObject<EditorFollowHandle | null>;
  observe?: (state: EditorObservation) => void;
};

type AutomationPorts = EditorFollowHandle & {
  projectId: string | null;
  versionId: string | null;
  read(): WorkbenchScriptSnapshot;
  invoke: WorkbenchScriptInvoker;
  revealTools(): void;
};

// One host per mounted workspace. Panel changes never replace a listener or
// publish an editor from an uncommitted React render.
export function useWorkbenchAutomationHost(ports: AutomationPorts, { follow, observe }: WorkbenchFollowProps) {
  const latest = useRef(ports);
  useLayoutEffect(() => { latest.current = ports; });

  const { projectId, versionId, editor: { beam, job, result } } = ports;
  useLayoutEffect(() => {
    observe?.({ beam, job, result, projectId, versionId });
  }, [observe, beam, job, result, projectId, versionId]);

  useLayoutEffect(() => {
    if (!follow) return;
    const handle = {
      get editor() { return latest.current.editor; },
      invalidateSelection(reason) { latest.current.invalidateSelection(reason); },
      revealInspector(result) { latest.current.revealInspector(result); },
    } satisfies EditorFollowHandle;
    follow.current = handle;
    return () => { if (follow.current === handle) follow.current = null; };
  }, [follow]);

  useEffect(() => {
    const { host, dispose } = installWorkbenchGuiHost({
      getSnapshot: () => latest.current.read(),
      getBeamEditor: () => latest.current.editor,
      invokeAction: async (action, payload, source, note) => {
        const response = await latest.current.invoke(action, payload, source, note);
        // Re-selecting a hidden tool may not trigger a section-change effect.
        if (action === "nav/setSidebarSection" || action === "nav/setTabs") latest.current.revealTools();
        return response;
      },
    });
    const detachPwdt = installWorkbenchPwdtBrowserBridge({
      getSnapshot: host.state,
      invokeAction: (id, payload) => host.invoke(id, payload),
    });
    const stopHandoff = listenForProjectHandoff(window, host);
    return () => { stopHandoff(); detachPwdt(); dispose(); };
  }, []);
}
