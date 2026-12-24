"use client";
import { useEffect, useRef, useState } from "react";
import { requestProjectOperator, type OperatorVariantPlatform, type ProjectOperatorOperation, type ProjectOperatorPin, type ProjectOperatorStatus } from "../../../../desktop-shared/src/store-download-bridge";
import { operatorVariantCopy } from "./workbench-operator-variant-copy";
import { workbenchDurableDirectRunService as runs } from "@/lib/workbench/durable-direct-run";
import { DurableDirectSubmissionUncertain, type DurableDirectRecoveryHandle } from "@/lib/workbench/durable-direct-recovery";
import type { DurableDirectEnvelope } from "@/lib/api/durable-direct-client";
import { captureWorkbenchApiAuthority, readFrontendRuntimeModeFromWindow } from "@/lib/api/auth-context";
import { downloadTextFile } from "./workbench-file-helpers";
import { projectOperatorCopy, projectDeploymentCopy } from "./workbench-project-operator-copy";
import { directExecutionGatewayIdentity } from "@/lib/workbench/durable-direct-run";
import { checkpointDigest } from "@/lib/workbench/checkpoint-journal";
import { createProjectOperatorDeployment, type OperatorDeploymentStatus } from "@/lib/workbench/project-operator-deployment";
import { StoreApproval } from "./workbench-store-approval";

function captureOperatorAuthority() {
  return captureWorkbenchApiAuthority("/api/direct-mesh/tasks", "/api/direct-mesh/tasks/inspect", "/api/direct-mesh/tasks/cancel", "/api/direct-mesh/operator-package");
}

function record(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
}

function operatorDraft(text: string) {
  let value: Record<string, unknown> | undefined;
  try {
    // JSON.stringify would silently turn an overflow such as 1e400 into null.
    value = record(JSON.parse(text, (_key, item) => {
      if (typeof item === "number" && !Number.isFinite(item)) throw new RangeError();
      return item;
    }));
  } catch {
    value = undefined;
  }
  return { text, value };
}

function OperatorReceipt({ receipt, language }: { receipt: DurableDirectEnvelope; language: string }) {
  const c = projectOperatorCopy(language);
  const { execution } = receipt;
  const completed = execution.status === "completed" ? record(execution.response.result) : undefined;
  const operator = record(completed?.provenance_receipt)?.operator_id;
  const summary = record(completed?.result)?.summary;
  const preview = summary == null ? "" : JSON.stringify(summary, null, 2);
  const detail = JSON.stringify(execution, null, 2);
  return <div className="store-operator-receipt" data-project-operator-receipt={execution.status}>
    <strong>{c.receipt} · {execution.status}</strong>
    {typeof operator === "string" && <code>{operator}</code>}
    {execution.status === "failed" && <code>{execution.response.error.code}</code>}
    {preview && <pre>{preview.length > 1024 ? preview.slice(0, 1024) + "..." : preview}</pre>}
    <details><summary>{c.raw}</summary><pre>{detail.length > 65536 ? detail.slice(0, 65536) + "..." : detail}</pre></details>
  </div>;
}

