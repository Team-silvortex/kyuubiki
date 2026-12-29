import assert from "node:assert/strict";
import test from "node:test";
import { loadPanel, offlineDocumentPage } from "./workbench-checkpoint-documents.shared.mjs";

// Plain text only. Exercise the editor and project receipt checks without a VM or server.
async function openFiles(t, language = "en") {
  const { page, unexpected } = await offlineDocumentPage(t);
  t.after(() => assert.deepEqual(unexpected, []));
  await loadPanel(page, { panel: "project-files" });
  await page.evaluate(language => {
    const { emptyProjectLese, newLeseGuid } = parts["project-lese"];
    const { createProjectScriptService } = parts["project-script-service"];
    const files = ["First", "Second"].map(name => ({ guid: newLeseGuid(), name: name + ".lese", source: "Notes " + name }));
    window.original = structuredClone(files);
    const project = { project_id: "paper", name: "Notes", models: [
      { model_id: "folder", project_id: "paper", name: "Folder" },
    ] };
    window.saved = {
      project_id: "paper", revision: 3,
      lese: { ...emptyProjectLese(), scripts: files, bindings: [
        { script_guid: files[0].guid, model_id: null },
        { script_guid: files[1].guid, model_id: null },
        { script_guid: files[1].guid, model_id: "folder" },
      ] },
    };
    window.writes = [];
    const service = createProjectScriptService(async (url, init) => {
      if (url !== "/api/v1/projects/paper/lese") throw Error("unexpected document");
      if (init.method === "GET") return { script_set: structuredClone(window.saved) };
      if (init.method !== "PATCH") throw Error("unexpected operation");
      const { base_revision, lese } = JSON.parse(init.body);
      window.writes.push({ base_revision, lese });
      if (base_revision !== window.saved.revision) throw Object.assign(Error("revision changed"), { statusCode: 409 });
      window.saved = { ...window.saved, revision: base_revision + 1, lese };
      if (window.lost) throw Error("reply unavailable");
      return { script_set: structuredClone(window.saved) };
    }, () => () => true);
    const session = service.open("paper", ["folder"]);
    const root = ReactDOM.createRoot(document.querySelector("main"));
    root.render(React.createElement(parts["project-script-editor"].default, {
      project, session, selectedModelId: "folder", modelOnly: false, language, close: () => root.unmount(),
    }));
  }, language);
  const field = key => page.locator('[data-project-lese="' + key + '"]');
  const revision = n => page.locator('dialog[data-revision="' + n + '"][aria-busy="false"]').waitFor();
  const writes = () => page.evaluate(() => window.writes.length);
  await revision(3);
  await page.locator("[data-script-guid]").nth(1).click();
  assert.equal(await field("source").inputValue(), "Notes Second");
  return { page, field, revision, writes };
}

async function chooseNote(page, field) {
  const picker = page.waitForEvent("filechooser");
  await field("import").press("Enter");
  return picker;
}

const note = { name: "Next.lese", mimeType: "text/plain", buffer: Buffer.from("Additional notes") };

for (const change of ["selection", "selection round trip", "filter round trip", "edit", "reload"]) {
  test("project text: pending file choice respects a newer " + change, async t => {
    const { page, field, writes, revision } = await openFiles(t);
    const picker = await chooseNote(page, field);
    if (change === "edit") {
      await field("source").fill("Writing in progress");
    } else if (change === "filter round trip") {
      await field("filter").check();
      await field("filter").uncheck();
    } else if (change === "reload") {
      await page.evaluate(() => { window.saved.revision++; });
      await field("reload").click();
      await revision(4);
    } else {
      await page.locator("[data-script-guid]").first().click();
      if (change === "selection round trip") await page.locator("[data-script-guid]").last().click();
    }
    const expected = await field("source").inputValue();
    await picker.setFiles(note);
    await page.waitForFunction(() => document.querySelector("dialog").getAttribute("aria-busy") === "false");
    assert.equal(await field("confirm").count(), 0, "no unrelated discard prompt");
    assert.equal(await field("source").inputValue(), expected);
    assert.equal(await writes(), 0);
    // A new choice is still usable, including explicit discard of a prior draft.
    const fresh = await chooseNote(page, field);
    await fresh.setFiles(note);
    if (change === "edit") await field("confirm").click();
    await page.waitForFunction(() => document.querySelector('[data-project-lese="source"]').value === "Additional notes");
    assert.equal(await field("name").inputValue(), "Next.lese");
    assert.equal(await writes(), 0);
  });
}

