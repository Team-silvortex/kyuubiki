import { useEffect, useRef, useState } from "react";
import { captureWorkbenchApiAuthority, readFrontendRuntimeModeFromWindow } from "@/lib/api/auth-context";
import { orchestratedWorkflowBackendService } from "@/lib/workbench/workflow-backend-service";
import type { MigrationPreview } from "./definition";
import { regressionSuite, gatePreflight, type GateProgram, type Check } from "@/lib/workbench/workflow-regression";
import { workflowGateControls } from "@/lib/scripting/leselang-workflow-gate";
import { runGate, type GateRow, type RegressionReport } from "./gate-run";
import { errorLabel, type Labels } from "./copy";
import { downloadGate } from "./gate-files";

type Props = {
  labels: Labels; items: MigrationPreview[]; program: GateProgram; open: boolean;
  running: boolean; setRunning: (value: boolean) => void; stale: boolean;
  setPassed: (value: boolean) => void;
};

const fmt = (v: number | string | undefined) => typeof v === "number" ? String(Number(v.toPrecision(8))) : v ?? "—";


function detail(check: Check, l: Labels) {
  if (check.kind === "decision") return l.gateDecision;
  if (check.kind === "contract") return l.gateContract;
  if (check.kind === "missing") return l.gateMissing;
  return fmt(check.before) + " → " + fmt(check.after);
}

function Evidence({ row, labels: l }: { row: GateRow; labels: Labels }) {
  return <div className="sg-evidence">
    {row.receipts.map((r) => <div className="sg-receipt" key={r.side} data-status={r.status}>
      <b>{r.side === "before" ? l.trialBefore : l.trialAfter}</b>
      <span>{{ pending: l.trialProgress, completed: l.trialDone, failed: l.trialBad, unconfirmed: l.trialUnknown }[r.status]}</span>
      <code>{r.id}</code>{r.message && <p>{r.message}</p>}
    </div>)}
    {!row.checks.length ? row.state === "blocked" && <p className="sg-warning">{l.gateNoBaseline}</p> :
      <div className="sg-trial-scroll">
        <table><thead><tr><th>{l.trialField}</th><th>{l.trialBefore} → {l.trialAfter}</th>
          <th>{l.gateObserved}</th><th>{l.gateAllowed}</th><th>{l.gate}</th></tr></thead>
          <tbody>{row.checks.map((check, i) => <tr key={i} data-gate-check={check.kind} data-changed={!check.pass}>
            <td>{check.field}{check.count && check.count > 1 && <small> · {check.count} → {check.path}</small>}</td>
            <td title={check.before + " → " + check.after}>{detail(check, l)}</td>
            <td title={String(check.difference ?? "")}>{fmt(check.difference)}</td>
            <td title={String(check.allowed ?? "")}>{fmt(check.allowed)}</td>
            <td>{check.pass ? l.gatePassed : l.gateBlocked}</td>
          </tr>)}</tbody>
        </table>
      </div>}
  </div>;
}

