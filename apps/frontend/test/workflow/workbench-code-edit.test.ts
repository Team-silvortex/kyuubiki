import test from "node:test";
import assert from "node:assert/strict";
import {
  indentWorkbenchCode, breakWorkbenchCodeLine, editWorkbenchText, workbenchTextareaValue,
} from "../../src/components/workbench/workbench-code-edit.ts";
import { getWorkbenchScriptWorkspaceCopy } from "../../src/components/workbench/workbench-script-workspace-copy.ts";

test("PWDT indent follows four-column stops and handles a leading newline", () => {
  assert.deepEqual(indentWorkbenchCode({ value: "a", start: 1, end: 1 }), { value: "a   ", start: 4, end: 4 });
  assert.deepEqual(indentWorkbenchCode({ value: "\na", start: 0, end: 0 }), { value: "    \na", start: 4, end: 4 });
});

test("an existing tab already reaches a column stop without changing the textarea offset", () => {
  assert.deepEqual(indentWorkbenchCode({ value: "\tA", start: 1, end: 1 }),
    { value: "\t    A", start: 5, end: 5 });
  assert.deepEqual(indentWorkbenchCode({ value: "\tA", start: 2, end: 2 }),
    { value: "\tA   ", start: 5, end: 5 });
});

test("PWDT block indent excludes a line selected only at its boundary and round-trips", () => {
  const before = { value: "alpha\nbeta\ngamma", start: 0, end: 11 };
  const after = indentWorkbenchCode(before);
  assert.deepEqual(after, { value: "    alpha\n    beta\ngamma", start: 4, end: 19 });
  assert.deepEqual(indentWorkbenchCode(after, true), before);
});

test("block edits preserve the moving end of a backward selection", () => {
  const before = { value: "abc\ndef", start: 1, end: 6, direction: "backward" as const };
  const after = indentWorkbenchCode(before);
  assert.deepEqual(after, { value: "    abc\n    def", start: 5, end: 14, direction: "backward" });
  assert.deepEqual(indentWorkbenchCode(after, true), before);
});

test("Tab uses textarea offsets without rewriting the document's line endings", () => {
  const before = { value: "AB\r\nCD\rEF\nGH", start: 4, end: 9 };
  const after = indentWorkbenchCode(before);
  assert.deepEqual(after, { value: "AB\r\n    CD\r    EF\nGH", start: 8, end: 17 });
  assert.deepEqual(indentWorkbenchCode(after, true), before);
  assert.deepEqual(indentWorkbenchCode({ ...before, end: 4 }),
    { value: "AB\r\nC   D\rEF\nGH", start: 7, end: 7 });
});

test("Enter uses textarea offsets even when a selection spans CRLF lines", () => {
  const value = "AB\r\nCD\r\nEF";
  assert.deepEqual(breakWorkbenchCodeLine({ value, start: 4, end: 4 }, false),
    { value: "AB\r\nC\r\nD\r\nEF", start: 5, end: 5 });
  assert.deepEqual(breakWorkbenchCodeLine({ value, start: 4, end: 7 }, false),
    { value: "AB\r\nC\r\nF", start: 5, end: 5 });
});

test("native edits and cancelled composition preserve the surrounding line endings", () => {
  const original = "A\r\nB\rC\nD";
  const displayed = workbenchTextareaValue(original);
  assert.equal(displayed, "A\nB\nC\nD");
  for (let caret = 0; caret <= displayed.length; caret++) {
    assert.equal(editWorkbenchText({ value: original }, displayed, caret).value, original);
  }
  assert.equal(editWorkbenchText({ value: original }, "A\nXB\nC\nD", 3).value, "A\r\nXB\rC\nD");
  assert.equal(editWorkbenchText({ value: original }, "AB\nC\nD", 1).value, "AB\rC\nD");
  assert.equal(editWorkbenchText({ value: original }, "A\nB\nX\nY\nC\nD", 7).value, "A\r\nB\rX\rY\rC\nD");
});

test("deleting text between a bare CR and LF must not merge two lines into one", () => {
  const deleted = editWorkbenchText({ value: "A\rB\nC" }, "A\n\nC", 2);
  assert.equal(workbenchTextareaValue(deleted.value), "A\n\nC");
  assert.equal(editWorkbenchText(deleted, "A\nD\nC", 3).value, "A\rD\nC");
  const outdented = indentWorkbenchCode({ value: "A\r    \nC", start: 3, end: 3 }, true);
  assert.deepEqual([workbenchTextareaValue(outdented.value), outdented.start, outdented.end], ["A\n\nC", 2, 2]);
  assert.equal(indentWorkbenchCode(outdented).value, "A\r    \nC");
});

