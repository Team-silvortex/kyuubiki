import assert from "node:assert/strict";
import { test } from "node:test";
import { usingWorkbench, invoke, openWorkbench, openSavedModels, exportProject, holdRequest, guardedAppendPath, installProjectWorkbenchTestHooks } from "./workbench-ui-project-fixture.shared.mjs";

installProjectWorkbenchTestHooks();

async function seed(page) {
  await openWorkbench(page);
  await page.evaluate(() => window.__kyuubikiPwdt.buildParametricTruss2d({ bays: 3, modelName: "Baseline" }));
  await invoke(page, "model/save");
}

async function pendingRecords(page, replacement = null) {
  return page.evaluate(replacement => new Promise((resolve, reject) => {
    const request = indexedDB.open("kyuubiki-checkpoint-recovery", 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result, tx = db.transaction("pending", replacement ? "readwrite" : "readonly");
      const store = tx.objectStore("pending");
      if (replacement) store.put(replacement);
      const read = store.getAll();
      tx.oncomplete = () => { db.close(); resolve(read.result); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  }), replacement);
}

for (const field of ["scope", "operation", "parentId"]) {
  test(`checkpoint save rejects an IndexedDB reservation identity conflict without transport: ${field}`, { timeout: 120_000 }, async () => {
    await usingWorkbench(async (page, library) => {
      await seed(page); library.failVersions = true;
      const save = () => invoke(page, "model/save", { name: "Stable retry snapshot" });
      await assert.rejects(save());
      const [original] = await pendingRecords(page);
      assert.ok(original);
      const corrupt = { ...original, [field]: field === "scope" ? "f".repeat(64)
        : field === "operation" ? "model" : "another-parent" };
      await pendingRecords(page, corrupt);
      library.failVersions = false;
      const requests = library.requests.length;
      await assert.rejects(save(), /checkpoint:journal_corrupt/);
      assert.equal(library.requests.length, requests, "conflicting metadata must block before POST");
      assert.deepEqual(await pendingRecords(page), [corrupt], "no overwrite or cleanup of the conflicting record");
      assert.equal(library.versions.length, 1);
      // Restore only the injected test corruption, never a production auto-repair.
      await pendingRecords(page, original);
      await save();
      assert.equal(library.requests.at(-1).requestId, original.requestId);
      assert.equal(library.versions.length, 2);
      assert.deepEqual(await pendingRecords(page), []);
    });
  });
}

for (const action of ["model/checkPendingSave", "model/acknowledgeSave", "model/openRecoveredSave"]) {
  test(`checkpoint page lifecycle retires ${action} without clearing or opening the saved receipt`, { timeout: 120_000 }, async () => {
    await usingWorkbench(async (page, library) => {
      await seed(page);
      library.loseVersionResponseOnce = true;
      await assert.rejects(invoke(page, "model/save", { name: "Recover exact owner" }));
      const { pending: [entry] } = await invoke(page, "model/listPendingSaves");
      const saved = library.versions.at(-1), before = await page.evaluate(() => window.__kyuubikiPwdt.state());
      const posts = library.requests.length;
      const path = action === "model/openRecoveredSave" ? `/api/v1/model-versions/${saved.version_id}`
        : `/api/v1/checkpoints/${entry.operation}/${entry.parentId}/${entry.requestId}`;
      const gate = await holdRequest(page, path, "GET");
      const outcome = invoke(page, action, { key: entry.key }).catch(error => ({ error: error.message }));
      try {
        await gate.received;
        // Controlled lifecycle injection, not actual browser BFCache qualification.
        await page.evaluate(() => {
          dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
          dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
        });
        gate.release();
        assert.match((await outcome).error, /context_changed|source.*changed/i);
        const after = await page.evaluate(() => window.__kyuubikiPwdt.state());
        assert.equal(after.selectedVersionId, before.selectedVersionId);
        assert.equal(after.loadedModelName, before.loadedModelName);
        assert.deepEqual((await invoke(page, "model/listPendingSaves")).pending, [entry]);
        await invoke(page, "model/acknowledgeSave", { key: entry.key });
        assert.deepEqual((await invoke(page, "model/listPendingSaves")).pending, []);
        assert.equal(library.requests.length, posts, "recovery sends no checkpoint POST");
        assert.equal(library.versions.length, 2);
      } finally { gate.release(); await outcome; }
    });
  });
}

for (const saveAs of [false, true]) {
  test(`retired in-flight checkpoint save retains its recovery identity; saveAs=${saveAs}`, { timeout: 120_000 }, async () => {
    await usingWorkbench(async (page, library) => {
      await seed(page);
      const before = await page.evaluate(() => window.__kyuubikiPwdt.state());
      const path = saveAs ? `/api/v1/projects/${before.selectedProjectId}/models` : guardedAppendPath(before.selectedModelId, before.selectedVersionId);
      const gate = await holdRequest(page, path, "POST");
      const outcome = invoke(page, saveAs ? "model/saveAs" : "model/save", { name: "Late committed save" })
        .catch(error => ({ error: error.message }));
      try {
        await gate.received;
        await page.evaluate(() => {
          dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
          dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
        });
        gate.release();
        assert.match((await outcome).error, /context_changed/);
        assert.equal(library.versions.length, 2, "already sent work can commit after authority retirement");
        const after = await page.evaluate(() => window.__kyuubikiPwdt.state());
        assert.equal(after.selectedVersionId, before.selectedVersionId);
        assert.equal(after.loadedModelName, before.loadedModelName);
        const { pending: [entry] } = await invoke(page, "model/listPendingSaves");
        assert.equal(entry.requestId, library.requests.at(-1).requestId);
        const posts = library.requests.length;
        assert.equal((await invoke(page, "model/checkPendingSave", { key: entry.key })).checkpoint.version_id, library.versions.at(-1).version_id);
        await invoke(page, "model/acknowledgeSave", { key: entry.key });
        assert.deepEqual((await invoke(page, "model/listPendingSaves")).pending, []);
        assert.equal(library.requests.length, posts);
      } finally { gate.release(); await outcome; }
    });
  });
}

for (const phase of ["get", "delete"]) {
  test(`checkpoint cleanup aborts its active IndexedDB transaction after ${phase} owner loss`, { timeout: 120_000 }, async () => {
    await usingWorkbench(async (page, library) => {
      await seed(page); library.loseVersionResponseOnce = true;
      await assert.rejects(invoke(page, "model/save", { name: "Retain this receipt" }));
      const { pending: [entry] } = await invoke(page, "model/listPendingSaves");
      const posts = library.requests.length;
      await page.evaluate(phase => {
        const original = IDBObjectStore.prototype[phase];
        window.__checkpointRetired = false;
        IDBObjectStore.prototype[phase] = function(...args) {
          const request = original.apply(this, args);
          if (this.transaction.db.name === "kyuubiki-checkpoint-recovery" && this.name === "pending") {
            IDBObjectStore.prototype[phase] = original;
            Object.defineProperty(request, "onsuccess", { configurable: true, set: handler => {
              request.addEventListener("success", event => {
                window.__checkpointRetired = true;
                dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
                dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
                handler.call(request, event);
              }, { once: true });
            } });
          }
          return request;
        };
      }, phase);
      await assert.rejects(invoke(page, "model/acknowledgeSave", { key: entry.key }), /context_changed/);
      assert.equal(await page.evaluate(() => window.__checkpointRetired), true);
      assert.deepEqual((await invoke(page, "model/listPendingSaves")).pending, [entry]);
      await invoke(page, "model/acknowledgeSave", { key: entry.key });
      assert.deepEqual((await invoke(page, "model/listPendingSaves")).pending, []);
      assert.equal(library.requests.length, posts);
    });
  });
}

for (const saveAs of [false, true]) {
  test(`reloaded WebView reconciles a committed checkpoint using GET only; saveAs=${saveAs}`, { timeout: 120_000 }, async () => {
    await usingWorkbench(async (page, library) => {
      await seed(page);
      library[saveAs ? "loseCreateResponseOnce" : "loseVersionResponseOnce"] = true;
      await assert.rejects(page.evaluate((saveAs) => window.__kyuubikiPwdt.saveModel({ name: "Reopen recovery", saveAs }), saveAs));
      const persisted = structuredClone(library.versions.at(-1));
      const before = (await invoke(page, "model/listPendingSaves")).pending;
      assert.equal(before.length, 1);
      assert.equal(before[0].requestId, library.requests.at(-1).requestId);
      assert.deepEqual(Object.keys(before[0]).sort(), ["createdAt", "key", "operation", "parentId", "requestId", "scope"]);
      const requests = library.requests.length;
      const writes = library.writes.length;

      await openWorkbench(page);
      const after = (await invoke(page, "model/listPendingSaves")).pending;
      assert.deepEqual(after, before, "IndexedDB survives a full navigation, not just React remounting");
      const draft = await page.evaluate(() => window.__kyuubikiPwdt.state());
      const checked = await invoke(page, "model/checkPendingSave", { key: after[0].key });
      assert.equal(checked.checkpoint.status, "committed");
      assert.equal(checked.checkpoint.version_id, persisted.version_id);
      assert.equal((await page.evaluate(() => window.__kyuubikiPwdt.state())).selectedVersionId, draft.selectedVersionId,
        "read-only checking cannot switch the draft");

      await openSavedModels(page);
      const panel = page.locator("[data-checkpoint-recovery-panel]");
      await panel.locator("summary").click();
      await panel.getByRole("button", { name: "Check receipt", exact: true }).click();
      await panel.locator('[data-checkpoint-recovery-status="committed"]').waitFor();
      await panel.getByRole("button", { name: "Open saved version", exact: true }).click();
      await page.evaluate((id) => window.__kyuubikiPwdt.waitForState({ selectedVersionId: id }), persisted.version_id);
      assert.equal((await page.evaluate(() => window.__kyuubikiPwdt.state())).loadedModelName, "Reopen recovery");
      assert.equal(library.requests.length, requests, "no POST at all, including idempotent replay");
      assert.equal(library.writes.length, writes);
      assert.equal(library.versions.length, 2);
      assert.equal(library.models.length, saveAs ? 2 : 1);
      await invoke(page, "model/acknowledgeSave", { key: after[0].key });
      assert.deepEqual((await invoke(page, "model/listPendingSaves")).pending, []);
      await openWorkbench(page);
      assert.deepEqual((await invoke(page, "model/listPendingSaves")).pending, []);
    });
  });
}

test("identical Save As requests reuse a slot but not a PWDT recovery reference", { timeout: 120_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    await seed(page);
    async function save() {
      library.loseCreateResponseOnce = true;
      await assert.rejects(invoke(page, "model/saveAs", { name: "Repeatable model" }));
      const [slot] = await pendingRecords(page);
      const { pending: [entry] } = await invoke(page, "model/listPendingSaves");
      assert.equal(entry.requestId, library.requests.at(-1).requestId);
      return { slot, entry, version: library.versions.at(-1).version_id };
    }
    const first = await save();
    await invoke(page, "model/acknowledgeSave", { key: first.entry.key });
    const second = await save();
    assert.equal(second.slot.key, first.slot.key);
    assert.notEqual(first.version, second.version);
    assert.notEqual(first.entry.requestId, second.entry.requestId);
    const writes = library.writes.length;
    await openWorkbench(page);
    const before = await page.evaluate(() => window.__kyuubikiPwdt.state().selectedVersionId);
    for (const action of ["model/checkPendingSave", "model/openRecoveredSave", "model/acknowledgeSave"]) {
      await assert.rejects(invoke(page, action, { key: first.entry.key }), /pending_not_found/);
    }
    assert.equal(await page.evaluate(() => window.__kyuubikiPwdt.state().selectedVersionId), before);
    assert.deepEqual(await pendingRecords(page), [second.slot]);
    assert.deepEqual((await invoke(page, "model/listPendingSaves")).pending, [second.entry]);
    const checked = await invoke(page, "model/checkPendingSave", { key: second.entry.key });
    assert.equal(checked.checkpoint.version_id, second.version);
    await invoke(page, "model/acknowledgeSave", { key: second.entry.key });
    assert.deepEqual(await pendingRecords(page), []);
    assert.equal(library.writes.length, writes);
  });
});

