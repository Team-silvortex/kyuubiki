export type WorkbenchText = {
  value: string;
  // A bare CR followed by an LF needs two distinct separators while the line is empty.
  protectedLF?: readonly number[];
};

export type WorkbenchCodeSelection = WorkbenchText & {
  start: number;
  end: number;
  direction?: "forward" | "backward" | "none";
};

// Textarea offsets count CRLF as one character. Keep them in that coordinate
// system, but retain the original separators outside the edited selection.
export function workbenchTextareaValue(value: string) {
  return value.includes("\r") ? value.replace(/\r\n?/g, "\n") : value;
}

export function editWorkbenchText(original: WorkbenchText, edited: string, caret: number): WorkbenchText {
  if (!original.value.includes("\r")) return { value: edited };
  const breaks = original.value.match(/\r\n?|\n/g)!;
  for (const index of original.protectedLF ?? []) breaks[index] = "\n";
  // Align the unchanged suffix from the end. Any additional breaks before
  // the caret belong to the insertion and inherit the current line's ending.
  const suffixCount = edited.slice(caret).split("\n").length - 1;
  let suffix = Math.max(0, breaks.length - suffixCount);
  const local = breaks[suffix] ?? breaks[breaks.length - 1];
  let prefix = 0;
  let previous = "";
  let line = 0;
  const protectedLF: number[] = [];
  const value = edited.replace(/\n/g, (_, offset) => {
    const ending = offset >= caret ? breaks[suffix++] ?? local : prefix < suffix ? breaks[prefix++] : local;
    // Only the temporary CRLF is reversible. Do not rewrite a file's pre-existing CRLF.
    const merged = previous === "\r" && ending === "\n" && edited[offset - 1] === "\n";
    if (merged) protectedLF.push(line);
    line++;
    previous = ending;
    return merged ? "\r\n" : ending;
  });
  return protectedLF.length ? { value, protectedLF } : { value };
}

export function indentWorkbenchCode(
  selection: WorkbenchCodeSelection, outdent = false, width = 4,
): WorkbenchCodeSelection {
  const { start, end } = selection;
  const value = workbenchTextareaValue(selection.value);
  const lineStart = value.slice(0, start).lastIndexOf("\n") + 1;
  if (!outdent && start === end) {
    const lastStop = Math.max(lineStart, value.slice(0, start).lastIndexOf("\t") + 1);
    const spaces = " ".repeat(width - (start - lastStop) % width);
    const edited = value.slice(0, start) + spaces + value.slice(end);
    const caret = start + spaces.length;
    return { ...editWorkbenchText(selection, edited, caret), start: caret, end: caret };
  }
  // A selection ending at the next line's start does not include that line.
  const last = end > start && value[end - 1] === "\n" ? end - 1 : end;
  const nextBreak = value.indexOf("\n", last);
  const lineEnd = nextBreak < 0 ? value.length : nextBreak;
  const lines = value.slice(lineStart, lineEnd).split("\n");
  let firstDelta = 0, totalDelta = 0;
  const replacement = lines.map((line, index) => {
    const removed = outdent ? (line.startsWith("\t") ? 1 : Math.min(line.match(/^ */u)![0].length, width)) : 0;
    const delta = outdent ? -removed : width;
    if (!index) firstDelta = delta;
    totalDelta += delta;
    return outdent ? line.slice(removed) : " ".repeat(width) + line;
  }).join("\n");
  const edited = value.slice(0, lineStart) + replacement + value.slice(lineEnd);
  const nextStart = Math.max(lineStart, start + firstDelta);
  return {
    ...editWorkbenchText(selection, edited, nextStart),
    ...(selection.direction ? { direction: selection.direction } : {}),
    start: nextStart,
    // A selection can stop inside the removed indentation of its last line.
    end: Math.max(lineStart + replacement.lastIndexOf("\n") + 1, end + totalDelta),
  };
}

export function breakWorkbenchCodeLine(selection: WorkbenchCodeSelection, python: boolean): WorkbenchCodeSelection {
  const { start, end } = selection;
  const value = workbenchTextareaValue(selection.value);
  const prefix = value.slice(value.slice(0, start).lastIndexOf("\n") + 1, start);
  const indent = prefix.match(/^\s*/u)?.[0] ?? "";
  const inserted = `\n${indent}${python && prefix.trimEnd().endsWith(":") ? "    " : ""}`;
  const edited = value.slice(0, start) + inserted + value.slice(end);
  const caret = start + inserted.length;
  return { ...editWorkbenchText(selection, edited, caret), start: caret, end: caret };
}
