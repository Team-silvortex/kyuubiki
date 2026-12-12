"use client";

import { useState } from "react";
import type { SetEdit, SetKind } from "@/lib/workbench/selection-sets";
import type { SelectionController } from "../workbench-selection-sets";
import { useModelInspection, type ViewTarget } from "./workbench-model-inspection";
import { sectionLibraryCopy } from "./section-library-copy";
import { selectionSetCopy } from "./selection-set-copy";
import { getModelBatchCopy } from "./workbench-model-batch-copy";
import tree from "./workbench-hierarchy.module.css";
import styles from "./workbench-model-tools.module.css";

type Props = { labels: Record<SetKind, string>; reveal: (target: ViewTarget) => void };

export function HierarchySets(props: Props) {
  const { sets, language, projectId, modelId } = useModelInspection();
  const [open, setOpen] = useState(false);
  if (!sets) return null;
  const c = selectionSetCopy(language);
  const missing = sets.entries.filter(item => item.missing).length;
  return <div className={tree.group}>
    <button type="button" className={tree.heading} data-selection-toggle="" aria-expanded={open}
      onClick={() => setOpen(!open)}>
      <span aria-hidden="true">{open ? "▾" : "▸"}</span>
      <strong>{c.title}</strong>
      {missing > 0 && <b className={styles.issue}>{c.missing} {missing}</b>}
      <span>{sets.entries.length}</span>
    </button>
    {open && <SetEditor key={JSON.stringify([projectId, modelId])} sets={sets} {...props} />}
  </div>;
}

function SetEditor({ sets, labels, reveal }: Props & { sets: SelectionController }) {
  const { language, target, notify } = useModelInspection();
  const c = selectionSetCopy(language);
  const [choice, setChoice] = useState("");
  const [name, setName] = useState("");
  const [issue, setIssue] = useState("");
  const [pending, setPending] = useState<{ op: "replace" | "delete"; token: string; target: ViewTarget | null } | null>(null);
  const entry = sets.entries.find(item => item.name === choice);
  if (choice && !entry) select("");
  if (pending && (pending.token !== sets.token || pending.target?.kind !== target?.kind ||
      pending.target?.indices.length !== target?.indices.length ||
      (target && !pending.target?.indices.every((index, i) => index === target.indices[i])))) setPending(null);

  const clean = name.trim().normalize("NFC");
  const duplicate = sets.entries.some(item => item !== entry && item.name.toLowerCase() === clean.toLowerCase());
  const count = target ? labels[target.kind] + " · " + target.indices.length : "";
  const invalid = sectionLibraryCopy(language).invalid;
  function select(value: string) {
    setChoice(value);
    setName(value);
    setPending(null);
    setIssue("");
  }
  function edit(change: SetEdit, label: string) {
    try {
      const changed = sets.edit(change);
      select(change.op === "delete" ? "" : change.op === "replace" ? change.name : clean);
      notify(changed ? label + " · " + (change.op === "rename" ? clean : change.name) : getModelBatchCopy(language).unchanged);
    } catch (error) {
      setIssue(error instanceof Error && error.message.endsWith("_name") ? invalid : c.missing);
      setPending(null);
    }
  }
  function recall() {
    if (!entry) return;
    try {
      reveal(sets.recall(entry.name));
      select(entry.name);
    } catch { setIssue(c.missing); }
  }
  return <div className={styles.editor} data-selection-editor="">
    {sets.entries.length > 0 && <label className={styles.field}>
      <select aria-label={c.title} data-selection-list="" value={choice} onChange={event => select(event.target.value)}>
        <option value="">{c.create}</option>
        {sets.entries.map(item => <option key={item.name} value={item.name}>
          {item.name} · {labels[item.kind]} {item.ids.length}{item.missing > 0 ? " · " + c.missing + " " + item.missing : ""}
        </option>)}
      </select>
    </label>}
    {entry && <div className={styles.commands}>
      <button type="button" className="ghost-button" data-selection-recall="" disabled={!!entry.missing} onClick={recall}>
        {entry.missing ? c.missing + " · " + entry.missing : c.recall + " · " + entry.ids.length}
      </button>
    </div>}
    <label className={styles.field}>
      <input type="text" aria-label={c.name} data-selection-name="" value={name} placeholder={c.name}
        aria-invalid={duplicate} autoComplete="off" maxLength={80} onChange={event => {
          setName(event.target.value); setIssue(""); setPending(null);
        }} />
    </label>
    {(duplicate || issue) && <p role="alert" className={styles.issue}>{duplicate ? invalid : issue}</p>}
    {entry ? <>
      {clean !== choice ? <div className={styles.commands}>
        <button type="button" className="ghost-button" data-selection-rename="" disabled={!clean || duplicate}
          onClick={() => edit({ op: "rename", name: choice, nextName: clean }, c.rename)}>{c.rename}</button>
      </div> : pending ? <div className={styles.commands}>
        <button type="button" className="ghost-button" data-selection-confirm="" onClick={() => {
          if (pending.op === "delete") edit({ op: "delete", name: choice }, c.remove);
          else if (target) edit({ op: "replace", name: choice, target }, c.replace);
        }}>{c.confirm} · {pending.op === "replace" ? c.replace + " · " + count : c.remove}</button>
        <button type="button" className="ghost-button" aria-label={c.title + " ×"} onClick={() => setPending(null)}>×</button>
      </div> : <div className={styles.commands}>
        <button type="button" className="ghost-button" data-selection-replace="" disabled={target?.kind !== entry.kind}
          onClick={() => setPending({ op: "replace", token: sets.token, target })}>{c.replace}</button>
        <button type="button" className="ghost-button" data-selection-delete=""
          onClick={() => setPending({ op: "delete", token: sets.token, target })}>{c.remove}</button>
      </div>}
    </> : <div className={styles.commands}>
      <button type="button" className="ghost-button" data-selection-save="" disabled={!target || !clean || duplicate}
        onClick={() => target && edit({ op: "create", name: clean, target }, c.save)}>
        {c.save}{count && " · " + count}
      </button>
    </div>}
  </div>;
}
