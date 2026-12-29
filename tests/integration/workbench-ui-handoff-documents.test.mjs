// The history view and file transforms are real. All records are synthetic
// notes; the host holds each picker/save reply and has no backend operations.
import assert from "node:assert/strict";
import { test } from "node:test";
import { draftEditor, loadPanel, offlineDocumentPage } from "./workbench-checkpoint-documents.shared.mjs";

test("transfer files: closing the view cannot reopen the pending filename or block another file", async t => {
  const { page, unexpected } = await offlineDocumentPage(t);
  await loadPanel(page, { panel: "transfer" });
  await page.evaluate(() => {
    window.saves = [];
    const documents = {
      choose: async () => null,
      save: (name, text, signal) => new Promise(resolve => window.saves.push({ name, text, signal, resolve })),
    };
    const root = ReactDOM.createRoot(document.querySelector("main"));
    const Transfer = parts["workbench-study-transfer"].default;
    window.mount = kind => {
      window.fileHost = { documents, exchange: { available: true, kind, open: active => ({
        takeStudy: () => ({ solve_kind: kind, note: "test" }),
        close() {}, check() { if (!active()) throw Error("retired"); },
      }) } };
      root.render(React.createElement(Transfer, { key: kind, language: "en" }));
    };
    window.mount("note");
  });
  const save = page.locator("[data-study-export]");
  const close = page.locator("[data-study-close]");
  await save.click();
  await close.click();
  await save.waitFor();
  assert.equal(await save.isDisabled(), true);
  assert.equal(await save.getAttribute("aria-busy"), "true");
  assert.equal(await page.locator("[data-study-verify]").isEnabled(), true);
  await page.evaluate(() => window.mount("memo"));
  await page.locator("[data-study-export]:enabled").waitFor();
  await save.click();
  await close.click();
  await page.evaluate(() => { window.mount("note"); window.saves[0].resolve(true); });
  await page.locator("[data-study-export]:enabled").waitFor();
  assert.equal(await page.getByRole("alert").count(), 0);
  assert.equal(await close.count(), 0);
  await save.click();
  assert.deepEqual(await page.evaluate(() => window.saves.map(s => [s.name, s.signal.aborted])),
    [["note.job.json", true], ["memo.job.json", true], ["note.job.json", false]]);
  await page.evaluate(() => { window.saves[1].resolve(false); window.saves[2].resolve(true); });
  await page.locator('[data-study-transfer][aria-busy="false"]').waitFor();
  assert.equal(await save.count(), 0);
  assert.deepEqual(unexpected, []);
});

async function history(t, { scores = true } = {}) {
  const { page, unexpected } = await offlineDocumentPage(t);
  t.after(() => assert.deepEqual(unexpected, []));
  await loadPanel(page, { panel: "handoff" });
  await page.evaluate(scores => {
    window.reads = [];
    window.saves = [];
    window.fileHost = {
      backendService: {},
      documents: {
        choose: async signal => ({ size: 300, text: () => new Promise((resolve, reject) => {
          window.reads.push({ signal, resolve, reject });
        }) }),
        save: (name, contents, signal) => new Promise((resolve, reject) => {
          window.saves.push({ name, contents, signal, resolve, reject });
        }),
      },
    };
    const Panel = parts["workbench-headless-handoff-history"].WorkbenchHeadlessHandoffHistory;
    const { buildHeadlessWorkflowPanelCopy } = parts["workbench-headless-workflow-panel-helpers"];
    const candidates = ["manual", "file"].map(agent_id => ({
      agent_id, endpoint: "local", runtime_mode: "offline", score: 1,
      ...(scores && { score_breakdown: { health: 1, headless_bonus: 0, runtime_match_bonus: 0, total: 1 } }),
    }));
    const steps = [{ index: 1, action: "note", lane: "frontend_bridge",
      required_capabilities: [], chosen_agent_id: "original", candidates }];
    const snapshots = ["first", "second"].map(handoff_id => ({
      handoff_id, workflow_id: "notes", stage: "received", dispatch_override_count: 0,
      envelope: { workflow_id: "notes", dispatch_plan: { workflow_id: "notes", steps, warnings: [] } },
    }));
    const root = ReactDOM.createRoot(document.querySelector("main"));
    window.showRecord = (id, language = "en") => root.render(React.createElement(Panel, {
      items: snapshots, language, copy: buildHeadlessWorkflowPanelCopy(language), snapshotLabel: "Details",
      inspectLabel: "Inspect", onInspect: window.showRecord, selectedSnapshot: snapshots.find(s => s.handoff_id === id),
    }));
    window.showRecord("first");
  }, scores);
  const selected = page.locator("[data-handoff-selected]");
  const agent = page.locator("[data-handoff-agent]");
  const button = name => page.getByRole("button", { name, exact: true });
  const expand = () => button("Expand candidate agents").click();
  const promote = () => button("Promote to local preferred").first().click();
  const clear = () => button("Clear local override").click();
  const choose = async () => {
    const previous = await page.evaluate(() => window.reads.length);
    await page.locator("[data-handoff-import]").click();
    await page.waitForFunction(count => window.reads.length > count, previous);
  };
  const finishRead = (failure = false) => page.evaluate(async failure => {
    const file = window.reads.at(-1);
    if (failure) file.reject(new Error("late read failure"));
    else file.resolve(JSON.stringify({
      schema_version: "kyuubiki.headless-dispatch-override/v1", generated_at: "2026-12-29T00:00:00Z",
      handoff_id: "first", workflow_id: "notes", overrides: [{
        step_key: "1:note", index: 1, action: "note", original_agent_id: "original",
        selected_agent_id: "file", reason: "local_preferred_candidate",
      }],
    }));
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    return file.signal.aborted;
  }, failure);
  const finishSave = () => page.evaluate(async () => {
    const item = window.saves.at(-1);
    item.resolve(true);
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    return { aborted: item.signal.aborted, contents: JSON.parse(item.contents), count: window.saves.length };
  });
  await selected.waitFor();
  return { page, selected, agent, button, expand, promote, clear, choose, finishRead, finishSave };
}