for (const status of [200, 503]) {
  test(`replaced during a GUI open: late HTTP ${status} refreshes only local pending rows`, { timeout: 120_000 }, async () => {
    await usingWorkbench(async (page, library) => {
      await seed(page);
      library.loseVersionResponseOnce = true;
      await assert.rejects(invoke(page, "model/save", { name: "Old pending" }));
      await openSavedModels(page);
      const panel = page.locator("[data-checkpoint-recovery-panel]");
      await panel.locator("summary").click();
      await panel.getByRole("button", { name: "Check receipt", exact: true }).click();
      await panel.locator('[data-checkpoint-recovery-status="committed"]').waitFor();
      const oldKey = await panel.locator("select").inputValue();
      const [slot] = await pendingRecords(page);
      const writes = library.writes.length;
      const before = await page.evaluate(() => window.__kyuubikiPwdt.state());
      const lookups = [];
      page.on("request", req => {
        if (req.url().includes("/checkpoints/")) lookups.push(req.method());
      });
      const path = `/api/v1/model-versions/${library.versions.at(-1).version_id}`;
      const gate = await holdRequest(page, path, "GET", route => status === 200
        ? route.fallback() : route.fulfill({ status, json: { error: "read interrupted" } }));
      const open = panel.getByRole("button", { name: "Open saved version" });
      try {
        await open.click();
        await gate.received;
        const replacement = { ...slot, requestId: "later-gui-save-inflight" };
        await pendingRecords(page, replacement);
        gate.release();
        await page.waitForFunction(key => {
          const row = document.querySelector("[data-checkpoint-recovery-panel] select");
          return row && !row.disabled && row.value && row.value !== key;
        }, oldKey, { timeout: 6500 });
        const after = await page.evaluate(() => window.__kyuubikiPwdt.state());
        assert.equal(after.selectedVersionId, before.selectedVersionId);
        assert.equal(after.loadedModelName, before.loadedModelName);
        assert.ok(await open.isDisabled());
        assert.ok(await panel.getByRole("button", { name: "Clear confirmed receipt" }).isDisabled());
        assert.equal(await panel.getByRole("alert").count(), 0);
        assert.deepEqual(await pendingRecords(page), [replacement]);
        assert.deepEqual(lookups, ["GET"]);
        assert.equal(library.writes.length, writes);
      } finally { gate.release(); }
    });
  });
}

