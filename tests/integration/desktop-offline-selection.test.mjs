import assert from "node:assert/strict";
import test from "node:test";
import { first, home, mount, other, second } from "./desktop-offline-selection.shared.mjs";

test("Hub recent projects: focus survives reordered, same-name files by full path, not row number", async t => {
  const { page, search, selected, redraw } = await home(t);
  await search.fill("record");
  await search.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  assert.equal(await page.locator(":focus").getAttribute("title"), second);
  await redraw([second, first, other]);
  assert.equal(await page.locator(":focus").getAttribute("title"), second);
  assert.deepEqual(await selected(), []);
  await page.keyboard.press("Enter");
  assert.deepEqual(await selected(), [second]);
});

test("Hub recent projects: a refresh preserves the active search and never focuses a replacement", async t => {
  const { page, search, selected, redraw } = await home(t);
  await search.fill("notes/B");
  await search.press("ArrowDown");
  await redraw([other, first]);
  assert.equal(await search.inputValue(), "notes/B");
  assert.equal(await page.locator(":focus").getAttribute("id"), "home-project-search");
  assert.equal(await page.locator("#home-recent-list button").count(), 0);
  await page.keyboard.press("Enter");
  assert.deepEqual(await selected(), []);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#home-recent-list button").count(), 2);
  await page.locator("#other").focus();
  await redraw([second, first]);
  assert.equal(await page.locator(":focus").getAttribute("id"), "other");
});

test("Hub history: keyboard focus follows the same command and path across pin, rename and reorder", async t => {
  const { page } = await home(t);
  const draw = paths => page.evaluate(paths => window.refresh([], paths.map(bundlePath => ({
    action: "project inspect", bundlePath, pinned: false, note: "same",
  }))), paths);
  const focused = () => page.evaluate(() => {
    const button = document.activeElement;
    const row = button.closest(".hub-history-item");
    return [button.tagName, button.textContent.trim().slice(0, 12), row?.textContent.includes("B/Record")];
  });
  await draw([first, second]);
  await page.getByRole("button", { name: "Pin", exact: true }).last().press("Enter");
  assert.deepEqual(await focused(), ["BUTTON", "Pinned", true]);
  page.once("dialog", dialog => dialog.accept("Book"));
  await page.getByRole("button", { name: "Label", exact: true }).press("Enter");
  assert.deepEqual(await focused(), ["BUTTON", "Label", true]);
  await page.getByRole("button", { name: "Pinned", exact: true }).press("Enter");
  assert.deepEqual(await focused(), ["BUTTON", "Pin", true]);
  await draw([second, first]);
  assert.deepEqual(await focused(), ["BUTTON", "Pin", true]);
  await draw([first]);
  assert.equal(await page.locator(":focus").getAttribute("id"), "bundles-history-all");
  await page.locator("#other").focus();
  await draw([second]);
  assert.equal(await page.locator(":focus").getAttribute("id"), "other");
  assert.deepEqual(await page.evaluate(() => window.calls), []);
});

test("Hub history: notes and same-name paths are readable as separate plain text", async t => {
  const { page } = await home(t);
  const note = "《文稿》 <em>v2</em> & notes";
  await page.evaluate(note => {
    window.refresh([], ["A", "B"].map(dir => ({
      action: "project inspect", bundlePath: dir + "/draft.txt", note, pinned: false,
    })));
  }, note);
  const rows = page.locator("#recent-action-list .hub-history-item__summary");
  assert.equal(await rows.count(), 2);
  for (const [index, dir] of ["A", "B"].entries()) {
    const row = rows.nth(index);
    const lines = await row.locator(":scope > span").allTextContents();
    assert.equal(lines.length, 2);
    assert.equal(lines[0], note);
    assert.ok(lines[1].endsWith(dir + "/draft.txt"));
    assert.equal(await row.locator("em").count(), 0);
  }
});

for (const change of ["pinned", "removed", "relabeled", "during prompt", "replaced"]) {
  test(`Hub history: stale favorite cannot modify a record ${change} in another window`, async t => {
    const { page } = await home(t);
    const latest = await page.evaluate(change => {
      const pinned = ["relabeled", "during prompt"].includes(change);
      const row = { action: "project inspect", bundlePath: "A/draft.txt", pinned, favoriteLabel: pinned ? "Todo" : "" };
      window.refresh([], [row]);
      const next = change === "removed" ? [] : [change === "replaced" ? { ...row, note: "New result" }
        : { ...row, pinned: true, favoriteLabel: "Reviewed" }];
      const replace = () => { window.records = { ...window.records, actions: next }; };
      if (change === "during prompt") window.prompt = () => { replace(); return "Late"; };
      else replace();
      return next;
    }, change);
    const name = change === "during prompt" ? "Label" : change === "relabeled" ? "Pinned" : "Pin";
    await page.getByRole("button", { name, exact: true }).click();
    assert.deepEqual(await page.evaluate(() => [window.records.actions, window.attempts, window.receipts]), [latest, [], []]);
    const warning = page.locator("#bundle-history-warning");
    assert.ok(await warning.isVisible());
    assert.match(await warning.innerText(), /history changed/i);
    if (change === "removed") return assert.equal(await page.locator(".hub-history-item").count(), 0);
    if (change === "replaced") return assert.match(await page.locator("#recent-action-list").innerText(), /New result/);
    assert.equal(await page.locator("#favorite-action-list strong").innerText(), "Reviewed");
    await page.getByRole("button", { name: "Pinned", exact: true }).click();
    assert.deepEqual(await page.evaluate(() => [window.attempts.length, window.records.actions[0].pinned]), [1, false]);
    assert.ok(await warning.isHidden());
  });
}

