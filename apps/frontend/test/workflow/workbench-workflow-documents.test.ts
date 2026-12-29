import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorkflowDocuments, saveWorkbenchFile, slugifyWorkflowAssetName } from "../../src/lib/workbench/documents.ts";
import {
  asHeadlessDispatchOverrideDocument, buildHeadlessDispatchOverrideDocument, toLocalDispatchOverrides,
} from "../../src/lib/scripting/workbench-headless-dispatch-override.ts";
import type { HeadlessHandoffSnapshot } from "../../src/lib/api/headless-handoff-types";

test("workflow filenames preserve words in the user's language but never path delimiters", () => {
  assert.equal(slugifyWorkflowAssetName("  Notes.1 / A_B  "), "notes-1-a-b");
  assert.equal(slugifyWorkflowAssetName("../会议记录\\第１组:改稿"), "会议记录-第１组-改稿");
  assert.equal(slugifyWorkflowAssetName("Cafe\u0301 / हिन्दी"), "café-हिन्दी");
  assert.equal(slugifyWorkflowAssetName(" .../\\\u0301"), "workflow");
});

test("a host may omit either document operation; cancellation does not announce success", async () => {
  const events: unknown[] = [];
  const report = (value: unknown) => events.push(value);
  const readOnly = createWorkflowDocuments({ choose: async () => null }, report);
  const writeOnly = createWorkflowDocuments({ save: () => false }, report);
  assert.equal(readOnly.save, undefined);
  assert.equal(writeOnly.importJson, undefined);
  await readOnly.importJson!(report);
  await writeOnly.save!("draft.json", {id: 1}, "saved");
  assert.deepEqual(events, []);
});

test("plain host reads and writes JSON and HTML, and reports failures without replacing the draft", async () => {
  const messages: unknown[] = [];
  const report = (value: unknown) => messages.push(value);
  const contents = new Map<string, string>();
  const host = createWorkflowDocuments({
    choose: async signal => ({
      size: 8, text: async () => {
        assert.equal(signal.aborted, false);
        return contents.get("plan.json") ?? "{";
      },
    }),
    save: async (name, text) => { contents.set(name, text); return true; },
  }, report);
  let applied = false;
  await host.importJson!(() => { applied = true; });
  assert.equal(applied, false);
  assert.equal(messages.length, 1);
  assert.equal(typeof messages.pop(), "string");
  await host.save!("plan.json", async () => ({id: 7}), "saved");
  await host.importJson!(report);
  await host.save!("plan.html", "<b>plan</b>");
  await host.save!("fail.json", async () => { throw Error("discovery failed"); });
  assert.deepEqual(messages, ["saved", {id: 7}, null, "discovery failed"]);
  assert.equal(contents.get("plan.html"), "<b>plan</b>");
  assert.equal(contents.has("fail.json"), false);
});

test("a cancelled or browser-only save never publishes the caller's confirmation message", async () => {
  const messages: (string | null)[] = [];
  const notices = { saved: "saved", cancelled: "cancelled", "download-requested": "check downloads" };
  for (const reply of ["download-requested", false, true] as const) {
    const host = createWorkflowDocuments({ save: () => reply }, value => messages.push(value), key => notices[key]);
    await host.save!("notes.json", { text: "test" }, "confirmed");
    host.close();
  }
  assert.deepEqual(messages, ["check downloads", "cancelled", "confirmed"]);
});

test("a superseded read and a closed handoff cannot finish a delayed import or export", async () => {
  let release!: (value: string) => void;
  const delayed = new Promise<string>(resolve => { release = resolve; });
  const events: unknown[] = [];
  const signals: AbortSignal[] = [];
  const host = createWorkflowDocuments({
    choose: async signal => {
      signals.push(signal);
      return {size: 2, text: () => delayed};
    },
    save: () => { events.push("saved"); return true; },
  }, message => events.push(message));
  const first = host.importJson!(value => events.push(value));
  await Promise.resolve();
  const second = host.importJson!(value => events.push(value));
  const third = host.save!("dispatch.json", async () => ({id: await delayed}));
  host.close();
  release("{}");
  await Promise.all([first, second, third]);
  await host.save!("closed.json", {});
  assert.deepEqual(signals.map(s => s.aborted), [true, true]);
  assert.deepEqual(events, []);
});

test("a rejected or failed save releases the file for an explicit retry only", async () => {
  const reports: (string | null)[] = [];
  let writes = 0;
  const host = createWorkflowDocuments({
    save: async () => {
      writes++;
      if (writes === 1) throw new Error("file not written");
      if (writes === 2) return false;
      return true;
    },
  }, text => reports.push(text), key => key);
  await host.save!("notes.json", "A");
  assert.equal(writes, 1);
  assert.deepEqual(reports, ["file not written"]);
  await host.save!("notes.json", "A");
  assert.equal(writes, 2);
  await host.save!("notes.json", "A");
  assert.equal(writes, 3);
  assert.deepEqual(reports, ["file not written", "cancelled", "saved"]);
});

