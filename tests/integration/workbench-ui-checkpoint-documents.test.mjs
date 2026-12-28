// Synthetic document IDs, connectivity and library replies. The Workbench
// panel, recovery references and IndexedDB transactions run in real browsers.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { launchIntegrationBrowser } from "./playwright-browser.shared.mjs";
import { chromium, loadPanel } from "./workbench-checkpoint-documents.shared.mjs";
import { checkpointReply } from "./checkpoint-receipt.shared.mjs";

function documentReplies(letter) {
  const operation = letter === "A" ? "model" : "version";
  const parent = "collection-river-2026-" + letter, request = "article-save-attempt-" + letter;
  const entry = { status: "committed", project_id: operation === "model" ? parent : "documents",
    model_id: operation === "version" ? parent : "article-17", version_id: "draft-08-" + letter };
  const committed = checkpointReply(operation, parent, request, entry);
  const prior = { ...entry, version_id: "draft-07-" + letter };
  return [request, {
    committed, missing: entry,
    changed: checkpointReply(operation, parent, request, prior),
    wrongVersion: { ...committed, version_id: prior.version_id },
    otherRequest: checkpointReply(operation, parent, "article-other-attempt-" + letter, prior),
    deleted: checkpointReply(operation, parent, request, { ...entry, status: "deleted" }),
  }];
}

