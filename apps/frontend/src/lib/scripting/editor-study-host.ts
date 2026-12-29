import type { installGuiAutomation } from "../../../../desktop-shared/src/gui-automation";
import { createStudyControl, type StudyExit, type StudyWrite } from "../workbench/study-control.ts";
import type { WorkbenchScriptSnapshot } from "./workbench-script-runtime-types";

export type StudyHost = Pick<ReturnType<typeof installGuiAutomation>["host"], "state" | "invoke" | "surface">;
export type EditorStudyState<P> = {
  language: string; progress?: P; paused?: boolean; pending?: StudyWrite; superseded?: boolean;
  mode: "checking" | "live" | "manual" | "done" | "failed"; expired?: boolean;
};
export type EditorStudyView<P,E> = {
  open(): void;
  editor(): E;
  render(state: EditorStudyState<P>): void;
  revealInspector(result: boolean): void;
  invalidateSelection(reason: "uncertain" | "superseded"): void;
};


// A receipt may outlive the grant that sent it. Only the original promise may
// retire its own handback notice. Never restore the grant or apply its selection.
export function observeStudyWrites(gui: StudyHost, onCommit: (kind: "project" | "save") => void,
  captureWrite?: () => () => boolean): StudyHost {
  return {
    surface: gui.surface,
    state: () => gui.state(),
    async invoke(id, payload) {
      const sameWrite = captureWrite?.();
      const reply = await gui.invoke(id, payload);
      if (reply && typeof reply === "object" && (id === "model/save" || id === "project/create")) {
        const result = reply as Record<string, unknown>;
        const field = id === "project/create" ? "projectId" : payload?.expected_version_id ? "versionId" : "modelId";
        const saved = result[field];
        if ((!sameWrite || sameWrite()) && result.ok === true && result.action === id && typeof saved === "string" &&
            /^[\w-]{1,128}$/.test(saved) && saved !== payload?.expected_version_id) {
          onCommit(id === "project/create" ? "project" : "save");
        }
      }
      return reply;
    },
  };
}

export function listenForStudyTakeover(host: Window, signal: AbortSignal, take: () => void) {
  function manual(event: Event) {
    if (event.target instanceof Element && event.target.closest("[data-beam-follow],[data-truss-follow],[data-field-follow],[data-stand-follow],[data-harness-follow]")) {
      if ((event as KeyboardEvent).key !== "Escape") return;
    }
    if (event.type === "keydown" && ["Shift", "Alt", "Meta", "Control", "Tab"].includes((event as KeyboardEvent).key)) return;
    // Do not consume the triggering event: this very edit belongs to the user.
    take();
  }
  for (const type of ["pointerdown", "keydown", "beforeinput", "click"]) {
    host.addEventListener(type, manual, { capture:true, signal });
  }
}


export function createStudyHostControl(host: Window, contextError: string) {
  const wait = (ms: number) => new Promise<void>(resolve => host.setTimeout(resolve, ms));
  return { wait, control: createStudyControl({ now: () => performance.now(), wait }, contextError) };
}

// The view can stay attached after the runner releases its grant. A page exit
// disconnects the view too, including late notices from already issued writes.
export function attachStudyHost<P,E>(host: Window, view: EditorStudyView<P,E>, options: {
  contextError: string;
  language?: string;
  take(): void;
  leave?(): void;
  reportPause?(paused: boolean, hidden: boolean): void;
}) {
  let attached = true;
  let ownsEditor: (() => boolean) | undefined;
  let state: EditorStudyState<P> = { language: options.language ?? "en", mode: "checking" };
  const { wait, control } = createStudyHostControl(host, options.contextError);
  const { signal, valid, requireActive, beforeDispatch, pending, checkpoint } = control;
  const refresh = (patch: Partial<EditorStudyState<P>>) => {
    if (!attached) return;
    state = { ...state, ...patch };
    view.render(state);
  };
  function visibility() {
    control.visibility(!!host.document.hidden);
    options.reportPause?.(control.paused, control.hidden);
  }
  function pause() {
    if (!control.togglePause()) return;
    options.reportPause?.(control.paused, control.hidden);
    refresh({ paused: control.paused });
  }
  function finish(mode: Exclude<StudyExit, "detached">, expired = false) {
    if (!control.release(mode) || !attached) return;
    if (ownsEditor && !ownsEditor()) return;
    const pending = control.outstanding;
    if (pending === "save" || pending === "project") view.invalidateSelection("uncertain");
    refresh({ mode, pending, expired, paused: false });
  }
  function dispose() {
    if (!attached) return;
    attached = false;
    host.removeEventListener("pagehide", dispose);
    if (!signal.aborted) {
      try { options.leave?.(); }
      finally { control.release("detached"); }
    }
  }
  host.addEventListener("pagehide", dispose);
  host.document.addEventListener("visibilitychange", visibility, { signal });
  listenForStudyTakeover(host, signal, options.take);
  control.visibility(!!host.document.hidden);

  function bind(gui: StudyHost, sameTarget: () => boolean) {
    control.requireActive();
    if (ownsEditor || !sameTarget()) throw Error(options.contextError);
    ownsEditor = sameTarget;
    const observed = observeStudyWrites(gui, kind => {
      if (attached && state.mode === "manual" && sameTarget() && control.acknowledge(kind)) {
        refresh({ pending: null });
      }
    }, control.captureWrite);
    const snapshot = () => {
      requireActive();
      return gui.state() as WorkbenchScriptSnapshot;
    };
    const guarded: StudyHost = {
      surface: gui.surface,
      state: snapshot,
      async invoke(id, payload) {
        requireActive();
        if (control.paused || control.hidden) throw Error(options.contextError);
        return observed.invoke(id, payload);
      },
    };
    return {
      host: guarded, snapshot, valid, requireActive, beforeDispatch, pending, checkpoint,
      editor() { requireActive(); return view.editor(); },
      show(progress: P) { requireActive(); refresh({ progress, mode: "live" }); },
      superseded() {
        requireActive();
        view.invalidateSelection("superseded");
        refresh({ superseded: true });
      },
    };
  }

  return { control, bind, dispose, finish, refresh, pause, wait, get state() { return state; } };
}