for (const changed of [false, true]) {
  test("project text: cancelling a file chooser leaves the " + (changed ? "draft" : "saved note") + " open", async t => {
    const { field, writes } = await openFiles(t);
    const text = changed ? "New words" : "Notes Second";
    if (changed) await field("source").fill(text);
    // A browser file input emits a bubbling cancel, distinct from Escape on its dialog.
    await field("file").dispatchEvent("cancel", { bubbles: true, cancelable: false });
    assert.equal(await field("editor").isVisible(), true);
    assert.equal(await field("confirm").count(), 0);
    assert.equal(await field("source").inputValue(), text);
    assert.equal(await field("status").getAttribute("data-dirty"), String(changed));
    assert.equal(await writes(), 0);
  });
}

test("project text: cancelling discard returns to the selected text, not the page background", async t => {
  const { page, field, writes } = await openFiles(t, "zh");
  await field("source").fill("Editing notes");
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Escape");
  await field("confirm").waitFor();
  assert.equal(await field("cancel").evaluate(el => el.matches(":focus-visible")), true);
  await page.keyboard.press("Enter");
  await field("confirm").waitFor({ state: "hidden" });
  assert.equal(await field("source").evaluate(el => el.matches(":focus-visible")), true);
  await page.keyboard.type("!");
  assert.equal(await field("source").inputValue(), "Editing note!");
  assert.equal(await writes(), 0);
});

test("project text: keyboard delete confirmation defaults to cancel and Escape returns to its origin", async t => {
  const { page, field, writes } = await openFiles(t);
  await field("delete").press("Enter");
  await field("confirm").waitFor();
  assert.equal(await field("cancel").evaluate(el => el.matches(":focus-visible")), true);
  await page.keyboard.press("Escape");
  await field("confirm").waitFor({ state: "hidden" });
  assert.equal(await field("delete").evaluate(el => el.matches(":focus-visible")), true);
  assert.equal(await field("name").inputValue(), "Second.lese");
  assert.equal(await writes(), 0);
});

test("project text: keyboard save returns to the same note without a duplicate write", async t => {
  const { page, field, revision, writes } = await openFiles(t);
  await field("source").fill("Notes revised");
  await field("save").press("Enter");
  await revision(4);
  assert.equal(await field("source").evaluate(el => el.matches(":focus-visible")), true);
  assert.equal(await field("source").inputValue(), "Notes revised");
  await page.keyboard.press("Control+s");
  assert.equal(await writes(), 1);
});

test("project text: reload after a conflict follows the selected GUID through a rename, not row zero", async t => {
  const { page, field, revision, writes } = await openFiles(t);
  await field("source").fill("My edit");
  await page.evaluate(() => {
    window.saved.revision++;
    Object.assign(window.saved.lese.scripts[1], { name: "Renamed.lese", source: "Newer record" });
  });
  await field("save").click();
  await page.locator('[data-notice="conflict"]').waitFor();
  await field("reload").click();
  await field("cancel").click();
  assert.equal(await field("source").inputValue(), "My edit");
  await field("reload").click();
  await field("confirm").click();
  await revision(4);
  assert.equal(await field("name").inputValue(), "Renamed.lese");
  assert.equal(await field("source").inputValue(), "Newer record");
  assert.equal(await writes(), 1);
});

test("project text: an acknowledged read after a lost save reply selects exactly the confirmed file", async t => {
  const { page, field, revision, writes } = await openFiles(t);
  await page.evaluate(() => { window.lost = true; });
  await field("source").fill("Corrected note");
  await field("save").click();
  await page.locator('[data-notice="unavailable"]').waitFor();
  await field("source").press("Control+s");
  await field("reload").click();
  await field("confirm").click();
  await revision(4);
  assert.equal(await field("source").inputValue(), "Corrected note");
  assert.equal(await field("save").isDisabled(), true);
  assert.equal(await writes(), 1);
});