const noteRows = [{ action: "note", payload: { title: "A" } }, { action: "note" }, { action: "note", payload: { title: "C" } }];

async function openBridge({ page, choose }, payload) {
  await choose();
  await page.evaluate(async payload => {
    window.pendingRead.resolve(JSON.stringify({
      id: "Imported", steps: [{ action: "frontend_macro_bridge", payload: { macro_id: "text", replay_mode: "bridge", ...payload } }],
    }));
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  }, payload);
}

test("bridge draft: import and restore cannot omit an unreadable middle row or invent its contents", async t => {
  const draft = await draftEditor(t);
  const { page, name, editor, unexpected } = draft;
  await name.fill("Local");
  await editor.fill('{"title":"Original"}');
  for (const [invalid, field] of [[null, "action"], [{ action: "  " }, "action"], [{ action: "note", payload: [] }, "payload"]]) {
    await openBridge(draft, { steps: [noteRows[0], invalid, noteRows[2]], step_count: 3 });
    const restore = page.getByRole("button", { name: "Restore to frontend" });
    assert.equal(await restore.count(), 0);
    assert.deepEqual(await page.evaluate(() => window.restored), []);
    assert.equal(await name.inputValue(), "Local");
    assert.equal(await editor.inputValue(), '{"title":"Original"}');
    assert.match(await page.locator("main").innerText(), new RegExp("1\\.2.*" + field));
  }
  assert.deepEqual(unexpected, []);
});

test("bridge draft: missing records and an inconsistent step count leave the original draft in place", async t => {
  const draft = await draftEditor(t, "zh");
  const { page, name, unexpected } = draft;
  await name.fill("原始记录");
  for (const [payload, field] of [[{ steps: noteRows, step_count: 4 }, "step_count"], [{ steps: [] }, "steps"], [{}, "steps"]]) {
    await openBridge(draft, payload);
    assert.equal(await name.inputValue(), "原始记录");
    assert.match(await page.locator("main").innerText(), new RegExp(field + ".*已保留原草稿"));
    assert.equal(await page.getByRole("button", { name: "恢复到前端" }).count(), 0);
  }
  assert.deepEqual(unexpected, []);
});

test("bridge draft: valid text records preview and restore in order, including a row without a payload", async t => {
  const draft = await draftEditor(t);
  const { page, name, unexpected } = draft;
  await openBridge(draft, { steps: noteRows });
  assert.equal(await name.inputValue(), "Imported");
  await page.getByRole("button", { name: "Expand frontend preview" }).click();
  assert.deepEqual(await page.getByText(/^\d+\. note$/).allTextContents(), ["1. note", "2. note", "3. note"]);
  await page.getByRole("button", { name: "Restore to frontend" }).click();
  assert.deepEqual(await page.evaluate(() => window.restored), [{ id: "text", steps: noteRows }]);
  assert.deepEqual(unexpected, []);
});