test("document receipts: cold reopen keeps the right target and never replays a save", { timeout: 45000 }, async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "kyuubiki-receipts-"));
  const file = pathToFileURL(path.join(dir, "index.html"));
  const profile = path.join(dir, "browser");
  const extraRequests = [], errors = [];
  let context;
  t.after(async () => {
    await context?.close();
    await rm(dir, { recursive: true, force: true });
  });
  await writeFile(file, '<!doctype html><meta charset="utf-8"><title>Document library</title><main></main>');

  async function start() {
    context = await launchIntegrationBrowser({
      launch: options => chromium.launchPersistentContext(profile, { ...options, offline: true,
        serviceWorkers: "block", viewport: { width: 320, height: 800 } }),
    });
    const page = context.pages()[0];
    page.setDefaultTimeout(6000);
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", req => { if (req.url() !== file.href) extraRequests.push(req.resourceType()); });
    await page.goto(file.href);
    await loadPanel(page);
    await page.evaluate(replies => { window.documentReplies = replies; },
      Object.fromEntries(["A", "B"].map(documentReplies)));
    return page;
  }

  const seed = await start();
  await seed.evaluate(async () => {
    const { createCheckpointJournal, checkpointDigest } = parts["checkpoint-journal"];
    const journal = createCheckpointJournal(), scope = await checkpointDigest("documents");
    for (const [index, operation] of ["model", "version"].entries()) {
      const letter = index ? "B" : "A";
      await journal.reserve({ operation, scope, key: letter.toLowerCase().repeat(64), createdAt: 1800000000000,
        requestId: "article-save-attempt-" + letter, parentId: "collection-river-2026-" + letter });
    }
  });
  await context.close();
  const page = await start();
  const initial = await page.evaluate(async () => {
    const { createCheckpointJournal } = parts["checkpoint-journal"];
    const { createCheckpointRecovery } = parts["checkpoint-recovery"];
    const { CheckpointRecoveryPanel } = parts["checkpoint-recovery-panel"];
    const root = ReactDOM.createRoot(document.querySelector("main"));
    window.actions = [];
    window.mode = "committed";
    const journal = createCheckpointJournal();
    window.recovery = createCheckpointRecovery({
      journal, scope: () => "documents",
      async lookup(operation, parent, id) {
        if (mode === "failed") throw new Error("private response text");
        if (mode === "delayed") await new Promise(resolve => { window.release = resolve; });
        if (mode === "unknown") return { checkpoint: { status: "unknown" } };
        return { checkpoint: documentReplies[id][mode === "delayed" ? "committed" : mode] };
      },
    });
    const invoke = async (action, payload) => {
      if (action === "model/listPendingSaves") {
        if (mode === "unreadable") throw new Error("private journal text");
        return { pending: await recovery.list() };
      }
      actions.push(action);
      if (action !== "model/checkPendingSave") throw new Error("unexpected write or open");
      const result = recovery.check(payload.key);
      if (mode === "delayed") window.returned = result;
      return { checkpoint: await result };
    };
    window.mount = (offline, language = "en") => root.render(React.createElement(CheckpointRecoveryPanel, {
      language, invoke, refreshOfflineHealth: offline ? async () => { actions.push("refresh"); } : undefined,
      labels: { tabs: { projects: "Projects", models: "Models" }, versions: "Versions",
        refresh: "Refresh", offline: "Offline", clusterHealth: "Connection" },
    }));
    mount(true);
    return recovery.list();
  });
  assert.deepEqual(initial.map(row => row.requestId), ["article-save-attempt-A", "article-save-attempt-B"]);
  const panel = page.locator("[data-checkpoint-recovery-panel]");
  await panel.locator("summary").click();
  const record = panel.locator("[data-checkpoint-recovery-record]");
  const selector = panel.getByRole("combobox");
  const button = name => panel.getByRole("button", { name, exact: true });
  const check = button("Check receipt");
  const status = value => panel.locator(`[data-checkpoint-recovery-status="${value}"]`).waitFor();
  const enabled = async (open, clear) => {
    assert.equal(await button("Open saved version").isEnabled(), open);
    assert.equal(await button("Clear confirmed receipt").isEnabled(), clear);
  };
  const ids = () => record.locator("dd").allTextContents();
  assert.deepEqual(await ids(), [initial[0].parentId]);
  assert.match(await panel.innerText(), /New model/);
  assert.match(await selector.locator("option:checked").innerText(), new RegExp(initial[0].key.slice(0, 8)));
  await enabled(false, false);
  assert.doesNotMatch(await panel.innerText(), /Not yet confirmed/);
  await button("Refresh").click();
  await page.evaluate(() => mount(false));
  await check.waitFor();
  assert.deepEqual(await page.evaluate(() => actions), ["refresh"]);

  for (const mode of ["wrongVersion", "otherRequest", "missing"]) {
    await page.evaluate(value => { window.mode = value; }, mode);
    await check.click();
    const alert = panel.getByRole("alert");
    await alert.waitFor();
    assert.match(await alert.innerText(), mode === "missing" ? /check the library service version/ : /does not match the original save/);
    assert.deepEqual(await ids(), [initial[0].parentId]);
    await enabled(false, false);
    assert.deepEqual(await page.evaluate(() => recovery.list()), initial);
  }
  await page.evaluate(() => { window.mode = "committed"; });
  await check.click();
  await status("committed");
  assert.deepEqual(await ids(), [initial[0].parentId, "article-17", "draft-08-A"]);
  await enabled(true, true);
  await page.evaluate(() => { window.mode = "changed"; });
  await check.click();
  await panel.getByRole("alert").waitFor();
  assert.match(await panel.getByRole("alert").innerText(), /does not match the original save/);
  await enabled(false, false);
  assert.deepEqual(await ids(), [initial[0].parentId]);
  await selector.selectOption(initial[1].key);
  await status("unchecked");
  assert.match(await panel.innerText(), /New version/);
  assert.match(await selector.locator("option:checked").innerText(), new RegExp(initial[1].key.slice(0, 8)));
  assert.deepEqual(await ids(), [initial[1].parentId]);
  await enabled(false, false);
  for (const result of ["unknown", "deleted", "failed"]) {
    await page.evaluate(value => { window.mode = value; }, result);
    await check.click();
    if (result === "failed") {
      const alert = panel.getByRole("alert");
      await alert.waitFor();
      assert.match(await alert.innerText(), /Check again before saving/);
      assert.doesNotMatch(await panel.innerText(), /private response text/);
    } else await status(result);
    await enabled(false, result === "deleted");
    assert.deepEqual(await ids(), result === "deleted"
      ? ["documents", initial[1].parentId, "draft-08-B"] : [initial[1].parentId]);
  }

  await page.evaluate(() => { window.mode = "delayed"; });
  await check.click();
  await page.waitForFunction(() => Boolean(window.release));
  await status("checking");
  assert.match(await panel.getByRole("status").innerText(), /Checking receipt/);
  assert.equal(await selector.isDisabled(), true);
  assert.equal(await check.isDisabled(), true);
  await enabled(false, false);
  await page.evaluate(() => mount(true));
  await button("Refresh").waitFor();
  // After reconnect, offline-only disabled buttons must not hide a stale result.
  assert.equal(await page.evaluate(async () => {
    window.release();
    return (await window.returned).version_id;
  }), "draft-08-B");
  await page.evaluate(() => mount(false));
  await check.waitFor();
  await status("unchecked");
  await enabled(false, false);
  assert.deepEqual(await ids(), [initial[1].parentId]);

  await page.evaluate(() => {
    window.mode = "unreadable";
    window.dispatchEvent(new Event("kyuubiki-checkpoint-journal"));
  });
  await panel.getByRole("alert").waitFor();
  assert.doesNotMatch(await panel.innerText(), /private journal text/);
  assert.match(await panel.locator("summary").innerText(), /\?\/64/);
  assert.equal(await selector.count(), 0);
  await page.evaluate(() => { window.mode = "committed"; });
  await button("Refresh").click();
  await selector.waitFor();
  await enabled(false, false);
  await page.evaluate(() => {
    document.querySelector("main").style.width = "196px";
    mount(false, "fr");
  });
  await panel.getByText("Nouvelle version", { exact: true }).waitFor();
  assert.deepEqual(await ids(), [initial[1].parentId]);
  assert.deepEqual(await panel.evaluate(el => [...el.querySelectorAll("select, dt, dd, p, button, strong, time")]
    .filter(item => item.scrollWidth > item.clientWidth + 1 && item.clientWidth > 0)
    .map(item => item.tagName)), [], "narrow panels must not clip the receipt or its controls");
  assert.deepEqual(await page.evaluate(() => recovery.list()), initial);
  assert.deepEqual(await page.evaluate(() => actions), ["refresh", ...Array(9).fill("model/checkPendingSave")]);

  // Restart Chromium, not just React. A wrong version for the right document
  // must not replace the previously observed result or authorize cleanup.
  await context.close();
  const fresh = await start();
  const after = await fresh.evaluate(async () => {
    const { createCheckpointJournal } = parts["checkpoint-journal"];
    const { createCheckpointRecovery } = parts["checkpoint-recovery"];
    const journal = createCheckpointJournal();
    const recovery = createCheckpointRecovery({
      journal, scope: () => "documents",
      lookup: async (_op, _parent, id) => ({ checkpoint: documentReplies[id].changed }),
    });
    const [a] = await recovery.list();
    const errors = [];
    let opened = 0;
    for (const action of ["check", "open", "acknowledge"]) {
      try { await recovery[action](a.key, async () => { opened++; return { ok: true }; }); }
      catch (error) { errors.push(error.message); }
    }
    return { errors, opened, pending: await recovery.list() };
  });
  assert.deepEqual(after, { errors: Array(3).fill("checkpoint:receipt_changed"), opened: 0, pending: initial });

  // Two independent handles race to pin the same, newly reserved slot. Only
  // the first digest can win. The deleted owner's digest must not follow it.
  const race = await fresh.evaluate(async () => {
    const { createCheckpointJournal } = parts["checkpoint-journal"];
    const one = createCheckpointJournal(), two = createCheckpointJournal();
    const previous = (await one.list()).find(entry => entry.operation === "version");
    await one.remove(previous.key, previous.requestId);
    const next = { ...previous, requestId: "article-next-attempt-B", createdAt: previous.createdAt + 1 };
    await two.reserve(next);
    const errors = [];
    for (const stale of [previous, { ...next, createdAt: previous.createdAt }]) {
      try { await one.bindReceipt(stale, "e".repeat(64)); }
      catch (error) { errors.push(error.message); }
    }
    let refreshes = 0;
    window.addEventListener("kyuubiki-checkpoint-journal", () => { refreshes++; });
    const attempts = await Promise.allSettled([one.bindReceipt(next, "c".repeat(64)), two.bindReceipt(next, "d".repeat(64))]);
    const outcomes = attempts.map(result => result.status === "fulfilled" ? "ok" : result.reason.message).sort();
    const retained = (await two.list()).find(entry => entry.key === next.key);
    return { outcomes, errors, refreshes, retained, next };
  });
  assert.deepEqual(race.errors, Array(2).fill("checkpoint:pending_not_found"));
  assert.deepEqual(race.outcomes, ["checkpoint:receipt_changed", "ok"]);
  assert.deepEqual(race.retained, race.next);
  assert.equal(race.refreshes, 0);
  assert.deepEqual(errors, []);
  assert.deepEqual(extraRequests, []);
});

