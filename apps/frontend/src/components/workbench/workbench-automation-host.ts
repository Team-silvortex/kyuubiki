"use client";

import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import type { OpenStudyExchange } from "@/lib/workbench/study-exchange";
import type { ResultPage } from "./workbench-inspector-types";
import type { Truss2dJobInput } from "@/lib/api/fem-2d-line";
import type { Truss3dJobInput } from "@/lib/api/fem-3d";
import type { SpatialObservation } from "./workbench-spatial-observation";
import type { BeamEditor } from "@/lib/workbench/beam-editor";
import type { ProjectionWorkspace } from "@/lib/scripting/leselang-projection";
import type { StandEditor } from "@/lib/scripting/leselang-stand";
import type { HarnessEditor } from "@/lib/scripting/harness-editor-session";
import { installWorkbenchPwdtBrowserBridge, type WorkbenchScriptSnapshot } from "@/lib/scripting/workbench-script-runtime";
import { installWorkbenchGuiHost } from "@/lib/scripting/workbench-gui-host";
import { listenForProjectHandoff } from "@/lib/scripting/workbench-project-handoff";
import type { WorkbenchScriptInvoker } from "./workbench-script-commit-boundary";

export type EditorFollowHandle = {
  stand: StandEditor;
  harnessEditor(): HarnessEditor;
  projectionWorkspace: ProjectionWorkspace;
  editor: BeamEditor & { truss?: Truss2dJobInput };
  revealInspector(result: boolean, page?: ResultPage): void;
  invalidateSelection(reason: "uncertain" | "superseded"): void;
};

export type EditorObservation = Pick<BeamEditor, "beam" | "job" | "result"> & {
  projectId: string | null;
  modelId: string | null;
  versionId: string | null;
};

export type WorkbenchFollowProps = {
  follow?: RefObject<EditorFollowHandle | null>;
  observe?: (state: EditorObservation) => void;
  reviewSpatialResult?: boolean;
};

type AutomationPorts = Omit<EditorFollowHandle,"stand"> & {
  openStudyExchange?: OpenStudyExchange;
  cases: import("@/lib/workbench/load-case-series").CaseSeries | null;
  truss3d: Truss3dJobInput;
  pristineTruss3d: boolean;
  spatial: RefObject<SpatialObservation|null>;
  projectId: string | null;
  modelId: string | null;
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
  function trussEditor():StandEditor {
    const {projectionWorkspace:p,truss3d,pristineTruss3d}=latest.current;
    return {context:p.projectContext,pristine:!!p.starter?.pristine && pristineTruss3d,
      history:p.history!,model:truss3d,job:p.job,result:p.result};
  }

  const { projectId, modelId, versionId, editor: { beam, job, result } } = ports;
  useLayoutEffect(() => {
    observe?.({ beam, job, result, projectId, modelId, versionId });
  }, [observe, beam, job, result, projectId, modelId, versionId]);

  useLayoutEffect(() => {
    if (!follow) return;
    const handle = {
      get stand() { return trussEditor(); },
      harnessEditor: () => latest.current.harnessEditor(),
      get editor() { return latest.current.editor; },
      get projectionWorkspace() { return latest.current.projectionWorkspace; },
      invalidateSelection(reason) { latest.current.invalidateSelection(reason); },
      revealInspector(result, page) { latest.current.revealInspector(result, page); },
    } satisfies EditorFollowHandle;
    follow.current = handle;
    return () => { if (follow.current === handle) follow.current = null; };
  }, [follow]);

  const { openStudyExchange } = ports;
  useEffect(() => {
    const { host, dispose } = installWorkbenchGuiHost({
      openStudyExchange,
      getCases: () => latest.current.cases,
      getCaseWorkspace: () => {
        const { projectionWorkspace: p, editor, cases } = latest.current;
        return {
          projectContext: p.projectContext, history: p.history, library: editor.restart,
          pristine: !!p.starter?.pristine && !p.job && !p.result, series: cases,
        };
      },
      getSnapshot: () => latest.current.read(),
      getProjectContext: () => latest.current.projectionWorkspace.projectContext,
      getBeamEditor: () => latest.current.editor,
      getStandEditor: trussEditor,
      getSpatialEditor: () => ({
        ...trussEditor(), scene: latest.current.spatial.current,
      }),
      getProjectionWorkspace: () => latest.current.projectionWorkspace,
      invokeAction: (action, payload, source, note) => latest.current.invoke(action, payload, source, note),
      revealTools: () => latest.current.revealTools(),
    });
    const detachPwdt = installWorkbenchPwdtBrowserBridge({
      getSnapshot: host.state,
      invokeAction: (id, payload) => host.invoke(id, payload),
    });
    const stopHandoff = listenForProjectHandoff(window, host);
    return () => { stopHandoff(); detachPwdt(); dispose(); };
  }, [follow, openStudyExchange]);
}
