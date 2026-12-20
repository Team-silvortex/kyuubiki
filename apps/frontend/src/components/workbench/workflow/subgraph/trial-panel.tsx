import { useEffect, useRef, useState } from "react";
import { captureWorkbenchApiAuthority, readFrontendRuntimeModeFromWindow } from "@/lib/api/auth-context";
import { orchestratedWorkflowBackendService } from "@/lib/workbench/workflow-backend-service";
import { parseWorkflowInputArtifactTexts } from "../workbench-workflow-input-artifacts";
import type { MigrationPreview } from "./asset-storage";
import type { Labels } from "./copy";
import { convertedReference, inputContract, runTrial, trialInputs, validInput, type Trial } from "./trial";
import "./trial-panel.css";

type Props = {
  items: MigrationPreview[]; cursor: number; labels: Labels; inputTexts?: Record<string, string>;
  open: boolean; stale: boolean; running: boolean; setRunning: (running: boolean) => void;
  select: (index: number) => void;
};
type Inputs = Record<string, string>;
type Entry = { texts?: Inputs; original?: Trial; diagnostic?: Trial };

function number(value: number) {
  if (!Number.isFinite(value)) return value < 0 ? "−∞" : "+∞";
  if (value === 0) return "0";
  return Math.abs(value) < 0.001 || Math.abs(value) >= 1e7
    ? value.toExponential(6) : String(Number(value.toPrecision(8)));
}

function draftText(raw: string) {
  if (!raw || raw.length > 2048) return raw;
  try {
    const value = JSON.parse(raw);
    return validInput(value) ? JSON.stringify(value, null, 2) : raw;
  } catch { return raw; }
}

function Results({ trial, labels: l }: { trial: Trial; labels: Labels }) {
  const diff = trial.comparison;
  const state = { pending: l.trialProgress, completed: l.trialDone, failed: l.trialBad, unconfirmed: l.trialUnknown };
  const side = { before: l.trialBefore, after: l.trialAfter, reference: l.trialReference };
  return <section data-trial-result={trial.reference ? "diagnostic" : "original"}>
    {trial.receipts.map((r) => <div className="sg-receipt" key={r.side} data-status={r.status}>
      <b>{side[r.side]}</b><span>{state[r.status]}</span><code>{r.id}</code>
      {r.message && <p>{r.message}</p>}
    </div>)}
    {!diff && trial.receipts.some((r) => r.status === "failed") && <p className="sg-warning">{l.trialFailed}</p>}
    {diff && <>
      {diff.branchChanged && <div className="sg-diagnostic">
        <b>{l.trialBranch}</b>
        {diff.branches.map((branch) => <code key={branch.id}>
          {branch.id}: {branch.before ?? "—"} → {branch.after ?? "—"}
        </code>)}
      </div>}
      {diff.incomplete && <p className="sg-warning">{l.trialPartial} {diff.unmatched.join(", ")}</p>}
      {(["output", "solve"] as const).map((scope) => {
        const reports = diff.reports.filter((r) => r.scope === scope).sort((a, b) => b.changed - a.changed);
        if (!reports.length) return null;
        return <section key={scope} data-trial-scope={scope}>
          <h4>{scope === "output" ? l.trialExit : l.trialSolve}<small>{l.trialChange}</small></h4>
          {reports.map((r) => <details key={r.artifact} open={!!r.changed || r.incomplete} data-trial-artifact={r.artifact}>
            <summary><code>{r.artifact}</code><b data-changed={!!r.changed || r.incomplete}>{r.changed} / {r.compared}</b></summary>
            {r.incomplete && <p className="sg-warning">{l.trialPartial} {r.differences.join(", ")}</p>}
            <div className="sg-trial-scroll">
              <table><thead><tr><th>{l.trialField}</th><th>{trial.reference ? l.trialReference : l.trialBefore}</th>
                <th>{l.trialAfter}</th><th>{l.trialDelta}</th><th>{l.trialRelative}</th></tr></thead>
                <tbody>{r.metrics.map((m, i) => <tr key={i} data-changed={!!m.delta}>
                  <td>{m.path}</td>
                  {[m.before, m.after, m.delta].map((value, col) => <td key={col} title={String(value)}>{number(value)}</td>)}
                  <td>{m.percent === null ? "—" : number(m.percent) + "%"}</td>
                </tr>)}</tbody>
              </table>
            </div>
          </details>)}
        </section>;
      })}
      <p>{l.trialNotes}</p>
    </>}
  </section>;
}

