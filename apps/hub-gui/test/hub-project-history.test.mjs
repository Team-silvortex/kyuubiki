import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { DESKTOP_LANGUAGE_LABELS } from "../../desktop-shared/ui/language-pack-loader.js";
import { HUB_I18N } from "../ui/hub-i18n-core.js";
import { loadHubRecents, persistHubRecents } from "../ui/hub-storage.js";
import { HUB_ACTION_HISTORY_LIMIT as limit } from "../ui/hub-app-config.js";
import { runHubProjectAction } from "../ui/hub-project-actions.js";
import { currentProjectBundleComparePayload, currentProjectBundleOutputPayload, runProjectBundleAction } from "../ui/hub-project-bundles.js";
import { mergeProjectActionHistory, rememberProjectBundleAction } from "../ui/hub-project-history.js";
import { createHubProjectHistoryPanel } from "../ui/hub-project-history-panel.js";
import { bindHubRecentActionControls } from "../ui/hub-recent-actions.js";

test("Hub history: all selectable languages distinguish restoring paths from re-running an action", () => {
  const keys = [
    "actionRestore", "actionRerun", "actionPinned", "actionPin", "actionLabel", "actionCopyCli", "actionCopyPython",
    "recentEntriesEmpty", "favoritesEmpty", "recentActionsEmpty", "favoritesFilterEmpty", "actionsFilterEmpty",
    "pinnedFavoritesEmpty", "nonPinnedEmpty", "historyNoPaths", "historyFavoriteLabel", "historyStubTip", "restoredActionContext",
    "historyImportInvalid", "historyImportReadFailed", "historyImported", "historyReadOnly", "historyCopied", "historyCopyFailed",
  ];
  const placeholders = {
    favoritesFilterEmpty: "{filter}", actionsFilterEmpty: "{filter}", restoredActionContext: "{action}",
    historyImported: "{count}", historyCopied: "{format}", historyCopyFailed: "{format}",
  };
  const problems = [];
  for (const language of Object.keys(DESKTOP_LANGUAGE_LABELS)) {
    const path = new URL(`../ui/language-packs/hub/${language.toLowerCase()}.json`, import.meta.url);
    const copy = HUB_I18N[language]?.dynamic ?? JSON.parse(readFileSync(path, "utf8")).overrides.dynamic;
    for (const key of keys) {
      const value = copy[key];
      if (!value?.trim() || (language !== "en" && value === HUB_I18N.en.dynamic[key])) {
        problems.push(language + ":" + key);
        continue;
      }
      const tokens = placeholders[key] ? [placeholders[key]] : [];
      assert.deepEqual(value.match(/\{[^}]*\}/g) ?? [], tokens, language + ":" + key);
    }
    if (copy.actionPin === copy.actionPinned || copy.actionRestore === copy.actionRerun) problems.push(language + ":ambiguous");
  }
  assert.equal(problems.length, 0, problems.length + " invalid history labels: " + problems.slice(0, 6).join(", "));
});

const targets = name => ({
  projectBundlePath: { value: name + ".kyuubiki" },
  projectBundleComparePath: { value: name + "-other.kyuubiki" },
  projectBundleOutPath: { value: name + "-out.kyuubiki" },
});

function run(action, path = "/notes/attempt", edit = true) {
  const elements = targets("a");
  const history = [], sent = [], output = [], busy = [];
  let resolve, reject;
  const reply = new Promise((yes, no) => { resolve = yes; reject = no; });
  const done = runHubProjectAction("project-" + action, {
    currentProjectBundlePayload: () => ({ path: action === "create" ? path : elements.projectBundlePath.value }),
    currentProjectBundleComparePayload: () => currentProjectBundleComparePayload(elements),
    currentProjectBundleOutputPayload: () => currentProjectBundleOutputPayload(elements),
    setProjectBundlePath: path => { elements.projectBundlePath.value = path; },
    setProjectBundleOutput: value => output.push(value),
    runProjectBundleAction: options => runProjectBundleAction({
      ...options, elements,
      invokeTauri: (command, { payload }) => { sent.push({ command, payload }); return reply; },
      projectActionLabels: { ["project " + action]: "request" },
      saveProjectBundleRecents: record => history.push(record),
      setBusy: (...args) => busy.push(args),
    }),
  });
  assert.equal(sent.length, 1);
  if (edit) for (const [key, entry] of Object.entries(targets("b"))) elements[key].value = entry.value;
  return { elements, history, sent, output, busy, resolve, reject, done };
}

