// Synthetic document IDs, connectivity and library replies. The Workbench
// panel, recovery references and IndexedDB transactions run in real browsers.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { launchIntegrationBrowser } from "./playwright-browser.shared.mjs";
import { chromium, draftEditor, loadPanel, plainTextEditor, sessionPage } from "./workbench-checkpoint-documents.shared.mjs";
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

function checkSessionWithSdk(t, input, receipt) {
  const binary = new URL("../../sdks/rust/target/debug/examples/study_session", import.meta.url);
  const sdk = fileURLToPath(binary) + (process.platform === "win32" ? ".exe" : "");
  const reply = spawnSync(sdk, ["--check"], { input, encoding: "utf8", timeout: 5000 });
  if (reply.error) throw reply.error;
  if (!receipt) {
    assert.equal(reply.status, 1, reply.stderr);
    assert.equal(reply.stdout, "");
    assert.match(reply.stderr, /invalid snapshot identity or counters/);
    t.diagnostic("Rust SDK rejected the mismatched revision without a summary");
    return;
  }
  assert.equal(reply.status, 0, reply.stderr);
  assert.deepEqual(JSON.parse(reply.stdout), {
    scope: "file-only", session_id: receipt.session_id, workflow_id: receipt.workflow_id,
    revision: receipt.revision, phase: receipt.phase, resolved: receipt.receipts.length, total: receipt.total_nodes,
  });
  t.diagnostic("Rust SDK read the downloaded file: " + reply.stdout.trim());
}