test("a superseded save is still in flight until the host replies, without blocking other files", async () => {
  const reports: (string | null)[] = [];
  const names: string[] = [];
  let release!: () => void;
  const host = createWorkflowDocuments({
    choose: async () => ({ size: 2, text: async () => "{}" }),
    save(name, _text, signal) {
      names.push(name);
      if (names.length > 1) return true;
      return new Promise<boolean>(resolve => {
        release = () => { assert.equal(signal.aborted, true); resolve(true); };
      });
    },
  }, text => reports.push(text));
  const pending = host.save!("notes.json", "A", "stale");
  await host.importJson!(() => reports.push("imported"));
  await host.save!("notes.json", "A", "duplicate");
  await host.save!("notes.html", "B", "other");
  release();
  await pending;
  assert.deepEqual(names, ["notes.json", "notes.html"]);
  assert.deepEqual(reports, ["imported", "other"]);
  await host.save!("notes.json", "A", "explicit");
  assert.deepEqual(names, ["notes.json", "notes.html", "notes.json"]);
  assert.deepEqual(reports, ["imported", "other", "explicit"]);
});

test("the last owner check runs after preparation and before any host write", async () => {
  const signal = new AbortController().signal;
  const texts: string[] = [];
  const port = { save: (_name: string, text: string) => { texts.push(text); return true; } };
  let current = true;
  const saving = saveWorkbenchFile(port, "note.json", signal, async () => "original", () => {
    if (!current) throw Error("different view");
  });
  current = false;
  await assert.rejects(saving, /different view/);
  assert.deepEqual(texts, []);
  assert.equal(await saveWorkbenchFile(port, "note.json", signal, () => "revised"), "saved");
  assert.deepEqual(texts, ["revised"]);
});

test("a retired draft keeps only its own host and filename reserved until a real reply", async () => {
  const writes: string[] = [];
  const receipts: (string | null)[] = [];
  let finish!: (ok: boolean) => void;
  const port = {
    save(name: string, contents: string) {
      writes.push(name + ":" + contents);
      if (contents === "old") return new Promise<boolean>(resolve => { finish = resolve; });
      return true;
    },
  };
  const draft = () => createWorkflowDocuments(port, message => receipts.push(message));
  const prior = draft();
  const pending = prior.save!("notes.json", "old", "stale");
  prior.close();
  const next = draft();
  await next.save!("notes.json", "duplicate", "wrong");
  await next.save!("notes.html", "other", "other file");
  const independent = createWorkflowDocuments({ ...port }, message => receipts.push(message));
  await independent.save!("notes.json", "independent", "other host");
  finish(true);
  await pending;
  assert.deepEqual(writes, ["notes.json:old", "notes.html:other", "notes.json:independent"]);
  assert.deepEqual(receipts, ["other file", "other host"]);
  await next.save!("notes.json", "new", "retried");
  assert.equal(writes.at(-1), "notes.json:new");
  assert.deepEqual(receipts, ["other file", "other host", "retried"]);
});

test("closing during preparation releases only that reservation, never the next draft's write", async () => {
  let release!: (value: object) => void;
  let finish!: (ok: boolean) => void;
  const writes: string[] = [];
  const port = { save(_name: string, text: string) {
    writes.push(text);
    return new Promise<boolean>(resolve => { finish = resolve; });
  } };
  const notices: (string | null)[] = [];
  const first = createWorkflowDocuments(port, text => notices.push(text));
  const preparing = first.save!("notes.json", () => new Promise(resolve => { release = resolve; }));
  first.close();
  const next = createWorkflowDocuments(port, () => {});
  const current = next.save!("notes.json", "new");
  release({ title: "old" });
  await preparing;
  const duplicate = next.save!("notes.json", "duplicate");
  assert.deepEqual(writes, ["new"]);
  finish(true);
  await Promise.all([current, duplicate]);
  assert.deepEqual(notices, []);
});

test("closing while native save is pending invalidates the success callback", async () => {
  const events: unknown[] = [];
  let finish!: () => void;
  const host = createWorkflowDocuments({
    save: (_name, _text, signal) => new Promise(resolve => {
      finish = () => { assert.equal(signal.aborted, true); resolve(true); };
    }),
  }, value => events.push(value));
  const pending = host.save!("draft.json", {}, "saved");
  host.close();
  finish();
  await pending;
  assert.deepEqual(events, []);
});

test("a local agent preference only belongs to one snapshot with the same step and candidates", () => {
  const snapshot = {
    handoff_id: "handoff-1", workflow_id: "workflow-a",
    envelope: {dispatch_plan: {steps: [{
      index: 1, action: "job_fetch", chosen_agent_id: "agent-a", candidates: [{agent_id: "agent-b"}],
    }]}},
  } as HeadlessHandoffSnapshot;
  const localOverrides = {"1:job_fetch":"agent-b"};
  const file = buildHeadlessDispatchOverrideDocument({localOverrides, snapshot});
  const accepted = asHeadlessDispatchOverrideDocument(file, snapshot);
  assert.ok(accepted);
  assert.deepEqual(toLocalDispatchOverrides(accepted), localOverrides);
  const [entry] = file.overrides;
  for (const copy of [
    {...file, handoff_id:"handoff-2"},
    {...file, workflow_id:"workflow-b"},
    {...file, overrides:[entry, entry]},
    {...file, overrides:[entry, null]},
    ...[{action:"job_wait"}, {index:2}, {step_key:"2:job_fetch"},
      {original_agent_id:"agent-c"}, {selected_agent_id:"gone"}].map(patch => ({
        ...file, overrides:[{...entry, ...patch}],
      })),
  ]) assert.equal(asHeadlessDispatchOverrideDocument(copy, snapshot), null);
});