test("project text: same-name replacement has no authority to become the selected file on reload", async t => {
  const { page, field, revision, writes } = await openFiles(t);
  await page.evaluate(() => {
    window.saved.revision++;
    const previous = window.saved.lese.scripts[1];
    window.saved.lese.bindings = window.saved.lese.bindings.filter(link => link.script_guid !== previous.guid);
    window.saved.lese.scripts[1] = { guid: parts["project-lese"].newLeseGuid(), name: previous.name, source: "Different file" };
  });
  await field("reload").click();
  await revision(4);
  assert.equal(await page.locator('[data-script-guid][aria-pressed="true"]').count(), 0);
  assert.equal(await field("source").count(), 0);
  await page.locator("[data-script-guid]").nth(1).click();
  assert.equal(await field("source").inputValue(), "Different file");
  assert.equal(await writes(), 0);
});

test("project text: deleting a file leaves its sibling untouched and requires explicit selection", async t => {
  const { page, field, revision, writes } = await openFiles(t);
  await field("delete").click();
  await field("cancel").click();
  assert.equal(await field("name").inputValue(), "Second.lese");
  await field("delete").click();
  await field("confirm").click();
  await revision(4);
  assert.equal(await page.locator("[data-script-guid]").count(), 1);
  assert.equal(await field("source").count(), 0);
  await page.getByText("Select a file from the list.", { exact: true }).waitFor();
  await field("reload").click();
  await revision(4);
  assert.equal(await field("source").count(), 0);
  await page.locator("[data-script-guid]").click();
  assert.equal(await field("source").inputValue(), "Notes First");
  assert.equal(await writes(), 1);
});

test("project text: filtering after deletion cannot select the next file", async t => {
  const { page, field, revision, writes } = await openFiles(t);
  await page.locator("[data-script-guid]").first().click();
  await field("delete").click();
  await field("confirm").click();
  await revision(4);
  await field("filter").check();
  assert.equal(await page.locator("[data-script-guid]").count(), 1);
  assert.equal(await field("source").count(), 0);
  assert.equal(await field("delete").count(), 0);
  assert.equal(await writes(), 1);
});

test("project text: filters keep the visible draft but never substitute another file", async t => {
  const { page, field, writes } = await openFiles(t);
  const rows = page.locator("[data-script-guid]");
  await field("source").fill("Second draft");
  await field("filter").check();
  assert.equal(await field("source").inputValue(), "Second draft");
  assert.equal(await field("confirm").count(), 0);
  await field("filter").uncheck();
  await rows.first().click();
  await field("confirm").click();
  await field("source").fill("First draft");
  await field("filter").click();
  await field("cancel").click();
  assert.equal(await field("source").inputValue(), "First draft");
  assert.equal(await field("filter").isChecked(), false);
  await field("filter").click();
  await field("confirm").click();
  assert.equal(await rows.count(), 1);
  assert.equal(await rows.first().getAttribute("aria-pressed"), "false");
  assert.equal(await field("source").count(), 0);
  await page.getByText("Select a file from the list.", { exact: true }).waitFor();
  await field("filter").uncheck();
  assert.equal(await field("source").count(), 0);
  await rows.last().click();
  assert.equal(await field("source").inputValue(), "Notes Second");
  assert.equal(await writes(), 0);
});

test("project text: toggling an existing attachment off and back does not create a dirty revision", async t => {
  const { page, field, writes } = await openFiles(t);
  await field("project").uncheck();
  assert.equal(await field("save").isEnabled(), true);
  await field("project").check();
  await field("source").press("Control+s");
  assert.equal(await writes(), 0);
  assert.equal(await field("status").getAttribute("data-dirty"), "false");
  assert.equal(await field("save").isDisabled(), true);
  await field("close").click();
  assert.equal(await page.locator("dialog").count(), 0);
});

test("project text: changing the binding without changing its count saves once via Command+S", async t => {
  const { page, field, revision, writes } = await openFiles(t);
  await page.locator("[data-script-guid]").first().click();
  await field("project").uncheck();
  await page.locator('[data-lese-model="folder"]').check();
  assert.equal(await field("save").isEnabled(), true);
  await field("source").press("Meta+s");
  await revision(4);
  assert.deepEqual(await page.evaluate(() => window.saved.lese.bindings
    .filter(link => link.script_guid === window.original[0].guid).map(link => link.model_id)), ["folder"]);
  assert.equal(await field("name").inputValue(), "First.lese");
  assert.equal(await field("save").isDisabled(), true);
  assert.equal(await writes(), 1);
});

