import { checkTrussBrief } from "../../../../desktop-shared/src/truss-study.ts";
import { captureLocalStudyAuthority, checkMissionRuntime, guidedReads } from "../api/beam-mission-client";
import { createTrussSeries, type TrussEditor, type TrussProgress } from "./truss-study-run";
import { createTrussAuthoring } from "./leselang-truss-authoring";
import { attachStudyHost, type EditorStudyState, type EditorStudyView } from "./editor-study-host.ts";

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
  let started = false;
  let timer: number | undefined;
  let session: Lease | undefined;
  const take = () => finish("manual");
  const frame = attachStudyHost(host, view, {
    contextError: "truss:context_changed", language: query.get("desktopLanguage") || "en",
    take, leave: () => session?.close(),
  });
  const { control, refresh } = frame;
  const { signal, valid, requireActive, beforeDispatch } = control;
  signal.addEventListener("abort", () => {
    host.clearTimeout(timer);
    if (host.__kyuubikiBeginTrussLese === begin) delete host.__kyuubikiBeginTrussLese;
  }, { once: true });
  function finish(mode: "manual" | "done" | "failed", expired = false) {
    if (signal.aborted) return;
    frame.finish(mode, expired);
    if (mode !== "done") session?.close();
  }

  async function begin(raw: unknown): Promise<Session> {
    if (signal.aborted || started || !host.__kyuubikiGui) throw Error("truss:unavailable");
    const brief = checkTrussBrief(structuredClone(raw));
    const gui = host.__kyuubikiGui;
    const target = captureLocalStudyAuthority();
    const deadline = performance.now() + 15 * 60_000;
    const sameTarget = () => host.__kyuubikiGui === gui && target();
    started = true;
    timer = host.setTimeout(()=>finish("failed",true),15*60_000);
    try {
      control.start(() => performance.now() < deadline && sameTarget());
      const editor = frame.bind(gui, sameTarget);
      await checkMissionRuntime(signal);
      requireActive();
      if (editor.snapshot().projectCount !== 0 || editor.snapshot().healthStatus !== "ok" || control.hidden)
        throw Error("truss:blank_required");
      const series = createTrussSeries(brief, {
        ...editor, ...guidedReads(signal),
        send() {},
        show(progress) {
          editor.show(progress);
          if (progress.phase==="confirmed" && (progress.step==="geometry" || progress.step==="readback"))
            view.revealInspector(progress.step==="readback");
        },
      });
      const lease = session = createTrussAuthoring(brief,series,requireActive);
      refresh({mode:"live", progress:{step:"decision",phase:"working",modelCall:1,caseIndex:0,
        trials:[], results:[], brief}});
      return {
        get next() { return valid() || frame.state.mode==="done" ? lease.next : null; },
        ready:() => beforeDispatch(),
        controls:lease.controls,
        preview:lease.preview,
        async confirm(text) {
          try {
            await beforeDispatch();
            await lease.confirm(text);
            requireActive();
            if (lease.next==="done") finish("done");
            else if (frame.state.progress && lease.next!=="read") {
              refresh({progress:{...frame.state.progress,step:"decision",phase:"working"}});
            }
          } catch (error) { finish("failed"); throw error; }
        },
        status() {
          const p = frame.state.progress;
          return { active:valid(), paused:control.paused, step:p?.step, phase:p?.phase,
            pending:control.outstanding, round:p?.modelCall, caseIndex:p?.caseIndex };
        },
        result:lease.result,
        close() { finish("failed"); },
      };
    } catch (error) { finish("failed"); throw error; }
  }

  host.__kyuubikiBeginTrussLese = begin;
  view.open();
  refresh({});
  return { dispose: frame.dispose, take, pause: frame.pause };
}