test("opening an unconfirmed Save As refreshes both same-name models before project export", { timeout: 120_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    await seed(page);
    const original = library.models[0];
    library.loseCreateResponseOnce = true;
    await assert.rejects(invoke(page, "model/saveAs", { name: original.name }));
    const { pending: [entry] } = await invoke(page, "model/listPendingSaves");
    const latest = library.versions.at(-1);
    assert.notEqual(latest.model_id, original.model_id);
    const writes = library.writes.length;
    await invoke(page, "model/openRecoveredSave", { key: entry.key });
    await page.evaluate(id => window.__kyuubikiPwdt.waitForState({ selectedVersionId: id }), latest.version_id);
    const exported = await exportProject(page);
    assert.equal(exported.active_model_id, latest.model_id);
    assert.equal(exported.active_version_id, latest.version_id);
    assert.deepEqual(exported.models.map(m => m.model_id).sort(), library.models.map(m => m.model_id).sort());
    assert.deepEqual(exported.model_versions.map(v => v.version_id).sort(), library.versions.map(v => v.version_id).sort());
    await openSavedModels(page);
    const rows = page.locator("button[data-workbench-saved-model]");
    assert.equal(await rows.count(), 2);
    for (const model of library.models) {
      const row = page.locator(`button[data-workbench-saved-model="${model.model_id}"]`);
      assert.ok((await row.textContent()).includes(model.model_id.slice(-8)));
      assert.equal(await row.getAttribute("aria-current"), model.model_id === latest.model_id ? "true" : null);
    }
    assert.deepEqual((await invoke(page, "model/listPendingSaves")).pending, [entry]);
    assert.equal(library.writes.length, writes);
  });
});