export function GatePanel({ labels: l, items, program, open, running, stale, setRunning, setPassed }: Props) {
  const [rows, setRows] = useState<GateRow[]>([]);
  const [report, setReport] = useState<RegressionReport>();
  const epoch = useRef(0);
  const pending = useRef<AbortController | null>(null);
  const [stopRequested, setStopRequested] = useState(false);
  const [error, setError] = useState<keyof Labels | "">("");
  useEffect(() => () => pending.current?.abort(), [stale, open, items, program]);
  const total = items.length * program.cases.length;
  const counts = { pending: total, passed: 0, blocked: 0, stopped: 0 };
  for (const row of rows) {
    if (row.state !== "pending") { counts[row.state]++; counts.pending--; }
  }
  const status = { pending: l.gatePending, passed: l.gatePassed, blocked: l.gateBlocked, stopped: l.gateStopped };
  let invalid = "";
  try { gatePreflight(items, program); } catch (reason) { invalid = errorLabel(reason, l); }

  useEffect(() => {
    if (!open || stale || invalid) return;
    const owns = captureWorkbenchApiAuthority("/api/v1/workflows/graph/jobs", "/api/v1/jobs");
    let active = true;
    // One reviewed panel owns a single grant, even if Lese reconnects to read it.
    let revision = epoch.current;
    const controls = workflowGateControls(() => active && revision === epoch.current && owns(), () => {
      const task = start();
      revision = epoch.current;
      return task;
    });
    const grant = () => {
      if (pending.current) throw Error("Already running.");
      if (!active || revision !== epoch.current || !owns()) throw Error("Workflow gate grant is stale.");
      return controls;
    };
    window.__kyuubikiWorkflowGateLeseControls = grant;
    return () => {
      active = false;
      if (window.__kyuubikiWorkflowGateLeseControls === grant) delete window.__kyuubikiWorkflowGateLeseControls;
    };
  }, [items, program, open, stale, invalid]);

  if (!open) return null;
  async function start(): Promise<RegressionReport> {
    if (pending.current || stale || invalid) throw Error("unavailable");
    if (readFrontendRuntimeModeFromWindow() !== "orchestrated_gui") {
      setError("trialMode");
      throw Error("mode");
    }
    const owns = captureWorkbenchApiAuthority("/api/v1/workflows/graph/jobs", "/api/v1/jobs");
    const controller = new AbortController();
    pending.current = controller;
    epoch.current++;
    setReport(undefined);
    setStopRequested(false);
    setPassed(false);
    setRunning(true);
    setRows([]);
    setError("");
    try {
      let result: RegressionReport | undefined;
      const ok = await runGate(orchestratedWorkflowBackendService, items, program,
        () => !controller.signal.aborted && owns(), (row) => {
          setRows((list) => [...list.filter((r) => r.index !== row.index || r.name !== row.name), row]);
        }, undefined, (value) => { result = value; });
      if (!result || controller.signal.aborted || !owns()) throw Error("interrupted");
      setReport(result);
      setPassed(ok);
      return result;
    } catch (err) {
      setError("trialUncertain");
      throw err;
    } finally {
      pending.current = null;
      setRunning(false);
    }
  }

  const last = rows.at(-1);
  const active = running && last?.state === "pending" ? last : null;
  const stopped = !running && last?.state === "stopped";
  const step = stopped ? last : active;
  const receipt = step?.receipts.at(-1);
  const firstBlocked = rows.find(row => row.state === "blocked");
  const settled = rows.reduce((sum, row) => sum + row.receipts.filter(r =>
    r.status === "completed" || r.status === "failed").length, 0);

  return <div className="sg-gate" data-gate-running={running}>
    {(running || stopped) && <div className="sg-gate-stage">
      <div role="status" aria-atomic="true" data-gate-current={running ? "" : undefined}
        data-gate-stopped={stopped ? "" : undefined}>
        <span className="sg-gate-step">{stopped ? l.gateStopped : stopRequested ? l.trialUnknown
          : (settled + Number(receipt?.status === "pending")) + " / " + total * 2}</span>
        {step && receipt ? <>
          {items.length > 1 && <span className="sg-gate-workflow">{items[step.index]?.label || l.draft}</span>}
          <strong>{step.name}</strong>
          <span>{receipt.side === "before" ? l.trialBefore : l.trialAfter}</span>
          <code dir="ltr" title={receipt.id}>{receipt.id || (stopped ? l.trialUnknown : l.trialProgress)}</code>
          {stopped && receipt.id && receipt.status === "unconfirmed" && <span>{l.trialUnknown}</span>}
        </> : <span>{l.trialProgress}</span>}
      </div>
      {running && <button type="button" data-gate-stop="" title={l.trialStopHint} disabled={stopRequested}
        onClick={() => { pending.current?.abort(); setStopRequested(true); }}>{l.trialStop}</button>}
      {running && !stopRequested
        ? <progress value={settled} max={total * 2} aria-label={l.gateJobs} />
        : <div role="alert" className="sg-gate-note">{stopped ? l.trialUncertain : l.trialStopHint}</div>}
    </div>}
    <div className="sg-trials">
      <section className="sg-trial-form">
        <h3 data-gate-counts="" aria-live="polite">
          <span>{l.gatePassed} {counts.passed}</span>
          <span data-blocked={counts.blocked > 0}>{l.gateBlocked} {counts.blocked}</span>
          <span>{l.gatePending} {counts.pending}</span>
          {counts.stopped > 0 && <span>{l.gateStopped} {counts.stopped}</span>}
        </h3>
        <div className="sg-trial-actions">
          {report && !stale && <button type="button" data-gate-report="" className="sg-primary"
            onClick={() => downloadGate("report", report)}>{l.gateReport}</button>}
          {!running && <button type="button" disabled={stale || !!invalid} data-gate-run=""
            className={report || stopped ? undefined : "sg-primary"} onClick={() => void start().catch(() => {})}>
            {l.gateRun} · {total * 2} {l.gateJobs}</button>}
          <button type="button" disabled={stale || !!invalid} data-gate-suite=""
            onClick={() => downloadGate("suite", regressionSuite(items, program))}>{l.gateSuite}</button>
        </div>
        {running && !stopRequested && <p>{l.trialStopHint}</p>}
        {(invalid || (error && !stopped)) && <p role="alert" className="sg-warning">{invalid || (error && l[error])}</p>}
        <strong>{l.gateLimits}</strong>
        <p>{l.gateInputHint}</p>
        {program.metrics.map((rule, i) => <div key={i} className="sg-gate-limit">
          <code>{rule.artifact}{rule.path}</code>
          <small>{l.gateAbsolute}: {rule.absolute} · {l.gateRelative}: {rule.relativePercent}</small>
        </div>)}
        <p>{l.gateBranches}: {program.allowBranchChanges.join(", ") || l.empty}</p>
        {program.cases.map((c) => <details key={c.name}><summary>{c.name}</summary><pre>{JSON.stringify(c.inputs, null, 2)}</pre></details>)}
      </section>
      <section className="sg-trial-report">
        {items.map((item, index) => <section key={index}>
          <h4>{item.label || l.draft}</h4>
          {program.cases.map((c) => {
            const row = rows.find((r) => r.index === index && r.name === c.name);
            const state = row?.state ?? "pending";
            const current = row === active;
            return <details data-gate-row={state} key={c.name} aria-current={current ? "step" : undefined}
              open={state === "stopped" || (!running && !!firstBlocked && row === firstBlocked)}>
              <summary>{c.name}<b>{current ? l.trialProgress : status[state]}</b></summary>
              {row && <Evidence row={row} labels={l} />}
            </details>;
          })}
        </section>)}
      </section>
    </div>
  </div>;
}
