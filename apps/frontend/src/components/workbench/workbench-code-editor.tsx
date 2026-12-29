"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  breakWorkbenchCodeLine, editWorkbenchText, indentWorkbenchCode, workbenchTextareaValue,
  type WorkbenchCodeSelection, type WorkbenchText,
} from "./workbench-code-edit";
import { getWorkbenchScriptWorkspaceCopy } from "./workbench-script-workspace-copy";

type Props = {
  value: string;
  onChange: (value: string) => void;
  language: string;
  syntax: "python" | "json";
  label: string;
  onRun: () => void;
  busy?: boolean;
};

function selectionOf(input: HTMLTextAreaElement, text: WorkbenchText): WorkbenchCodeSelection {
  return { ...text, start: input.selectionStart, end: input.selectionEnd, direction: input.selectionDirection };
}

export function WorkbenchCodeEditor({ value, onChange, language, syntax, label, onRun, busy = false }: Props) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const hintId = useId();
  const pendingSelection = useRef<WorkbenchCodeSelection | null>(null);
  const history = useRef<WorkbenchCodeSelection[]>([{ value, start: 0, end: 0 }]);
  const historyIndex = useRef(0);
  const composingValue = useRef<string | null>(null);
  const tabExit = useRef(false);
  const [viewport, setViewport] = useState({ scroll: 0, height: 280 });
  const copy = getWorkbenchScriptWorkspaceCopy(language);
  const textareaValue = workbenchTextareaValue(value);
  const lines = textareaValue.split("\n").length;
  const firstLine = Math.floor(viewport.scroll / 20);
  const gutterLines = Array.from({ length: Math.max(0, Math.min(lines - firstLine, Math.ceil(viewport.height / 20) + 1)) }, (_, i) => firstLine + i + 1);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    const observer = new ResizeObserver(() => setViewport({ scroll: input.scrollTop, height: input.clientHeight }));
    observer.observe(input);
    // React's synthetic beforeInput does not cover native deletion and cut.
    const capture = (event: InputEvent) => {
      if (event.inputType === "historyUndo" || event.inputType === "historyRedo") return;
      const entry = history.current[historyIndex.current];
      if (composingValue.current !== null || input.value !== workbenchTextareaValue(entry.value)) return;
      history.current[historyIndex.current] = selectionOf(input, entry);
    };
    input.addEventListener("beforeinput", capture);
    return () => {
      observer.disconnect();
      input.removeEventListener("beforeinput", capture);
    };
  }, []);
  useLayoutEffect(() => {
    const next = pendingSelection.current;
    if (next && next.value === value) {
      inputRef.current?.setSelectionRange(next.start, next.end, next.direction);
    }
    pendingSelection.current = null;
    if (composingValue.current === value) return;
    composingValue.current = null;
    if (history.current[historyIndex.current].value !== value) {
      // Catalog insertion and template replacement start a fresh local edit history.
      history.current = [{ value, start: 0, end: 0 }];
      historyIndex.current = 0;
    }
  }, [value]);

  const editedSelection = (input: HTMLTextAreaElement) => {
    const original = history.current[historyIndex.current];
    return selectionOf(input, editWorkbenchText(original, input.value, input.selectionEnd));
  };
  const record = (next: WorkbenchCodeSelection) => {
    if (next.value === history.current[historyIndex.current].value) return;
    history.current = history.current.slice(0, historyIndex.current + 1);
    history.current.push(next);
    let size = history.current.reduce((total, item) => total + item.value.length, 0);
    while (history.current.length > 2 && (history.current.length > 100 || size > 1_000_000)) {
      size -= history.current.shift()!.value.length;
    }
    historyIndex.current = history.current.length - 1;
  };
  const moveInHistory = (direction: -1 | 1, nativeValue?: string) => {
    // Browser menus may undo several keystrokes together. Match only entries
    // in this draft's history; never append an undo as a new edit.
    for (let index = historyIndex.current + direction; history.current[index]; index += direction) {
      const next = history.current[index];
      if (nativeValue !== undefined && workbenchTextareaValue(next.value) !== nativeValue) continue;
      historyIndex.current = index;
      pendingSelection.current = next;
      onChange(next.value);
      return;
    }
  };
  const keyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (composingValue.current !== null || event.nativeEvent.isComposing || event.keyCode === 229) return;
    // Shift is pressed separately before reverse Tab navigation.
    if (event.key === "Shift") return;
    const leave = event.key === "Tab" && tabExit.current;
    tabExit.current = event.key === "Escape";
    if (leave || tabExit.current) return;
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      if (!busy) onRun();
      return;
    }
    if (!event.altKey && (event.ctrlKey || event.metaKey) && (event.key.toLowerCase() === "z" || event.key.toLowerCase() === "y")) {
      event.preventDefault();
      moveInHistory(event.shiftKey || event.key.toLowerCase() === "y" ? 1 : -1);
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key !== "Tab" && event.key !== "Enter") return;
    event.preventDefault();
    const selection = selectionOf(event.currentTarget, history.current[historyIndex.current]);
    history.current[historyIndex.current] = selection;
    const next = event.key === "Tab" ? indentWorkbenchCode(selection, event.shiftKey)
      : breakWorkbenchCodeLine(selection, syntax === "python");
    if (next.value === value) {
      // Replacing a selected newline with itself still collapses the selection.
      event.currentTarget.setSelectionRange(next.start, next.end, next.direction);
      return;
    }
    record(next);
    pendingSelection.current = next;
    onChange(next.value);
  };

  return (
    <div className="pwdt-code-editor" data-workbench-code-editor={syntax}>
      <div className="pwdt-code-editor__surface" dir="ltr">
        <div className="pwdt-code-editor__gutter" aria-hidden="true">
          <pre style={{ transform: `translateY(${12 - viewport.scroll % 20}px)` }}>{gutterLines.join("\n")}</pre>
        </div>
        <textarea ref={inputRef} className="script-panel__editor" aria-label={label} aria-describedby={hintId}
          aria-keyshortcuts="Control+Enter Meta+Enter" autoCapitalize="off" autoCorrect="off" spellCheck={false}
          wrap="off" value={textareaValue} onKeyDown={keyDown}
          onCompositionStart={(event) => {
            history.current[historyIndex.current] = selectionOf(event.currentTarget, history.current[historyIndex.current]);
            composingValue.current = value;
          }}
          onCompositionEnd={(event) => {
            if (composingValue.current === null) return;
            composingValue.current = null;
            record(editedSelection(event.currentTarget));
          }}
          onBlur={() => { tabExit.current = false; }}
          onScroll={(event) => setViewport({ scroll: event.currentTarget.scrollTop, height: event.currentTarget.clientHeight })}
          onChange={(event) => {
            const input = event.currentTarget;
            const { inputType } = event.nativeEvent as InputEvent;
            if (inputType === "historyUndo") moveInHistory(-1, input.value);
            else if (inputType === "historyRedo") moveInHistory(1, input.value);
            else {
              const next = editedSelection(input);
              // Keep the controlled field live, but do not record IME candidates or discard redo on cancellation.
              if (composingValue.current !== null) composingValue.current = next.value;
              else record(next);
              onChange(next.value);
            }
          }}
        />
      </div>
      <div className="pwdt-code-editor__footer"><code>{syntax === "python" ? "Python" : "JSON"}</code><span>{lines}</span></div>
      <p className="card-copy pwdt-code-editor__hint" id={hintId}>{copy.editorHint}</p>
    </div>
  );
}
