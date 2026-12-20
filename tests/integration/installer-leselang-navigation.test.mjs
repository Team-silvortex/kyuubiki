import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { assertNoPageErrors, chromium, createDesktopShellRegressionEnvironment } from "./desktop-shell-regression.shared.mjs";
import { launchIntegrationBrowser } from "./playwright-browser.shared.mjs";
import { routeLeselangBridge, runShellLese } from "./leselang-browser-bridge.shared.mjs";
import { describeLeselang, leseWorker } from "./leselang-version.shared.mjs";

const root = process.env.KYUUBIKI_LESELANG_ROOT;
test("Installer: Leselang confirms the visible Services page but never controls services", {
  skip: root ? false : "set KYUUBIKI_LESELANG_ROOT to a built Leselang checkout",
  timeout: 60_000,
}, async t => {
  t.diagnostic("Leselang: " + JSON.stringify(await describeLeselang(root)));
  const dist = path.resolve(root, "packages/javascript/dist");
  const { createNodeAgentTransport } = await import(pathToFileURL(path.join(dist, "node/index.js")));
  const program = await readFile(new URL("../../apps/installer-gui/examples/leselang/open-services.lese", import.meta.url), "utf8");
  const desktop = await createDesktopShellRegressionEnvironment();
  t.after(() => desktop.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage();
  const { sdk } = await routeLeselangBridge(page, desktop.installerUrl, dist);
  await page.goto(desktop.installerUrl, { waitUntil: "networkidle" });
  const endpoint = { window: "installer", epoch: randomUUID() };
  const carrier = createNodeAgentTransport({
    executable: leseWorker(root), catalog: raw => raw,
  });
  t.after(() => carrier.close(endpoint));
  const run = afterClick => runShellLese({ page, carrier, endpoint, sdk, program, afterClick });
  async function visible(name) {
    await page.locator('[data-panel="' + name + '"]').waitFor({ state: "visible" });
    assert.equal(await page.locator(".sidebar-tab[aria-current=page]").getAttribute("data-tab"), name);
    assert.deepEqual(await page.locator(".panel[data-panel]:visible").evaluateAll(els => els.map(el => el.dataset.panel)), [name]);
  }
  await visible("overview");
  const count = await page.evaluate(() => window.__mockInvocations.length);
  const opened = await run();
  assert.deepEqual(opened.report.result, { type: "boolean", value: true });
  assert.deepEqual(opened.trace.filter(r => r.op === "gui.click"), [{ op: "gui.click", target: "open_services", value: true }]);
  assert.equal(opened.trace.at(-1).value.value, "services");
  await visible("services");
  const repeated = await run();
  assert.equal(repeated.report.result.value, false);
  assert.ok(!repeated.trace.some(r => r.op === "gui.click"));
  const home = () => page.locator('.sidebar-tab[data-tab="overview"]').click();
  await home();
  const interrupted = await run(async () => { await visible("services"); await home(); });
  assert.deepEqual(interrupted.report.result, { type: "boolean", value: false });
  assert.equal(interrupted.trace.at(-1).value.value, "overview");
  await visible("overview");
  const commands = await page.evaluate(start => window.__mockInvocations.slice(start).map(x => x.command), count);
  assert.deepEqual(commands, [], "navigating must not invoke native commands");
  await assertNoPageErrors(page);
});