test("recovered open needs a fresh catalog binding, not just an old hit or a receipt", { timeout: 120_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    await seed(page);
    library.loseVersionResponseOnce = true;
    await assert.rejects(invoke(page, "model/save", { name: "Later version" }));
    const { pending: [entry] } = await invoke(page, "model/listPendingSaves");
    const before = await page.evaluate(() => window.__kyuubikiPwdt.state());
    const writes = library.writes.length;
    let mode = "offline";
    await page.route("**/api/v1/projects", route => mode === "offline"
      ? route.fulfill({ status: 503, json: { error: "catalog read unavailable" } })
      : mode === "missing" ? route.fulfill({ status: 200, json: { projects: [] } }) : route.fallback());
    await openSavedModels(page);
    const panel = page.locator("[data-checkpoint-recovery-panel]");
    await panel.locator("summary").click();
    await panel.getByRole("button", { name: "Check receipt", exact: true }).click();
    const open = panel.getByRole("button", { name: "Open saved version" });
    await open.click();
    await panel.getByRole("alert").filter({ hasText: "Draft unchanged" }).waitFor({ timeout: 8000 });
    assert.ok(await open.isDisabled());
    assert.ok(await panel.getByRole("button", { name: "Clear confirmed receipt" }).isDisabled());
    for (mode of ["offline", "missing"]) {
      await assert.rejects(invoke(page, "model/openRecoveredSave", { key: entry.key }), /checkpoint:catalog_/);
      const after = await page.evaluate(() => window.__kyuubikiPwdt.state());
      assert.equal(after.selectedVersionId, before.selectedVersionId);
      assert.equal(after.loadedModelName, before.loadedModelName);
      assert.deepEqual((await invoke(page, "model/listPendingSaves")).pending, [entry]);
    }
    mode = "available";
    const result = await invoke(page, "model/openRecoveredSave", { key: entry.key });
    assert.equal(result.checkpoint.version_id, library.versions.at(-1).version_id);
    assert.equal(library.writes.length, writes);
  });
});