for (const action of ["inspect", "diff", "pack", "create"]) {
  for (const status of ["ok", "failed"]) {
    test(`Hub ${action}: ${status} belongs to the submitted paths even after editing all three fields`, async () => {
      const task = run(action);
      if (status === "ok") {
        task.resolve(action === "create" ? JSON.stringify({ created: true, path: "/notes/attempt.kyuubiki" }) : "saved");
        assert.equal(await task.done, true);
      } else {
        task.reject(Error("not saved"));
        await assert.rejects(task.done, /not saved/);
      }
      assert.deepEqual(task.elements, targets("b"));
      assert.equal(task.sent.length, 1);
      assert.equal(task.output.length, 1);
      assert.deepEqual(task.busy, [[false, status === "ok" ? "ready" : "failed"]]);
      assert.equal(task.history.length, 1);
      const [record] = task.history;
      assert.equal(record.status, status);
      const { payload } = task.sent[0];
      assert.equal(record.bundlePath, action === "create" && status === "ok" ? "/notes/attempt.kyuubiki" : payload.leftPath ?? payload.path);
      assert.equal(record.comparePath, "a-other.kyuubiki");
      assert.equal(record.outputPath, "a-out.kyuubiki");
    });
  }
}

for (const [kind, reply] of [
  ["absent path", { created: true }],
  ["missing confirmation", { path: "/notes/attempt.kyuubiki" }],
  ["negative confirmation", { created: false, path: "/notes/attempt.kyuubiki" }],
  ["unrelated file", { created: true, path: "/other/attempt.kyuubiki" }],
  ["malformed path", { created: true, path: ["other.kyuubiki"] }],
  ["malformed JSON", "not a receipt"],
]) {
  test(`Hub creation: ${kind} cannot select a file or confirm a write`, async () => {
    const task = run("create", "/notes/attempt.kyuubiki", false);
    task.resolve(typeof reply === "string" ? reply : JSON.stringify(reply));
    await assert.rejects(task.done, /confirm.*check/i);
    assert.deepEqual(task.elements, targets("a"));
    assert.equal(task.sent.length, 1);
    assert.equal(task.output.length, 1);
    assert.match(task.output[0], /confirm.*check/i);
    assert.deepEqual(task.busy, [[false, "failed"]]);
    assert.equal(task.history.length, 0);
  });
}

test("Hub creation: the resolved native destination remains authoritative on POSIX, Windows and automatic names", async () => {
  for (const [path, resolved] of [
    ["/notes/草稿", "/notes/草稿.kyuubiki"],
    ["/notes/A\\B/item.kyuubiki", "/notes/A\\B/item.kyuubiki"],
    ["C:/notes/item.kyuubiki", "C:\\notes\\item.kyuubiki"],
    ["\\\\share\\docs\\item.KYUUBIKI", "\\\\share\\docs\\item.KYUUBIKI"],
    ["", "/notes/Untitled 4.kyuubiki"],
  ]) {
    const task = run("create", path, false);
    task.resolve(JSON.stringify({ created: true, path: resolved }));
    assert.equal(await task.done, true);
    assert.equal(task.elements.projectBundlePath.value, resolved);
    assert.equal(task.history[0].bundlePath, resolved);
  }
});

const entry = (n, pinned = false) => ({
  action: "project inspect", bundlePath: n + ".kyuubiki", comparePath: "", outputPath: "", pinned,
  favoriteLabel: pinned ? "Saved " + n : "", status: "ok", executedAt: "2026-01-01T00:00:00Z", note: "",
});