test("Hub favorites: paths containing separators never pin or rename a different pair", async t => {
  const { page } = await home(t);
  await page.evaluate(() => {
    const action = "project diff";
    window.refresh([], [
      { action, bundlePath: "notes/A::B", comparePath: "C", pinned: false },
      { action, bundlePath: "notes/A", comparePath: "B::C", pinned: false },
    ]);
  });
  const pin = page.getByRole("button", { name: "Pin", exact: true });
  await pin.first().click();
  const flags = () => page.evaluate(() => window.records.actions.map(row => row.pinned));
  assert.deepEqual(await flags(), [true, false]);
  await pin.click();
  page.once("dialog", dialog => dialog.accept("Second pair"));
  await page.getByRole("button", { name: "Label" }).nth(1).click();
  assert.deepEqual(await page.evaluate(() => window.records.actions.map(row => row.favoriteLabel ?? "")), ["", "Second pair"]);
  await page.getByRole("button", { name: "Pinned" }).first().click();
  assert.deepEqual(await flags(), [false, true]);
  assert.equal(await page.locator("#favorite-action-list strong").innerText(), "Second pair");
});

for (const rejectRead of [false, true]) {
  test(`Hub history: unavailable storage never replaces the document ${rejectRead ? "error" : "receipt"} or retries`, async t => {
    const { page } = await home(t);
    const result = await page.evaluate(async rejectRead => {
      window.full = true;
      window.rejectRead = rejectRead;
      try {
        await window.view.runProjectBundleAction({
          action: "project inspect", command: "project_bundle_inspect", payload: { path: "note.kyuubiki" },
          outputTarget: msg => window.receipts.push(msg),
        });
        return "completed";
      } catch (error) { return error.message; }
    }, rejectRead);
    assert.equal(result, rejectRead ? "document not found" : "completed");
    assert.deepEqual(await page.evaluate(() => window.receipts), [rejectRead ? "Error: document not found" : "verified"]);
    assert.deepEqual(await page.evaluate(() => window.calls), ["project_bundle_inspect"]);
    assert.equal(await page.evaluate(() => window.attempts.length), 1);
    assert.equal(await page.evaluate(() => window.records.actions.length), 0);
    const warning = page.locator("#bundle-history-warning");
    assert.equal(await warning.isVisible(), true);
    await page.evaluate(() => {
      window.full = false;
      window.view.saveProjectBundleRecents({ action: "project inspect", bundlePath: "next" });
    });
    assert.equal(await warning.isVisible(), false);
    assert.deepEqual(await page.evaluate(() => window.records.actions.map(row => row.bundlePath)), ["next"]);
  });
}

for (const reply of ["selected", "same after editing", "cancelled", "failed", "programmatic"]) {
  test(`Hub picker: ${reply} late reply cannot replace a newer path, focus or feedback`, async t => {
    const { page } = await home(t);
    const path = page.locator("#project-bundle-path");
    const open = page.locator("#home-project-open");
    await path.fill(first);
    await page.evaluate(() => { window.holdPicker = true; });
    await open.click();
    assert.equal(await open.isDisabled(), true);
    if (reply === "programmatic") await path.evaluate((field, value) => { field.value = value; }, second);
    else await path.fill(second);
    if (reply === "same after editing") await path.fill(first);
    await path.focus();
    await page.evaluate(({ reply, other }) => {
      document.getElementById("home-project-feedback").textContent = "Current selection";
      if (reply === "failed") window.picker.reject(Error("Old picker failed"));
      else window.picker.resolve(reply === "cancelled" ? null : other);
    }, { reply, other });
    await page.waitForFunction(() => !document.getElementById("home-project-open").disabled);
    assert.equal(await path.inputValue(), reply === "same after editing" ? first : second);
    assert.equal(await page.evaluate(() => window.visits), 0);
    assert.equal(await page.locator("#home-project-feedback").textContent(), "Current selection");
    assert.equal(await page.locator(":focus").getAttribute("id"), "project-bundle-path");
    await page.evaluate(path => { window.holdPicker = false; window.picked = path; }, other);
    await open.click();
    assert.equal(await path.inputValue(), other);
    assert.equal(await page.evaluate(() => window.visits), 1);
    assert.equal(await page.locator(":focus").getAttribute("id"), "bundles-action-inspect");
  });
}