test("session files: cancelling, rechecking and exporting cannot extend the operator's stop point", { timeout: 30000 }, async t => {
  const receipt = JSON.parse(await readFile(new URL("../../sdks/rust/fixtures/study-session.paused.json", import.meta.url), "utf8"));
  const first = await sessionPage(t, receipt);
  await first.open({ name: "original.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(receipt)) });
  await first.stop.fill("2");
  await first.open([]);
  assert.equal(await first.stop.inputValue(), "2", "cancel must not replace 2 with the final node");
  await first.panel.locator("[data-session-refresh]").click();
  await first.idle();
  assert.equal(await first.stop.inputValue(), "2");
  const download = first.page.waitForEvent("download");
  await first.panel.locator("[data-session-export]").click();
  const file = await download;
  await first.idle();
  assert.equal(await first.stop.inputValue(), "2");
  assert.equal(file.suggestedFilename(), receipt.session_id + ".study-session.json");
  const dir = await mkdtemp(path.join(tmpdir(), "workbench-session-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const saved = path.join(dir, file.suggestedFilename());
  await file.saveAs(saved);
  await first.verifyReads(3);
  assert.match(await first.panel.locator('[data-session-save="download-requested"]').innerText(), /下载/);
  await first.page.close();
  const bytes = await readFile(saved);
  assert.deepEqual(JSON.parse(bytes.toString("utf8")), receipt);
  // Normal browser jobs do not require a Rust toolchain.
  if (process.env.KYUUBIKI_STUDY_SDK_FILE_CHECK === "1") checkSessionWithSdk(t, bytes, receipt);

  const next = await sessionPage(t, receipt);
  await next.open(saved);
  assert.equal(await next.panel.locator("[data-session-id]").inputValue(), receipt.session_id);
  assert.equal(await next.panel.locator("[data-session-revision]").getAttribute("data-session-revision"), "1");
  assert.equal(await next.stop.inputValue(), "3", "the sender's local edit must not change the receipt");
  await next.verifyReads(1);

  await next.stop.fill("2");
  const mismatched = Buffer.from(JSON.stringify({ ...receipt, revision: receipt.revision + 1 }));
  if (process.env.KYUUBIKI_STUDY_SDK_FILE_CHECK === "1") checkSessionWithSdk(t, mismatched, null);
  for (const buffer of [Buffer.from("{"), mismatched]) {
    await next.open({ name: "invalid.json", mimeType: "application/json", buffer });
    assert.equal(await next.panel.getByRole("alert").count(), 1);
    assert.equal(await next.stop.inputValue(), "2");
    assert.equal(await next.panel.locator("[data-session-revision]").getAttribute("data-session-revision"), "1");
    await next.verifyReads(1);
  }

  // Only the synthetic read port moves forward. There is no SDK job or real service.
  await next.page.evaluate(() => {
    const r = window.servedReceipt;
    r.revision++;
    r.segments.push({ controller: "headless", from: 1, stop_after: 2 });
    r.receipts.push({ node_id: "b", status: "skipped" });
  });
  await next.open(saved);
  assert.equal(await next.panel.locator("[data-session-submit], [data-session-export]").count(), 0);
  assert.match(await next.panel.getByRole("alert").innerText(), /变化/);
  assert.equal(await next.panel.locator("[data-session-id]").inputValue(), receipt.session_id);
  await next.panel.locator("[data-session-refresh]").click();
  await next.idle();
  assert.equal(await next.panel.locator("[data-session-revision]").getAttribute("data-session-revision"), "2");
  await next.panel.locator("details").last().locator("summary").click();
  await next.panel.locator("[data-session-node]").last().waitFor({ state: "attached" });
  assert.equal(await next.panel.locator("[data-session-node]").count(), 2);
  assert.equal(await next.stop.inputValue(), "3");
  assert.equal(await next.panel.locator('[data-session-submit="advance"]').isEnabled(), true);
  await next.verifyReads(3);
});

test("session files: long histories mount only on demand and keep the chosen stop", { timeout: 30000 }, async t => {
  const base = JSON.parse(await readFile(new URL("../../sdks/rust/fixtures/study-session.paused.json", import.meta.url), "utf8"));
  const node_ids = Array.from({ length: 2048 }, (_, i) => "step_" + i);
  const receipts = node_ids.slice(0, -2).map(node_id => ({ node_id, status: "completed" }));
  const receipt = {
    ...base, total_nodes: node_ids.length, revision: receipts.length, node_ids, receipts,
    segments: receipts.map((_, from) => ({ controller: from % 2 ? "headless" : "workbench", from, stop_after: from + 1 })),
  };
  const { panel, stop, open, verifyReads } = await sessionPage(t, receipt);
  await open({ name: "large.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(receipt)) });
  await stop.fill("2047");
  const nodes = panel.locator("[data-session-node]");
  const history = panel.locator("details").first();
  const historyRows = history.locator("div");
  assert.equal(await nodes.count(), 0, "collapsed receipt list");
  assert.equal(await historyRows.count(), 0, "collapsed handoff list");
  assert.match(await history.locator("summary").innerText(), /2046/);
  const toggle = panel.locator("details").last().locator("summary");
  await toggle.press("Enter");
  await nodes.last().waitFor({ state: "attached" });
  assert.equal(await nodes.count(), receipts.length);
  assert.equal(await nodes.last().getAttribute("data-session-node"), "step_2045");
  assert.equal(await historyRows.count(), 0);
  await toggle.press("Space");
  await nodes.first().waitFor({ state: "detached" });
  await history.locator("summary").click();
  await historyRows.last().waitFor({ state: "attached" });
  assert.equal(await historyRows.count(), receipts.length);
  assert.match(await historyRows.last().innerText(), /SDK: 2045 .* 2046/);
  const summary = panel.locator(":scope > summary");
  await summary.press("Space");
  await historyRows.first().waitFor({ state: "detached", timeout: 3000 });
  await summary.press("Enter");
  await historyRows.last().waitFor({ state: "attached" });
  assert.equal(await historyRows.count(), receipts.length, "restore only the open list");
  assert.equal(await nodes.count(), 0);
  await history.locator("summary").click();
  await historyRows.first().waitFor({ state: "detached" });
  assert.equal(await stop.inputValue(), "2047");
  await verifyReads(1);
});

test("session files: reopening during a save keeps the receipt busy but allows review", async t => {
  const receipt = JSON.parse(await readFile(new URL("../../sdks/rust/fixtures/study-session.paused.json", import.meta.url), "utf8"));
  const { page, panel, open, stop, idle, verifyReads } = await sessionPage(t, receipt, true);
  await page.setViewportSize({ width: 396, height: 800 });
  const input = { name: "review.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(receipt)) };
  const save = panel.locator("[data-session-export]");
  await open(input);
  await save.click();
  await page.waitForFunction(() => window.sessionWrites.length === 1);
  await page.evaluate(() => window.resetDesk());
  await panel.locator('[data-session-phase="idle"]').waitFor();
  await open(input);
  await stop.fill("2");
  assert.equal(await save.isDisabled(), true);
  assert.equal(await save.getAttribute("aria-busy"), "true");
  assert.equal(await panel.locator("[data-session-refresh]").isEnabled(), true);
  assert.equal(await page.evaluate(() => window.sessionWrites[0].signal.aborted), true);
  const evidence = process.env.KYUUBIKI_DOCUMENT_EVIDENCE_DIR;
  if (evidence) await panel.screenshot({ path: path.join(evidence, "handoff-pending.png") });
  await page.evaluate(() => window.sessionWrites[0].resolve(true));
  await panel.locator("[data-session-export]:enabled").waitFor();
  assert.equal(await panel.locator("[data-session-save]").count(), 0);
  assert.equal(await stop.inputValue(), "2");
  await verifyReads(3);
  await save.click();
  await page.waitForFunction(() => window.sessionWrites.length === 2);
  await page.evaluate(() => window.sessionWrites[1].resolve(false));
  await idle();
  assert.equal(await panel.locator('[data-session-save="cancelled"]').count(), 1);
  assert.equal(await stop.inputValue(), "2");
  await verifyReads(4);
});

async function switchDraftLocale(t, start, next) {
  const { page, name, editor, choose, unexpected } = await draftEditor(t, start);
  const switchTo = locale => page.evaluate(async locale => {
    window.renderDraft(locale);
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  }, locale);
  await choose();
  await switchTo(next);
  assert.equal(await page.evaluate(() => window.pendingRead.signal.aborted), false);
  await page.evaluate(() => window.pendingRead.resolve(JSON.stringify({
    id: "Notes", steps: [{ action: "note", payload: { title: "Hello" } }],
  })));
  await page.waitForFunction(() => document.querySelector("input.text-input").value === "Notes");
  assert.equal(await name.inputValue(), "Notes");
  assert.equal(await page.getByText(next === "zh" ? /已把 headless workflow/ : /Reloaded the headless workflow/).count(), 1);
  assert.deepEqual(JSON.parse(await editor.inputValue()), { title: "Hello" });
  await page.locator('[data-headless-export="json"]').click();
  await page.waitForFunction(() => !!window.pendingSave);
  await switchTo(start);
  assert.equal(await page.evaluate(() => window.pendingSave.signal.aborted), false);
  await page.evaluate(() => window.pendingSave.resolve("download-requested"));
  await page.getByText(start === "zh" ? /已请求下载/ : /Download requested/).waitFor({ timeout: 3000 });
  assert.deepEqual(unexpected, []);
}

for (const [start, next] of [["en", "zh"], ["zh", "en"]]) {
  test(`draft files: a locale change keeps pending host replies (${start} to ${next} and back)`,
    { timeout: 30000 }, t => switchDraftLocale(t, start, next));
}

test("draft imports: an invalid middle entry cannot silently renumber or replace text", { timeout: 30000 }, async t => {
  const { page, name, editor, choose, unexpected } = await draftEditor(t, "zh");
  const note = title => ({ action: "note", payload: { title } });
  const open = async steps => {
    await choose();
    await page.evaluate(async steps => {
      window.pendingRead.resolve(JSON.stringify({
        schema_version: "kyuubiki.headless-workflow/v1", workflow: { id: "Imported", steps },
      }));
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    }, steps);
  };
  await name.fill("Local");
  await editor.fill('{"title":"Original"}');
  for (const invalid of [null, { payload: { title: "B" } }, { action: " " }, { action: "note", payload: [] }]) {
    await open([note("A"), invalid, note("C")]);
    assert.equal(await name.inputValue(), "Local");
    assert.equal(await editor.inputValue(), '{"title":"Original"}');
    const message = await page.locator("section > p.card-copy").last().textContent();
    assert.match(message, /第 2 步/);
    assert.match(message, invalid?.action === "note" ? /payload/ : /action/);
  }
  await open([note("A"), { action: "note" }, note("C")]);
  await page.waitForFunction(() => document.querySelector("input.text-input").value === "Imported");
  assert.deepEqual(await editor.evaluateAll(fields => fields.map(el => JSON.parse(el.value))), [
    { title: "A" }, {}, { title: "C" },
  ]);
  assert.equal(await page.getByText(/第 2 步/).count(), 0);
  assert.deepEqual(unexpected, []);
});

test("draft imports: unfinished edits and renames retire pending reads and errors", { timeout: 30000 }, async t => {
  const { page, name, editor, choose, unexpected } = await draftEditor(t);
  const complete = (fail = false) => page.evaluate(async fail => {
    const { signal, reject, resolve } = window.pendingRead;
    const cancelled = signal.aborted;
    if (fail) reject(new Error("obsolete read"));
    else resolve(JSON.stringify({ id: "imported", steps: [{ action: "note", payload: { title: "Hello" } }] }));
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    return cancelled;
  }, fail);

  await name.fill("A");
  await editor.fill("{");
  await choose();
  await editor.fill('{"title":"unfinished');
  assert.equal(await complete(), true);
  assert.equal(await name.inputValue(), "A");
  assert.equal(await editor.inputValue(), '{"title":"unfinished');
  await choose();
  await name.fill("B");
  assert.equal(await complete(true), true);
  assert.equal(await name.inputValue(), "B");
  assert.equal(await page.getByText("obsolete read").count(), 0);

  // A deliberately requested import can still replace an unchanged, invalid draft.
  await choose();
  assert.equal(await complete(), false);
  await page.waitForFunction(() => document.querySelector("input.text-input").value === "imported");
  assert.deepEqual(JSON.parse(await editor.inputValue()), { title: "Hello" });
  assert.deepEqual(unexpected, []);
});

test("document editor: Escape then Tab in either direction leaves indentation untouched", async t => {
  const original = "    Note";
  const { page, note, unexpected } = await plainTextEditor(t, original);
  for (const [key, side] of [["Tab", "after"], ["Shift+Tab", "before"]]) {
    await note.focus();
    await note.evaluate(el => el.setSelectionRange(4, 4));
    await page.keyboard.press("Escape");
    await page.keyboard.press(key);
    assert.equal(await note.inputValue(), original, key);
    assert.equal(await page.locator("button:focus").count(), 1, key);
    assert.equal(await page.locator("button:focus").textContent(), side);
  }
  assert.deepEqual(await page.evaluate(() => changes), []);
  await note.focus();
  await note.press("Shift+Tab");
  assert.equal(await note.inputValue(), "Note");
  assert.deepEqual(unexpected, []);
});

test("document editor: undo, redo and native history preserve edits and selections", { timeout: 30000 }, async t => {
  const { page, note, unexpected } = await plainTextEditor(t);
  const select = (start, end) => note.evaluate((el, range) => el.setSelectionRange(...range), [start, end]);
  const read = () => note.evaluate(el => [el.value, el.selectionStart, el.selectionEnd, changes.length]);
  const undo = () => note.press("ControlOrMeta+z");
  const redo = () => note.press("ControlOrMeta+Shift+z");
  await note.focus();
  await select(6, 12);
  await undo();
  await redo();
  assert.deepEqual(await read(), ["first second", 6, 12, 0]);
  await note.press("Backspace");
  assert.deepEqual(await read(), ["first ", 6, 6, 1]);
  await undo();
  assert.deepEqual(await read(), ["first second", 6, 12, 2]);
  await redo();
  assert.deepEqual(await read(), ["first ", 6, 6, 3]);
  await select(0, 5);
  await redo();
  assert.deepEqual(await read(), ["first ", 0, 5, 3]);
  await undo();
  await select(6, 12);
  await page.keyboard.insertText("third");
  await redo();
  assert.deepEqual(await read(), ["first third", 11, 11, 5]);

  // Use Chromium's edit commands rather than a second keyboard shortcut.
  const menu = async action => assert.equal(await page.evaluate(name => document.execCommand(name), action), true);
  await menu("undo");
  assert.deepEqual(await read(), ["first second", 6, 12, 6]);
  await menu("redo");
  assert.deepEqual(await read(), ["first third", 11, 11, 7]);
  await undo();
  await undo();
  assert.deepEqual(await read(), ["first second", 6, 12, 8]);
  await redo();
  assert.deepEqual(await read(), ["first third", 11, 11, 9]);

  await page.evaluate(() => replaceNote("alpha\n    beta"));
  await page.waitForFunction(() => document.querySelector("textarea").value === "alpha\n    beta");
  await select(1, 7);
  await undo();
  assert.deepEqual(await read(), ["alpha\n    beta", 1, 7, 9]);
  await note.press("Shift+Tab");
  assert.deepEqual(await read(), ["alpha\nbeta", 1, 6, 10]);
  await undo();
  assert.deepEqual(await read(), ["alpha\n    beta", 1, 7, 11]);

  // Synthetic IME candidates must not become history entries or consume redo on cancellation.
  await page.evaluate(() => replaceNote("one\r\ntwo"));
  await page.waitForFunction(() => document.querySelector("textarea").value === "one\ntwo");
  const compose = last => note.evaluate((el, final) => {
    el.setSelectionRange(4, 7, "backward");
    el.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    for (const text of ["ni", final]) {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(el, "one\n" + text);
      el.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true, inputType: "insertCompositionText" }));
    }
    el.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: final }));
  }, last);
  await compose("你");
  assert.equal(await page.evaluate(() => changes.at(-1)), "one\r\n你");
  await undo();
  assert.deepEqual((await read()).slice(0, 3), ["one\ntwo", 4, 7]);
  assert.equal(await note.evaluate(el => el.selectionDirection), "backward");
  await compose("two");
  await redo();
  assert.equal(await note.inputValue(), "one\n你");
  await note.press("Control+Alt+z");
  assert.equal(await note.inputValue(), "one\n你");

  await page.evaluate(() => replaceNote("a\rb\nc"));
  await page.waitForFunction(() => document.querySelector("textarea").value === "a\nb\nc");
  await select(2, 3);
  await note.press("Backspace");
  assert.equal(await note.inputValue(), "a\n\nc");
  await note.press("d");
  assert.equal(await page.evaluate(() => changes.at(-1)), "a\rd\nc");
  await undo();
  await note.press("Tab");
  assert.equal(await page.evaluate(() => changes.at(-1)), "a\r    \nc");
  assert.deepEqual(unexpected, []);
});