test("Hub project history: a favorite survives capacity pressure while the oldest unpinned entry expires", () => {
  const rows = Array.from({ length: limit }, (_, i) => entry(i, i === limit - 1));
  const next = rememberProjectBundleAction(rows, "project inspect", entry("new"));
  assert.equal(next.length, limit);
  assert.equal(next[0].bundlePath, "new.kyuubiki");
  assert.deepEqual(next.at(-1), rows.at(-1));
  assert.equal(next.some(row => row.bundlePath === rows.at(-2).bundlePath), false);
});

test("Hub project history: a full set of pins keeps its labels but can refresh an existing action", () => {
  const pins = Array.from({ length: limit }, (_, i) => entry(i, true));
  assert.deepEqual(rememberProjectBundleAction(pins, "project inspect", entry("new")), pins);
  const next = rememberProjectBundleAction(pins, "project inspect", { ...entry(3), note: "updated" });
  assert.equal(next.length, limit);
  assert.equal(next[0].note, "updated");
  assert.equal(next[0].favoriteLabel, "Saved 3");
  assert.equal(next[0].pinned, true);
});

test("Hub project history: importing ordinary entries cannot evict local favorites at the cap", () => {
  const local = [entry("mine", true)];
  const imported = Array.from({ length: limit }, (_, i) => entry(i));
  const { actions: merged, importedCount } = mergeProjectActionHistory(local, imported);
  assert.equal(merged.length, limit);
  assert.deepEqual(merged.at(-1), local[0]);
  assert.equal(importedCount, limit - 1);
  assert.deepEqual(mergeProjectActionHistory(merged, imported), { actions: merged, importedCount: 0 });
});

test("Hub project history: import does not unpin or relabel a matching local favorite", () => {
  const local = [entry("mine", true)];
  const imported = [entry("mine"), ...Array.from({ length: limit }, (_, i) => entry(i, true))];
  const { actions: merged } = mergeProjectActionHistory(local, imported);
  assert.equal(merged.length, limit);
  assert.deepEqual(merged.filter(row => row.bundlePath === "mine.kyuubiki"), local);
});

test("Hub project history: a blank action cannot wipe other records or lose normalized favorites", () => {
  const rows = [{ ...entry(0, true), outputPath: undefined, comparePath: " " }];
  assert.deepEqual(rememberProjectBundleAction(rows, " ", {}), rows);
  const next = rememberProjectBundleAction(rows, "project inspect", entry(0));
  assert.equal(next.length, 1);
  assert.equal(next[0].favoriteLabel, rows[0].favoriteLabel);
});

test("Hub project history: every pin count keeps the same import window across repeated files", () => {
  for (let pinned = 0; pinned <= limit; pinned++) {
    const local = Array.from({ length: limit }, (_, i) => entry("local-" + i, i < pinned));
    for (let count = 0; count <= limit + 2; count++) {
      for (const includePins of [true, false]) {
        const rows = Array.from({ length: count }, (_, i) => entry("in-" + i, includePins && i % 2 === 1));
        const source = rows.flatMap(row => [row, { ...row, note: "duplicate" }]);
        const result = mergeProjectActionHistory(local, source);
        const accepted = rows.slice(0, limit - pinned);
        assert.equal(result.importedCount, accepted.length);
        assert.equal(result.actions.length, limit);
        assert.deepEqual(result.actions.slice(0, accepted.length), accepted);
        for (const favorite of local.slice(0, pinned)) assert.ok(result.actions.some(row =>
          row.pinned && row.bundlePath === favorite.bundlePath && row.favoriteLabel === favorite.favoriteLabel));
        assert.deepEqual(mergeProjectActionHistory(result.actions, source), { actions: result.actions, importedCount: 0 });
      }
    }
  }
});

const textRow = (bundlePath, fields = {}) => ({
  action: "Text", bundlePath, note: "Same note", executedAt: "2026-01-01T00:00:00Z", ...fields,
});
const historyText = (...actions) => JSON.stringify({ actions });