for (const [action, point] of [
  ["model/checkPendingSave", "receipt"],
  ["model/acknowledgeSave", "receipt"],
  ["model/openRecoveredSave", "receipt"],
  ["model/openRecoveredSave", "version"],
]) {
  test(`${action} ignores a reservation replaced during ${point} fetch`, { timeout: 120_000 }, async () => {
    await usingWorkbench(async (page, library) => {
      await seed(page);
      library.loseVersionResponseOnce = true;
      await assert.rejects(invoke(page, "model/save", { name: "Other renderer" }));
      const { pending: [entry] } = await invoke(page, "model/listPendingSaves");
      const [slot] = await pendingRecords(page);
      const before = await page.evaluate(() => window.__kyuubikiPwdt.state());
      const writes = library.writes.length;
      const path = point === "version" ? `/api/v1/model-versions/${library.versions.at(-1).version_id}`
        : `/api/v1/checkpoints/${entry.operation}/${entry.parentId}/${entry.requestId}`;
      const gate = await holdRequest(page, path);
      const outcome = invoke(page, action, { key: entry.key }).catch(error => ({ error: error.message }));
      try {
        await gate.received;
        const replacement = { ...slot, requestId: "new-save-during-fetch" };
        await pendingRecords(page, replacement);
        gate.release();
        const result = await outcome;
        const after = await page.evaluate(() => window.__kyuubikiPwdt.state());
        assert.equal(after.selectedVersionId, before.selectedVersionId, "must not load the retired version");
        assert.equal(after.loadedModelName, before.loadedModelName);
        assert.deepEqual(await pendingRecords(page), [replacement]);
        assert.equal(library.writes.length, writes);
        assert.match(result.error ?? "", /checkpoint:pending_not_found/);
      } finally { gate.release(); await outcome; }
    });
  });
}

test("a stale confirmed row refreshes locally without inspecting its replacement", { timeout: 120_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    await seed(page);
    library.loseCreateResponseOnce = true;
    await assert.rejects(invoke(page, "model/saveAs", { name: "Other window" }));
    await openSavedModels(page);
    const panel = page.locator("[data-checkpoint-recovery-panel]");
    await panel.locator("summary").click();
    await panel.getByRole("button", { name: "Check receipt", exact: true }).click();
    await panel.locator('[data-checkpoint-recovery-status="committed"]').waitFor();
    const oldKey = await panel.locator("select").inputValue();
    const calls = [];
    page.on("request", req => {
      if (req.url().includes("/checkpoints/") || req.method() === "POST" && req.url().includes("/models")) {
        calls.push(req.method());
      }
    });
    // Simulate another renderer claiming the same slot without a local focus event.
    const [slot] = await pendingRecords(page);
    const replacement = { ...slot, requestId: "distinct-save-same-slot" };
    await pendingRecords(page, replacement);
    const clear = panel.getByRole("button", { name: "Clear confirmed receipt" });
    await clear.click();
    await page.waitForFunction(key => {
      const select = document.querySelector("[data-checkpoint-recovery-panel] select");
      return select && select.value !== key;
    }, oldKey);
    const newKey = await panel.locator("select").inputValue();
    assert.ok((await panel.locator("option").textContent()).includes(newKey.slice(0, 8)));
    assert.ok(await clear.isDisabled());
    assert.ok(await panel.getByRole("button", { name: "Open saved version" }).isDisabled());
    assert.deepEqual(await pendingRecords(page), [replacement]);
    assert.deepEqual(calls, []);
  });
});

