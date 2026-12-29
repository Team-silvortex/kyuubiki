"use client";

import { useContext, useLayoutEffect, useRef, useState } from "react";
import type { WorkflowGraphDefinition } from "@/lib/api/workflow-types";
import { executionGraph } from "@/lib/workbench/workflow-executable";
import { isStudySessionId } from "@/lib/workbench/study-session";
import { createStudySessionDesk, sessionFilename, type SessionView } from "@/lib/workbench/study-session-desk";
import { usePendingDocumentWrites } from "./workbench-workflow-documents";
import { WorkbenchHeadlessHost } from "./workbench-study-host";
import { summarizeFields } from "./workflow/run-panel/model";
import { studySessionCopy } from "./workbench-study-session-copy";
import { documentSaveCopy } from "./workbench-document-save-copy";

const button = "ghost-button ghost-button--compact";
type Desk = ReturnType<typeof createStudySessionDesk>;

type Source = { graph: WorkflowGraphDefinition | null; inputs: Record<string, unknown>; valid: boolean };

function ArtifactValues({ artifacts, title }: { artifacts: Record<string, unknown>; title: string }) {
  const ids = Object.keys(artifacts);
  const [selected, select] = useState(ids.at(-1));
  if (!selected) return null;
  const preview = summarizeFields(selected, artifacts[selected], 24);
  return <details data-session-artifacts="">
    <summary>{title} · {ids.length}</summary>
    <select className="text-input" aria-label={title} value={selected} style={{ width: "100%" }}
      onChange={e => select(e.target.value)}>
      {ids.map(key => <option key={key} value={key}>{key}</option>)}
    </select>
    <dl className="card-copy" style={{ maxHeight: "12rem", overflow: "auto" }}>
      {preview.fields.map(({ key, value }, i) => <div key={i}>
        <dt><bdi>{key}</bdi></dt><dd style={{ marginInlineStart: 8 }}><bdi>{value}</bdi></dd>
      </div>)}
    </dl>
    {preview.more && "…"}
  </details>;
}