test("Hub history: a fallback or partial read is not a writable snapshot", t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "window", original);
    else delete globalThis.window;
  });
  let raw;
  const writes = [];
  const localStorage = { getItem: () => raw, setItem: (_, value) => writes.push(value) };
  Object.defineProperty(globalThis, "window", { value: { localStorage }, configurable: true });
  for (raw of ["", "null", "[]", "false", '{"actions":[', '{"actions":{}}', '{"outputs":["a.txt",3]}',
    historyText(textRow("safe.txt"), { action: "Text", pinned: "no" })]) {
    const snapshot = loadHubRecents();
    assert.throws(() => persistHubRecents(snapshot), /incomplete/i, raw);
  }
  assert.deepEqual(writes, []);
  assert.equal(loadHubRecents().actions[0].bundlePath, "safe.txt");
  for (raw of [null, "{}", '{"bundles":["a.txt"]}', historyText(textRow("safe.txt"))]) {
    const snapshot = loadHubRecents();
    persistHubRecents(snapshot);
    assert.deepEqual(JSON.parse(writes.at(-1)), snapshot);
  }
  assert.equal(writes.length, 4);
});

// Only the import input and history management buttons dispatch events.
function textPanel(t, actions = []) {
  let stored = { bundles: [], compares: ["left.txt"], outputs: ["right.txt"], actions };
  const writes = [], messages = [], downloads = [];
  const node = () => ({
    value: "", children: [], dataset: {}, setAttribute() {}, contains: () => false,
    addEventListener(type, listener) { this[type] = listener; },
    append(...children) { this.children.push(...children); },
    appendChild(child) { this.append(child); },
    replaceChildren(...children) { this.children = children; },
    set innerHTML(value) { assert.equal(value, ""); this.replaceChildren(); },
    get textContent() { return this.children.map(child => child.textContent ?? child).join(" "); },
    set textContent(value) { this.replaceChildren(value); },
  });
  const globals = {
    document: {
      body: node(),
      createElement: tag => tag === "a" ? { click() { downloads.push(this.href); }, remove() {} } : node(),
    },
    window: { URL: { createObjectURL: blob => blob, revokeObjectURL() {} } },
  };
  for (const [key, value] of Object.entries(globals)) {
    const before = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => {
      if (before) Object.defineProperty(globalThis, key, before);
      else delete globalThis[key];
    });
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  const input = node();
  const buttons = ["clear", "keep-failed", "export-json"].map(mode => {
    const button = node();
    button.dataset.historyManage = mode;
    return button;
  });
  const elements = {
    homeProjectSearch: node(), homeRecentList: node(), homeRecentCount: node(), homeRecentEmpty: node(),
    recentActionList: node(), favoriteActionList: node(), historyImportInput: input,
    bundleHistoryWarning: { hidden: true, textContent: "" },
    historyManageButtons: buttons, historyFilterButtons: [],
  };
  const context = {
    elements, state: { language: "en", historyFilter: "all" },
    loadHubRecents: () => structuredClone(stored),
    saveHubRecents(next) {
      stored = structuredClone(next);
      writes.push(stored);
      panel.renderHubRecents();
    },
    hubCopy: () => ({ bundles: { comparePath: "对比路径", outputPath: "输出路径" } }),
    hubI18n: HUB_I18N, formatProjectActionTime: time => time,
    renderHubWorkloadLibrary() {}, renderAssistantContext() {}, renderHubAssistantLocalCards() {},
    setProjectBundleOutput: text => messages.push(text), formatHubOperatorError: () => "read error",
    mergeProjectActionHistory,
  };
  const panel = createHubProjectHistoryPanel(context);
  bindHubRecentActionControls({ ...context, ...panel });
  panel.renderHubRecents();
  const manage = mode => buttons.find(button => button.dataset.historyManage === mode).click();
  return {
    elements, input, writes, messages, manage, downloads,
    changeElsewhere(next) { stored = { ...stored, actions: next }; },
    refresh(filter = "all") { context.state.historyFilter = filter; panel.renderHubRecents(); },
    select(text) {
      input.files = text === undefined ? [] : [{ name: "history.json", text: () => text }];
      input.value = input.files[0]?.name ?? "";
      return input.change({ currentTarget: input });
    },
    async exported(filter = "all") {
      context.state.historyFilter = filter;
      manage("export-json");
      return JSON.parse(await downloads.at(-1).text());
    },
  };
}

