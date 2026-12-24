import { checkTrussBrief } from "../../../../desktop-shared/src/truss-study.ts";
import { captureWorkbenchApiAuthority, readFrontendRuntimeModeFromWindow } from "../api/auth-context";
import { resolveWorkbenchApiUrl } from "../api/backend-target";
import { checkMissionRuntime, guidedReads } from "../api/beam-mission-client";
import { createTrussSeries, type TrussEditor, type TrussProgress } from "./truss-study-run";
import { createTrussAuthoring } from "./leselang-truss-authoring";
import { listenForStudyTakeover, observeStudyWrites, type EditorStudyState, type EditorStudyView } from "./editor-study-port";
import type { WorkbenchScriptSnapshot } from "./workbench-script-runtime-types";

type View = EditorStudyView<TrussProgress,TrussEditor>;
type State = EditorStudyState<TrussProgress>;
type Lease = ReturnType<typeof createTrussAuthoring>;
type Session = Lease & { ready():Promise<void>; status(): {
  active:boolean; paused:boolean; step?:string; phase?:string; pending?:State["pending"];
  round?:number; caseIndex?:number;
} };
declare global {
  interface Window { __kyuubikiBeginTrussLese?: (brief: unknown) => Promise<Session> }
}

// A separate, explicit opt-in surface. No embedded Hub approval, model API
// configuration or other tab's project is inherited from an ordinary editor.
export function mountTrussLese(host: Window, view: View) {
  const location = host.location;
  const query = new URLSearchParams(location.search);
  if (host !== host.top || location.protocol !== "http:" || location.hostname !== "127.0.0.1" ||
      query.get("newProject") !== "manual" || query.get("study") !== "truss-lese") return;
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const language = query.get("desktopLanguage") || "en";
  let state: State = { mode:"checking", language };
  let started = false, disposed = false, pauseRevision = 0;
  let timer: number | undefined;
  let session: Lease | undefined;
  let pending: State["pending"] = null;
  const refresh = (changes: Partial<State>) => {
    state = { ...state, ...changes };
    view.render(state);
  };
  function release() {
    lifetime.abort();
    host.clearTimeout(timer);
    if (host.__kyuubikiBeginTrussLese === begin) delete host.__kyuubikiBeginTrussLese;
  }
  function finish(mode: "manual" | "done" | "failed", expired = false) {
    if (signal.aborted) return;
    release();
    if (mode !== "done") session?.close();
    if (pending === "save" || pending === "project") view.invalidateSelection("uncertain");
    refresh({mode, pending, expired, paused:false});
  }
  const take = () => finish("manual");
  const pause = () => {
    if (signal.aborted) return;
    pauseRevision++;
    refresh({paused:!state.paused});
  };
  const delay = (ms: number) => new Promise(resolve => host.setTimeout(resolve,ms));

  async function begin(raw: unknown): Promise<Session> {
    if (signal.aborted || started || !host.__kyuubikiGui) throw Error("truss:unavailable");
    const brief = checkTrussBrief(structuredClone(raw));
    const gui = host.__kyuubikiGui;
    const target = captureWorkbenchApiAuthority("/api/v1/projects", "/api/v1/models", "/api/v1/model-versions",
      "/api/v1/fem", "/api/v1/jobs");
    const snapshot = () => gui.state() as WorkbenchScriptSnapshot;
    const deadline = performance.now() + 15 * 60_000;
    const sameTarget = () => host.__kyuubikiGui === gui && target() &&
      readFrontendRuntimeModeFromWindow() === "orchestrated_gui" &&
      resolveWorkbenchApiUrl("/api/v1/projects") === "/api/v1/projects";
    const valid = () => !signal.aborted && performance.now() < deadline && sameTarget();
    const requireActive = () => { if (!valid()) throw Error("truss:context_changed"); };
    async function visible() {
      requireActive();
      while (state.paused || host.document.hidden) {
        await delay(60);
        requireActive();
      }
    }
    started = true;
    timer = host.setTimeout(()=>finish("failed",true),15*60_000);
    try {
      requireActive();
      await checkMissionRuntime(signal);
      requireActive();
      if (snapshot().projectCount !== 0 || snapshot().healthStatus !== "ok" || host.document.hidden)
        throw Error("truss:blank_required");
      const series = createTrussSeries(brief, {
        host: observeStudyWrites(gui, kind => {
          if (disposed || state.mode !== "manual" || pending !== kind || !sameTarget()) return;
          pending = null;
          refresh({pending});
        }),
        ...guidedReads(signal), editor:view.editor, snapshot, valid, requireActive,
        async beforeDispatch(check) {
          for (;;) {
            await visible();
            const revision = pauseRevision;
            await check?.();
            requireActive();
            if (revision===pauseRevision && !state.paused && !host.document.hidden) return;
          }
        },
        pending(value) { pending = value; },
        send() {},
        show(progress) {
          requireActive();
          refresh({mode:"live",progress});
          if (progress.phase==="confirmed" && (progress.step==="geometry" || progress.step==="readback"))
            view.revealInspector(progress.step==="readback");
        },
        async checkpoint(ms) { await delay(ms); await visible(); },
        superseded() {
          view.invalidateSelection("superseded");
          refresh({superseded:true});
        },
      });
      const lease = session = createTrussAuthoring(brief,series,requireActive);
      refresh({mode:"live", progress:{step:"decision",phase:"working",modelCall:1,caseIndex:0,
        trials:[], results:[], brief}});
      return {
        get next() { return valid() || state.mode==="done" ? lease.next : null; },
        ready:visible,
        controls:lease.controls,
        preview:lease.preview,
        async confirm(text) {
          try {
            await visible();
            await lease.confirm(text);
            requireActive();
            if (lease.next==="done") finish("done");
            else if (state.progress && lease.next!=="read") {
              refresh({progress:{...state.progress,step:"decision",phase:"working"}});
            }
          } catch (error) { finish("failed"); throw error; }
        },
        status() {
          const p = state.progress;
          return { active:valid(), paused:!!state.paused, step:p?.step, phase:p?.phase,
            pending, round:p?.modelCall, caseIndex:p?.caseIndex };
        },
        result:lease.result,
        close() { finish("failed"); },
      };
    } catch (error) { finish("failed"); throw error; }
  }

  host.__kyuubikiBeginTrussLese = begin;
  listenForStudyTakeover(host,signal,take);
  host.addEventListener("pagehide",release,{signal});
  host.document.addEventListener("visibilitychange",()=>{ pauseRevision++; },{signal});
  view.open();
  refresh({});
  return { dispose() { disposed = true; release(); }, take, pause };
}
