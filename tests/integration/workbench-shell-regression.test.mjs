import test from "node:test";
import assert from "node:assert/strict";
import {
  assertWorkbenchShellRegression,
  chromium,
  createWorkbenchRegressionEnvironment,
} from "./workbench-shell-regression.shared.mjs";
import { captureDesktopGuiArtifacts } from "./desktop-gui-artifacts.mjs";
import { launchIntegrationBrowser } from "./playwright-browser.shared.mjs";

test("Workbench keyboard: command palette follows the visible workspace when its navigation bar disappears", async t => {
  const env = await createWorkbenchRegressionEnvironment();
  t.after(() => env.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await loadWithManualPoll(page, env.workbenchUrl);
  const trigger = page.locator("[data-command-trigger]");
  const choose = async term => {
    await page.keyboard.press("Control+Shift+p");
    await page.locator("#command-palette input").fill(term);
    await page.keyboard.press("Enter");
    await page.locator("#command-palette").waitFor({ state: "hidden" });
  };
  await trigger.focus();
  await choose("workbench");
  const region = page.locator('[data-shell-pane="workbench"]');
  await region.waitFor();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.ok(await region.evaluate(node => node === document.activeElement));
  assert.equal(await region.getAttribute("tabindex"), "-1", "no new sequential stop");
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.id), "workbench-frame");
  await page.locator(".viewer__back-button").focus();
  await choose("control");
  assert.ok(await page.locator('[data-shell-page="control"]').evaluate(node => node === document.activeElement));
});

async function loadWithManualPoll(page, url) {
  await page.addInitScript(() => {
    const interval = window.setInterval.bind(window);
    window.setInterval = (callback, delay, ...args) => {
      if (delay !== 5000) return interval(callback, delay, ...args);
      window.pollConsole = callback;
      return 1;
    };
  });
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForFunction(() => typeof window.pollConsole === "function");
  await page.locator(".viewer__back-button").click();
}

for (const log of [false, true]) {
  test("Workbench polling preserves a pending manual " + (log ? "log" : "status") + " failure", async t => {
    const env = await createWorkbenchRegressionEnvironment();
    t.after(() => env.cleanup());
    const browser = await launchIntegrationBrowser(chromium);
    t.after(() => browser.close());
    const page = await browser.newPage();
    await loadWithManualPoll(page, env.workbenchUrl);
    if (log) await page.locator('[data-console-tab="logs"]').click();
    const statusBefore = await page.locator("#status-output").textContent();
    await page.evaluate(log => {
      const invoke = window.__TAURI__.core.invoke;
      window.manualReads = 0;
      window.__TAURI__.core.invoke = async (command, args) => {
        if (command === (log ? "read_runtime_log" : "service_status") && ++window.manualReads === 1) {
          await new Promise(resolve => { window.finishManual = resolve; });
          throw new Error("failed manual refresh");
        }
        return invoke(command, args);
      };
    }, log);
    await page.locator(log ? '[data-action="refresh-log"]' : '#workflow-step-verify').click();
    await page.waitForFunction(() => typeof window.finishManual === "function");
    await page.evaluate(async () => {
      await window.pollConsole();
      await window.pollConsole();
      window.finishManual();
    });
    await page.waitForFunction(() => window.__kyuubikiWorkbenchActionStatus !== "running");
    assert.equal(await page.evaluate(() => window.__kyuubikiWorkbenchActionStatus), "failed");
    assert.equal(await page.evaluate(() => window.manualReads), 1);
    const output = page.locator(log ? "#log-output" : "#status-output");
    assert.match(await output.textContent(), /failed manual refresh/);
    if (log) assert.equal(await page.locator("#status-output").textContent(), statusBefore, "a log error is not a status report");
    await page.evaluate(() => window.pollConsole());
    assert.equal(await page.evaluate(() => window.manualReads), 2);
    assert.doesNotMatch(await output.textContent(), /failed manual refresh/);
  });
}