export function TrialPanel({ items, cursor, labels: l, inputTexts, open, stale, running, setRunning, select }: Props) {
  const [entries, setEntries] = useState<Record<number, Entry>>({});
  const [error, setError] = useState<keyof Labels | "">("");
  const [active, setActive] = useState(-1);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), [stale]);
  if (!open) {
    const checked = Object.values(entries).filter((e) => e.original);
    const incomplete = checked.filter((e) => !e.original?.comparison || e.original.comparison.incomplete);
    if (!checked.length) return null;
    return <div className="sg-status" data-trial-summary="">
      {l.trial} · {checked.length}/{items.length} · {l.trialChanged}: {checked.filter((e) =>
        e.original?.comparison?.branchChanged || e.original?.comparison?.reports.some((r) => r.changed)).length}
      {!!incomplete.length && <span className="sg-warning"> · {l.trialInconclusive}: {incomplete.length}</span>}
    </div>;
  }
  const item = items[cursor], entry = entries[cursor];
  const ids = trialInputs(item.before);
  const texts = Object.fromEntries(ids.map((id) => [id, entry?.texts?.[id] ?? draftText(inputTexts?.[id] ?? "")]));
  const { inputArtifacts, invalidKeys } = parseWorkflowInputArtifactTexts(texts);
  const contract = inputContract(item.before);
  const matches = (p: MigrationPreview) => inputContract(p.before) === contract && inputContract(p.after) === contract;
  const valid = invalidKeys.length === 0 && Object.values(inputArtifacts).every((v) => validInput(v));
  const disabled = stale || running || !valid || !matches(item);
  const canBatch = items.every(matches);
  const conversion = entry?.original?.receipts.some((r) => r.side === "before" && r.status === "failed")
    ? convertedReference(item).changes : [];

  async function start(indices: number[], diagnostic = false) {
    if (pending.current || disabled) return;
    if (readFrontendRuntimeModeFromWindow() !== "orchestrated_gui") return setError("trialMode");
    const owns = captureWorkbenchApiAuthority("/api/v1/workflows/graph/jobs", "/api/v1/jobs");
    const controller = new AbortController();
    pending.current = controller;
    setRunning(true);
    setError("");
    try {
      for (const index of indices) {
        if (controller.signal.aborted || !owns()) throw Error("interrupted");
        setActive(index);
        select(index);
        await runTrial(orchestratedWorkflowBackendService, items[index], inputArtifacts,
          () => !controller.signal.aborted && owns(),
          (trial) => setEntries((list) => ({ ...list, [index]: diagnostic
            ? { ...list[index], diagnostic: trial } : { texts, original: trial } })), { reference: diagnostic });
      }
    } catch {
      setError("trialUncertain");
    } finally {
      pending.current = null;
      setActive(-1);
      setRunning(false);
    }
  }

  return <div className="sg-trials" data-trial-running={running}>
    <section className="sg-trial-form">
      <strong>{l.trialInputs}</strong>
      <p>{l.trialHint}</p>
      {ids.map((id) => <label key={id}>{id}
        <textarea spellCheck={false} rows={7} data-trial-input={id} disabled={running}
          value={texts[id]} onChange={(event) => {
            setEntries({ ...entries, [cursor]: { texts: { ...texts, [id]: event.target.value } } });
            setError("");
          }} />
      </label>)}
      {!valid && <p className="sg-warning">{l.trialInvalid}</p>}
      {!canBatch && <p className="sg-warning">{l.trialMismatch}</p>}
      <div className="sg-trial-actions">
        {running ? <button type="button" data-trial-stop="" onClick={() => pending.current?.abort()}>{l.trialStop}</button> : <>
          <button type="button" className="sg-primary" data-trial-run="" disabled={disabled} onClick={() => start([cursor])}>
            {l.trialOne}
          </button>
          {items.length > 1 && <button type="button" data-trial-all="" disabled={disabled || !canBatch}
            onClick={() => start(items.map((_, i) => i))}>{l.trialAll} · {items.length * 2}</button>}
        </>}
      </div>
      {running && <p>{l.trialStopHint}</p>}
      {error && <p role="alert" className="sg-warning">{l[error]}</p>}
      {items.length > 1 && <nav aria-label={l.mapWorkflows}>
        {items.map((pair, index) => {
          const trial = entries[index]?.original, diff = trial?.comparison;
          const changed = diff?.reports.filter((r) => r.changed).map((r) => r.artifact);
          return <button type="button" key={index} disabled={running} aria-pressed={index === cursor} onClick={() => select(index)}>
            {pair.label}<small>{active === index ? l.trialProgress : !trial ? l.trialWaiting : !diff ? l.trialFailed :
              diff.incomplete ? l.trialPartial : diff.branchChanged ? l.trialBranch : changed?.join(", ") || l.trialDone}</small>
          </button>;
        })}
      </nav>}
    </section>
    <section className="sg-trial-report" aria-live="polite" key={cursor}>
      <h3>{item.label || l.draft}</h3>
      {entry?.original ? <Results trial={entry.original} labels={l} /> : <p>{l.trialWaiting}</p>}
      {!!conversion.length && <div className="sg-diagnostic">
        <p>{l.trialReferenceHint}</p>
        {conversion.map((text) => <code key={text}>{text}</code>)}
        <button type="button" data-trial-reference="" disabled={disabled} onClick={() => start([cursor], true)}>
          {l.trialReferenceRun}
        </button>
      </div>}
      {entry?.diagnostic && <Results trial={entry.diagnostic} labels={l} />}
    </section>
  </div>;
}