for (const mode of ["clear", "keep-failed", "export-json"]) {
  test(`Hub project history: stale batch ${mode} cannot affect unseen records`, t => {
    const initial = textRow("old.txt", { status: "failed" });
    const panel = textPanel(t, [initial]);
    panel.changeElsewhere([initial, textRow("elsewhere.txt")]);
    panel.manage(mode);
    assert.deepEqual([panel.writes, panel.downloads, panel.messages], [[], [], []]);
    assert.equal(panel.elements.bundleHistoryWarning.hidden, false);
    assert.match(panel.elements.recentActionList.textContent, /elsewhere.txt/);
    panel.manage(mode);
    if (mode === "export-json") {
      assert.equal(panel.downloads.length, 1);
      assert.equal(panel.writes.length, 0);
    } else {
      assert.equal(panel.writes.length, 1);
      assert.deepEqual(panel.writes[0].actions, mode === "clear" ? [] : [initial]);
    }
    assert.equal(panel.elements.bundleHistoryWarning.hidden, true);
  });
}

test("Hub project history: pinning one row preserves concurrent edits to a different record", t => {
  const left = textRow("a/draft.txt");
  const right = textRow("b/draft.txt", { pinned: true, favoriteLabel: "New" });
  const panel = textPanel(t, [left]);
  const controls = panel.elements.recentActionList.children[0].children[1].children;
  panel.changeElsewhere([right, left]);
  controls.find(button => button.textContent === "Pin").click();
  assert.equal(panel.writes.length, 1);
  assert.deepEqual(panel.writes[0].actions[0], right);
  assert.equal(panel.writes[0].actions[1].pinned, true);
  assert.equal(panel.elements.bundleHistoryWarning.hidden, true);
});

test("Hub project history: a rejected file changes neither history nor the original file receipt", async t => {
  const kept = textRow("initial.txt");
  const candidate = textRow("candidate.txt");
  const panel = textPanel(t, [kept]);
  for (const input of [
    '{"unrelated":"personal note"}', '["not history"]', 'null', '{"actions":{}}', '{"actions":[',
    JSON.stringify({ actionCount: 2, actions: [candidate] }),
    JSON.stringify({ actionCount: "1", actions: [candidate] }),
    historyText(candidate, { ...candidate, pinned: "true" }), historyText(null),
  ]) {
    await panel.select(input);
    assert.equal(panel.elements.bundleHistoryWarning.hidden, false, input);
    assert.match(panel.elements.bundleHistoryWarning.textContent, /history JSON/i);
    assert.deepEqual([panel.writes, panel.messages, panel.input.value], [[], [], ""]);
  }
  await panel.select(Promise.reject(Error("sample read failure")));
  assert.match(panel.elements.bundleHistoryWarning.textContent, /read the file/i);
  assert.deepEqual([panel.writes, panel.messages], [[], []]);
  assert.deepEqual((await panel.exported()).actions, [kept]);
  await panel.select(JSON.stringify({ actionCount: 1, actions: [candidate] }));
  assert.equal(panel.writes.length, 1);
  assert.deepEqual(panel.writes[0].actions.map(row => row.bundlePath), ["candidate.txt", "initial.txt"]);
});

test("Hub project history: a late file error cannot obscure a newer decision", async t => {
  const panel = textPanel(t);
  let fail;
  const old = panel.select(new Promise((_, reject) => { fail = reject; }));
  await panel.select(historyText(textRow("latest.txt")));
  const message = panel.elements.bundleHistoryWarning.textContent;
  fail(Error("previous file no longer available"));
  await old;
  assert.equal(panel.elements.bundleHistoryWarning.textContent, message);
  assert.equal(panel.writes.length, 1);
});

test("Hub project history: pending import cannot overwrite a fresh same-path result", async t => {
  const panel = textPanel(t, [textRow("draft.txt")]);
  let finish;
  const pending = panel.select(new Promise(resolve => { finish = resolve; }));
  panel.changeElsewhere([textRow("draft.txt", { note: "Newer", status: "failed" })]);
  panel.refresh("failed");
  finish(historyText(textRow("draft.txt", { note: "Older" })));
  await pending;
  assert.deepEqual([panel.writes, panel.messages], [[], []]);
  assert.equal(panel.elements.bundleHistoryWarning.hidden, false);
  assert.equal(panel.input.value, "");
  assert.match(panel.elements.recentActionList.textContent, /Newer/);
  assert.equal((await panel.exported()).actions[0].note, "Newer");
});