for (const log of [false, true]) {
  test("Workbench superseded " + (log ? "log" : "status") + " reads cannot claim completion", async t => {
    const env = await createWorkbenchRegressionEnvironment();
    t.after(() => env.cleanup());
    const browser = await launchIntegrationBrowser(chromium);
    t.after(() => browser.close());
    const page = await browser.newPage();
    await loadWithManualPoll(page, env.workbenchUrl);
    if (log) await page.locator('[data-console-tab="logs"]').click();
    const action = page.locator(log ? '[data-action="refresh-log"]' : '#workflow-step-verify');
    for (const fail of [true, false]) {
      await page.evaluate(([log, fail]) => {
        const invoke = window.__TAURI__.core.invoke;
        window.release = null;
        window.__TAURI__.core.invoke = async (command, args) => {
          if (command === (log ? "read_runtime_log" : "service_status")) {
            window.__TAURI__.core.invoke = invoke;
            await new Promise(resolve => { window.release = resolve; });
            if (fail) throw Error("previous request failed");
          }
          return invoke(command, args);
        };
      }, [log, fail]);
      await action.click();
      await page.waitForFunction(() => !!window.release);
      if (log) await page.locator('[data-log-service="' + (fail ? "agent-5002" : "frontend") + '"]').click();
      else await page.keyboard.press("Control+1");
      await page.evaluate(() => window.release());
      await page.waitForFunction(() => window.__kyuubikiWorkbenchActionStatus !== "running");
      assert.equal(await page.evaluate(() => window.__kyuubikiWorkbenchActionStatus), "cancelled");
      assert.equal(await page.evaluate(() => window.__kyuubikiWorkbenchLastCompletedAction), undefined);
      if (log) assert.equal(await page.locator("#log-output").textContent(), (fail ? "agent-5002" : "frontend") + " log mock");
      assert.doesNotMatch(await page.locator("#status-output").textContent(), /previous request failed/);
    }
    await action.click();
    await page.waitForFunction(() => window.__kyuubikiWorkbenchActionStatus === "completed");
    assert.deepEqual(await page.evaluate(() => window.__mockErrors), []);
  });
}