test("text drafts: bilingual receipts reflow and keep keyboard control across late replies", { timeout: 45000 }, async t => {
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  for (const lang of ["zh", "en"]) {
    const context = await browser.newContext({ offline: true, serviceWorkers: "block", viewport: { width: 320, height: 420 } });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const unexpected = [];
    page.on("request", req => unexpected.push(req.resourceType()));
    page.on("pageerror", error => unexpected.push(error.message));
    await page.setContent('<!doctype html><meta charset="utf-8"><main></main><button id="next">Next</button>');
    await loadPanel(page);
    await page.evaluate(language => {
      const { CheckpointRecoveryPanel } = parts["checkpoint-recovery-panel"];
      document.documentElement.lang = language;
      document.documentElement.style.zoom = "2";
      const labels = language === "zh"
        ? { tabs: { projects: "项目", models: "文档" }, versions: "版本", refresh: "刷新" }
        : { tabs: { projects: "Projects", models: "Documents" }, versions: "Versions", refresh: "Refresh" };
      const pending = ["a", "b"].map((letter, i) => ({
        key: letter.repeat(64), requestId: "text-draft-request-" + letter, operation: "version",
        parentId: "text-" + letter.repeat(123), createdAt: Date.parse("2026-12-27T18:39:33Z") + 1000 * i,
      }));
      window.actions = [];
      const invoke = async (action, { key } = {}) => {
        if (action === "model/listPendingSaves") return { pending: [...pending] };
        window.actions.push([action, key.slice(0, 8)]);
        const entry = pending.find(item => item.key === key);
        const result = await new Promise(resolve => { window.reply = resolve; });
        if (result === "conflict") throw new Error("checkpoint:receipt_mismatch");
        if (action === "model/acknowledgeSave") pending.splice(pending.indexOf(entry), 1);
        return { checkpoint: { status: "committed", project_id: "collection",
          model_id: entry.parentId, version_id: "draft-" + "v".repeat(122) } };
      };
      ReactDOM.createRoot(document.querySelector("main")).render(
        React.createElement(CheckpointRecoveryPanel, { language, invoke, labels }));
    }, lang);

    const panel = page.locator("[data-checkpoint-recovery-panel]");
    const buttons = panel.getByRole("button");
    const press = key => page.keyboard.press(key);
    const focused = async item => {
      assert.equal(await item.evaluate(el => el === document.activeElement && el.matches(":focus-visible")), true);
    };
    const inView = async item => {
      const visible = await item.evaluate(el => {
        const rect = el.getBoundingClientRect();
        return rect.top >= -1 && rect.bottom <= innerHeight + 1 && rect.left >= -1 && rect.right <= innerWidth + 1;
      });
      assert.equal(visible, true, lang + ": " + await item.innerText());
    };
    const complete = async (answer = "ok") => {
      await panel.locator('[aria-busy="true"]').waitFor();
      assert.equal(await panel.locator("select:disabled, button:disabled").count(), 4);
      await page.evaluate(value => { window.reply(value); window.reply = null; }, answer);
      await panel.locator('[aria-busy="false"]').waitFor();
    };
    const layout = async () => {
      for (const [width, zoom, size] of [[320, 1, 16], [196, 1, 16], [320, 1, 24], [320, 2, 16]]) {
        await page.setViewportSize({ width, height: 420 });
        await page.evaluate(([scale, font]) => {
          document.documentElement.style.zoom = String(scale);
          document.documentElement.style.fontSize = font + "px";
        }, [zoom, size]);
        const clipped = await panel.evaluate(el => {
          const fields = el.querySelectorAll("summary, dt, dd, p, button, strong, time, .checkpoint-picker span");
          return [el, ...fields].filter(node => node.clientWidth && (node.scrollWidth > node.clientWidth + 1 ||
            node.scrollHeight > node.clientHeight + 1)).map(node => node.tagName);
        });
        assert.deepEqual(clipped, [], [lang, width, zoom, size].join("/"));
      }
      assert.equal(await panel.locator(".checkpoint-picker span").innerText(), "aaaaaaaa");
      assert.match(await panel.locator("time").innerText(), /18:39:33\s+UTC/);
    };

    const summary = panel.locator("summary");
    await summary.waitFor();
    await press("Tab");
    await focused(summary);
    await press("Enter");
    await press("Tab");
    await focused(panel.getByRole("combobox"));
    await press("Tab");
    await focused(buttons.nth(0));
    await press("Space");
    await panel.locator('[data-checkpoint-recovery-status="checking"]').waitFor();
    await inView(panel.getByRole("status"));
    await complete("conflict");
    await focused(buttons.nth(0));
    await inView(panel.getByRole("alert"));
    await inView(buttons.nth(0));
    assert.match(await panel.getByRole("alert").innerText(), lang === "zh" ? /保留待办/ : /Keep this entry/);
    await layout();
    await press("Tab");
    await focused(page.locator("#next"));
    await press("Shift+Tab");
    await press("Enter");
    await complete();
    await focused(buttons.nth(0));
    await inView(panel.getByRole("status"));
    await layout();
    await press("Tab");
    await focused(buttons.nth(1));
    await press("Enter");
    await complete();
    await focused(buttons.nth(1));
    await press("Tab");
    await focused(buttons.nth(2));
    await inView(buttons.nth(2));
    assert.equal(await buttons.nth(2).innerText(), lang === "zh" ? "清除已确认回执" : "Clear confirmed receipt");
    assert.notEqual(await buttons.nth(2).evaluate(el => getComputedStyle(el).outlineStyle), "none");
    await press("Space");
    await panel.locator('[aria-busy="true"]').waitFor();
    await press("Enter");
    await complete();
    await focused(panel.getByRole("combobox"));
    assert.equal(await panel.locator(".checkpoint-picker span").innerText(), "bbbbbbbb");
    assert.match(await panel.locator("time").innerText(), /18:39:34\s+UTC/);
    assert.equal(await buttons.nth(2).isDisabled(), true);

    // A long response must not push the next focused control out of sight.
    await page.evaluate(() => { document.documentElement.style.zoom = "1"; });
    await press("Tab");
    await press("Enter");
    await panel.locator('[aria-busy="true"]').waitFor();
    await press("Tab");
    const next = page.locator("#next");
    const onScreen = () => next.evaluate(el => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    });
    await focused(next);
    assert.equal(await onScreen(), true);
    await complete();
    await focused(next);
    assert.equal(await onScreen(), true, "receipt expansion hid the next focused control");

    // If the user has deliberately scrolled away, do not scroll back on completion.
    await page.setViewportSize({ width: 196, height: 240 });
    for (let i = 0; i < 3; i++) await press("Shift+Tab");
    await focused(buttons.nth(0));
    await press("Enter");
    await panel.locator('[aria-busy="true"]').waitFor();
    await press("Tab");
    await focused(next);
    await page.evaluate(() => window.scrollTo(0, 0));
    assert.equal(await onScreen(), false);
    await complete();
    await focused(next);
    assert.equal(await page.evaluate(() => scrollY), 0);
    assert.deepEqual(await page.evaluate(() => window.actions), [
      ["model/checkPendingSave", "aaaaaaaa"], ["model/checkPendingSave", "aaaaaaaa"],
      ["model/openRecoveredSave", "aaaaaaaa"], ["model/acknowledgeSave", "aaaaaaaa"],
      ["model/checkPendingSave", "bbbbbbbb"], ["model/checkPendingSave", "bbbbbbbb"],
    ]);
    assert.deepEqual(unexpected, []);
    await context.close();
  }
});
