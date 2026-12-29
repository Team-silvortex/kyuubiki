"use client";

import { useEffect, useId, useLayoutEffect, useRef } from "react";
import type { ProjectRecord } from "@/lib/api/project-types";
import type { ProjectScriptSession } from "@/lib/workbench/project-script-service";
import { LESE_DIRECTORY, LESE_FILE_BYTES } from "@/lib/projects/project-lese";
import { editWorkbenchText, workbenchTextareaValue, type WorkbenchText } from "../workbench-code-edit";
import { projectScriptCopy } from "./project-script-copy";
import { useProjectScripts } from "./use-project-scripts";
import styles from "./project-scripts.module.css";

type Props = {
  project: ProjectRecord;
  selectedModelId: string | null;
  session: ProjectScriptSession;
  modelOnly: boolean;
  language: string;
  close: () => void;
};

export default function ProjectScriptEditor({ project, selectedModelId, session, modelOnly, language, close }: Props) {
  const t = projectScriptCopy(language);
  const dialog = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const title = useId();
  const models = (project.models ?? []).filter(item => item.project_id === project.project_id);
  const state = useProjectScripts(session, models.map(m => m.model_id), selectedModelId, modelOnly);
  const { snapshot, draft, original, dirty, busy, message, pending, update } = state;
  const fileChoice = useRef<"pending" | "superseded" | null>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const lastFocus = useRef<HTMLElement | null>(null);
  const erasedBreaks = useRef<WorkbenchText[]>([]);
  const protectedLF = useRef<WorkbenchText["protectedLF"]>(undefined);
  const disabled = busy || !!pending;
  const scripts = state.files;
  const selected = models.find(item => item.model_id === state.target);
  const cancel = () => pending ? state.cancel() : state.switchTo(close);

  useEffect(() => {
    const view = dialog.current!;
    view.showModal();
    return () => view.close();
  }, []);

  useLayoutEffect(() => {
    // A change and its reversal are still two decisions since the picker opened.
    if (fileChoice.current === "pending") fileChoice.current = "superseded";
  }, [draft, snapshot, state.filtered, pending, busy]);

  useLayoutEffect(() => {
    erasedBreaks.current = [];
    protectedLF.current = undefined;
  }, [draft?.file.guid, state.readGeneration]);

  useLayoutEffect(() => {
    const view = dialog.current;
    if (!view?.open) return;
    if (pending) {
      cancelButton.current?.focus();
      return;
    }
    // Disabled/removed controls can drop focus to the page. Never take it back from a newer choice.
    if (busy || (document.activeElement !== document.body && document.activeElement !== view)) return;
    const previous = lastFocus.current;
    if (!previous) return;
    if (view.contains(previous) && !previous.matches(":disabled")) previous.focus();
    else if (previous.dataset.projectLese === "delete" && draft) view.querySelector<HTMLElement>('[data-project-lese="delete"]')?.focus();
    else view.querySelector<HTMLElement>(draft ? '[data-project-lese="source"]' : '[data-project-lese="reload"]')?.focus();
  }, [busy, pending, snapshot, draft?.file.guid]);

  function editSource(input: HTMLTextAreaElement, inputType: string) {
    if (!draft) return;
    const previous = { value: draft.file.source, protectedLF: protectedLF.current };
    const text = input.value;
    // Undo restores LF-only textarea values. Keep just the last few edits that
    // removed separators, scoped to the same live textarea as the browser's undo stack.
    const undo = inputType === "historyUndo" || inputType === "historyRedo";
    let restored: WorkbenchText | undefined;
    if (original && workbenchTextareaValue(original.source) === text) restored = { value: original.source };
    else if (undo) restored = erasedBreaks.current.find(entry => workbenchTextareaValue(entry.value) === text);
    if (previous.value.length <= LESE_FILE_BYTES && previous.value.includes("\r") &&
        workbenchTextareaValue(previous.value).split("\n").length > text.split("\n").length) {
      erasedBreaks.current.unshift(previous);
      if (erasedBreaks.current.length > 8) erasedBreaks.current.pop();
    }
    const next = restored ?? editWorkbenchText(previous, text, input.selectionEnd);
    protectedLF.current = next.protectedLF;
    update({ ...draft, file: { ...draft.file, source: next.value } });
  }

  function toggle(id: string | null) {
    if (!draft) return;
    const targets = draft.targets.includes(id) ? draft.targets.filter(value => value !== id) : [...draft.targets, id];
    update({ ...draft, targets });
  }

  return (
    <dialog lang={language} dir={/^(ar|fa|he|ur)$/i.test(language) ? "rtl" : "ltr"}
      ref={dialog} className={styles.dialog} aria-labelledby={title} data-project-lese="editor"
      data-project-id={project.project_id} data-revision={snapshot?.revision} aria-busy={busy}
      onFocusCapture={event => {
        if (!pending && event.target !== event.currentTarget) lastFocus.current = event.target;
      }}
      onCancel={event => {
        if (event.target === picker.current) fileChoice.current = null;
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        cancel();
      }}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
          event.preventDefault();
          if (!event.repeat && state.canSave) state.save();
        }
      }}>
      <header>
        <h2 id={title}>{t.title}</h2>
        <bdi title={project.name}>{project.name}</bdi>
        {snapshot && <code dir="ltr">r{snapshot.revision}</code>}
        <button type="button" data-project-lese="reload" disabled={disabled} onClick={state.reload}>{t.refresh}</button>
        <button type="button" aria-label={t.close} title={t.close} data-project-lese="close"
          disabled={busy} onClick={cancel}>×</button>
      </header>
      <div className={styles.layout}>
        <aside aria-label={LESE_DIRECTORY}>
          <strong dir="ltr">{LESE_DIRECTORY}</strong>
          <div className={styles.actions}>
            <button type="button" data-project-lese="new" disabled={!snapshot || state.blocked || disabled} onClick={() => state.create()}>{t.create}</button>
            <button type="button" data-project-lese="import" disabled={!snapshot || state.blocked || disabled}
              onClick={() => {
                fileChoice.current = "pending";
                picker.current?.click();
              }}>{t.importFile}</button>
            <input type="file" ref={picker} hidden accept=".lese" data-project-lese="file"
              onChange={event => {
                const file = event.target.files?.[0];
                event.target.value = "";
                const superseded = fileChoice.current === "superseded";
                fileChoice.current = null;
                if (file && !superseded) state.create(file);
              }} />
          </div>
          {selected && <label className={styles.filter}>
            <input type="checkbox" data-project-lese="filter" disabled={!snapshot || disabled}
              checked={state.filtered} onChange={state.changeFilter} />
            <span>{t.onlyModel}<small><bdi>{selected.name}</bdi> · <bdi dir="ltr">{selected.model_id.slice(-8)}</bdi></small></span>
          </label>}
          <div className={styles.files}>
            {scripts.map(file => {
              const active = draft?.file.guid === file.guid;
              const links = snapshot!.lese.bindings.filter(link => link.script_guid === file.guid);
              const here = links.some(link => link.model_id === selectedModelId && selectedModelId !== null);
              return <button key={file.guid} type="button" aria-pressed={active} data-script-guid={file.guid}
                disabled={disabled} onClick={() => { if (!active) state.select(file); }}>
                <span dir="ltr">{file.name}{active && dirty ? " *" : ""}</span>
                <small title={here ? t.selected : t.bind}>{links.length}</small>
              </button>;
            })}
            {draft && !original && <span dir="ltr">{draft.file.name} *</span>}
          </div>
        </aside>
        {draft ? <>
          <section className={styles.code} key={draft.file.guid}>
            <label>{t.name}
              <input type="text" autoComplete="off" spellCheck={false} dir="ltr" value={draft.file.name}
                data-project-lese="name" title={t.nameHint} disabled={disabled}
                onChange={event => update({ ...draft, file: { ...draft.file, name: event.target.value } })} />
            </label>
            <textarea key={state.readGeneration} value={workbenchTextareaValue(draft.file.source)}
              spellCheck={false} autoComplete="off" autoCorrect="off"
              autoCapitalize="off" data-project-lese="source" dir="ltr" aria-label={t.source}
              readOnly={disabled} placeholder="fn main() = 0"
              onChange={event => editSource(event.currentTarget, (event.nativeEvent as InputEvent).inputType)} />
            <small>{t.manual}</small>
          </section>
          <fieldset className={styles.links} disabled={disabled}>
            <legend>{t.bind} · {draft.targets.length || t.detached}</legend>
            <label>
              <input type="checkbox" data-project-lese="project" checked={draft.targets.includes(null)} onChange={() => toggle(null)} />
              {t.project}
            </label>
            {models.map(model => (
              <label key={model.model_id}>
                <input type="checkbox" data-lese-model={model.model_id} checked={draft.targets.includes(model.model_id)}
                  onChange={() => toggle(model.model_id)} />
                <span><bdi>{model.name}</bdi>
                  <small title={model.model_id}><bdi dir="ltr">{model.model_id.slice(-8)}</bdi>
                    {model.model_id === selectedModelId ? " · " + t.selected : ""}</small>
                </span>
              </label>
            ))}
          </fieldset>
        </> : <section className={styles.empty}>
          {busy ? t.busy : !snapshot ? t.read : scripts.length ? t.selectFile : state.filtered && snapshot.lese.scripts.length ? t.noMatch : t.empty}
        </section>}
      </div>
      <footer>
        {pending ? <>
          <span role="alert">{t[pending.kind]}</span>
          <button type="button" ref={cancelButton} data-project-lese="cancel" onClick={state.cancel}>{t.cancel}</button>
          <button type="button" data-project-lese="confirm" className={styles.danger}
            onClick={state.confirm}>{pending.kind === "confirmDelete" ? t.remove : t.discard}</button>
        </> : <>
          <span role="status" data-project-lese="status" data-notice={message} data-dirty={dirty}
            className={message && message !== "saved" ? styles.error : ""}>
            {busy ? t.busy : message ? t[message] : dirty ? t.unsaved : ""}
          </span>
          {draft && <>
            <button type="button" data-project-lese="delete" className={styles.danger}
              disabled={busy || state.blocked}
              onClick={state.remove}>{original ? t.remove : t.discard}</button>
            <button type="button" data-project-lese="save" className={styles.save}
              disabled={!state.canSave} onClick={state.save}>{t.save}</button>
          </>}
        </>}
      </footer>
    </dialog>
  );
}