test("Hub picker: editing a confirmed choice retires its ready hint even after a locale refresh", async t => {
  const { page } = await home(t);
  await page.locator('[data-projects-pane="bundles"]').evaluate(pane => pane.classList.remove("hidden"));
  await page.evaluate(path => { window.picked = path; }, first);
  await page.locator("#bundles-action-browse").click();
  const feedback = page.locator("#bundle-feedback");
  assert.equal(await feedback.getAttribute("data-bundle-copy"), "ready");
  await page.locator("#project-bundle-path").fill(second);
  await page.evaluate(async () => (await import("./hub-bundle-creation.js")).renderBundleCreationCopy("zh"));
  assert.equal(await feedback.textContent(), "");
  assert.equal(await feedback.getAttribute("data-bundle-copy"), null);
});

test("Hub creation: the Chinese warning for an unconfirmed destination shows no raw response", async t => {
  const { page } = await home(t, "zh");
  await page.evaluate(() => {
    window.picked = "/notes";
    window.reply = JSON.stringify({ created: true, path: "/other/unrelated.kyuubiki" });
  });
  await page.locator("#project-bundle-path").fill("/notes/previous.kyuubiki");
  const trigger = page.locator("#home-project-create");
  const dialog = page.locator("#bundle-create-dialog");
  const name = page.locator("#bundle-create-name");
  await trigger.click();
  await name.fill("草稿");
  await page.locator("#bundle-create-browse").click();
  await page.locator("#bundle-create-submit").click();
  const warning = page.locator("#bundle-create-error");
  await warning.waitFor();
  assert.equal(await dialog.isVisible(), true);
  const message = await warning.innerText();
  assert.match(message, /未能确认.*检查目标文件/);
  assert.doesNotMatch(message, /other|unrelated|created/);
  assert.equal(await name.inputValue(), "草稿");
  assert.equal(await page.locator("#bundle-create-directory").inputValue(), "/notes");
  assert.equal(await page.locator("#project-bundle-path").inputValue(), "/notes/previous.kyuubiki");
  assert.deepEqual(await page.evaluate(() => window.receipts), [message]);
  assert.equal(await page.evaluate(() => window.calls.length), 1);
  assert.equal(await page.evaluate(() => window.attempts.length), 0);
  await page.locator("#bundle-create-cancel").click();
  assert.equal(await trigger.evaluate(el => el === document.activeElement), true);
  await trigger.click();
  assert.equal(await name.inputValue(), "草稿");
  assert.equal(await page.evaluate(() => window.calls.length), 1);
});

test("Hub creation: cancelling either chooser preserves fields; a confirmed create survives lost history", async t => {
  const { page } = await home(t);
  const path = page.locator("#project-bundle-path");
  await path.fill("/notes/previous.kyuubiki");
  await page.locator("#home-project-open").click();
  assert.equal(await path.inputValue(), "/notes/previous.kyuubiki");
  await page.locator("#home-project-create").click();
  await page.locator("#bundle-create-name").fill("Next");
  await page.locator("#bundle-create-browse").click();
  assert.equal(await page.locator("#bundle-create-directory").inputValue(), "/notes/");
  assert.equal(await page.locator("#bundle-create-target").textContent(), "/notes/Next.kyuubiki");
  assert.deepEqual(await page.evaluate(() => window.calls), []);
  await page.evaluate(() => {
    window.full = true;
    window.reply = JSON.stringify({ created: true, path: "/notes/Next.kyuubiki" });
  });
  await page.locator("#bundle-create-submit").click();
  await page.locator("#bundle-create-dialog").waitFor({ state: "hidden" });
  assert.equal(await path.inputValue(), "/notes/Next.kyuubiki");
  assert.match(await page.locator("#bundle-feedback").innerText(), /selected/i);
  assert.match(await page.locator("#bundle-history-warning").innerText(), /history/i);
  assert.equal(await page.locator(":focus").getAttribute("id"), "bundles-action-inspect");
  assert.deepEqual(await page.evaluate(() => window.calls), ["guarded_mutation_action"]);
  assert.equal(await page.evaluate(() => window.attempts.length), 1);
});