export default function WorkflowStudySession({ language = "en", source }: { language?: string; source?: Source }) {
  const { session, documents, backendService } = useContext(WorkbenchHeadlessHost) ?? {};
  const { context, capture } = session ?? {};
  const port = backendService?.studySessions;
  const enabled = !!session && !!port && !!documents && backendService?.readControl().frontendRuntimeMode === "orchestrated_gui";
  const desk = useRef<Desk | null>(null);
  const [view, setView] = useState<SessionView>({ id: "" });
  const [stop, setStop] = useState("");
  const { busy, id, draft, snapshot, result, error } = view;
  const pending = usePendingDocumentWrites(documents);
  const writingReceipt = pending.has(sessionFilename(id, "receipt"));
  const writingResult = pending.has(sessionFilename(id, "result"));
  const t = studySessionCopy(language);

  useLayoutEffect(() => {
    if (!enabled || !port || !context || !capture) return;
    function reset() {
      desk.current?.close();
      setView({ id: "" });
      if (!context || !port || !capture || !documents) return;
      desk.current = createStudySessionDesk(port, documents, capture, context.current().projectId, setView);
      desk.current.reopen();
    }
    reset();
    const release = context.selection.subscribe(reset);
    return () => {
      release();
      desk.current?.close();
      desk.current = null;
    };
  }, [enabled, context, capture, documents, port, source?.graph, source?.inputs, source?.valid]);

  const total = draft?.graph.nodes.length ?? snapshot?.total_nodes ?? 0;
  const count = snapshot?.receipts.length ?? 0;
  // Defaults belong to a new review, not to the transient busy state of a
  // refresh, file picker or download.
  useLayoutEffect(() => {
    setStop(draft ? String(Math.ceil(total / 2)) : total ? String(total) : "");
  }, [id, draft, snapshot?.envelope_sha256, snapshot?.revision, snapshot?.project_id, snapshot?.model_version_id, count, total]);

  if (!enabled || !documents) return null;
  const status = snapshot?.phase;
  const writable = !busy && (!!draft || status === "paused");
  const valid = Number.isInteger(Number(stop)) && Number(stop) > count && Number(stop) <= total;
  const canExport = documents.save && (status === "paused" || !!result);
  const workflow = draft?.graph.id ?? snapshot?.workflow_id;
  const artifacts = result?.result.artifacts;
  const failed = snapshot?.receipts.filter(row => row.status === "failed").length ?? 0;
  const skipped = snapshot?.receipts.filter(row => row.status === "skipped").length ?? 0;

  return <details className="sidebar-card sidebar-card--compact" data-study-session=""
    style={{ overflowWrap: "anywhere", minWidth: 0 }}>
    <summary style={{ cursor: "pointer" }}>{t.title}</summary>
    <div style={{ display: "grid", gap: 8, gridTemplateColumns: "minmax(0,1fr)", marginTop: 8 }}
      aria-busy={!!busy} data-session-phase={status ?? (draft ? "draft" : "idle")} data-session-revision={snapshot?.revision}>
      {!workflow && <p className="card-copy">{t.hint}</p>}
      {!draft && <label className="field-label">{t.id}
        <textarea data-session-id="" className="text-input" dir="ltr" autoComplete="off" value={id}
          spellCheck={false} rows={2} style={{ resize: "vertical", minHeight: "3.6em", width: "100%", wordBreak: "break-all" }}
          readOnly={busy} onChange={event => desk.current?.enter(event.target.value.trim())} />
      </label>}
      <div className="button-row">
        {source && !draft && !snapshot && !error && <button className={button} type="button" data-session-draft=""
          disabled={busy || !source.valid || !source.graph}
          onClick={() => source.graph && source.valid && desk.current?.stage({
            graph: executionGraph(source.graph), input_artifacts: source.inputs,
          })}>{t.draft}</button>}
        {documents.choose && !draft && <button className={button} type="button" disabled={busy} data-session-import=""
          onClick={() => void desk.current?.run("load")}>{t.load}</button>}
        {!draft && <button className={button} type="button" data-session-refresh="" disabled={busy || !isStudySessionId(id)}
          onClick={() => void desk.current?.run("read")}>{t.read}</button>}
        {(draft || error || snapshot) && !busy && <button type="button" className={button} data-session-clear=""
          onClick={() => desk.current?.enter("")}>{t.clear}</button>}
      </div>
      {error && <p role="alert" className="card-copy">{t[error === "result" ? "unverified" : error]}</p>}
      {view.save && <p role="status" data-session-save={view.save} className="card-copy">
        {documentSaveCopy(language)[view.save]}
      </p>}
      {workflow && <div className="card-copy">
        <bdi>{workflow}</bdi>
        {snapshot && <>
          {snapshot.project_id && <div>{t.project}: <bdi>{snapshot.project_id}</bdi></div>}
          <details><summary>{t.handoff} · {snapshot.revision}</summary>
            {snapshot.segments.map((s, i) => <div key={i} dir="ltr">
              {s.controller === "headless" ? "SDK" : "Workbench"}: {s.from} → {snapshot.segments[i+1]?.from ?? count}
            </div>)}
          </details></>}
        {draft && <details><summary>{t.review}</summary>
          <ol style={{ maxHeight: "12rem", overflow: "auto", paddingInlineStart: "2rem" }}>
            {draft.graph.nodes.map(node => <li key={node.id}><bdi>{node.id}</bdi></li>)}
          </ol>
        </details>}
      </div>}
      <div role="status" className="card-copy">
        {status ? t[status] : workflow ? t.nodes : ""}{workflow && " · " + count + " / " + total}
        {busy ? " " + t.working : result ? " · " + t.verified : ""}
        {!!(skipped || failed) && <div data-session-counts="">
          {t.completed}: {count - skipped - failed}{!!skipped && " · " + t.skipped + ": " + skipped}
        </div>}
      </div>
      {!!failed && <div role="alert" className="card-copy">{t.failed}: {failed}</div>}
      {(status === "failed" || status === "recovery_blocked") &&
        <div role="alert" className="card-copy" data-session-failure={view.issue?.code ?? "other"}>
          {view.issue ? <><bdi>{view.issue.node}</bdi> · {t[view.issue.code]}</> : t.failure}
        </div>}
      {writable && <>
        <label className="field-label">{t.stop}
          <input className="text-input" type="number" inputMode="numeric" step={1} data-session-stop=""
            min={count + 1} max={total} value={stop} onChange={event => setStop(event.target.value)} />
        </label>
        <p className="card-copy">{t.wave}</p>
      </>}
      <div className="button-row">
        {writable && <button type="button" className={button + " ghost-button--active"} disabled={!valid}
          data-session-submit={draft ? "start" : "advance"} onClick={() => void desk.current?.run("submit", Number(stop))}>
          {draft ? t.start : t.advance}</button>}
        {canExport && <button type="button" className={button} data-session-export=""
          disabled={busy || writingReceipt} aria-busy={writingReceipt}
          onClick={() => void desk.current?.run("receipt")}>{t.receipt}{writingReceipt && "…"}</button>}
        {documents.save && !!result && <button type="button" className={button} data-session-result=""
          disabled={busy || writingResult} aria-busy={writingResult}
          onClick={() => void desk.current?.run("result")}>{t.result}{writingResult && "…"}</button>}
      </div>
      {snapshot && <details>
        <summary>{t.nodes} · {count} / {total}</summary>
        <ol className="card-copy" style={{ maxHeight: "12rem", overflow: "auto", paddingInlineStart: "2rem" }}>
          {snapshot.receipts.map(row => <li key={row.node_id} data-session-node={row.node_id}>
            <bdi>{row.node_id}</bdi> · {t[row.status]}</li>)}
        </ol>
      </details>}
      {artifacts && <ArtifactValues key={id} artifacts={artifacts} title={t.outputs} />}
    </div>
  </details>;
}
