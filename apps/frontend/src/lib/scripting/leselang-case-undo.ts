import type { Adapter } from "../../../../desktop-shared/src/lese-bridge";
import type { HistoryEntry } from "../workbench/history";
import type { CaseSeries } from "../workbench/load-case-series";
import { reserveCaseUndo } from "../workbench/case-undo-guard.ts";
import { confirmsIdleCases, type CaseHost } from "./leselang-case-readback.ts";
import type { CaseWorkspace } from "./leselang-case-reopen";
import type { WorkbenchScriptSnapshot } from "./workbench-script-runtime-types";

type Editor = Pick<CaseWorkspace, "projectContext" | "history" | "series">;
function check(value: unknown, reason = "expired"): asserts value {
  if (!value) throw Error("case_undo:" + reason);
}

// A new grant can refer to just this editor change. No named history items,
// arbitrary undo counts, redo or automatic rollback on failure are exposed.
export function caseUndoVisit(host: CaseHost, editor: () => Editor, source: CaseSeries,
  prior: readonly unknown[], checkEdit: () => void, live: () => boolean) {
  checkEdit();
  const {projectContext, history, series} = editor();
  check(series && series !== source && history?.length, "no_edit");
  const previous = history.slice(0,-1);
  const offset = prior.length - previous.length;
  check((offset === 0 || offset === 1) && previous.every((row,i) => row === prior[i+offset]), "history");
  const {snapshot} = history[history.length-1] as HistoryEntry;
  const {projectId,modelId,versionId} = projectContext.current();
  const key = {beam_1d:"beamModel",frame_2d:"frameModel",truss_2d:"trussModel",truss_3d:"truss3dModel"} as const;
  check(snapshot?.studyKind === source.kind && snapshot[key[source.kind]] === source.model &&
    snapshot.savedModelContext?.projectId === projectId && snapshot.savedModelContext?.modelId === modelId, "checkpoint");
  const changed = series;
  const stillBound = projectContext.captureBinding();
  let closed = false, proposed = false, sent = false, verified = false;
  let restored: { series:CaseSeries; current:()=>boolean; history:Editor["history"]; receipt:string } | undefined;

  function current() {
    check(!closed && live() && stillBound() && editor().projectContext === projectContext &&
      !projectContext.navigation.current());
  }
  function before() {
    current();
    const now = editor();
    check(now.history === history && now.series === changed, "edit_changed");
    checkEdit();
  }
  function checkRestored() {
    current();
    const now = editor(), s = host.state() as WorkbenchScriptSnapshot;
    check(restored && restored.current() && now.history === restored.history && now.series === restored.series &&
      now.series.model === source.model && now.series.kind === source.kind &&
      s.frontendRuntimeMode === "orchestrated_gui" && s.studyKind === source.kind &&
      s.activeMaterial === snapshot.activeMaterial && !s.jobStatus && !s.hasResult &&
      !s.beamDesignBatch?.runId && s.selectedProjectId === projectId && s.selectedModelId === modelId &&
      s.selectedVersionId === versionId && s.loadCaseBatch?.contextId === now.series.summary().contextId &&
      s.loadCaseBatch.runId === null && s.loadCaseBatch.total === source.entries.length, "changed");
    now.series.assertScope({runId:null});
    return restored.receipt;
  }
  const text = (read:()=>string): Adapter => ({
    read: () => ({role:"text_field",title:"Working load",value:read(),enabled:true,editable:false,clicks:0}),
  });
  let raw = JSON.stringify({phase:"ready",nonce:crypto.randomUUID()});
  const controls: Record<string,Adapter> = {
    receipt:text(() => { before(); check(!sent); return raw; }),
    restore_load: {
      read() {
        before();
        return {role:"button",title:"Restore previous load",value:"restore_load",
          enabled:!proposed && !sent,editable:false,clicks:Number(proposed)};
      },
      click(ctx) { ctx.commit(() => {
        before();
        check(!proposed && !sent);
        proposed = true;
        raw = JSON.stringify({phase:"prepared",nonce:crypto.randomUUID()});
      }); },
    },
  };

  async function confirm(receipt: string) {
    check(!sent && proposed && raw === receipt, "receipt");
    // Even a refused proposal cannot be replayed after the user changes back.
    sent = true;
    before();
    let accepted = false;
    const ticket = reserveCaseUndo(changed, () => { before(); accepted = true; });
    try {
      const result = await host.invoke("history/undo", {caseUndoId:ticket.id}) as {ok:boolean};
      check(accepted && result?.ok, "not_applied");
      const current = projectContext.capture();
      for(let n=0; live() && !closed && current() && editor().series === changed && n<80; n++)
        await new Promise(resolve=>setTimeout(resolve,16));
      const next = editor();
      check(next.series && next.series !== changed && next.history?.length === previous.length &&
        next.history.every((e,i)=>e===previous[i]),"restore");
      const proof = JSON.stringify({phase:"restored",study:source.kind,count:source.entries.length,
        nonce:crypto.randomUUID()});
      restored = {series:next.series,current,history:next.history,receipt:proof};
      checkRestored();
      check(await confirmsIdleCases(host,next.series.summary().contextId,source.entries),"readback");
      const final = checkRestored();
      verified = true;
      return final;
    } catch (error) {
      closed = true;
      if (!accepted && error instanceof Error && error.message === "case_undo:edit_changed") throw error;
      throw Error(accepted ? "case_undo:unconfirmed_check_editor" : "case_undo:expired");
    } finally { ticket.release(); }
  }
  return {controls,confirm,observe() { check(verified,"unconfirmed"); checkRestored(); return {receipt:text(checkRestored)}; },
    close() { closed = true; }};
}