test("unknown save survives reload and cannot be opened, cleared, or silently resent", { timeout: 120_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    await seed(page);
    library.failVersions = true;
    await assert.rejects(page.evaluate(() => window.__kyuubikiPwdt.saveModel({ name: "Unknown save" })));
    const count = library.requests.length;
    await openWorkbench(page);
    const { pending: [entry] } = await invoke(page, "model/listPendingSaves");
    assert.ok(entry);
    assert.equal((await invoke(page, "model/checkPendingSave", { key: entry.key })).checkpoint.status, "unknown");
    await assert.rejects(invoke(page, "model/acknowledgeSave", { key: entry.key }), /commit_unconfirmed/);
    await assert.rejects(invoke(page, "model/openRecoveredSave", { key: entry.key }), /commit_unconfirmed/);
    assert.equal((await invoke(page, "model/listPendingSaves")).pending.length, 1);
    assert.equal(library.requests.length, count);
    assert.equal(library.versions.length, 1);
    await openSavedModels(page);
    const panel = page.locator("[data-checkpoint-recovery-panel]");
    await panel.locator("summary").click();
    await panel.getByRole("button", { name: "Check receipt", exact: true }).click();
    await panel.locator('[data-checkpoint-recovery-status="unknown"]').waitFor();
    assert.equal(await panel.getByRole("button", { name: "Open saved version", exact: true }).isDisabled(), true);
    assert.equal(await panel.getByRole("button", { name: "Clear confirmed receipt", exact: true }).isDisabled(), true);
  });
});

test("offline pending receipt offers health-only refresh, then explicit reconciliation", { timeout: 120_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    await seed(page);
    library.loseVersionResponseOnce = true;
    await assert.rejects(invoke(page, "model/save", { name: "Unseen success" }));
    const before = await pendingRecords(page);
    assert.equal(before.length, 1);
    let offline = true, healthReads = 0;
    await page.route("**/api/health", route => {
      healthReads += 1;
      return offline ? route.fulfill({status:503, json:{error:"orchestra_unavailable"}}) : route.fallback();
    });
    await openWorkbench(page);
    await openSavedModels(page);
    const panel = page.locator("[data-checkpoint-recovery-panel]");
    await panel.locator("summary").click();
    const refresh = panel.locator("[data-checkpoint-refresh-health]");
    await refresh.waitFor({timeout:6000});
    assert.match(await panel.locator("summary").innerText(), /1\s*\/\s*64/);
    const state = await page.evaluate(() => window.__kyuubikiPwdt.state());
    const reads = healthReads;
    const posts = library.requests.length;
    const unexpected = [];
    page.on("request", req => {
      const pathname = new URL(req.url()).pathname;
      if (pathname.includes("/checkpoints/") || /\/projects(?:\/|$)|\/models\//.test(pathname)) {
        unexpected.push([req.method(),pathname]);
      }
    });
    const controls = ["Open saved version","Clear confirmed receipt"].map(name => panel.getByRole("button",{name,exact:true}));
    for (const control of controls) assert.ok(await control.isDisabled());
    const failure = page.waitForResponse(r => new URL(r.url()).pathname === "/api/health" && r.status() === 503);
    await refresh.click();
    await failure;
    await panel.locator("[data-checkpoint-refresh-health]:enabled").waitFor({timeout:6000});
    assert.equal(healthReads,reads+1);
    assert.ok(await refresh.isEnabled());
    offline = false;
    await refresh.click();
    const check = panel.getByRole("button",{name:"Check receipt",exact:true});
    await check.waitFor({timeout:6000});
    assert.equal(healthReads,reads+2);
    assert.deepEqual(unexpected, []);
    assert.deepEqual(await pendingRecords(page), before);
    await check.click();
    await panel.locator('[data-checkpoint-recovery-status="committed"]').waitFor({timeout:5000});
    for (const control of controls) assert.ok(await control.isEnabled());
    assert.deepEqual(unexpected, [["GET",`/api/v1/checkpoints/version/${before[0].parentId}/${before[0].requestId}`]]);
    assert.equal(library.requests.length,posts);
    const after = await page.evaluate(() => window.__kyuubikiPwdt.state());
    for (const key of ["selectedProjectId","selectedModelId","selectedVersionId","loadedModelName"]) {
      assert.equal(after[key],state[key],key);
    }
  });
});