test("draft downloads: distinct Chinese names remain recognizable after each file is reopened", async t => {
  const { page, name, editor, unexpected } = await draftEditor(t, "zh", { browserFiles: true });
  const downloads = [];
  for (const title of ["工作纪要", "交接记录"]) {
    await name.fill(title);
    await editor.fill(JSON.stringify({ title }));
    const pending = page.waitForEvent("download");
    await page.locator('[data-headless-export="json"]').click();
    downloads.push(await pending);
  }
  assert.deepEqual(downloads.map(file => file.suggestedFilename()), [
    "工作纪要.headless-workflow.json", "交接记录.headless-workflow.json",
  ]);
  for (const file of downloads) {
    const title = file.suggestedFilename().split(".")[0];
    await name.fill("另一份草稿");
    await editor.fill("{}");
    const picker = page.waitForEvent("filechooser");
    await page.locator("[data-headless-import]").click();
    await (await picker).setFiles(await file.path());
    await page.locator("[data-headless-draft]").filter({ hasText: title }).waitFor();
    assert.equal(await name.inputValue(), title);
    assert.deepEqual(JSON.parse(await editor.inputValue()), { title });
  }
  assert.deepEqual(unexpected, []);
});

test("draft saves: removing the final row never offers an unreadable export and still permits import", async t => {
  const { page, name, choose, editor, unexpected } = await draftEditor(t, "zh");
  await page.getByRole("button", { name: "删除步骤" }).click();
  const save = page.locator('[data-headless-export="json"]');
  assert.equal(await save.isDisabled(), true);
  const exports = page.locator("[data-headless-export]");
  assert.equal(await exports.count(), 5);
  assert.equal(await page.locator("[data-headless-export]:disabled").count(), 5);
  assert.equal(await page.locator("[data-headless-run]").isDisabled(), true);
  assert.equal(await page.getByRole("button", { name: "插入脚本编辑器" }).isDisabled(), true);
  assert.equal(await page.getByRole("button", { name: "提交 orchestra handoff" }).isDisabled(), true);
  assert.match(await page.locator("main").innerText(), /添加.*步骤/);
  await choose();
  await page.evaluate(() => window.pendingRead.resolve(JSON.stringify({ id: "完整记录", steps: [{ action: "note" }] })));
  await editor.waitFor();
  assert.equal(await name.inputValue(), "完整记录");
  assert.equal(await page.locator("[data-headless-export]:enabled").count(), 5);
  await editor.fill("{");
  assert.equal(await save.isDisabled(), true);
  assert.match(await page.locator("main").innerText(), /无效 JSON/);
  await editor.fill("{}");
  assert.equal(await save.isEnabled(), true);
  assert.equal(await page.evaluate(() => window.draftSaves.length), 0);
  assert.deepEqual(unexpected, []);
});

test("draft saves: editing and reverting a name cannot resurrect a stale confirmation", async t => {
  const { page, name, editor, choose, unexpected } = await draftEditor(t);
  const saved = page.getByText("File saved.", { exact: true });
  const save = page.locator('[data-headless-export="json"]');
  await name.fill("First");
  await save.click();
  await page.evaluate(() => window.pendingSave.resolve(true));
  await saved.waitFor();
  await name.fill("Second");
  assert.equal(await saved.count(), 0);
  await name.fill("First");
  assert.equal(await saved.count(), 0);
  await save.click();
  await page.evaluate(() => window.pendingSave.resolve(true));
  await saved.waitFor();
  await editor.fill('{"title":"Changed"}');
  assert.equal(await saved.count(), 0);
  await choose();
  await page.evaluate(() => window.pendingRead.resolve(JSON.stringify({
    id: "Imported", steps: [{ action: "note", payload: { title: "Imported" } }],
  })));
  const imported = page.getByText(/Reloaded the headless workflow/);
  await imported.waitFor();
  await editor.fill("{");
  assert.equal(await imported.count(), 0);
  assert.deepEqual(unexpected, []);
});

test("draft saves: another file request retires the previous receipt without an edit", async t => {
  const { page, choose, unexpected } = await draftEditor(t);
  const saved = page.getByText("File saved.", { exact: true });
  await page.locator('[data-headless-export="json"]').click();
  await page.evaluate(() => window.pendingSave.resolve(true));
  await saved.waitFor();
  await page.locator('[data-headless-export="html"]').click();
  assert.match(await page.evaluate(() => window.pendingSave.name), /\.html$/);
  assert.equal(await saved.count(), 0);
  await page.evaluate(() => window.pendingSave.resolve(false));
  const cancelled = page.getByText("Save cancelled.", { exact: true });
  await cancelled.waitFor();
  await choose();
  assert.equal(await cancelled.count(), 0);
  await page.evaluate(() => window.pendingRead.reject(new Error("Document unavailable")));
  await page.getByText("Document unavailable", { exact: true }).waitFor();
  assert.equal(await saved.count(), 0);
  assert.deepEqual(unexpected, []);
});