for (const change of ["A-B", "A-B-A", "a round trip to another page"]) {
  test("Hub creation: a late success cannot reselect after " + change, async t => {
    const { page } = await home(t);
    const path = page.locator("#project-bundle-path");
    const previous = "/notes/previous.kyuubiki";
    const created = "/notes/Next.kyuubiki";
    const newer = "/notes/other.kyuubiki";
    await path.fill(previous);
    await page.locator("#home-project-create").click();
    await page.locator("#bundle-create-name").fill("Next");
    await page.evaluate(() => { window.holdCreate = true; });
    await page.locator("#bundle-create-submit").click();
    await page.waitForFunction(() => typeof window.creationReceipt === "function");
    // Another host action owns the current selection while the modal awaits disk.
    const navigation = change === "a round trip to another page";
    const edits = navigation ? [] : change === "A-B-A" ? [newer, previous] : [newer];
    await path.evaluate((element, { edits, navigation, created }) => {
      if (navigation) window.visits += 2;
      for (const value of edits) {
        element.value = value;
        element.dispatchEvent(new Event("input", { bubbles: true }));
      }
      window.creationReceipt(JSON.stringify({ created: true, path: created }));
    }, { edits, navigation, created });
    await page.locator("#bundle-create-dialog").waitFor({ state: "hidden" });
    assert.equal(await path.inputValue(), edits.at(-1) ?? previous);
    assert.equal(await page.locator("#bundle-feedback").getAttribute("data-bundle-copy"), null);
    assert.equal(await page.evaluate(() => window.visits), navigation ? 2 : 0);
    assert.notEqual(await page.locator(":focus").getAttribute("id"), "bundles-action-inspect");
    assert.equal(await page.locator("#bundle-result-details").evaluate(el => el.open), true);
    assert.deepEqual(await page.evaluate(() => window.receipts.map(text => JSON.parse(text))), [{ created: true, path: created }]);
    assert.deepEqual(await page.evaluate(() => window.calls), ["guarded_mutation_action"]);
    assert.deepEqual(await page.evaluate(() => window.attempts.map(item => item.actions[0].bundlePath)), [created]);
    await page.locator("#home-project-create").click();
    assert.equal(await page.locator("#bundle-create-name").inputValue(), "");
    await page.locator("#bundle-create-cancel").click();
    assert.equal(await page.evaluate(() => window.calls.length), 1);
  });
}

for (const reselect of [false, true]) {
  test("Hub creation: raw path completion " + (reselect ? "respects reselection" : "selects a confirmed name"), async t => {
    const { page } = await home(t);
    const path = page.locator("#project-bundle-path");
    const supplied = "/notes/Draft";
    const created = supplied + ".kyuubiki";
    await path.fill(supplied);
    await page.evaluate(() => {
      window.holdCreate = true;
      window.action = window.createFromField();
    });
    await page.waitForFunction(() => typeof window.creationReceipt === "function");
    if (reselect) {
      await path.fill("/notes/another");
      await path.fill(supplied);
    }
    const outcome = await page.evaluate(created => {
      window.creationReceipt(JSON.stringify({ created: true, path: created }));
      return window.action;
    }, created);
    assert.equal(outcome.status, "completed");
    assert.equal(await path.inputValue(), reselect ? supplied : created);
    assert.deepEqual(await page.evaluate(() => window.attempts.map(item => item.actions[0].bundlePath)), [created]);
    assert.deepEqual(await page.evaluate(() => window.calls), ["guarded_mutation_action"]);
  });
}

const noteAction = name => ({
  action: "project inspect", bundlePath: name, executedAt: "2026-01-01T00:00:00Z",
});

for (const picker of ["recent path", "restored action"]) {
  test(`Hub history: ${picker} keeps ownership when the user returns to the original path`, async t => {
    const { page } = await home(t);
    const path = page.locator("#project-bundle-path");
    const open = page.locator("#bundles-action-browse");
    const feedback = page.locator("#bundle-feedback");
    await page.locator('[data-projects-pane="bundles"]').evaluate(el => el.classList.remove("hidden"));
    await page.evaluate(({ first, second, rows }) => {
      window.refresh([first, second], rows);
      window.picked = first;
    }, { first, second, rows: [noteAction(first), noteAction(second)] });
    await open.click();
    assert.equal(await feedback.getAttribute("data-bundle-copy"), "ready");
    await page.evaluate(() => { window.holdPicker = true; });
    await open.click();
    assert.equal(await open.isDisabled(), true);
    const buttons = page.locator(picker === "recent path"
      ? "#recent-bundle-list button" : "#recent-action-list .hub-history-item__summary");
    for (const choice of [second, first]) {
      await buttons.filter({ hasText: choice }).click();
      assert.equal(await path.inputValue(), choice);
    }
    await page.evaluate(value => window.picker.resolve(value), other);
    await page.waitForFunction(() => !document.getElementById("bundles-action-browse").disabled);
    assert.equal(await path.inputValue(), first);
    assert.equal(await feedback.getAttribute("data-bundle-copy"), null);
    assert.equal(await feedback.textContent(), "");
    assert.deepEqual(await page.evaluate(() => window.calls), []);
    assert.equal(await page.evaluate(() => window.attempts.length), 0);
  });
}

async function importHistory(page, actions) {
  await page.locator("#history-import-input").setInputFiles({
    name: "notes.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ actions })),
  });
  await page.waitForFunction(() => !document.querySelector("#history-import-input").files.length);
  return page.evaluate(() => ({ message: document.querySelector("#bundle-history-warning").innerText, writes: window.attempts.length }));
}

test("Hub history: import counts only changed entries and empty or repeated imports never write", async t => {
  const { page } = await home(t);
  await page.evaluate(row => window.refresh([], [row]), noteAction(first));
  const skipped = "History entries added or updated: 0.";
  assert.deepEqual(await importHistory(page, []), { message: skipped, writes: 0 });
  const two = [noteAction(second), noteAction(second)];
  assert.deepEqual(await importHistory(page, two), { message: "History entries added or updated: 1.", writes: 1 });
  assert.deepEqual(await importHistory(page, two), { message: skipped, writes: 1 });
  assert.deepEqual(await importHistory(page, [{ ...noteAction(second), note: "new" }]),
    { message: "History entries added or updated: 1.", writes: 2 });
  assert.equal(await page.evaluate(() => window.records.actions[0].note), "new");
});