test("project text: discarding a new draft does not silently switch to another saved file", async t => {
  const { page, field, writes } = await openFiles(t, "zh");
  await field("new").click();
  await field("source").fill("未保存的笔记");
  await field("delete").click();
  await field("cancel").click();
  assert.equal(await field("source").inputValue(), "未保存的笔记");
  await field("delete").click();
  await field("confirm").click();
  assert.equal(await field("source").count(), 0);
  await page.getByText("请从列表中选择文件。", { exact: true }).waitFor();
  assert.equal(await page.locator("[data-script-guid]").count(), 2);
  assert.equal(await writes(), 0);
});

for (const [kind, original] of [
  ["CRLF", "First\r\nSecond\r\nThird\r\n"],
  ["mixed", "First\r\nSecond\rThird\n"],
]) {
  test("project text: edits preserve " + kind + " line endings through save and reload", async t => {
    const { page, field, revision, writes } = await openFiles(t);
    const picker = await chooseNote(page, field);
    await picker.setFiles({ ...note, buffer: Buffer.from(original) });
    await page.waitForFunction(() => document.querySelector('[data-project-lese="name"]').value === "Next.lese");
    await field("save").click();
    await revision(4);
    const savedText = () => page.evaluate(() => window.saved.lese.scripts.find(f => f.name === "Next.lese").source);
    assert.equal(await savedText(), original);
    const editor = field("source");
    await editor.focus();
    await editor.evaluate(el => el.setSelectionRange(8, 8));
    await editor.press("x");
    await editor.press("Backspace");
    assert.equal(await field("status").getAttribute("data-dirty"), "false");
    await editor.press("Control+s");
    assert.equal(await writes(), 1, "reversing a single edit is not a file-format change");
    await editor.press("j");
    await editor.press("Control+s");
    await revision(5);
    assert.equal(await savedText(), original.replace("Second", "Sejcond"));
    assert.equal(await writes(), 2);
    await field("reload").click();
    await revision(5);
    assert.equal(await editor.inputValue(), "First\nSejcond\nThird\n");
  });
}

for (const mode of ["existing", "first import", "edited"]) {
  test("project text: native undo after erasing " + mode + " text restores the exact separators", async t => {
    const { page, field, revision, writes } = await openFiles(t);
    const text = "Alpha\r\nBeta\rGamma\n";
    const chooser = await chooseNote(page, field);
    await chooser.setFiles({ ...note, buffer: Buffer.from(text) });
    await page.waitForFunction(() => document.querySelector('[data-project-lese="name"]').value === "Next.lese");
    const imported = mode === "first import";
    if (!imported) {
      await field("save").click();
      await revision(4);
    }
    const source = field("source");
    await source.focus();
    if (mode === "edited") {
      await source.evaluate(el => el.setSelectionRange(2, 2));
      await source.press("x");
    }
    const expected = mode === "edited" ? text.replace("Alpha", "Alxpha") : text;
    await source.selectText();
    await source.press("Backspace");
    assert.equal(await source.inputValue(), "");
    await source.press("ControlOrMeta+z");
    assert.equal(await source.inputValue(), expected.replace(/\r\n?/g, "\n"));
    assert.equal(await field("status").getAttribute("data-dirty"), String(mode !== "existing"));
    await source.press("Control+s");
    await revision(mode === "edited" ? 5 : 4);
    assert.equal(await writes(), mode === "edited" ? 2 : 1);
    assert.equal(await page.evaluate(() => window.saved.lese.scripts.find(f => f.name === "Next.lese").source), expected);
  });
}

for (const kind of ["mixed", "existing blank", "64 KiB"]) {
  test("project text: replacing one letter preserves exact byte count for " + kind, async t => {
    const { page, field, revision, writes } = await openFiles(t);
    const blank = kind === "existing blank";
    const original = blank ? "a\r\r\nc" : "a\rb\nc" + (kind === "64 KiB" ? "z".repeat(65536 - 5) : "");
    await page.evaluate(text => { window.saved.lese.scripts[1].source = text; window.saved.revision++; }, original);
    await field("reload").click();
    await revision(4);
    const editor = field("source");
    await editor.focus();
    await editor.evaluate((el, blank) => el.setSelectionRange(2, blank ? 2 : 3), blank);
    if (!blank) await editor.press("Backspace");
    assert.equal((await editor.inputValue()).slice(0, 4), "a\n\nc");
    await editor.press("d");
    await editor.press("Control+s");
    await page.waitForFunction(() => window.writes.length || document.querySelector('[data-project-lese="status"]').textContent);
    assert.equal(await writes(), 1, "an equal-size replacement must not exceed the file limit");
    await revision(5);
    const saved = await page.evaluate(() => window.saved.lese.scripts[1].source);
    assert.equal(Buffer.byteLength(saved), Buffer.byteLength(original) + Number(blank));
    assert.equal(saved, blank ? "a\rd\r\nc" : original.replace("b", "d"));
  });
}