test("handoff files: pending import clears a previous export receipt even if the import fails", async t => {
  const { page, button, choose, finishRead, finishSave, agent } = await history(t);
  const saved = page.getByText("File saved.", { exact: true });
  await button("Export override draft").click();
  await finishSave();
  await saved.waitFor();
  await choose();
  assert.equal(await saved.count(), 0);
  assert.equal(await finishRead(true), false);
  await page.getByText("late read failure", { exact: true }).waitFor();
  assert.equal(await agent.innerText(), "original");
});

test("draft saves: an edit retires the receipt but does not allow two host writes to the same file", async t => {
  const { page, name, editor, unexpected } = await draftEditor(t);
  const save = page.locator('[data-headless-export="json"]');
  const saved = page.getByText("File saved.", { exact: true });
  await name.fill("Notes");
  for (const outcome of ["saved", "cancelled", "failed"]) {
    await editor.fill('{"title":"Original"}');
    await save.click();
    const before = await page.evaluate(() => window.draftSaves.length);
    await editor.fill('{"title":"Revised"}');
    assert.equal(await page.evaluate(() => window.pendingSave.signal.aborted), true);
    assert.equal(await save.isDisabled(), true);
    assert.equal(await save.getAttribute("aria-busy"), "true");
    assert.equal(await page.locator('[data-headless-export="html"]').isEnabled(), true);
    assert.equal(await page.evaluate(() => window.draftSaves.length), before);
    await page.evaluate(async result => {
      if (result === "failed") window.pendingSave.reject(Error("Old write failed"));
      else window.pendingSave.resolve(result === "saved");
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    }, outcome);
    assert.equal(await page.getByText(/File saved\.|Save cancelled\.|Old write failed/).count(), 0);
    assert.equal(await page.evaluate(() => window.draftSaves.length), before);
    assert.equal(await save.isEnabled(), true);
    await save.click();
    assert.deepEqual(await page.evaluate(() => [
      window.draftSaves.length, JSON.parse(window.pendingSave.contents).workflow.steps[0].payload.title,
    ]), [before + 1, "Revised"]);
    await page.evaluate(() => window.pendingSave.resolve(true));
    await saved.waitFor();
  }
  assert.deepEqual(unexpected, []);
});

test("draft saves: switching names or languages keeps the right file busy, not the whole editor", async t => {
  const { page, name, unexpected } = await draftEditor(t);
  const save = page.locator('[data-headless-export="json"]');
  await name.fill("Notes A");
  await save.click();
  await page.evaluate(() => window.renderDraft("zh"));
  await page.getByLabel("草稿 ID", { exact: true }).waitFor();
  assert.equal(await save.isDisabled(), true);
  await name.fill("Notes B");
  assert.equal(await save.isEnabled(), true);
  await save.click();
  await name.fill("Notes A");
  assert.equal(await save.isDisabled(), true);
  await page.evaluate(() => window.draftSaves[0].resolve(true));
  await page.locator('[data-headless-export="json"]:enabled').waitFor();
  await name.fill("Notes B");
  assert.equal(await save.isDisabled(), true);
  await page.evaluate(() => window.draftSaves[1].reject(Error("Earlier draft")));
  await page.locator('[data-headless-export="json"]:enabled').waitFor();
  assert.equal(await page.getByText("Earlier draft").count(), 0);
  assert.deepEqual(await page.evaluate(() => window.draftSaves.map(file => file.name)),
    ["notes-a.headless-workflow.json", "notes-b.headless-workflow.json"]);
  assert.deepEqual(unexpected, []);
});

test("handoff files: switching records cannot reopen the same pending target or inherit its receipt", async t => {
  const { page, selected, button, finishSave } = await history(t);
  await button("Export override draft").click();
  for (const id of ["second", "first", "second"]) {
    await page.locator('[data-handoff-inspect="' + id + '"]').click();
    assert.equal(await selected.innerText(), id);
    assert.equal(await page.getByRole("button", { name: /^Export override draft/ }).isDisabled(), true);
  }
  const old = await finishSave();
  assert.equal(old.aborted, true);
  assert.equal(old.count, 1);
  assert.equal(old.contents.handoff_id, "first");
  assert.equal(await page.getByText("File saved.", { exact: true }).count(), 0);
  await button("Export override draft").click();
  const current = await finishSave();
  assert.equal(current.contents.handoff_id, "second");
  assert.equal(current.count, 2);
  assert.equal(await page.getByText("File saved.", { exact: true }).count(), 1);
});