test("Hub history: a full set of local favorites rejects import without claiming or writing additions", async t => {
  const { page } = await home(t);
  const rows = Array.from({ length: 8 }, (_, i) => ({ ...noteAction("Local-" + i), pinned: true }));
  await page.evaluate(rows => window.refresh([], rows), rows);
  assert.deepEqual(await importHistory(page, [noteAction(first)]),
    { message: "History entries added or updated: 0.", writes: 0 });
  assert.deepEqual(await page.evaluate(() => window.records.actions), rows);
});

test("Hub history: a pending file read cannot resurrect history after the user clears it", async t => {
  const { page } = await home(t);
  await page.evaluate(row => {
    window.refresh([], [row]);
    const input = document.querySelector("#history-import-input");
    const file = new File([""], "old.json");
    file.text = () => new Promise(resolve => { window.finishRead = resolve; });
    const data = new DataTransfer();
    data.items.add(file);
    input.files = data.files;
    input.dispatchEvent(new Event("change"));
  }, noteAction(first));
  await page.locator("#bundles-history-clear").click();
  await page.evaluate(row => window.finishRead(JSON.stringify({ actions: [row] })), noteAction(second));
  await page.waitForFunction(() => !document.querySelector("#history-import-input").files.length);
  assert.deepEqual(await page.evaluate(() => window.records.actions), []);
  assert.equal(await page.evaluate(() => window.attempts.length), 1);
  assert.deepEqual(await page.evaluate(() => window.receipts), ["cleared recent action history"]);
});

test("Hub history: an earlier read failure cannot hide a successful later import", async t => {
  const { page } = await home(t);
  await page.evaluate(() => {
    const input = document.querySelector("#history-import-input");
    const file = new File([""], "older.json");
    file.text = () => new Promise((_, reject) => { window.failRead = reject; });
    const data = new DataTransfer();
    data.items.add(file);
    input.files = data.files;
    input.dispatchEvent(new Event("change"));
  });
  const result = await importHistory(page, [noteAction(second)]);
  assert.equal(result.writes, 1);
  await page.evaluate(() => window.failRead(Error("old file closed")));
  assert.equal(await page.locator("#bundle-history-warning").innerText(), result.message);
  assert.deepEqual(await page.evaluate(() => window.receipts), []);
  assert.deepEqual(await page.evaluate(() => window.records.actions.map(row => row.bundlePath)), [second]);
});

async function inventory(t) {
  const tabs = ["wizard", "setup", "integrity", "updates", "services", "remote", "release", "output"];
  const page = await mount(t, "installer-gui", ["installer-overview", "installer-overview-copy", "installer-panel-sections"],
    tabs.map(tab => '<button class="sidebar-tab" data-tab="' + tab + '"><span></span></button>').join("") +
    '<div data-panel="overview"><button id="other">Outside</button><div id="inventory-runtimes"></div>' +
    '<output id="inventory-runtime-count"></output><div id="inventory-packages"></div>' +
    '<span id="inventory-channel"></span><output id="inventory-package-count"></output>' +
    '<div class="inventory-tasks"><div id="inventory-tasks"></div></div></div>');
  await page.evaluate(tabs => {
    const view = window.panel.mountInstallerOverview({ navigate: () => {} });
    window.report = { active_version: "C", previous_version: "B", installed_versions: ["C", "B", "A"] };
    window.showVersions = view.renderRuntime;
    window.changeLanguage = locale => view.localize(locale, { tabs });
    window.reads = [];
    window.refresh = window.panel.inventoryReader(
      () => new Promise((resolve, reject) => window.reads.push({ resolve, reject })),
      window.panel.runtimeInventory, () => {}, window.showVersions,
    );
    window.showVersions(window.report);
  }, tabs);
  return { page, list: page.locator("#inventory-runtimes"), summary: page.locator("summary") };
}

test("Installer overview: expanding history survives loading and an explicit retry, never old content", async t => {
  const { page, list, summary } = await inventory(t);
  const expanded = () => list.locator("details").evaluate(el => el.open);
  assert.equal(await expanded(), false);
  await summary.click();
  assert.equal(await expanded(), true);
  await page.locator("#other").focus();
  await page.evaluate(() => { window.pending = window.refresh().catch(() => "failed"); });
  assert.equal(await list.locator('[data-state="loading"]').count(), 1);
  assert.equal(await list.locator(".inventory-row").count(), 0);
  await page.evaluate(async () => {
    window.reads[0].reject(new Error("not available"));
    await window.pending;
  });
  assert.equal(await list.locator('[data-state="unavailable"]').count(), 1);
  assert.equal(await list.locator(".inventory-row").count(), 0);
  await page.evaluate(async () => {
    const ready = window.refresh();
    window.reads[1].resolve({ ...window.report, installed_versions: ["C", "B", "D"] });
    await ready;
  });
  assert.equal(await expanded(), true);
  assert.deepEqual(await list.locator("strong").allTextContents(), ["Kyuubiki C", "Kyuubiki B", "Kyuubiki D"]);
  assert.equal(await page.locator(":focus").getAttribute("id"), "other");
  await summary.click();
  await page.evaluate(() => { window.showVersions(undefined); window.showVersions(window.report); });
  assert.equal(await expanded(), false);
});

