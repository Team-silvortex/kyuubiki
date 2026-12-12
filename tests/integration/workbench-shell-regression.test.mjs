import test from "node:test";
import assert from "node:assert/strict";
import {
  assertWorkbenchShellRegression,
  chromium,
  createWorkbenchRegressionEnvironment,
} from "./workbench-shell-regression.shared.mjs";
import { captureDesktopGuiArtifacts } from "./desktop-gui-artifacts.mjs";
import { launchIntegrationBrowser } from "./playwright-browser.shared.mjs";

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
