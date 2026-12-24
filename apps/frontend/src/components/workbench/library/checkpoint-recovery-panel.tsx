"use client";

import { useEffect, useRef, useState } from "react";
import type { CheckpointIntent } from "@/lib/workbench/checkpoint-journal";
import type { CheckpointReceipt } from "@/lib/api/project-types";
import { checkpointRecoveryCopy } from "./checkpoint-recovery-copy";

export type CheckpointRecoveryInvoker = (action: string, payload?: Record<string, unknown>) => Promise<Record<string, unknown>>;

export function CheckpointRecoveryPanel({ language, invoke, labels, refreshOfflineHealth }: {
  language: string;
  invoke: CheckpointRecoveryInvoker;
  labels: { refresh: string; offline: string; clusterHealth: string };
  refreshOfflineHealth?: () => Promise<void>;
}) {
  const copy = checkpointRecoveryCopy(language);
  const latest = useRef(invoke);
  latest.current = invoke;
  const [entries, setEntries] = useState<CheckpointIntent[]>([]);
  const [key, setKey] = useState("");
  const [checked, setChecked] = useState<{ key: string; value: CheckpointReceipt } | null>(null);
  const [listError, setListError] = useState("");
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const offline = Boolean(refreshOfflineHealth);
  const generation = useRef(0);
  const active = entries.find((entry) => entry.key === key) ?? entries[0];
  const receipt = checked && checked.key === active?.key ? checked.value : null;
  useEffect(() => {
    generation.current += 1;
    setBusy(false);
    setChecked(null);
    setError("");
  }, [active?.key, active?.requestId, offline]);

  useEffect(() => {
    let live = true;
    let reads = 0;
    const refresh = async () => {
      const token = ++reads;
      try {
        const result = await latest.current("model/listPendingSaves");
        if (!Array.isArray(result.pending)) throw new Error("checkpoint:journal_unavailable");
        if (live && token === reads) { setEntries(result.pending as CheckpointIntent[]); setListError(""); }
      } catch (failure) {
        if (live && token === reads) { setEntries([]); setChecked(null); setListError(String(failure)); }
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

  async function run(action: string) {
    if (!active || busy) return;
    const token = ++generation.current;
    setBusy(true);
    setError("");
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
        if (!(failure instanceof Error && failure.message === "checkpoint:pending_not_found")) {
          setError(failure instanceof Error && failure.message === "checkpoint:catalog_unavailable"
            ? copy.unavailable : String(failure));
        }
      }
    } finally { if (token === generation.current) setBusy(false); }
  }

  if (!entries.length && !listError) return null;
  return <details className="sidebar-card" data-checkpoint-recovery-panel>
    <summary>{copy.title} ({listError ? "?" : entries.length}/64)</summary>
    {listError && <>
      <p role="alert" style={{ overflowWrap: "anywhere" }}>{listError}</p>
      <button type="button" data-checkpoint-recovery-retry onClick={() => setRetry(value => value + 1)}>{labels.refresh}</button>
    </>}
    <p className="muted">{copy.hint}</p>
    {active && <>
      <select aria-label={copy.title} disabled={busy} value={active.key} onChange={(event) => {
        generation.current += 1; setKey(event.target.value); setChecked(null); setError("");
      }} style={{ width: "100%", minWidth: 0 }}>
        {entries.map((entry, index) => <option key={entry.key} value={entry.key}>
          {index + 1}. {entry.key.slice(0, 8)} · {new Date(entry.createdAt).toISOString().slice(0, 19).replace("T", " ")} UTC · {entry.parentId.slice(0, 16)}
        </option>)}
      </select>
      <p role="status" data-checkpoint-recovery-status={receipt?.status ?? "unchecked"}>
        {offline ? `${labels.clusterHealth} · ${labels.offline}` : receipt ? copy[receipt.status] : copy.check}
      </p>
      <div className="button-row" style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
        <button type="button" disabled={busy} data-checkpoint-refresh-health={offline || undefined}
          onClick={() => void run("model/checkPendingSave")}>{offline ? labels.refresh : copy.check}</button>
        <button type="button" disabled={offline || busy || receipt?.status !== "committed"} onClick={() => void run("model/openRecoveredSave")}>{copy.open}</button>
        <button type="button" disabled={offline || busy || !receipt || receipt.status === "unknown"} onClick={() => void run("model/acknowledgeSave")}>{copy.acknowledge}</button>
      </div>
    </>}
    {!listError && error && <p role="alert" style={{ overflowWrap: "anywhere" }}>{error}</p>}
  </details>;
}