test("Installer overview: localized history keeps keyboard focus on the same disclosure", async t => {
  const { page, summary } = await inventory(t);
  await summary.press("Enter");
  await page.evaluate(() => window.changeLanguage("zh"));
  assert.match(await summary.innerText(), /其他版本/);
  assert.equal(await summary.evaluate(el => document.activeElement === el), true);
  await page.keyboard.press("Enter");
  assert.equal(await page.locator("details").evaluate(el => el.open), false);
});

async function sections(t, names = ["first", "second"]) {
  const page = await mount(t, "installer-gui", ["installer-panel-sections"],
    '<div id="tabs"><div class="section-header"></div><article id="first">A</article>' +
    '<article id="second" style="height:800px">Notes</article></div><style>section{height:80px;overflow:auto}</style>');
  await page.evaluate(names => {
    const root = document.querySelector("#tabs");
    for (const name of names.slice(2)) root.append(Object.assign(document.createElement("article"), { id: name }));
    window.panel.mountInstallerPanelSections(root, {
      label: "Notes", sections: names.map(name => ({ name, label: name, anchors: ["#" + name] })),
    });
  }, names);
  const tab = page.getByRole("tab", { name: "second" });
  await tab.click();
  const body = page.getByRole("tabpanel", { name: "second" });
  await body.evaluate(el => { el.scrollTop = 240; });
  return { page, tab, body };
}

test("Installer sections: reselecting the current tab does not throw away the reading position", async t => {
  const { tab, body } = await sections(t);
  assert.equal(await body.evaluate(el => el.scrollTop), 240);
  await tab.click();
  assert.equal(await body.evaluate(el => el.scrollTop), 240);
  await tab.press("End");
  assert.equal(await body.evaluate(el => el.scrollTop), 240);
  await tab.press("Home");
  assert.equal(await body.isVisible(), false);
});

test("Installer sections: an obsolete section reference must not hide the whole panel", async t => {
  const { page, body, tab } = await sections(t);
  await page.evaluate(() => window.panel.activateSection(document.querySelector("#tabs"), "retired"));
  assert.equal(await body.isVisible(), true);
  assert.equal(await tab.getAttribute("aria-selected"), "true");
  assert.equal(await tab.getAttribute("tabindex"), "0");
  assert.equal(await body.evaluate(el => el.scrollTop), 240);
  await tab.press("ArrowLeft");
  assert.equal(await page.getByRole("tabpanel", { name: "first" }).isVisible(), true);
});

test("Installer sections: only actual changes notify the visible-section observer", async t => {
  const { page, tab } = await sections(t);
  await page.evaluate(() => {
    window.changes = [];
    const root = document.querySelector("#tabs");
    new MutationObserver(() => window.changes.push(root.dataset.activeInstallerSection))
      .observe(root, { attributeFilter: ["data-active-installer-section"] });
  });
  await tab.click();
  await tab.press("End");
  await tab.press("Home");
  assert.deepEqual(await page.evaluate(() => window.changes), ["first"]);
});

test("Installer sections: keyboard skips disabled tabs and missing panels in both directions", async t => {
  const { page, tab } = await sections(t, ["first", "second", "blocked", "retired"]);
  await page.getByRole("tab", { name: "blocked" }).evaluate(el => { el.disabled = true; });
  await page.locator("#tabs-retired-section").evaluate(el => el.remove());
  await tab.press("ArrowRight");
  assert.equal(await page.locator(":focus").innerText(), "first");
  await page.keyboard.press("ArrowLeft");
  assert.equal(await page.locator(":focus").innerText(), "second");
  await page.keyboard.press("End");
  assert.equal(await page.locator(":focus").innerText(), "second");
  assert.equal(await tab.getAttribute("aria-selected"), "true");
  assert.equal(await page.getByRole("tabpanel", { name: "second" }).isVisible(), true);
});

