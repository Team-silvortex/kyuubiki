"use client";

import { useState, useSyncExternalStore } from "react";
import type { LoadCaseController } from "../workbench-load-cases";
import { useModelInspection } from "./workbench-model-inspection";
import { loadCaseCopy } from "./load-case-copy";
import { caseViewCopy } from "./load-case-view-copy";
import { selectionSetCopy } from "./selection-set-copy";
import { sectionLibraryCopy } from "./section-library-copy";
import tree from "./workbench-hierarchy.module.css";
import styles from "./workbench-model-tools.module.css";

export function HierarchyCases() {
  const { cases, projectId, modelId } = useModelInspection();
  return cases ? <CaseEditor key={JSON.stringify([projectId, modelId])} controller={cases} /> : null;
}

function CaseEditor({ controller }: { controller: NonNullable<LoadCaseController> }) {
  const { language, notify } = useModelInspection();
  const c = loadCaseCopy(language);
  const view = caseViewCopy(language);
  const { missing, confirm } = selectionSetCopy(language);
  const { series, token } = controller;
  const { entries } = series;
  const progress = useSyncExternalStore(series.subscribe, series.getSnapshot, series.getSnapshot);
  const [open, setOpen] = useState(false);
  const [choice, select] = useState("");
  const [name, setName] = useState("");
  const [pending, setPending] = useState<{ op: "replace" | "delete"; token: string } | null>(null);
  const [issue, setIssue] = useState("");
  const entry = entries.find(item => item.name === choice);
  const clean = name.trim().normalize("NFC");
  const duplicate = entries.some(item => item.name.toLowerCase() === clean.toLowerCase());
  const incomplete = entries.filter(item => item.missing).length;
  const busy = series.busy();
  if (pending && (pending.token !== token || !entry || busy)) setPending(null);
  if (choice && !entry) select("");

  function change(value: string) {
    select(value);
    setName("");
    setPending(null);
    setIssue("");
  }
  function edit(op: "create" | "replace" | "delete" | "apply") {
    const label = op === "create" ? c.save : op === "delete" ? c.remove : c[op];
    const value = op === "create" ? clean : choice;
    try {
      controller.edit({ op, name: value });
      change(op === "delete" ? "" : value);
      notify(label + " · " + value);
    } catch (error) {
      setIssue(error instanceof Error ? error.message : String(error));
      setPending(null);
    }
  }
  return <div className={tree.group}>
    <button type="button" className={tree.heading} data-case-toggle="" aria-expanded={open}
      onClick={() => { setOpen(!open); setPending(null); }}>
      <span aria-hidden="true">{open ? "▾" : "▸"}</span>
      <strong>{c.title}</strong>
      {incomplete > 0 && <b className={styles.issue}>{missing} {incomplete}</b>}
      <span>{busy ? progress.rows.length + "/" : ""}{entries.length}</span>
    </button>
    {open && <div className={styles.editor} data-case-editor="">
      {!!entries.length && <label className={styles.field}>
        <select data-case-list="" aria-label={c.title} value={choice} disabled={busy} onChange={e => change(e.target.value)}>
          <option value="">+ {c.create}</option>
          {entries.map(item => <option key={item.name} value={item.name}>
            {item.name}{item.missing ? " · " + missing + " " + item.missing : ""}
          </option>)}
        </select>
      </label>}
      {!busy && (!entry ? <>
        <label className={styles.field}>
          <input data-case-name="" aria-label={c.create} placeholder={c.create} maxLength={80} value={name}
            onChange={event => { setName(event.target.value); setIssue(""); }}
            onKeyDown={event => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing && clean && !duplicate) edit("create");
            }} />
        </label>
        {duplicate && <span role="alert" className={styles.issue}>{sectionLibraryCopy(language).invalid}</span>}
        <div className={styles.commands}>
          <button type="button" className="ghost-button" data-case-save="" disabled={!clean || duplicate}
            onClick={() => edit("create")}>{c.save}</button>
        </div>
      </> : pending ? <div className={styles.commands}>
        <button type="button" className="ghost-button" data-case-confirm="" onClick={() => edit(pending.op)}>
          {confirm} · {pending.op === "replace" ? c.replace : c.remove}
        </button>
        <button type="button" className="ghost-button" aria-label={c.title + " ×"} onClick={() => setPending(null)}>×</button>
      </div> : <div className={styles.commands}>
        <button type="button" className="ghost-button" data-case-apply="" disabled={!!entry.missing}
          onClick={() => edit("apply")}>{c.apply}</button>
        <button type="button" className="ghost-button" data-case-replace=""
          onClick={() => setPending({ op: "replace", token })}>{c.replace}</button>
        <button type="button" className="ghost-button" data-case-delete=""
          onClick={() => setPending({ op: "delete", token })}>{c.remove}</button>
      </div>)}
      {!!entries.length && !pending && <div className={styles.commands}>
        {busy ? <button type="button" className="ghost-button" data-case-stop="" disabled={progress.status === "stopping"}
          onClick={series.stop}>{c.stop}</button> :
          <button type="button" className="ghost-button" data-case-run="" disabled={!!incomplete} onClick={() => {
            setIssue("");
            void controller.compare().catch(error => {
              if (series.getSnapshot().status !== "failed" && error.message !== "load_case:stale_model") setIssue(error.message);
            });
          }}>{c.compare} · {entries.length}</button>}
      </div>}
      {progress.status !== "idle" && <div role="status" className={styles.identity}>
        <span>{progress.status === "stopped" ? c.stopped : progress.current || c.compare}</span>
        <strong>{progress.rows.length}/{entries.length}</strong>
      </div>}
      {(issue || progress.error) && <div role="alert" className={styles.issue}>{issue || progress.error}</div>}
      {!!progress.rows.length && <div className={tree.results} data-case-results="">
        {progress.rows.map(row => <div key={row.jobId} title={row.jobId}>
          <button type="button" data-case-preview={row.name} disabled={busy || !row.previewable}
            aria-pressed={progress.preview?.jobId === row.jobId}
            onClick={() => series.preview(progress.preview?.jobId === row.jobId ? null : row.name)}>
            <strong>{row.name}</strong>
            <span>{!row.previewable ? view.peaks : progress.preview?.comparison?.jobId === row.jobId ? "B" :
              progress.preview?.comparison && progress.preview.jobId === row.jobId ? "A" : view.title}</span>
          </button>
          <span>uₘₐₓ (m)</span><b>{row.displacement.toExponential(4)}</b>
          <span>σₘₐₓ (Pa)</span><b>{row.stress.toExponential(4)}</b>
        </div>)}
      </div>}
    </div>}
  </div>;
}
