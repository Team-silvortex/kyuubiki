"use client";

import { useState, useSyncExternalStore } from "react";
import { caseParallelLimits } from "@/lib/workbench/load-case-series";
import { maxSweepSize, planLoadSweep } from "@/lib/workbench/load-cases";
import { downloadTextFile } from "../workbench-file-helpers";
import type { LoadCaseController } from "../workbench-load-cases";
import { useModelInspection } from "./workbench-model-inspection";
import { BeamDesignPanel } from "./workbench-beam-design";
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

const noop = () => () => {};
const empty = () => null;

function CaseEditor({ controller }: { controller: NonNullable<LoadCaseController> }) {
  const { language, notify } = useModelInspection();
  const c = loadCaseCopy(language);
  const view = caseViewCopy(language);
  const { missing, confirm } = selectionSetCopy(language);
  const { series, token } = controller;
  const { entries } = series;
  const progress = useSyncExternalStore(series.subscribe, series.getSnapshot, series.getSnapshot);
  const design = controller.design;
  const readDesign = design?.sweep.getSnapshot ?? empty;
  const designProgress = useSyncExternalStore(design?.sweep.subscribe ?? noop, readDesign, readDesign);
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState<{ scope: string; value: number }>();
  const scope = progress.runId ?? progress.contextId;
  const parallel = limit?.scope === scope ? limit.value : progress.maxParallel;
  const [choice, select] = useState("");
  const [name, setName] = useState("");
  const [sweep, setSweep] = useState(false);
  const [values, setValues] = useState("1 2 3");
  const [pending, setPending] = useState<{ op: "replace" | "delete"; token: string } | null>(null);
  const [issue, setIssue] = useState("");
  const entry = entries.find(item => item.name === choice);
  const clean = name.trim().normalize("NFC");
  const factors = values.trim().split(/\s+/).map(part =>
    /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:e[+-]?\d+)?$/i.test(part) ? Number(part.replace(",", ".")) : NaN);
  const factorHint = c.factors + " (2–" + maxSweepSize + ")";
  const invalidName = sectionLibraryCopy(language).invalid;
  let invalid = "", preview: string[] = [];
  if (clean && sweep) {
    try {
      preview = planLoadSweep(series.model, clean, factors).map(item => item.name);
    } catch (error) {
      invalid = error instanceof Error && error.message === "load_case:invalid_factors" ? factorHint : invalidName;
    }
  } else if (entries.some(item => item.name.toLowerCase() === clean.toLowerCase())) invalid = invalidName;
  const incomplete = entries.filter(item => item.missing).length;
  const busy = series.busy();
  if (pending && (pending.token !== token || !entry || busy)) setPending(null);
  if (choice && !entry) select("");

  function dispatch(remaining: boolean) {
    setIssue("");
    const count = Math.min(entries.length, parallel);
    const done = remaining ? controller.resume(progress.runId, count) : controller.compare(count);
    void done.catch(error => {
      if (series.getSnapshot().status !== "failed" && error.message !== "load_case:stale_model") setIssue(error.message);
    });
  }
  function exportReport() {
    try {
      const report = controller.report();
      downloadTextFile(report.runId + ".json", JSON.stringify(report, null, 2));
      notify(c.report + " · " + report.completed + "/" + report.total);
    } catch (error) {
      setIssue(error instanceof Error ? error.message : String(error));
    }
  }
  function change(value: string) {
    select(value);
    setSweep(false);
    setName("");
    setPending(null);
    setIssue("");
  }
  function edit(op: "create" | "replace" | "delete" | "apply") {
    const batch = op === "create" && sweep;
    const label = op === "create" ? (batch ? c.sweep : c.save) : op === "delete" ? c.remove : c[op];
    const value = op === "create" ? clean : choice;
    try {
      controller.edit(batch ? { op: "sweep", name: value, factors } : { op, name: value });
      change(batch ? preview[0] : op === "delete" ? "" : value);
      notify(label + " · " + value);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      setIssue(reason === "load_case:no_load" ? c.noLoad :
        reason === "load_case:sweep_too_large" || reason === "load_case:scale_out_of_range" ? c.reduce : reason);
      setPending(null);
    }
  }
  return <><div className={tree.group}>
    <button type="button" className={tree.heading} data-case-toggle="" aria-expanded={open}
      onClick={() => { setOpen(!open); setPending(null); }}>
      <span aria-hidden="true">{open ? "▾" : "▸"}</span>
      <strong>{c.title}</strong>
      {incomplete > 0 && <b className={styles.issue}>{missing} {incomplete}</b>}
      <span>{busy ? progress.rows.length + "/" : ""}{entries.length}</span>
    </button>
    {open && <div className={styles.editor} data-case-editor="" inert={design?.sweep.busy()}>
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
              if (event.key === "Enter" && !event.nativeEvent.isComposing && clean && !invalid && !sweep) edit("create");
            }} />
        </label>
        <label className={styles.field}>
          <input type="checkbox" data-case-sweep="" checked={sweep}
            onChange={event => { setSweep(event.target.checked); setIssue(""); }} />
          {c.sweep}
        </label>
        {sweep && <>
          <label className={styles.field}>
            <span>{factorHint}</span>
            <input data-case-factors="" value={values} dir="ltr" maxLength={512} placeholder="1 2 3"
              onChange={event => { setValues(event.target.value); setIssue(""); }}/>
          </label>
          {!!preview.length && <output className={styles.hint} data-case-plan="">{preview.join(" · ")}</output>}
        </>}
        {invalid && <span role="alert" className={styles.issue}>{invalid}</span>}
        <div className={styles.commands}>
          <button type="button" className="ghost-button" data-case-save="" disabled={!clean || !!invalid}
            onClick={() => edit("create")}>{sweep ? c.sweep + " · " + preview.length : c.save}</button>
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
      {entries.length > 1 && !pending && <label className={tree.execution}>
        <span>{c.parallel}</span>
        <select data-case-parallel="" disabled={busy}
          value={busy ? progress.maxParallel : Math.min(entries.length, parallel)}
          onChange={e => setLimit({ scope, value: Number(e.target.value) })}>
          {caseParallelLimits.filter(n => n <= entries.length || (busy && n === progress.maxParallel))
            .map(n => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>}
      {!!entries.length && !pending && <div className={styles.commands}>
        {busy ? <button type="button" className="ghost-button" data-case-stop="" disabled={progress.status === "stopping"}
          onClick={series.stop}>{progress.status === "stopping" ? c.draining : c.stop}</button> :
          <>
            {progress.status === "stopped" && <button type="button" className="ghost-button" data-case-resume=""
              onClick={() => dispatch(true)}>{c.resume} · {entries.length - progress.rows.length}</button>}
            <button type="button" className="ghost-button" data-case-run="" disabled={!!incomplete}
              onClick={() => dispatch(false)}>{c.compare} · {entries.length}</button>
            {progress.runId && <button type="button" className="ghost-button" data-case-report=""
              onClick={exportReport}>{c.report} · JSON</button>}
          </>}
      </div>}
      {progress.status !== "idle" && <div role="status" className={styles.identity}>
        <span>{progress.status === "stopped" ? c.stopped : progress.status === "completed" ? c.completed :
          progress.current || c.compare}</span>
        <strong>{progress.rows.length}/{entries.length}</strong>
      </div>}
      {(issue || progress.error) && <div role="alert" className={styles.issue}>{issue || progress.error}</div>}
      {!!progress.rows.length && <div className={tree.results} data-case-results="">
        {progress.rows.map(row => <div key={row.jobId} title={row.jobId} data-case-job-id={row.jobId}>
          <button type="button" data-case-preview={row.name} disabled={busy || !row.previewable}
            aria-pressed={progress.preview?.jobId === row.jobId}
            onClick={() => series.preview(progress.preview?.jobId === row.jobId ? null : row.name)}>
            <strong>{row.name}</strong>
            <span>{!row.previewable ? view.peaks : progress.preview?.comparison?.jobId === row.jobId ? "B" :
              progress.preview?.comparison && progress.preview.jobId === row.jobId ? "A" : view.title}</span>
          </button>
          <span>uₘₐₓ (m)</span><b>{row.displacement.toExponential(4)}</b>
          <span>σₘₐₓ (Pa)</span><b>{row.stress.toExponential(4)}</b>
          {row.workerId && <bdi className={tree.worker} data-case-worker="" title={row.workerId}>Agent · {row.workerId}</bdi>}
        </div>)}
      </div>}
    </div>}
  </div>
    {design && !!entries.length && <BeamDesignPanel key={progress.contextId}
      controller={design} progress={designProgress} blocked={busy} />}
  </>;
}