test("Hub project history: text reads cannot replace a newer same-name selection or its receipt", async t => {
  const panel = textPanel(t);
  let finishOld, finishNew, failOld;
  const first = panel.select(new Promise(resolve => { finishOld = resolve; }));
  const second = panel.select(new Promise((_, reject) => { failOld = reject; }));
  const latest = panel.select(new Promise(resolve => { finishNew = resolve; }));
  finishOld(historyText(textRow("old.txt")));
  await first;
  assert.equal(panel.input.value, "history.json");
  assert.equal(panel.writes.length, 0);
  finishNew(historyText(textRow("new.txt")));
  await latest;
  failOld(Error("old read"));
  await second;
  assert.equal(panel.input.value, "");
  assert.equal(panel.writes.length, 1);
  assert.deepEqual(panel.messages, []);
  assert.equal(panel.elements.bundleHistoryWarning.textContent, "History entries added or updated: 1.");
  assert.deepEqual((await panel.exported()).actions.map(row => row.bundlePath), ["new.txt"]);
});

test("Hub project history: text reads after clearing, keeping failures or empty selection stay obsolete", async t => {
  const panel = textPanel(t, [textRow("old.txt"), textRow("keep.txt", { status: "failed" })]);
  for (const mode of ["keep-failed", "clear", "empty"]) {
    let finish;
    const pending = panel.select(new Promise(resolve => { finish = resolve; }));
    if (mode === "empty") await panel.select();
    else panel.manage(mode);
    const messages = [...panel.messages];
    finish(historyText(textRow("late.txt")));
    await pending;
    assert.deepEqual(panel.messages, messages);
    const payload = await panel.exported();
    assert.equal(payload.actionCount, payload.actions.length);
    assert.deepEqual(payload.actions.map(row => row.bundlePath), mode === "keep-failed" ? ["keep.txt"] : []);
  }
  assert.equal(panel.writes.length, 2);
  assert.deepEqual(panel.writes.at(-1).compares, ["left.txt"]);
  assert.deepEqual(panel.writes.at(-1).outputs, ["right.txt"]);
});

test("Hub project history: identical old path keys keep their own labels and allow a single visible edit", async t => {
  const first = textRow("same.txt", { pinned: true, note: "From January", favoriteLabel: "Earlier" });
  const second = { ...first, outputPath: "", comparePath: "", note: "From May", favoriteLabel: "Later" };
  const panel = textPanel(t, [second, first]);
  await panel.select(historyText(textRow("other.txt"), first));
  const payload = await panel.exported();
  assert.deepEqual(payload.actions.filter(row => row.pinned), [second, first]);
  const pinned = panel.elements.favoriteActionList;
  const unpin = index => pinned.children[index].children[1].children.find(button => button.textContent === "Pinned").click();
  unpin(0);
  const edited = (await panel.exported()).actions;
  assert.deepEqual(edited.filter(row => row.pinned), [first]);
  assert.deepEqual(edited.find(row => row.note === second.note), { ...second, pinned: false, favoriteLabel: "" });
  await panel.select(historyText(first, second));
  assert.deepEqual((await panel.exported()).actions, edited, "an import cannot disambiguate local editions");
  panel.changeElsewhere([first, second]);
  unpin(0);
  assert.equal(panel.writes.length, 2, "a changed duplicate group must not be guessed by row position");
  assert.equal(panel.elements.bundleHistoryWarning.hidden, false);
  assert.deepEqual((await panel.exported()).actions, [first, second]);
});

