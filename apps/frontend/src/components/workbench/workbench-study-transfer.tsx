"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { createStudyTransfer, transferFilename, type StudyTransferAction, type StudyTransferState } from "@/lib/workbench/study-transfer";
import { usePendingDocumentWrites } from "./workbench-workflow-documents";
import { useWorkbenchHeadlessHost } from "./workbench-study-host";
import { studyTransferCopy } from "./workbench-study-transfer-copy";
import { documentSaveCopy } from "./workbench-document-save-copy";

type Session = ReturnType<typeof createStudyTransfer>;
type Props = { language: string; fallback: string };

export default function DraftStudyTransfer({ language, fallback }: Props) {
  const { exchange: access, documents } = useWorkbenchHeadlessHost();
  const pending = usePendingDocumentWrites(documents);
  const writing = !!access?.kind && pending.has(transferFilename(access.kind));
  const session = useRef<Session | undefined>(undefined);
  const [state, setState] = useState<StudyTransferState | { phase: "failed" }>({ phase: "ready" });
  const busy = state.phase === "busy";
  const preview = state.phase === "verified" ? state : undefined;
  const exported = state.phase === "exported";
  const requested = state.phase === "download-requested";
  const text = studyTransferCopy(language);

  useLayoutEffect(() => {
    setState({ phase: "ready" });
    return () => {
      session.current?.close();
      session.current = undefined;
    };
  }, [access?.open, documents]);

  function clear(failed = false) {
    session.current?.close();
    session.current = undefined;
    setState({ phase: failed ? "failed" : "ready" });
  }

  // Capture the committed workspace before the native chooser opens. A late
  // result cannot change a new transfer or a panel which has been closed.
  async function run(action: StudyTransferAction) {
    if (!access || busy) return;
    let current = session.current;
    try {
      if (!current) session.current = current = createStudyTransfer(access.open, documents);
      setState({ phase: "busy" });
      const next = await current.run(action);
      if (session.current !== current) return;
      if (next.phase === "ready" || next.phase === "closed") clear();
      else setState(next);
    } catch {
      if (session.current === current) clear(true);
    }
  }

  if (!access || (!documents.choose && !documents.save) ||
      (!exported && !requested && !preview && !busy && !access.available)) {
    return <p className="card-copy">{fallback}</p>;
  }

  return (
    <div data-study-transfer="" aria-busy={busy}>
      {state.phase === "failed" && <p role="alert" className="card-copy">{text.failed}</p>}
      {requested && <p role="status" className="card-copy">{documentSaveCopy(language)["download-requested"]}</p>}
      {!requested && state.phase !== "failed" && !preview && <p className="card-copy">{text.hint}</p>}
      {preview && <p role="status" className="card-copy" style={{ overflowWrap: "anywhere" }}>
        <bdi>{preview.id}</bdi><br />
        <bdi>max |u| = {preview.values.maxDisplacementM.toExponential(4)} m</bdi><br />
        <bdi>max |σ| = {preview.values.maxStressPa.toExponential(4)} Pa</bdi>
      </p>}
      <div className="button-row">
        {documents.save && !exported && !preview && !busy &&
          <button type="button" className="ghost-button ghost-button--compact" data-study-export=""
            disabled={writing} aria-busy={writing}
            onClick={() => void run("export")}>{text.download} · JSON{writing && "…"}</button>}
        {preview ?
          <button type="button" className="ghost-button ghost-button--compact ghost-button--active" data-study-show=""
            onClick={() => void run("show")}>{text.show}</button>
          : documents.choose && <button type="button" className="ghost-button ghost-button--compact" data-study-verify=""
            disabled={busy} onClick={() => void run("verify")}>{text.check}</button>}
        {(exported || requested || preview || busy) && <button type="button" className="ghost-button ghost-button--compact" data-study-close=""
          onClick={() => clear()}>{text.cancel}</button>}
      </div>
    </div>
  );
}