test("project text: undo after save restores a removed CRLF, redo and undo preserve it again", async t => {
  const { page, field, revision, writes } = await openFiles(t);
  await page.evaluate(() => { window.saved.lese.scripts[1].source = "one\r\ntwo"; window.saved.revision++; });
  await field("reload").click();
  await revision(4);
  const editor = field("source");
  await editor.focus();
  await editor.evaluate(el => el.setSelectionRange(3, 4));
  await editor.press("Space");
  await editor.press("Control+s");
  await revision(5);
  assert.equal(await page.evaluate(() => window.saved.lese.scripts[1].source), "one two");
  await editor.press("ControlOrMeta+z");
  assert.equal(await editor.inputValue(), "one\ntwo");
  await editor.press("ControlOrMeta+Shift+z");
  assert.equal(await editor.inputValue(), "one two");
  assert.equal(await field("status").getAttribute("data-dirty"), "false");
  await editor.press("ControlOrMeta+z");
  await editor.press("Control+s");
  await revision(6);
  assert.equal(await writes(), 2);
  assert.equal(await page.evaluate(() => window.saved.lese.scripts[1].source), "one\r\ntwo");
});

test("project text: reloading another revision with the same visible text isolates native undo", async t => {
  const { page, field, revision, writes } = await openFiles(t);
  const editor = field("source");
  await editor.focus();
  await editor.evaluate(el => el.setSelectionRange(0, 0));
  await editor.press("x");
  await editor.press("Control+s");
  await revision(4);
  await page.evaluate(() => window.saved.revision++);
  await field("reload").click();
  await revision(5);
  await editor.press("ControlOrMeta+z");
  assert.equal(await editor.inputValue(), "xNotes Second");
  assert.equal(await field("status").getAttribute("data-dirty"), "false");
  assert.equal(await writes(), 1);
});

test("project text: undo and redo never share line endings across identical-looking files", async t => {
  const { page, field, revision, writes } = await openFiles(t);
  const originals = ["First\nSecond\nThird\n", "First\r\nSecond\rThird\n"];
  await page.evaluate(texts => {
    window.saved.lese.scripts.forEach((file, i) => { file.source = texts[i]; });
    window.saved.revision++;
  }, originals);
  await field("reload").click();
  await revision(4);
  const source = field("source");
  for (const index of [1, 0]) {
    await page.locator("[data-script-guid]").nth(index).click();
    await source.focus();
    await source.evaluate(el => el.setSelectionRange(1, 1));
    await source.press("x");
    await source.selectText();
    await source.press("Backspace");
    await source.press("ControlOrMeta+z");
    await source.press("ControlOrMeta+Shift+z");
    assert.equal(await source.inputValue(), "");
    await source.press("ControlOrMeta+z");
    assert.equal(await source.inputValue(), "Fxirst\nSecond\nThird\n");
    await source.press("Control+s");
    await revision(index === 1 ? 5 : 6);
  }
  assert.equal(await writes(), 2);
  assert.deepEqual(await page.evaluate(() => window.saved.lese.scripts.map(file => file.source)),
    originals.map(raw => raw.replace("First", "Fxirst")));
});

test("project text: composing, repeating or already consumed shortcuts never save a partial note", async t => {
  const { field, writes, revision } = await openFiles(t);
  const source = field("source");
  await source.fill("未完成");
  for (const options of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }, { consumed: true }]) {
    await source.evaluate((el, options) => {
      const event = new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true, ...options });
      if (options.consumed) event.preventDefault();
      el.dispatchEvent(event);
    }, options);
    assert.equal(await writes(), 0, JSON.stringify(options));
  }
  await source.fill("完整的笔记");
  await source.press("Control+s");
  await revision(4);
  assert.equal(await source.inputValue(), "完整的笔记");
  assert.equal(await writes(), 1);
});