test("draft saves: a double click issues one pending file write, later explicit exports still work", async t => {
  const { page, name, unexpected } = await draftEditor(t);
  const save = page.locator('[data-headless-export="json"]');
  await name.fill("Notes");
  await save.dblclick();
  assert.equal(await page.evaluate(() => window.draftSaves.length), 1);
  await page.evaluate(() => window.pendingSave.resolve(false));
  await page.getByText("Save cancelled.", { exact: true }).waitFor();
  await save.click();
  assert.equal(await page.evaluate(() => window.draftSaves.length), 2);
  await page.evaluate(() => window.pendingSave.resolve(true));
  await page.getByText("File saved.", { exact: true }).waitFor();
  assert.deepEqual(unexpected, []);
});

test("handoff files: clicking a detail must not activate export or import", async t => {
  const { page, selected, button, finishSave } = await history(t);
  await selected.click();
  await page.getByText("Details", { exact: true }).click();
  assert.deepEqual(await page.evaluate(() => [window.reads.length, window.saves.length]), [0, 0]);
  const exportDraft = button("Export override draft");
  await exportDraft.focus();
  await page.keyboard.press("Enter");
  const reply = await finishSave();
  assert.equal(reply.count, 1);
  assert.deepEqual(reply.contents.overrides, []);
  assert.equal(await page.getByText("File saved.", { exact: true }).count(), 1);
});

test("handoff files: a pending import cannot replace a newer manual edit or undo clear", async t => {
  const { page, agent, expand, promote, clear, choose, finishRead } = await history(t);
  await expand();
  await choose();
  await promote();
  assert.equal(await agent.innerText(), "manual");
  const retired = await finishRead();
  assert.equal(await agent.innerText(), "manual");
  assert.equal(retired, true);
  await choose();
  await clear();
  assert.equal(await finishRead(), true);
  assert.equal(await agent.innerText(), "original");
  await choose();
  await promote();
  assert.equal(await finishRead(true), true);
  assert.equal(await page.getByText("late read failure").count(), 0);
  // A fresh import is still explicit permission to replace this preference.
  await choose();
  assert.equal(await finishRead(), false);
  assert.equal(await agent.innerText(), "file");
  assert.equal(await page.getByText(/Applied the override draft/).count(), 1);
  await clear();
  assert.equal(await page.getByText(/Applied the override draft/).count(), 0);
});

test("handoff files: a late export acknowledgement cannot certify newer unsaved text", async t => {
  const { page, agent, expand, promote, clear, finishSave } = await history(t);
  const exportDraft = page.getByText("Export override draft", { exact: true });
  await expand();
  await promote();
  await exportDraft.click();
  await clear();
  const reply = await finishSave();
  assert.equal(reply.count, 1);
  assert.equal(reply.contents.overrides[0].selected_agent_id, "manual");
  assert.equal(await agent.innerText(), "original");
  assert.equal(await page.getByText("File saved.", { exact: true }).count(), 0);
  assert.equal(reply.aborted, true);
  await exportDraft.click();
  const current = await finishSave();
  assert.equal(current.count, 2);
  assert.deepEqual(current.contents.overrides, []);
  assert.equal(await page.getByText("File saved.", { exact: true }).count(), 1);
  await promote();
  assert.equal(await page.getByText("File saved.", { exact: true }).count(), 0);
});

test("handoff files: navigating away and back does not revive an obsolete import", async t => {
  const { page, selected, agent, choose, finishRead } = await history(t);
  await choose();
  for (const id of ["second", "first"]) {
    await page.locator('[data-handoff-inspect="' + id + '"]').click();
    assert.equal(await selected.innerText(), id);
  }
  assert.equal(await finishRead(), true);
  assert.equal(await agent.innerText(), "original");
  assert.equal(await page.evaluate(() => window.saves.length), 0);
});

test("handoff details: a record without a score breakdown is still readable", async t => {
  const { agent, expand, page } = await history(t, { scores: false });
  await expand();
  assert.equal(await agent.count(), 1);
  assert.equal(await page.getByRole("button", { name: "Promote to local preferred" }).count(), 2);
  for (const label of ["Health score", "Headless bonus", "Runtime-match bonus"]) {
    const row = page.locator(".script-panel__payload").filter({ has: page.getByText(label, { exact: true }) });
    assert.deepEqual(await row.locator("code").allTextContents(), ["--", "--"]);
  }
});