test("Workbench missing status never appears loaded and recovers after a good observation", async t => {
  const env = await createWorkbenchRegressionEnvironment();
  t.after(() => env.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage();
  await loadWithManualPoll(page, env.workbenchUrl);
  const report = page.locator("#status-output");
  const cards = page.locator("#status-plane > *");
  const refresh = page.locator("#workflow-step-verify");
  const observe = async () => {
    await refresh.click();
    await page.waitForFunction(() => window.__kyuubikiWorkbenchActionStatus !== "running");
    return page.evaluate(() => window.__kyuubikiWorkbenchActionStatus);
  };
  assert.ok(await cards.count());
  await page.evaluate(() => {
    const invoke = window.__TAURI__.core.invoke;
    const malformed = [null, {}, { rendered: "last session healthy", summary: {} }];
    let background = true;
    window.__TAURI__.core.invoke = async (command, args) => {
      if (command === "service_status") {
        if (background) { background = false; throw Error("observation interrupted"); }
        if (malformed.length) return malformed.shift();
      }
      return invoke(command, args);
    };
  });
  await page.evaluate(() => window.pollConsole());
  assert.match(await report.textContent(), /observation interrupted/);
  assert.equal(await cards.count(), 0);
  for (let i = 0; i < 3; i++) {
    assert.equal(await observe(), "failed");
    assert.match(await report.textContent(), /Status unavailable · Refresh/);
    assert.doesNotMatch(await report.textContent(), /loaded|healthy|Cannot read/);
    assert.equal(await cards.count(), 0);
  }
  assert.equal(await observe(), "completed");
  assert.ok(await cards.count());
  assert.match(await report.textContent(), /runtimes:\s*\d+/);
});

for (const lateFailure of [true, false]) {
  test("Workbench status: a late " + (lateFailure ? "failure" : "success") + " cannot decide a newer refresh", async t => {
    const env = await createWorkbenchRegressionEnvironment();
    t.after(() => env.cleanup());
    const browser = await launchIntegrationBrowser(chromium);
    t.after(() => browser.close());
    const page = await browser.newPage();
    await loadWithManualPoll(page, env.workbenchUrl);
    await page.evaluate(lateFailure => {
      const invoke = window.__TAURI__.core.invoke;
      let reads = 0;
      window.__TAURI__.core.invoke = async (command, args) => {
        if (command === "service_status") {
          const captured = ++reads;
          if (captured === 1) await new Promise(resolve => { window.finishPriorStatus = resolve; });
          if (captured === (lateFailure ? 1 : 2)) throw new Error(captured === 1 ? "old problem" : "current problem");
        }
        return invoke(command, args);
      };
    }, lateFailure);
    const refresh = page.locator("#workflow-step-verify");
    await refresh.click();
    await page.waitForFunction(() => typeof window.finishPriorStatus === "function");
    await refresh.click();
    const status = lateFailure ? "completed" : "failed";
    await page.waitForFunction(value => window.__kyuubikiWorkbenchActionStatus === value, status);
    const snapshot = () => page.evaluate(() => ({
      output: document.getElementById("status-output").textContent,
      action: window.__kyuubikiWorkbenchActionStatus,
      last: window.__kyuubikiWorkbenchLastCompletedAction,
      settled: window.__kyuubikiWorkbenchActionSettledAt,
    }));
    const current = await snapshot();
    if (!lateFailure) assert.match(current.output, /current problem/);
    await page.evaluate(async () => {
      window.finishPriorStatus();
      await new Promise(resolve => requestAnimationFrame(resolve));
    });
    assert.deepEqual(await snapshot(), current);
  });
}

test("Workbench log switch keeps the active source through late reads and failures", { timeout: 45_000 }, async t => {
  const env = await createWorkbenchRegressionEnvironment();
  t.after(() => env.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage();
  await loadWithManualPoll(page, env.workbenchUrl);
  await page.locator('[data-console-tab="logs"]').click();
  const log = page.locator("#log-output");
  assert.equal(await log.textContent(), "frontend log mock");
  await page.evaluate(() => {
    const invoke = window.__TAURI__.core.invoke;
    window.reads = [];
    window.__TAURI__.core.invoke = (command, args) => {
      if (command !== "read_runtime_log") return invoke(command, args);
      return new Promise((resolve, reject) => {
        const service = args.payload.service;
        window.reads.push((text, other) => text == null ? reject(new Error("old source unavailable"))
          : resolve({ service: other ?? service, rendered: text }));
      });
    };
  });
  const choose = name => page.locator('[data-log-service="' + name + '"]').click();
  const finish = (i, text, service) => page.evaluate(([i, text, service]) => {
    window.reads[i](text, service);
  }, [i, text, service]);

  await choose("agent-5001");
  await choose("agent-5002");
  await choose("agent-5001");
  await finish(2, "current A");
  await finish(0, "obsolete A");
  assert.equal(await log.textContent(), "current A", "an older read of the same label lost ownership");
  await finish(1, null);
  assert.equal(await log.textContent(), "current A", "late B failure cannot replace A");
  await choose("agent-5002");
  assert.notEqual(await log.textContent(), "current A", "no old lines under the new label");
  await finish(3, "other service", "frontend");
  assert.match(await log.textContent(), /agent-5002 · Status unavailable · Refresh/);
  await choose("agent-5002");
  await finish(4, "current B");
  assert.equal(await log.textContent(), "current B");
  assert.deepEqual(await page.evaluate(() => window.__mockErrors), []);
});

test("keyboard Back and explicit automation navigation supersede a pending project handoff", { timeout: 60_000 }, async t => {
  const editorUrl = "http://127.0.0.1:3000";
  const env = await createWorkbenchRegressionEnvironment({ editorUrl });
  t.after(() => env.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route(editorUrl + "/**", route => route.fulfill({
    contentType: "text/html",
    body: `<main id="editor">Isolated editor</main><script>
      window.selections = [];
      addEventListener("message", e => {
        if (e.data?.type !== "kyuubiki:open-existing-project/v1" || !e.ports[0]) return;
        if (e.data.probe) e.ports[0].postMessage({ ready: true });
        else {
          window.selections.push(e.data.projectId);
          e.ports[0].postMessage({ selected: e.data.projectId });
        }
        e.ports[0].close();
      });
    </script>`,
  }));
  await page.goto(env.workbenchUrl, { waitUntil: "networkidle" });
  await page.bringToFront();
  await page.frameLocator("#workbench-frame").locator("#editor").waitFor();
  await page.evaluate(() => {
    const original = window.__TAURI__.core.invoke;
    const h = window.handoffTest = { receipts: [] };
    window.__TAURI__.core.invoke = async (command, payload) => {
      if (command === "claim_project_handoff") {
        const ticket = h.ticket;
        h.ticket = null;
        if (ticket && h.pause === "claim") await new Promise(resolve => { h.release = resolve; });
        return ticket;
      }
      if (command === "finish_project_handoff") {
        h.receipts.push(payload);
        if (h.pause === "finish") await new Promise(resolve => { h.release = resolve; });
        return;
      }
      return original(command, payload);
    };
  });
  const ticket = (id, pause) => page.evaluate(({ id, pause }) => {
    Object.assign(window.handoffTest, { ticket: { id, projectId: "beam", expires: Date.now() + 30_000 }, pause, release: null });
    window.dispatchEvent(new Event("focus"));
  }, { id, pause });
  const release = () => page.evaluate(() => window.handoffTest.release());
  const back = page.locator(".viewer__back-button");
  const control = page.locator('[data-shell-page="control"]');
  await back.press("Enter");
  assert.equal(await control.evaluate(el => el === document.activeElement), true);
  const enter = page.locator("#workflow-step-enter");
  await enter.press("Enter");
  await ticket("opened", "finish");
  await page.waitForFunction(() => !!window.handoffTest.release);
  await back.press("Enter");
  await release();
  assert.equal(await enter.evaluate(el => el === document.activeElement), true);
  assert.equal(await control.getAttribute("aria-pressed"), "true");
  assert.equal(await page.evaluate(() => window.__kyuubikiGui.state().page), "control");

  await ticket("withdrawn", "claim");
  await page.waitForFunction(() => !!window.handoffTest.release);
  await page.evaluate(() => window.__kyuubikiGui.invoke("nav/open", { page: "control" }));
  await release();
  await page.waitForFunction(() => window.handoffTest.receipts.length === 2);
  assert.equal(await page.evaluate(() => window.__kyuubikiGui.state().page), "control");
  const editor = () => page.frame({ url: editorUrl + "/**" });
  assert.deepEqual(await editor().evaluate(() => window.selections), ["beam"]);
  await ticket("before-reload", "claim");
  await page.waitForFunction(() => !!window.handoffTest.release);
  const reloaded = page.waitForEvent("framenavigated", frame => frame.url().startsWith(editorUrl + "/"));
  await page.locator('[data-action-menu="viewer"] > summary').click();
  await page.locator('[data-shell-pane="control"] [data-action="reload-frame"]').click();
  await reloaded;
  await page.frameLocator("#workbench-frame").locator("#editor").waitFor({ state: "attached" });
  await release();
  await page.waitForFunction(() => window.handoffTest.receipts.length === 3);
  assert.deepEqual(await editor().evaluate(() => window.selections), []);
  assert.equal(await page.evaluate(() => window.__kyuubikiGui.state().page), "control");
  await ticket("retry", null);
  await page.waitForFunction(() => window.__kyuubikiGui.state().page === "workbench");
  assert.deepEqual(await page.evaluate(() => window.handoffTest.receipts), [
    { id: "opened", selected: "beam" }, { id: "withdrawn", selected: null },
    { id: "before-reload", selected: null }, { id: "retry", selected: "beam" },
  ]);
  assert.deepEqual(await editor().evaluate(() => window.selections), ["beam"]);
  assert.equal(await page.evaluate(() => window.__mockInvocations.some(x => x.command === "guarded_mutation_action")), false);
});

test(
  "Workbench desktop shell mounts runtime, logs, and embedded viewer cleanly in headless preview",
  async () => {
    const environment = await createWorkbenchRegressionEnvironment();
    let browser;

    try {
      browser = await launchIntegrationBrowser(chromium);
      for (const viewport of [
        { width: 1440, height: 1100 },
        { width: 1180, height: 920 },
        { width: 1080, height: 760 },
      ]) {
        const page = await browser.newPage();
        try {
          await page.goto(environment.workbenchUrl, { waitUntil: "networkidle", timeout: 60_000 });
          await assertWorkbenchShellRegression(page, viewport);
        } catch (error) {
          await captureDesktopGuiArtifacts(page, {
            suite: "workbench-shell-regression",
            scenario: "runtime-logs-viewer",
            viewport,
            error,
          });
          throw error;
        } finally {
          await page.close();
        }
      }

      const viewerPage = await browser.newPage();
      try {
        await viewerPage.goto(environment.workbenchUrl, { waitUntil: "networkidle" });
        const edge = viewerPage.frameLocator("#workbench-frame").locator("#edge-action");
        for (const [width, height] of [[1440, 900], [1080, 760], [820, 620], [390, 844]]) {
          await viewerPage.setViewportSize({ width, height });
          const frame = await viewerPage.locator("#workbench-frame").boundingBox();
          const dock = await viewerPage.locator(".viewer__toolbar").boundingBox();
          assert.ok(dock.y >= frame.y + frame.height - 1, `Return toolbar covers embedded controls at ${width}`);
          assert.ok(dock.y + dock.height <= height + 1 && frame.height >= height - 46,
            `Shell chrome displaced the workspace at ${width}`);
          await edge.click({ timeout: 3000 });
          assert.equal(await edge.textContent(), "clicked");
        }
        await viewerPage.locator(".viewer__back-button").click();
        await viewerPage.waitForSelector('[data-shell-pane="control"]:not(.hidden)');
      } finally {
        await viewerPage.close();
      }

      const failurePage = await browser.newPage();
      try {
        await failurePage.goto(environment.workbenchUrl, { waitUntil: "networkidle", timeout: 60_000 });
        await failurePage.evaluate(() => {
          document.querySelector('[data-action="reload-frame"]')?.click();
        });
        await failurePage.waitForFunction(
          () => window.__kyuubikiWorkbenchActionStatus === "completed",
        );
        const priorCompletion = await failurePage.evaluate(() => ({
          action: window.__kyuubikiWorkbenchLastCompletedAction,
          at: window.__kyuubikiWorkbenchActionCompletedAt,
        }));
        await failurePage.evaluate(() => {
          const originalInvoke = window.__TAURI__.core.invoke;
          window.__workbenchOriginalInvoke = originalInvoke;
          window.__TAURI__.core.invoke = async (command, payload) => {
            if (command === "service_status") throw new Error("forced workbench status failure");
            return originalInvoke(command, payload);
          };
        });
        await failurePage.evaluate(() => {
          document.querySelector('[data-action="refresh"]')?.click();
        });
        await failurePage.waitForFunction(
          () => window.__kyuubikiWorkbenchActionStatus === "failed",
        );
        const failure = await failurePage.evaluate(() => ({
          action: window.__kyuubikiWorkbenchLastCompletedAction,
          at: window.__kyuubikiWorkbenchActionCompletedAt,
          output: document.querySelector("#status-output")?.textContent || "",
        }));

        assert.deepEqual(
          { action: failure.action, at: failure.at },
          priorCompletion,
          "a failed refresh must preserve the previous successful action receipt",
        );
        assert.match(failure.output, /forced workbench status failure/);
      } finally {
        await failurePage.close();
      }
    } finally {
      await browser?.close();
      await environment.cleanup();
    }
  },
  { timeout: 180_000 },
);
