import { beamApprovalActive } from "../../../../desktop-shared/src/beam-mission.ts";
import type { WorkbenchScriptSnapshot } from "./workbench-script-runtime-types";
import type { installGuiAutomation } from "../../../../desktop-shared/src/gui-automation";
import { resolveWorkbenchApiUrl } from "../api/backend-target";
import { captureWorkbenchApiAuthority, readFrontendRuntimeModeFromWindow } from "../api/auth-context";
import { checkMissionRuntime, guidedReads, readStudyPool } from "../api/beam-mission-client";
import { listenForStudyGrant } from "./study-frame-grant.ts";

type Write = "project" | "save" | "solve" | "scripts" | null;
export type EditorStudyState<P> = {
  language: string; progress?: P; paused?: boolean; pending?: Write; superseded?: boolean;
  mode: "checking" | "live" | "manual" | "done" | "failed"; expired?: boolean;
};
export type EditorStudyView<P,E> = {
  open(): void;
  editor(): E;
  render(state: EditorStudyState<P>): void;
  revealInspector(result: boolean): void;
  invalidateSelection(reason: "uncertain" | "superseded"): void;
};

export type StudyControls<P,E> = ReturnType<typeof guidedReads> & {
  host: Pick<ReturnType<typeof installGuiAutomation>["host"], "state" | "invoke" | "surface">;
  snapshot(): WorkbenchScriptSnapshot;
  editor(): E;
  valid(): boolean;
  requireActive(): void;
  beforeDispatch(check?: () => Promise<void>): Promise<void>;
  pending(write: Write): void;
  show(progress: P): void;
  send(message: object): void;
  decide(request?: { type: string; [key: string]: unknown }): Promise<unknown>;
  studyPool?(): Promise<unknown[]>;
  checkpoint(ms: number): Promise<void>;
  superseded(): void;
};

// A receipt may outlive the grant that sent it. Only the original promise may
// retire its own handback notice. Never restore the grant or apply its selection.
type StudyHost = StudyControls<unknown, unknown>["host"];
export function observeStudyWrites(gui: StudyHost, onCommit: (kind: "project" | "save") => void): StudyHost {
  return {
    surface: gui.surface,
    state: () => gui.state(),
    async invoke(id, payload) {
      const reply = await gui.invoke(id, payload);
      if (reply && typeof reply === "object" && (id === "model/save" || id === "project/create")) {
        const result = reply as Record<string, unknown>;
        const field = id === "project/create" ? "projectId" : payload?.expected_version_id ? "versionId" : "modelId";
        const saved = result[field];
        if (result.ok === true && result.action === id && typeof saved === "string" &&
            /^[\w-]{1,128}$/.test(saved) && saved !== payload?.expected_version_id) {
          onCommit(id === "project/create" ? "project" : "save");
        }
      }
      return reply;
    },
  };
}
type Study<P,E,I> = {
  path: string;
  protocol: string;
  scriptBindings?: boolean;
  parse(grant: Record<string, unknown>): I;
  drive(input: I, controls: StudyControls<P,E>): Promise<void>;
};