test("journal read failure is not zero pending saves and explicit refresh is local only", { timeout: 120_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    await seed(page);
    library.failVersions = true;
    await assert.rejects(invoke(page, "model/save", { name: "Do not lose" }));
    const before = await pendingRecords(page);
    assert.equal(before.length, 1);
    const count = library.requests.length;
    const checks = [];
    page.on("request", (req) => {
      if (new URL(req.url()).pathname.includes("/checkpoints/")) checks.push(req.method());
    });
    const descriptor = await page.evaluateHandle(() => {
      const original = Object.getOwnPropertyDescriptor(window, "indexedDB");
      Object.defineProperty(window, "indexedDB", { configurable: true, value: undefined });
      return original;
    });
    await openSavedModels(page);
    const panel = page.locator("[data-checkpoint-recovery-panel]");
    await panel.locator("summary").click();
    await panel.getByRole("alert").waitFor();
    assert.doesNotMatch(await panel.locator("summary").innerText(), /0\s*\/\s*64/);
    assert.equal(await panel.locator("select").count(), 0);
    await page.evaluate(original => {
      if (original) Object.defineProperty(window, "indexedDB", original);
      else delete window.indexedDB;
      if (!window.indexedDB) throw new Error("browser did not restore IndexedDB");
    }, descriptor);
    await descriptor.dispose();
    await panel.locator("[data-checkpoint-recovery-retry]").click({timeout:5000});
    await panel.locator("select").waitFor({ timeout: 5000 });
    assert.match(await panel.locator("summary").innerText(), /1\s*\/\s*64/);
    assert.equal(await panel.getByRole("alert").count(), 0);
    assert.deepEqual(await pendingRecords(page), before);
    assert.equal(library.requests.length, count);
    assert.deepEqual(checks, []);
  });
});

test("unavailable journal blocks before save transport without clearing the current draft", { timeout: 120_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    await seed(page);
    const draft = await page.evaluate(() => window.__kyuubikiPwdt.state());
    const requests = library.requests.length;
    await page.evaluate(() => Object.defineProperty(window, "indexedDB", { configurable: true, value: undefined }));
    await assert.rejects(page.evaluate(() => window.__kyuubikiPwdt.saveModel({ name: "Must not send" })), /journal_unavailable/);
    assert.equal(library.requests.length, requests);
    assert.equal((await page.evaluate(() => window.__kyuubikiPwdt.state())).selectedVersionId, draft.selectedVersionId);
    assert.equal((await page.evaluate(() => window.__kyuubikiPwdt.state())).loadedModelName, draft.loadedModelName);
  });
});

test("deleted result is reported after reload and never recreated by recovery", { timeout: 120_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    await seed(page);
    library.loseVersionResponseOnce = true;
    await assert.rejects(page.evaluate(() => window.__kyuubikiPwdt.saveModel({ name: "Deleted receipt" })));
    const removed = library.versions.pop();
    assert.ok(removed);
    const writes = library.writes.length;
    await openWorkbench(page);
    const { pending: [entry] } = await invoke(page, "model/listPendingSaves");
    assert.equal((await invoke(page, "model/checkPendingSave", { key: entry.key })).checkpoint.status, "deleted");
    await assert.rejects(invoke(page, "model/openRecoveredSave", { key: entry.key }), /result_deleted/);
    await invoke(page, "model/acknowledgeSave", { key: entry.key });
    assert.deepEqual((await invoke(page, "model/listPendingSaves")).pending, []);
    assert.equal(library.writes.length, writes);
  });
});