test("Hub project history: retaining eight slots protects duplicate-path favorites from a bulk import", () => {
  const first = textRow("same.txt", { pinned: true, favoriteLabel: "Earlier" });
  const second = { ...first, comparePath: "", favoriteLabel: "Later" };
  const incoming = Array.from({ length: limit }, (_, i) => textRow("new-" + i + ".txt"));
  const next = mergeProjectActionHistory([second, first], incoming);
  assert.equal(next.importedCount, limit - 2);
  assert.equal(next.actions.length, limit);
  assert.deepEqual(next.actions.filter(row => row.pinned), [second, first]);
  assert.deepEqual(mergeProjectActionHistory(next.actions, incoming), { actions: next.actions, importedCount: 0 });
  const refreshed = rememberProjectBundleAction([second, first], first.action, { bundlePath: first.bundlePath, note: "Changed" });
  assert.deepEqual(refreshed.slice(1), [second, first]);
  assert.equal(refreshed[0].note, "Changed");
  assert.equal(refreshed[0].pinned, false);
  assert.equal(refreshed[0].favoriteLabel, "");
  const again = rememberProjectBundleAction(refreshed, first.action, { bundlePath: first.bundlePath, note: "Revised" });
  assert.equal(again[0].note, "Revised");
  assert.deepEqual(again.slice(1), [second, first]);
});

test("Hub project history: a repeated import cannot turn a conflict into a replacement through eviction", () => {
  const local = [textRow("same.txt", { note: "One" }), textRow("same.txt", { note: "Two" })];
  const newer = Array.from({ length: limit }, (_, i) => textRow("new-" + i + ".txt", { pinned: i % 2 === 0 }));
  for (const index of [0, 3, limit]) {
    const batch = [...newer];
    batch.splice(index, 0, textRow("same.txt", { note: "Uncertain" }));
    const first = mergeProjectActionHistory(local, batch);
    assert.equal(first.importedCount, limit - local.length);
    assert.deepEqual(first.actions.slice(-2), local);
    assert.deepEqual(mergeProjectActionHistory(first.actions, batch), { actions: first.actions, importedCount: 0 });
  }
  assert.equal(mergeProjectActionHistory(local, newer).importedCount, limit,
    "ordinary old records still expire under normal capacity pressure when the incoming file has no conflict");
});

test("Hub project history: the failed filter, download and keep action agree on older status labels", async t => {
  const rows = [textRow("a.txt", { status: " failed ", pinned: true }), textRow("b.txt", { status: "failed" })];
  const panel = textPanel(t, [...rows, textRow("c.txt", { status: "ok" })]);
  panel.refresh("failed");
  assert.match(panel.elements.favoriteActionList.textContent, /Text failed 2026.*a\.txt/);
  assert.match(panel.elements.recentActionList.textContent, /b\.txt/);
  assert.doesNotMatch(panel.elements.recentActionList.textContent, /c\.txt/);
  assert.deepEqual((await panel.exported("failed")).actions, rows);
  panel.manage("keep-failed");
  assert.deepEqual(panel.writes.at(-1).actions, rows);
  assert.deepEqual((await panel.exported()).actions, rows);
});

test("Hub project history: a merge cannot rewrite untouched notes or date older records", async t => {
  const mine = { action: "Text", bundlePath: "a.txt", pinned: true, favoriteLabel: "Draft", note: "First\n" + "ab".repeat(96) };
  const other = { action: "Text", bundlePath: "b.txt", note: "Second  line\nkept", status: " failed " };
  const panel = textPanel(t, [mine, other]);
  const previous = (await panel.exported()).actions;
  const added = textRow("new.txt", { comparePath: "", outputPath: "", status: "idle", pinned: false, favoriteLabel: "" });
  await panel.select(historyText(added));
  assert.deepEqual((await panel.exported()).actions, [added, ...previous]);
  await panel.select(historyText(added, ...previous));
  assert.equal(panel.writes.length, 1);
  const next = textRow("next.txt");
  await panel.select(historyText(next, other, mine));
  assert.equal(panel.elements.bundleHistoryWarning.textContent, "History entries added or updated: 1.");
  const { actions } = await panel.exported();
  assert.equal(actions.length, 4);
  for (const row of previous) assert.deepEqual(actions.find(entry => entry.bundlePath === row.bundlePath), row);
});