for (const inline of [false, true]) {
  for (const exit of ["palette", "settings", "resize"]) {
    test("Toolbar focus survives " + exit + " from " + (inline ? "inline" : "floating") + " menu", async t => {
      const page = await mount(t, "desktop-shared", ["command-palette", "platform", "action-menu", "desktop-preferences"],
        '<label data-desktop-language-field="Notes">Language<select><option>English</option></select></label>' +
        '<button data-command-trigger></button><div><button id="main">Notes</button>' +
        '<details data-action-menu><summary>More</summary><div><button>Other</button></div></details></div>' +
        '<button id="next">Next</button>');
      await page.evaluate(async inline => {
        const { mountShellActionMenus } = await import("./action-menu.js");
        await import("./desktop-preferences.js");
        if (inline) Object.defineProperty(HTMLElement.prototype, "showPopover", { value: undefined });
        mountShellActionMenus();
        window.panel.mountCommandPalette(document.querySelector("[data-command-trigger]"), () => []);
      }, inline);
      const menu = page.getByRole("menu");
      for (const source of ["#main", "summary"]) {
        const origin = page.locator(source);
        if (source === "#main") await origin.press("Shift+F10");
        else await origin.click();
        await menu.waitFor();
        if (exit !== "resize") {
          const dialog = page.locator(exit === "palette" ? "#command-palette" : "#desktop-settings");
          await page.keyboard.press(exit === "palette" ? "Control+Shift+p" : "Control+,");
          await dialog.waitFor();
          await page.keyboard.press("Escape");
          await dialog.waitFor({ state: "hidden" });
        } else {
          await page.setViewportSize({ width: source === "#main" ? 640 : 500, height: 440 });
        }
        await menu.waitFor({ state: "hidden" });
        assert.ok(await origin.evaluate(el => el === document.activeElement), source);
      }
      await page.locator("summary").click();
      await menu.waitFor();
      await page.locator("#next").focus();
      await menu.waitFor({ state: "hidden" });
      assert.equal(await page.locator(":focus").getAttribute("id"), "next");
      // Focus may move in the same turn as the click, before native details.toggle.
      await page.evaluate(async () => {
        document.querySelector("summary").click();
        document.getElementById("next").focus();
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      assert.equal(await page.locator("details").evaluate(el => el.open), false);
      assert.equal(await page.locator(":focus").getAttribute("id"), "next");
    });
  }
}

test("Toolbar focus: scrolling a floating menu away keeps the origin without undoing the scroll", async t => {
  const page = await mount(t, "desktop-shared", ["action-menu"],
    '<section style="height:180px;overflow:auto"><div style="height:52px"></div>' +
    '<div><button id="main">Notes</button><details data-action-menu><summary>More</summary>' +
    '<div><button>Other</button></div></details></div><div style="height:300px"></div></section>');
  await page.evaluate(() => window.panel.mountShellActionMenus());
  await page.locator("#main").press("Shift+F10");
  await page.getByRole("menu").waitFor();
  await page.locator("section").evaluate(el => el.scrollTop = 18);
  await page.getByRole("menu").waitFor({ state: "hidden" });
  assert.equal(await page.locator("section").evaluate(el => el.scrollTop), 18);
  assert.equal(await page.locator(":focus").getAttribute("id"), "main");
});

async function offlineSettings(t) {
  const page = await mount(t, "workbench-gui", ["shared/desktop-preferences", "shared/editor-preferences", "shared/platform"],
    '<label data-desktop-language-field="Workbench">Language<select id="language"><option>English</option></select></label>' +
    '<div data-desktop-settings-field hidden>Mode: local</div><iframe title="Text editor"></iframe>');
  await page.evaluate(async () => {
    const { mountEditorPreferences } = await import("./shared/editor-preferences.js");
    const frame = document.querySelector("iframe");
    window.panel.desktopSettings.bindFields((section, show) =>
      mountEditorPreferences(frame, section, show, location.origin));
    window.refresh = () => frame.dispatchEvent(new Event("load"));
    window.display = () => window.dispatchEvent(new MessageEvent("message", {
      source: frame.contentWindow, origin: location.origin,
      data: { type: "kyuubiki:editor-preferences/v1", action: "display", theme: "linen", hints: true,
        themeLabel: "Theme", hintsLabel: "Hints", hintsHelp: "Show hints",
        themes: { linen: "Linen", marine: "Marine", graphite: "Graphite" } },
    }));
  });
  await page.locator("#desktop-settings-open").press("Enter");
  await page.evaluate(() => window.display());
  await page.locator("#editor-theme").waitFor();
  return page;
}

for (const id of ["editor-theme", "editor-shortcut-hints"]) {
  test("Workbench settings: refreshed editor restores keyboard focus to " + id, async t => {
    const page = await offlineSettings(t);
    await page.locator("#language").press("Tab");
    if (id !== "editor-theme") await page.keyboard.press("Tab");
    const focused = () => page.evaluate(() => document.activeElement.id || document.activeElement.tagName);
    assert.equal(await focused(), id);
    await page.evaluate(() => window.refresh());
    assert.equal(await page.locator("#editor-theme").isVisible(), false);
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    assert.equal(await page.locator("#desktop-settings").evaluate(el => el.contains(document.activeElement)), true);
    await page.evaluate(() => window.display());
    assert.equal(await focused(), id);
    await page.evaluate(() => window.refresh());
    await page.locator("#language").focus();
    await page.evaluate(() => window.display());
    assert.equal(await focused(), "language", "a late display must respect a newer user choice");
  });
}

test("Workbench settings: local details stay visible without an editor and reopening retires old focus", async t => {
  const page = await offlineSettings(t);
  await page.locator("#editor-theme").focus();
  await page.evaluate(() => window.refresh());
  assert.equal(await page.locator("[data-desktop-settings-field]").isVisible(), true);
  await page.keyboard.press("Escape");
  await page.locator("#desktop-settings").waitFor({ state: "hidden" });
  await page.keyboard.press("Enter");
  await page.locator("#desktop-settings").waitFor();
  await page.evaluate(() => window.display());
  assert.equal(await page.locator(":focus").getAttribute("id"), "language");
});

async function palette(t, shell = "desktop-shared") {
  const prefix = shell === "desktop-shared" ? "" : "shared/";
  const page = await mount(t, shell, [prefix + "command-palette", prefix + "platform"],
    '<button data-command-trigger></button><button id="a">Notes</button><button id="b">Library</button>');
  await page.evaluate(() => {
    window.requests = [];
    const host = { invoke: (key, input) => new Promise((resolve, reject) => {
      window.requests.push({ key, input, resolve, reject });
    }) };
    window.panel.mountShellPalette(host, ["a", "b"].map(page => ({ page, button: document.getElementById(page) })));
  });
  const trigger = page.locator("[data-command-trigger]");
  const box = page.getByRole("combobox");
  await trigger.click();
  await box.waitFor();
  return { page, box, trigger, requests: () => page.evaluate(() => window.requests.map(req => req.input.page)) };
}

test("Shell commands: a destination disabled after search cannot be invoked by Enter", async t => {
  const { page, box, requests } = await palette(t);
  await box.fill("Notes");
  await page.locator("#a").evaluate(el => { el.disabled = true; });
  await box.press("Enter");
  assert.deepEqual(await requests(), []);
  assert.equal(await box.isVisible(), true);
  await box.fill("Library");
  await box.press("Enter");
  assert.deepEqual(await requests(), ["b"]);
});

test("Shell commands: disabled parent, detached item or disabled fieldset never invoke a child tab", async t => {
  const page = await mount(t, "desktop-shared", ["command-palette", "platform"],
    '<button data-command-trigger></button><button id="page">Files</button><fieldset><button id="tab">Notes</button></fieldset>');
  await page.evaluate(() => {
    window.calls = [];
    window.panel.mountShellPalette({ invoke: async key => window.calls.push(key) }, [
      { page: "files", button: document.querySelector("#page") },
      { page: "files", tab: "notes", button: document.querySelector("#tab") },
    ]);
  });
  const box = page.getByRole("combobox");
  await page.locator("[data-command-trigger]").click();
  await box.fill("Notes");
  await page.locator("#page").evaluate(el => { el.disabled = true; });
  await box.press("Enter");
  await page.evaluate(() => {
    document.querySelector("#page").disabled = false;
    document.querySelector("fieldset").disabled = true;
  });
  await box.press("Enter");
  await page.evaluate(() => {
    document.querySelector("fieldset").disabled = false;
    document.querySelector("#tab").remove();
  });
  await box.press("Enter");
  assert.deepEqual(await page.evaluate(() => window.calls), []);
  assert.equal(await box.isVisible(), true);
});

test("Shell commands: Escape retires the old dialog while a reply is pending", async t => {
  const { page, box, trigger, requests } = await palette(t);
  await box.press("Enter");
  await box.press("Enter");
  assert.deepEqual(await requests(), ["a"]);
  await box.press("Escape");
  await page.locator("dialog").waitFor({ state: "hidden" });
  await trigger.click();
  assert.equal(await box.isVisible(), true);
  await box.fill("Library");
  await box.press("Enter");
  await page.evaluate(() => window.requests[0].resolve());
  assert.equal(await box.isVisible(), true);
  assert.equal(await box.isEditable(), false);
  await box.press("Enter");
  assert.deepEqual(await requests(), ["a", "b"]);
  await page.evaluate(() => window.requests[1].resolve());
  await page.locator("dialog").waitFor({ state: "hidden" });
  assert.equal(await page.locator(":focus").getAttribute("id"), "b");
});

for (const shell of ["hub-gui", "installer-gui", "workbench-gui"]) {
  test(`${shell} commands: only the current dialog can report failure and offer an explicit retry`, async t => {
    const { page, box, trigger, requests } = await palette(t, shell);
    const status = page.getByRole("status");
    await box.press("Enter");
    await box.press("Escape");
    await page.locator("dialog").waitFor({ state: "hidden" });
    await trigger.click();
    await box.fill("Library");
    await box.press("Enter");
    const reject = index => page.evaluate(i => window.requests[i].reject(new Error("old reply")), index);
    await reject(0);
    assert.equal(await status.textContent(), "");
    assert.equal(await box.isEditable(), false);
    await box.press("Enter");
    assert.deepEqual(await requests(), ["a", "b"]);
    await reject(1);
    assert.ok((await status.textContent()).trim());
    assert.equal(await box.isEditable(), true);
    assert.deepEqual(await requests(), ["a", "b"]);
    await box.press("Enter");
    assert.deepEqual(await requests(), ["a", "b", "b"]);
    await page.evaluate(() => window.requests[2].resolve());
    await page.locator("dialog").waitFor({ state: "hidden" });
    assert.equal(await page.locator(":focus").getAttribute("id"), "b");
  });
}
