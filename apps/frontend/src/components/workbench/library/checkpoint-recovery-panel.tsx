"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CheckpointIntent } from "@/lib/workbench/checkpoint-journal";
import type { CheckpointReceipt } from "@/lib/api/project-types";
import type { LibraryLabels } from "./workbench-library-sidebar-types";
import { checkpointRecoveryCopy } from "./checkpoint-recovery-copy";

export type CheckpointRecoveryInvoker = (action: string, payload?: Record<string, unknown>) => Promise<Record<string, unknown>>;

function visibleFocusAfter(row: HTMLElement | null) {
  const control = document.activeElement;
  if (!row || !document.hasFocus() || !(control instanceof HTMLElement) || !control.matches(":focus-visible") ||
      !(row.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING)) return;
  const rect = control.getBoundingClientRect();
  const center = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
  if (control.contains(center)) return { control, top: rect.top };
}

export function CheckpointRecoveryPanel({ language, invoke, labels, refreshOfflineHealth }: {
  language: string;
  invoke: CheckpointRecoveryInvoker;
  labels: Pick<LibraryLabels, "refresh" | "tabs" | "versions"> & { offline: string; clusterHealth: string };
  refreshOfflineHealth?: () => Promise<void>;
}) {
  const copy = checkpointRecoveryCopy(language);
  const latest = useRef(invoke);
  latest.current = invoke;
  const [entries, setEntries] = useState<CheckpointIntent[]>([]);
  const [key, setKey] = useState("");
  const [checked, setChecked] = useState<{ key: string; value: CheckpointReceipt } | null>(null);
  const [listError, setListError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState<"unavailable" | "failed" | "changed" | "unverified" | null>(null);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const busy = pendingAction !== null;
  const offline = Boolean(refreshOfflineHealth);
  const checking = !offline && pendingAction === "model/checkPendingSave";
  const generation = useRef(0);
  const selector = useRef<HTMLSelectElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  const keyboardAction = useRef<{
    button: HTMLButtonElement; key: string; next?: ReturnType<typeof visibleFocusAfter>;
  } | null>(null);
  const active = entries.find((entry) => entry.key === key) ?? entries[0];
  const receipt = !offline && checked && checked.key === active?.key ? checked.value : null;
  const verified = receipt?.status === "committed" || receipt?.status === "deleted" ? receipt : null;
  useLayoutEffect(() => {
    if (busy || !keyboardAction.current) return;
    const previous = keyboardAction.current;
    keyboardAction.current = null;
    if (document.activeElement !== actions.current) {
      // A long receipt can displace a control the user just tabbed to. Never refocus it.
      const next = previous.next;
      if (next && next.control === document.activeElement && next.control.getBoundingClientRect().top > next.top + 1) {
        next.control.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
      return;
    }
    if (!actions.current) return;
    if (previous.key !== active?.key) selector.current?.focus();
    else if (previous.button.disabled) actions.current.querySelector<HTMLButtonElement>("button:enabled")?.focus();
    else previous.button.focus();
  });
  useEffect(() => {
    generation.current += 1;
    setPendingAction(null);
    setChecked(null);
    setError(null);
  }, [active?.key, active?.requestId, offline]);

  useEffect(() => {
    let live = true;
    let reads = 0;
    const refresh = async () => {
      const token = ++reads;
      try {
        const result = await latest.current("model/listPendingSaves");
        if (!Array.isArray(result.pending)) throw new Error("checkpoint:journal_unavailable");
        if (live && token === reads) { setEntries(result.pending as CheckpointIntent[]); setListError(false); }
      } catch {
        if (live && token === reads) { setEntries([]); setChecked(null); setListError(true); }
      }
    };
    void refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("kyuubiki-checkpoint-journal", refresh);
    return () => {
      live = false;
      generation.current += 1;
      window.removeEventListener("focus", refresh);
      window.removeEventListener("kyuubiki-checkpoint-journal", refresh);
    };
  }, [retry]);

  async function run(action: string, button: HTMLButtonElement) {
    if (!active || busy) return;
    if (button.matches(":focus-visible")) {
      keyboardAction.current = { button, key: active.key };
      actions.current?.focus();
    }
    const token = ++generation.current;
    setPendingAction(action);
    if (action === "model/checkPendingSave") setChecked(null);
    setError(null);
    try {
      // A stale offline snapshot must not strand the receipt or trigger a
      // broad library refresh. Only a second click may query the checkpoint.
      if (refreshOfflineHealth) {
        await refreshOfflineHealth();
        return;
      }
      const result = await latest.current(action, { key: active.key });
      if (token !== generation.current) return;
      if (action === "model/acknowledgeSave") {
        setEntries((values) => values.filter((entry) => entry.key !== active.key));
        setChecked(null);
        setRetry(value => value + 1);
      } else {
        setChecked({ key: active.key, value: result.checkpoint as CheckpointReceipt });
      }
    } catch (failure) {
      if (token === generation.current) {
        setChecked(null);
        // Even a timeout can hide another window's successful replacement.
        // Refresh the local list only; keep the failure if the owner is unchanged.
        setRetry(value => value + 1);
        const code = failure instanceof Error ? failure.message : "";
        if (code === "checkpoint:receipt_changed" || code === "checkpoint:receipt_mismatch") setError("changed");
        else if (code === "checkpoint:receipt_unverified") setError("unverified");
        else if (code === "checkpoint:catalog_unavailable") setError("unavailable");
        else if (code !== "checkpoint:pending_not_found") setError("failed");
      }
    } finally {
      if (token === generation.current) {
        if (keyboardAction.current) keyboardAction.current.next = visibleFocusAfter(actions.current);
        setPendingAction(null);
      }
    }
  }

  if (!entries.length && !listError) return null;
  const operation = (entry: CheckpointIntent) => entry.operation === "model" ? copy.newModel : copy.newVersion;
  const date = active && new Date(active.createdAt).toISOString();
  // A local reservation only identifies the parent. Never fill in missing IDs
  // from the user's current project or from a previous receipt.
  const project = verified?.project_id ?? (active?.operation === "model" ? active.parentId : null);
  const model = verified?.model_id ?? (active?.operation === "version" ? active.parentId : null);
  return <details className="sidebar-card" data-checkpoint-recovery-panel>
    <summary>{copy.title} ({listError ? "?" : entries.length}/64)</summary>
    {listError && <>
      <p role="alert">{copy.failed}</p>
      <button type="button" className="ghost-button" data-checkpoint-recovery-retry onClick={() => setRetry(value => value + 1)}>{labels.refresh}</button>
    </>}
    {active && <>
      <div className="checkpoint-picker" dir="ltr">
        <select ref={selector} aria-label={copy.title} disabled={busy} value={active.key} onChange={(event) => {
          generation.current += 1; setKey(event.target.value); setChecked(null); setError(null);
        }}>
          {entries.map((entry) => <option key={entry.key} value={entry.key} title={operation(entry)}>
            {entry.key.slice(0, 8)} · {new Date(entry.createdAt).toISOString().slice(11, 19)}
          </option>)}
        </select>
        <span aria-hidden="true">{active.key.slice(0, 8)}</span>
      </div>
      <div className="checkpoint-target">
        <strong>{operation(active)}</strong>
        <time dateTime={date} dir="ltr">{date.slice(0, 10)} <span>{date.slice(11, 19)}&nbsp;</span>UTC</time>
      </div>
      <dl data-checkpoint-recovery-record>
        {project && <><dt>{labels.tabs.projects}</dt><dd><bdi>{project}</bdi></dd></>}
        {model && <><dt>{labels.tabs.models}</dt><dd><bdi>{model}</bdi></dd></>}
        {verified && <><dt>{labels.versions}</dt><dd><bdi>{verified.version_id}</bdi></dd></>}
      </dl>
      <div ref={actions} tabIndex={-1} role="group" aria-label={copy.title}>
        <p role="status" data-checkpoint-recovery-status={checking ? "checking" : receipt?.status ?? "unchecked"}>
          {offline ? `${labels.clusterHealth} · ${labels.offline}` : checking ? copy.checking : receipt ? copy[receipt.status] : error ? null : copy.unchecked}
        </p>
        {error && <p role="alert">{copy[error]}</p>}
        <div className="button-row" aria-busy={busy}>
          <button type="button" className="ghost-button" disabled={busy} data-checkpoint-refresh-health={offline || undefined}
            onClick={event => void run("model/checkPendingSave", event.currentTarget)}>{offline ? labels.refresh : copy.check}</button>
          <button type="button" className="ghost-button" disabled={busy || verified?.status !== "committed"}
            onClick={event => void run("model/openRecoveredSave", event.currentTarget)}>{copy.open}</button>
          <button type="button" className="ghost-button" disabled={busy || !verified}
            onClick={event => void run("model/acknowledgeSave", event.currentTarget)}>{copy.acknowledge}</button>
        </div>
      </div>
      {!error && <p className="muted">{offline ? <>{labels.refresh} → {copy.check}</> : copy.hint}</p>}
    </>}
  </details>;
}