test("Hub project history: a file import preserves the original note and cannot imply a new action", async t => {
  const panel = textPanel(t);
  const row = { action: "Text", bundlePath: "notes.txt", note: "Notes  in full\n" + "12345".repeat(35) };
  await panel.select(historyText(row));
  const payload = await panel.exported();
  assert.equal(payload.actions[0].note, row.note);
  assert.ok(!payload.actions[0].executedAt);
  await panel.select(historyText(row));
  assert.equal(panel.writes.length, 1);
  const [recorded] = rememberProjectBundleAction([], row.action, row);
  assert.ok(Number.isFinite(Date.parse(recorded.executedAt)));
  assert.equal(recorded.note.length, 140);
  assert.ok(!panel.elements.recentActionList.textContent.includes(row.note), "the preview remains compact");
});

test("Hub project history: text export and repeated import preserve distinct records and count once", async t => {
  const panel = textPanel(t);
  const a = textRow("a/draft.txt", { status: "failed", executedAt: "" });
  const b = textRow("b/draft.txt");
  const source = historyText(a, b, a);
  await panel.select(source);
  await panel.select(source);
  const payload = await panel.exported();
  assert.deepEqual(payload.actions.map(row => row.bundlePath), [a.bundlePath, b.bundlePath]);
  await panel.select(JSON.stringify(payload));
  assert.equal(panel.writes.length, 1);
  assert.equal(panel.elements.bundleHistoryWarning.textContent, "History entries added or updated: 0.");
  const failed = await panel.exported("failed");
  assert.equal(failed.filter, "failed");
  assert.equal(failed.actionCount, 1);
  assert.deepEqual(failed.actions, [payload.actions[0]]);
});

test("Hub project history: text summaries distinguish same-label favorites even with identical notes", async t => {
  const panel = textPanel(t);
  const rows = ["a/draft.txt", "b/draft.txt"].map(path => textRow(path, { pinned: true, favoriteLabel: "Draft" }));
  await panel.select(historyText(...rows));
  const summaries = panel.elements.favoriteActionList.children.map(row => row.children[0].textContent);
  assert.equal(summaries.length, 2);
  for (const [index, row] of rows.entries()) {
    assert.ok(summaries[index].includes(row.note));
    assert.ok(summaries[index].includes(row.bundlePath), summaries[index]);
    assert.ok(!summaries[index].includes(rows[1 - index].bundlePath));
  }
});

test("Hub project history: text summaries distinguish comparison and output with the same path", async t => {
  const panel = textPanel(t);
  await panel.select(historyText(
    textRow("draft.txt", { note: "", comparePath: "other.txt" }),
    textRow("draft.txt", { note: "", outputPath: "other.txt" }),
  ));
  const summaries = panel.elements.recentActionList.children.map(row => row.children[0].textContent);
  assert.equal(summaries.length, 2);
  assert.match(summaries[0], /对比路径: other\.txt/);
  assert.doesNotMatch(summaries[0], /输出路径/);
  assert.match(summaries[1], /输出路径: other\.txt/);
  assert.doesNotMatch(summaries[1], /对比路径/);
});

test("Hub project history: text import cannot overwrite a row by coercing malformed fields", () => {
  const row = textRow("draft.txt", { comparePath: "a.txt", outputPath: "b.txt" });
  const invalidFields = {
    action: [row.action], bundlePath: [row.bundlePath], comparePath: [row.comparePath], outputPath: [row.outputPath],
    note: {}, pinned: "false", favoriteLabel: ["Draft"], executedAt: {}, status: ["failed"],
  };
  const valid = textRow("other.txt");
  const expected = mergeProjectActionHistory([row], [valid]);
  assert.equal(expected.importedCount, 1);
  assert.deepEqual(expected.actions.map(item => item.bundlePath), ["other.txt", "draft.txt"]);
  for (const [field, value] of Object.entries(invalidFields)) {
    const invalid = { ...row, note: "wrong note", [field]: value };
    assert.deepEqual(mergeProjectActionHistory([row], [invalid, valid]), expected, field);
    assert.deepEqual(mergeProjectActionHistory([row], [invalid]), { actions: [row], importedCount: 0 }, field);
  }
});