export function isEditorStudy(host: Window, path: string) {
  return host.parent !== host && host.location.origin === "http://127.0.0.1:3000" &&
    host.location.pathname + host.location.search === path + "&desktopLanguage=" +
      encodeURIComponent(new URLSearchParams(host.location.search).get("desktopLanguage") ?? "");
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

// The URL is not a capability. The native parent must send an explicit fresh
// grant, and a paused, hidden or disconnected session never queues extra work.
export function mountEditorStudy<P,E,I>(host: Window, view: EditorStudyView<P,E>, study: Study<P,E,I>) {
  if (!isEditorStudy(host, study.path)) return;
  const controller = new AbortController();
  const { signal } = controller;
  let port: MessagePort | undefined;
  let timer = 0, pulse = 0, start = 0, approvedAt = 0;
  let pauseRevision = 0, reportPause = false;
  let sentPause = false, sentHidden = false;
  let waiting: ((choice: unknown) => void) | undefined;
  let pending: Write = null, paused = false, finished = false, terminal = false, disposed = false;
  let state: EditorStudyState<P> = { language: "en", mode: "checking" };
  const refresh = (change: Partial<EditorStudyState<P>>) => {
    state = { ...state, ...change };
    view.render(state);
  };
  const send = (message: object) => port?.postMessage(message);
  const deadline = (now = Date.now()) => now >= start && beamApprovalActive(approvedAt, now) && now - pulse <= 15_000;
  const sameTarget = () => readFrontendRuntimeModeFromWindow() === "orchestrated_gui" &&
    resolveWorkbenchApiUrl("/api/v1/projects") === "/api/v1/projects";
  const alive = () => !signal.aborted && !terminal && deadline();
  function release() {
    if (signal.aborted) return;
    controller.abort();
    waiting?.(undefined);
    waiting = undefined;
    if (pending === "save" || pending === "project") view.invalidateSelection("uncertain");
    host.clearInterval(timer);
    detachGrant();
    host.removeEventListener("pagehide", leave);
    host.document.removeEventListener("visibilitychange", markPause);
    port?.close();
  }
  function finish(mode: "done" | "manual" | "failed", parentExpired = false) {
    if (signal.aborted) return;
    const expired = mode === "failed" && (parentExpired || !beamApprovalActive(approvedAt));
    release();
    refresh({ mode, paused: false, pending, expired });
  }
  function take() {
    if (!port || signal.aborted) return;
    send({ type: "manual" });
    finish("manual");
  }
  function markPause() {
    pauseRevision++;
    const hidden = host.document.hidden;
    if (!reportPause || !alive() || (sentPause === paused && sentHidden === hidden)) return;
    sentPause = paused;
    sentHidden = hidden;
    // This only mirrors existing dispatch guards; the parent cannot resume them.
    send({ type: "pause", paused, hidden });
  }
  function pause() {
    if (!alive()) return;
    paused = !paused;
    markPause();
    refresh({ paused });
  }
  function leave() {
    if (signal.aborted) return;
    send({ type: "leaving" });
    release();
  }
  const wait = (ms: number) => new Promise(resolve => host.setTimeout(resolve, ms));

  async function run(input: I) {
    const target = captureWorkbenchApiAuthority("/api/v1/projects", "/api/v1/models", "/api/v1/model-versions",
      "/api/v1/fem", "/api/v1/jobs");
    const local = () => alive() && target() && sameTarget();
    if (!local()) throw Error("beam:preflight");
    await checkMissionRuntime(signal);
    if (!local()) throw Error("beam:preflight");
    view.open();
    while (!host.__kyuubikiGui) {
      if (!local() || Date.now() - start > 20_000) throw Error("beam:editor");
      await wait(40);
    }
    const gui = host.__kyuubikiGui;
    const valid = () => local() && host.__kyuubikiGui === gui;
    const requireActive = () => { if (!valid()) throw Error("beam:context_changed"); };
    if (!gui || !valid()) throw Error("beam:preflight");
    const snapshot = () => gui.state() as WorkbenchScriptSnapshot;
    // The editor publishes health and the project catalog separately. The
    // earlier Hub preflight is not the editor's permission to mutate.
    for (;;) {
      requireActive();
      const state = snapshot();
      if (state.projectCatalogReadFailed || Date.now() - start > 25_000) throw Error("beam:catalog");
      if (state.projectCatalogLoaded && state.healthStatus === "ok") break;
      await wait(40);
    }
    async function beforeDispatch(readOnlyCheck?: () => Promise<void>) {
      for (;;) {
        requireActive();
        while (paused || host.document.hidden) {
          await wait(60);
          requireActive();
        }
        if (!readOnlyCheck) return;
        // Even a pause *and resume* during a slow read invalidates its grant.
        const revision = pauseRevision;
        await readOnlyCheck();
        requireActive();
        if (revision === pauseRevision && !paused && !host.document.hidden) return;
      }
    }
    await beforeDispatch();
    requireActive();
    await study.drive(input, {
      host: observeStudyWrites(gui, kind => {
        if (disposed || state.mode !== "manual" || pending !== kind ||
            host.__kyuubikiGui !== gui || !target() || !sameTarget()) return;
        pending = null;
        refresh({ pending });
      }),
      editor: view.editor, snapshot, valid, requireActive, beforeDispatch,
      ...guidedReads(signal),
      studyPool: () => readStudyPool(signal),
      pending(value) { pending = value; },
      send,
      show(progress) { requireActive(); refresh({ progress, mode: "live" }); },
      superseded() {
        requireActive();
        view.invalidateSelection("superseded");
        refresh({ superseded: true });
      },
      checkpoint(dwell) {
        // A paused or hidden interval is not viewing time. Reuse the foreground
        // guard to repeat only the dwell, never the action or its receipt.
        return beforeDispatch(async () => {
          const revision = pauseRevision;
          const until = performance.now() + dwell;
          while (revision === pauseRevision && performance.now() < until) {
            await wait(60);
            requireActive();
          }
        });
      },
      decide(request) {
        return new Promise(resolve => {
          requireActive();
          if (waiting) throw Error("study:decision_pending");
          waiting = resolve;
          send(request ?? { type: "decide" });
        });
      },
    });
    requireActive();
    finished = true;
  }

  function receive({ data }: MessageEvent) {
    if (signal.aborted) return;
    if (data?.type === "stop") {
      if (data.reason === "disconnected") finish("failed");
      else take();
      return;
    }
    if (!deadline()) { finish("failed"); return; }
    if (data?.type === "pulse") {
      pulse = Date.now();
      send({ type: "pong" });
    } else if (data?.type === "settled") {
      const accepted = finished && terminal && data.phase === "done";
      if (accepted && data.confirmStudy === true) send({ type: "committed", phase: "done" });
      finish(accepted ? "done" : "failed", data.expired === true);
    } else if (data?.type === "choice" && waiting && !terminal) {
      waiting(data.choice);
      waiting = undefined;
    } else finish("failed");
  }

  const detachGrant = listenForStudyGrant(host, study.protocol, {
    verifiedVersions: true, ...(study.scriptBindings && {scriptBindings:true}),
  }, (peer, grant) => {
    port = peer;
    reportPause = grant.observePause === true;
    port.onmessage = receive;
    port.onmessageerror = () => finish("failed");
    start = pulse = Date.now();
    if (!beamApprovalActive(grant.approvedAt, start)) {
      send({ type: "leaving" });
      return finish("failed", true);
    }
    approvedAt = grant.approvedAt;
    markPause();
    timer = host.setInterval(() => { if (!deadline()) finish("failed"); }, 500);
    refresh({ language: typeof grant.language === "string" ? grant.language : "en" });
    let input: I;
    try { input = study.parse(grant); }
    catch {
      send({ type: "end", phase: "failed" });
      return finish("failed");
    }
    void run(input).catch(() => { finished = false; }).finally(() => {
      if (signal.aborted) return;
      terminal = true;
      send({ type: "end", phase: finished ? "done" : "failed", superseded: state.superseded });
    });
  });
  host.addEventListener("pagehide", leave);
  host.document.addEventListener("visibilitychange", markPause);
  listenForStudyTakeover(host, signal, take);
  return { dispose() { disposed = true; leave(); }, take, pause };
}