test("mixed line endings stay distinct across two empty lines and an inserted line before them", () => {
  const first = editWorkbenchText({ value: "a\rb\nc\rd\ne\r\n" }, "a\n\nc\nd\ne\n", 2);
  const second = editWorkbenchText(first, "a\n\nc\n\ne\n", 5);
  const shifted = editWorkbenchText(second, "x\na\n\nc\n\ne\n", 2);
  const typed = editWorkbenchText(shifted, "x\na\n\nc\nD\ne\n", 8);
  assert.equal(editWorkbenchText(typed, "x\na\nB\nc\nD\ne\n", 5).value, "x\ra\rB\nc\rD\ne\r\n");
});

test("temporarily emptying and refilling mixed lines preserves every original separator", () => {
  const orders = [[1, 2, 3], [1, 3, 2], [2, 1, 3], [2, 3, 1], [3, 1, 2], [3, 2, 1]];
  // All four separators vary independently. Carets are UTF-16 offsets, not code point counts.
  for (let pattern = 0; pattern < 3 ** 4; pattern++) {
    const breaks = Array.from({ length: 4 }, (_, i) => ["\n", "\r", "\r\n"][Math.floor(pattern / 3 ** i) % 3]);
    for (const clear of orders) for (const fill of orders) {
      const lines = ["A", "乙", "𤭢", "á", "Z"];
      const raw = () => lines.map((line, i) => line + (breaks[i] ?? "")).join("");
      let text = { value: raw() };
      const replace = (i: number, content: string) => {
        lines[i] = content;
        const visible = lines.join("\n");
        text = editWorkbenchText(text, visible, lines.slice(0, i + 1).join("\n").length);
        assert.equal(workbenchTextareaValue(text.value), visible);
      };
      for (const index of clear) replace(index, "");
      for (const index of fill) replace(index, ["", "丙", "𤭣", "ë"][index]);
      assert.deepEqual(text, { value: raw() });
    }
  }
});

test("PWDT outdent handles partial spaces and tabs without deleting code", () => {
  assert.deepEqual(indentWorkbenchCode({ value: "  a\n\tb", start: 0, end: 6 }, true), { value: "a\nb", start: 0, end: 3 });
  assert.deepEqual(indentWorkbenchCode({ value: "a", start: 0, end: 0 }, true), { value: "a", start: 0, end: 0 });
});

test("outdenting across a newline keeps the end of the selection on its own line", () => {
  const value = "    alpha\n    beta";
  for (const end of [11, 12, 13, 14]) {
    assert.deepEqual(indentWorkbenchCode({ value, start: 5, end }, true),
      { value: "alpha\nbeta", start: 1, end: 6 });
  }
  assert.deepEqual(indentWorkbenchCode({ value, start: 5, end: 15 }, true),
    { value: "alpha\nbeta", start: 1, end: 7 });
  assert.deepEqual(indentWorkbenchCode({ value, start: 5, end: 10 }, true),
    { value: "alpha\n    beta", start: 1, end: 6 });
});

test("PWDT newline preserves indentation and adds a Python block indent only in Python", () => {
  const before = { value: "    if ready:", start: 13, end: 13 };
  assert.deepEqual(breakWorkbenchCodeLine(before, true), { value: "    if ready:\n        ", start: 22, end: 22 });
  assert.deepEqual(breakWorkbenchCodeLine(before, false), { value: "    if ready:\n    ", start: 18, end: 18 });
  assert.deepEqual(breakWorkbenchCodeLine({ value: "\nx", start: 0, end: 1 }, true), { value: "\nx", start: 1, end: 1 });
});

test("PWDT workspace navigation and keyboard help exist for all selectable languages", () => {
  const languages = "en zh ja es ar bn cs da de el fa fi fr he hi id it ko ms nl no pl pt-BR ro ru sv sw ta th tr uk ur vi zh-TW".split(" ");
  const en = getWorkbenchScriptWorkspaceCopy("en");
  for (const language of languages) {
    const copy = getWorkbenchScriptWorkspaceCopy(language);
    assert.deepEqual(Object.keys(copy), Object.keys(en));
    for (const [key, value] of Object.entries(copy)) {
      assert.ok(value.trim(), `${language}:${key}`);
      if (language !== "en") assert.notEqual(copy, en, `${language} must not fall back to English`);
    }
  }
  assert.equal(getWorkbenchScriptWorkspaceCopy("pt-br"), getWorkbenchScriptWorkspaceCopy("pt-BR"));
  assert.equal(getWorkbenchScriptWorkspaceCopy("constructor"), en);
});