export function ProjectOperatorsPanel({ language, projectId, initialPlatform }: { language: string; projectId: string | null; initialPlatform?: OperatorVariantPlatform }) {
  const c = projectOperatorCopy(language);
  const d = projectDeploymentCopy(language);
  const v = operatorVariantCopy(language);
  const [platform,setPlatform]=useState<OperatorVariantPlatform|undefined>(initialPlatform);
  const [remote,setRemote]=useState<OperatorDeploymentStatus|null>(null);
  const [status, setStatus] = useState<ProjectOperatorStatus | null>(null), [installed, setInstalled] = useState(""), [enabled, setEnabled] = useState("");
  const [operator, setOperator] = useState(""), [endpoint, setEndpoint] = useState("");
  const [input, setInput] = useState(() => operatorDraft("{}"));
  const [config, setConfig] = useState(() => operatorDraft("{}"));
  const [notice, setNotice] = useState(""), [pending, setPending] = useState<DurableDirectRecoveryHandle[] | null>(null);
  const [handle, setHandle] = useState<DurableDirectRecoveryHandle | null>(null), [receipt, setReceipt] = useState<DurableDirectEnvelope | null>(null);
  const [busy, setBusy] = useState(false), [desktop, setDesktop] = useState(false);
  const revision = useRef(0), active = useRef(false);
  useEffect(() => { setDesktop(window.parent !== window && new URLSearchParams(window.location.search).get("desktopLayout") === "1"); return () => { revision.current++; }; }, []);
  const selected = status?.enabled.find(e => e.package.package_id === enabled);
  const canPrepare = !!operator && selected?.state === "ready" && !!input.value && !!config.value;
  function taskRequest(): ProjectOperatorOperation | undefined {
    if (!canPrepare || !selected || !input.value || !config.value) return;
    return { action: "prepare", package: selected.package, operator_id: operator,
      task_id: crypto.randomUUID(), input: input.value, config: config.value };
  }
  const chosen = status?.installed.find(p => p.package_id === installed);
  function approval(pin: ProjectOperatorPin | undefined, kind: "pin" | "target" | "run") {
    const target = [projectId, platform ?? v.local, pin && `${pin.package_id} · ${pin.package_version}`,
      kind !== "pin" && endpoint, kind === "run" && operator, pin && `SHA-256: ${pin.entrypoint_sha256}`].filter(Boolean).join("\n");
    return {
      language, target, capture: captureOperatorAuthority, onStale: () => setNotice(c.stale),
      scope: JSON.stringify([target, pin?.manifest_sha256, kind === "run" && [input.text, config.text]]),
      className: "ghost-button ghost-button--compact",
    };
  }
  function invalidateTask() {
    setNotice(previous => previous === c.prepared ? "" : previous);
    setStatus(s => s ? { ...s, task: null } : s);
  }
  async function act(operation: ProjectOperatorOperation | "run" | "pending" | "inspect" | "ack" | "inspect-package" | "deploy-package" | "abort-package") {
    if (active.current || !projectId) return;
    if (operation === "run" && !canPrepare) return;
    active.current = true; setBusy(true); setNotice("");
    if (operation === "inspect") setReceipt(null);
    if (operation === "pending" || operation === "run") setPending(null);
    if (["run", "inspect-package", "deploy-package", "abort-package"].includes(typeof operation==="string"?operation:"")) setRemote(null);
    const ticket = ++revision.current;
    let current = () => ticket === revision.current;
    try {
      const authority = captureOperatorAuthority();
      current = () => ticket === revision.current && authority();
      const scope = await checkpointDigest(directExecutionGatewayIdentity());
      if (!current()) throw new Error(c.stale);
      const readPending = async () => {
        const entries = await runs.pending();
        if (current()) setPending(entries.filter(h => h.study_kind === "operator_task"));
      };
      if (operation === "pending") { await readPending(); return; }
      if (operation === "inspect" && handle) { const r = await runs.inspect(handle); if (current()) setReceipt(r); return; }
      if (operation === "ack" && handle && receipt) {
        await runs.acknowledge(handle, receipt, current);
        if (current()) {
          setHandle(null);
          setReceipt(null);
          // A different window may have replaced this reservation already.
          // A filtered snapshot is not evidence that this channel is empty.
          setPending(null);
          await readPending();
        }
        return;
      }
      if(operation==="run" || operation==="inspect-package" || operation==="deploy-package" || operation==="abort-package") {
        if(readFrontendRuntimeModeFromWindow()!=="direct_mesh_gui")throw new Error(c.route);
        if(!selected)throw new Error(c.changed);
        const service=createProjectOperatorDeployment({platform,read:async offset=>{
          const result=await requestProjectOperator(projectId,scope,{action:"read_deployment",package:selected.package,offset},window,platform);
          if(!result.deployment)throw new Error("deployment_source_unavailable");return result.deployment;
        }});
        const progress=(s:OperatorDeploymentStatus)=>{if(current())setRemote(s);};
        const result=operation==="deploy-package" ? await service.deploy(selected.package,endpoint,current,progress)
          : operation==="abort-package" ? await service.abort(selected.package,endpoint,current)
          : await service.inspect(selected.package,endpoint,current);
        progress(result);
        if(operation!=="run")return;
        if(result.state!=="ready")throw new Error(d[result.state]);
      }
      let op: ProjectOperatorOperation;
      if (operation === "run") {
        if (readFrontendRuntimeModeFromWindow() !== "direct_mesh_gui") throw new Error(c.route);
        if (!selected || selected.state !== "ready") throw new Error(c.changed);
        const request = taskRequest();
        if (!request) return;
        op = request;
      } else if (typeof operation === "object") op = operation;
      else return;
      const value = await requestProjectOperator(projectId, scope, op, window, platform);
      if (!current()) throw new Error(c.stale);
      setStatus(value);
      if (operation === "run") {
        if (!value.task) throw new Error(c.changed);
        const submitted = await runs.submit("operator_task", { mode: "execute", task_ir: value.task }, endpoint, current);
        if (current()) { setHandle(submitted.handle); setReceipt(submitted.envelope); }
      } else if (op.action === "prepare") setNotice(c.prepared);
    } catch (e) {
      if (current()) {
        if (e instanceof DurableDirectSubmissionUncertain) { setHandle(e.handle); setReceipt(null); }
        setNotice(e instanceof Error && e.message==="deployment_platform_mismatch" ? v.mismatch : `${c.error} ${e instanceof Error ? e.message : "project_operator_failed"}`);
      }
    } finally { active.current = false; if (ticket === revision.current) setBusy(false); }
  }
  return <section className="sidebar-card sidebar-card--compact store-account" data-project-operators aria-busy={busy}>
    <h2>{c.title}</h2><p className="card-copy">{c.intro}</p><strong>{projectId ?? c.project}</strong>
    {!desktop ? <p className="card-copy">{c.desktop}</p> : null}
    <fieldset className="store-identity-fields" disabled={busy || !desktop || !projectId}>
      <label className="form-field"><span>{v.platform}</span><select className="text-input" data-project-operator-platform value={platform??""} onChange={e=>{
        revision.current++;setPlatform(e.target.value as OperatorVariantPlatform || undefined);setStatus(null);setInstalled("");setEnabled("");setOperator("");setRemote(null);setNotice("");
      }}><option value="">{v.local}</option><option value="linux-x86_64">Linux x86_64</option><option value="linux-aarch64">Linux arm64</option></select></label>
      {platform?<p className="card-copy">{v.hint}</p>:null}
      <div className="button-row"><button type="button" className="ghost-button ghost-button--compact" data-project-operator-refresh onClick={() => void act({ action: "list" })}>{v.refresh}</button></div>
      {status?.installed_error ? <p className="warning-copy">{c.changed} <code>{status.installed_error}</code></p> : null}
      <label className="form-field"><span>{c.choose}</span><select value={installed} data-project-operator-installed onChange={e => setInstalled(e.target.value)}><option value="">--</option>
        {status?.installed.map(p => <option key={p.package_id} value={p.package_id}>{p.package_id} · {p.package_version}</option>)}</select></label>
      <StoreApproval {...approval(chosen, "pin")} question={c.confirm} data-project-operator-enable disabled={!chosen || status?.enabled.some(e => e.package.package_id === chosen.package_id)}
        onApprove={() => { if (chosen) void act({ action: "enable", package: chosen }); }}>{c.enable}</StoreApproval>
      <label className="form-field"><span>{c.enabled}</span><select data-project-operator-enabled value={enabled} onChange={e => { setEnabled(e.target.value); setOperator(""); setRemote(null); invalidateTask(); }}><option value="">--</option>
        {status?.enabled.map(e => <option key={e.package.package_id} value={e.package.package_id}>{e.package.package_id} · {e.package.package_version}</option>)}</select></label>
      {!status?.enabled.length ? <p className="card-copy">{status ? c.empty : c.unchecked}</p> : null}
      {selected ? <><p className="card-copy">{selected.state === "ready" ? c.ready : c.changed}</p>
        <details><summary>SHA-256</summary><code style={{ overflowWrap: "anywhere" }}>{selected.package.entrypoint_sha256}</code></details>
        <StoreApproval {...approval(selected.package, "pin")} question={c.confirm} data-project-operator-disable
          onApprove={() => void act({ action: "disable", package: selected.package })}>{c.disable}</StoreApproval>
        <label className="form-field"><span>{c.operator}</span><select data-project-operator-id value={operator} onChange={e => { setOperator(e.target.value); invalidateTask(); }}><option value="">--</option>
          {selected.package.operators.map(o => <option key={o.operator_id}>{o.operator_id}</option>)}</select></label>
        <div className="store-download-fields">
          <label className="form-field"><span>{c.input}</span>
            <textarea className="text-input" data-project-operator-input rows={4} maxLength={32768}
              autoCapitalize="off" autoCorrect="off" spellCheck={false} autoComplete="off"
              aria-invalid={!input.value} value={input.text}
              onChange={e => { setInput(operatorDraft(e.target.value)); invalidateTask(); }} />
            {!input.value && <span role="alert">{c.invalidDraft}</span>}
          </label>
          <label className="form-field"><span>{c.config}</span>
            <textarea className="text-input" data-project-operator-config rows={4} maxLength={32768}
              autoCapitalize="off" autoCorrect="off" spellCheck={false} autoComplete="off"
              aria-invalid={!config.value} value={config.text}
              onChange={e => { setConfig(operatorDraft(e.target.value)); invalidateTask(); }} />
            {!config.value && <span role="alert">{c.invalidDraft}</span>}
          </label>
        </div>
        <div className="button-row"><button type="button" className="ghost-button ghost-button--compact" data-project-operator-prepare disabled={!canPrepare} onClick={() => {
          const request = taskRequest();
          if (request) void act(request);
        }}>{c.prepare}</button><button type="button" className="ghost-button ghost-button--compact" disabled={!status?.task} onClick={() => downloadTextFile("project-operator.task.json", JSON.stringify(status?.task, null, 2))}>{c.export}</button></div>
        <p className="card-copy">{c.route}</p><label className="form-field"><span>{c.endpoint}</span><input className="text-input" data-project-operator-endpoint value={endpoint} maxLength={255} placeholder="127.0.0.1:5001" onChange={e => {setEndpoint(e.target.value);setRemote(null);}} /></label>
        <div className="button-row">
          <button type="button" className="ghost-button ghost-button--compact" data-project-operator-inspect-target disabled={!endpoint} onClick={()=>void act("inspect-package")}>{d.inspect}</button>
          <StoreApproval {...approval(selected.package, "target")} question={d.confirm} data-project-operator-deploy disabled={!endpoint||selected.state!=="ready"}
            onApprove={() => void act("deploy-package")}>{d.deploy}</StoreApproval>
          <StoreApproval {...approval(selected.package, "target")} question={d.abortConfirm} data-project-operator-abort disabled={!endpoint}
            onApprove={() => void act("abort-package")}>{d.abort}</StoreApproval>
        </div>
        {remote?<p className="card-copy" data-project-operator-target-state={remote.state}>{d[remote.state]} · {remote.platform} {remote.state==="uploading"?`${remote.received_bytes} / ${remote.total_bytes} B`:""}</p>:null}
        {remote?.activation_error ? <code data-project-operator-activation-error>{remote.activation_error}</code> : null}
        <StoreApproval {...approval(selected.package, "run")} question={c.runConfirm} data-project-operator-run disabled={!canPrepare || !endpoint || !!handle}
            onApprove={() => void act("run")}>{c.run}</StoreApproval>
      </> : null}
      {status ? <details><summary>{platform?v.root:c.root}</summary><code style={{ overflowWrap: "anywhere" }}>{status.packages_root}</code></details> : null}
      <details open={!!handle || !!pending?.length}><summary>{c.pending}</summary><p className="card-copy">{c.recovery}</p>
        <button type="button" className="ghost-button ghost-button--compact" onClick={() => void act("pending")}>{c.pending}</button>
        {pending?.length === 0 && !handle ? <p className="card-copy">{c.nonePending}</p> : null}
        {pending?.map(h => h.execution_id === handle?.execution_id && h.endpoint === handle.endpoint ? null :
          <button type="button" className="ghost-button ghost-button--compact" key={h.endpoint+":"+h.execution_id} onClick={() => { setHandle(h); setReceipt(null); setNotice(""); }}>{h.endpoint} · {h.execution_id}</button>)}
        {handle ? <div className="store-operator-recovery">
          <code>{handle.endpoint} · {handle.execution_id}</code>
          <button type="button" className="ghost-button ghost-button--compact" data-project-operator-inspect onClick={() => void act("inspect")}>{c.check}</button>
          {receipt && <OperatorReceipt receipt={receipt} language={language} />}
          <button type="button" className="ghost-button ghost-button--compact" data-project-operator-ack
            disabled={!receipt || !["completed", "failed"].includes(receipt.execution.status)} onClick={() => void act("ack")}>{c.ack}</button>
        </div> : null}
      </details>
    </fieldset><p className="card-copy" role="status">{notice}</p>
  </section>;
}
