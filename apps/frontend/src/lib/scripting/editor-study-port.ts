import { beamApprovalActive } from "../../../../desktop-shared/src/beam-mission.ts";
import type { WorkbenchScriptSnapshot } from "./workbench-script-runtime-types";
import { captureLocalStudyAuthority, checkMissionRuntime, guidedReads, readStudyPool } from "../api/beam-mission-client";
import { listenForStudyGrant } from "./study-frame-grant.ts";

import { attachStudyHost, type EditorStudyView, type StudyHost } from "./editor-study-host.ts";
import type { StudyWrite } from "../workbench/study-control.ts";

export { listenForStudyTakeover, observeStudyWrites, type EditorStudyState, type EditorStudyView } from "./editor-study-host.ts";

export type StudyControls<P,E> = ReturnType<typeof guidedReads> & {
  host: StudyHost;
  snapshot(): WorkbenchScriptSnapshot;
  editor(): E;
  valid(): boolean;
  requireActive(): void;
  beforeDispatch(check?: () => Promise<void>): Promise<void>;
  pending(write: StudyWrite): void;
  show(progress: P): void;
  send(message: object): void;
  decide(request?: { type: string; [key: string]: unknown }): Promise<unknown>;
  studyPool?(): Promise<unknown[]>;
  checkpoint(ms: number): Promise<void>;
  superseded(): void;
};

type Study<P,E,I> = {
  path: string;
  protocol: string;
  scriptBindings?: boolean;
  selectionChecks?: boolean;
  rejectedGrant?: P;
  parse(grant: Record<string, unknown>): I;
  drive(input: I, controls: StudyControls<P,E>, signal: AbortSignal): Promise<void>;
};

export function isEditorStudy(host: Window, path: string) {
  return host.parent !== host && host.location.origin === "http://127.0.0.1:3000" &&
    host.location.pathname + host.location.search === path + "&desktopLanguage=" +
      encodeURIComponent(new URLSearchParams(host.location.search).get("desktopLanguage") ?? "");
}

// The URL is not a capability. The native parent must send an explicit fresh
// grant, and a paused, hidden or disconnected session never queues extra work.
export function mountEditorStudy<P,E,I>(host: Window, view: EditorStudyView<P,E>, study: Study<P,E,I>) {
  if (!isEditorStudy(host, study.path)) return;
  let port: MessagePort | undefined;
  let timer = 0, pulse = 0, start = 0, approvedAt = 0;
  let reportPause = false, sentPause = false, sentHidden = false;
  let waiting: ((choice: unknown) => void) | undefined;
  let outcome: "done" | "failed" | undefined;
  const frame = attachStudyHost(host, view, {
    contextError: "beam:context_changed", take, reportPause: markPause,
    leave: () => send({ type: "leaving" }),
  });
  const { control, wait } = frame;
  const { signal, requireActive, beforeDispatch } = control;
  const send = (message: object) => port?.postMessage(message);
  const deadline = (now = Date.now()) => now >= start && beamApprovalActive(approvedAt, now) && now - pulse <= 15_000;

  function finish(mode: "done" | "manual" | "failed", parentExpired = false) {
    frame.finish(mode, mode === "failed" && (parentExpired || !beamApprovalActive(approvedAt)));
  }
  function take() {
    if (!port || signal.aborted) return;
    send({ type: "manual" });
    finish("manual");
  }
  function stillAttached() {
    if (signal.aborted) return false;
    if (control.ownsGrant()) return true;
    // A planner can be silent for much longer than a host handoff. Don't
    // keep the old visit alive, or wait for a model reply to discover it.
    send({ type: "leaving" });
    finish("failed");
    return false;
  }
  function markPause(paused: boolean, hidden: boolean) {
    if (!reportPause || outcome || !deadline() || (sentPause === paused && sentHidden === hidden)) return;
    sentPause = paused;
    sentHidden = hidden;
    // The parent can observe the pause, never resume the editor by itself.
    send({ type: "pause", paused, hidden });
  }

  async function run(input: I) {
    const target = captureLocalStudyAuthority();
    let gui: typeof host.__kyuubikiGui;
    const sameTarget = () => (!gui || host.__kyuubikiGui === gui) && target();
    control.start(() => deadline() && sameTarget());
    await checkMissionRuntime(signal);
    requireActive();
    view.open();
    while (!host.__kyuubikiGui) {
      requireActive();
      if (Date.now() - start > 20_000) throw Error("beam:editor");
      await wait(40);
    }
    gui = host.__kyuubikiGui;
    const editor = frame.bind(gui, sameTarget);
    // The editor publishes health and the project catalog separately.
    for (;;) {
      const state = editor.snapshot();
      if (state.projectCatalogReadFailed || Date.now() - start > 25_000) throw Error("beam:catalog");
      if (state.projectCatalogLoaded && state.healthStatus === "ok") break;
      await wait(40);
    }
    await beforeDispatch();
    requireActive();
    await study.drive(input, {
      ...editor, ...guidedReads(signal),
      studyPool() { requireActive(); return readStudyPool(signal); },
      send(message) { requireActive(); send(message); },
      decide(request) {
        return new Promise(resolve => {
          requireActive();
          if (waiting) throw Error("study:decision_pending");
          waiting = resolve;
          send(request ?? { type: "decide" });
        });
      },
    }, signal);
    requireActive();
  }

  function receive({ data }: MessageEvent) {
    if (signal.aborted) return;
    if (data?.type === "stop") {
      if (data.reason === "disconnected") finish("failed");
      else take();
      return;
    }
    if (!stillAttached()) return;
    if (data?.type === "pulse") {
      pulse = Date.now();
      send({ type: "pong" });
    } else if (data?.type === "settled") {
      const accepted = outcome === "done" && data.phase === "done" && control.canConfirm();
      if (accepted && data.confirmStudy === true) send({ type: "committed", phase: "done" });
      // The shell is waiting for a terminal acknowledgement. Losing the
      // editor in this interval is a departure, not a silent timeout.
      if (!accepted && data.phase === "done") send({ type: "leaving" });
      finish(accepted ? "done" : "failed", data.expired === true);
    } else if (data?.type === "choice" && waiting && control.valid()) {
      waiting(data.choice);
      waiting = undefined;
    } else finish("failed");
  }

  const detachGrant = listenForStudyGrant(host, study.protocol, {
    verifiedVersions: true, ...(study.scriptBindings && {scriptBindings:true}),
    ...(study.selectionChecks && {selectionChecks:true}),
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
    markPause(control.paused, control.hidden);
    timer = host.setInterval(stillAttached, 500);
    frame.refresh({ language: typeof grant.language === "string" ? grant.language : "en" });
    let input: I;
    try { input = study.parse(grant); }
    catch {
      if (study.rejectedGrant) frame.refresh({ progress: study.rejectedGrant });
      send({ type: "end", phase: "failed" });
      return finish("failed");
    }
    void run(input).then(() => "done" as const, () => "failed" as const).then(phase => {
      if (signal.aborted) return;
      control.seal();
      outcome = phase;
      send({ type: "end", phase, superseded: frame.state.superseded });
    });
  });
  signal.addEventListener("abort", () => {
    detachGrant();
    host.clearInterval(timer);
    waiting?.(undefined);
    waiting = undefined;
    port?.close();
    port = undefined;
  }, { once: true });
  return { dispose: frame.dispose, take, pause: frame.pause };
}
