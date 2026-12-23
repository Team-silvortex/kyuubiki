import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hubMockSource, installerMockSource } from "./desktop-shell-regression-fixtures.mjs";
import { closeHttpPreview } from "./http-preview-lifecycle.shared.mjs";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export const { chromium } = createRequire(`${ROOT}/apps/frontend/package.json`)("playwright");

// Keep the complete mock IPC ledger. Only mark a preference read made
// synchronously by the recurring language timer, never a same-name GUI call.
export async function traceShellPolling(page) {
  await page.addInitScript(() => {
    const schedule = window.setInterval.bind(window);
    const polls = window.__mockPreferencePolls = new WeakSet();
    window.setInterval = (cb, ms, ...args) => {
      if (ms !== 2000 || typeof cb !== "function") return schedule(cb, ms, ...args);
      return schedule(function (...values) {
        const calls = window.__mockInvocations;
        const from = calls?.length;
        try { return cb.apply(this, values); }
        finally {
          for (const call of calls?.slice(from) ?? []) {
            if (call.command === "get_global_language_preference" &&
                call.payload && !Object.keys(call.payload).length) polls.add(call);
          }
        }
      }, ms, ...args);
    };
  });
}

export function shellCommandsSince(page, start) {
  return page.evaluate(i => window.__mockInvocations.slice(i)
    .filter(call => !window.__mockPreferencePolls.has(call)).map(call => call.command), start);
}

const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml; charset=utf-8",
};

function injectMockScript(indexHtml) {
  return indexHtml.replace(
    '<script type="module" src="./app.js"></script>',
    '<script src="./mock-tauri.js"></script>\n    <script type="module" src="./app.js"></script>',
  );
}

function ensureCopiedPreview(appDirName) {
  const tempRoot = mkdtempSync(path.join(os.tmpdir(), "kyuubiki-desktop-regression-"));
  const destination = path.join(tempRoot, appDirName);
  const source = path.join(ROOT, "apps", appDirName, "ui");
  cpSync(source, destination, { recursive: true });
  cpSync(path.join(ROOT, "apps", "desktop-shared", "ui"), path.join(destination, "desktop-shared", "ui"), {
    recursive: true,
  });
  return { tempRoot, destination };
}

function writePreviewMock(destination, mockSource) {
  const indexPath = path.join(destination, "index.html");
  writeFileSync(indexPath, injectMockScript(readFileSync(indexPath, "utf8")));
  writeFileSync(path.join(destination, "mock-tauri.js"), mockSource);
}

async function serveDirectory(rootDir) {
  const server = createServer(async (request, response) => {
    try {
      const requestUrl = new URL(request.url || "/", "http://127.0.0.1");
      let relativePath = decodeURIComponent(requestUrl.pathname);
      if (relativePath === "/") relativePath = "/index.html";
      const filePath = path.join(rootDir, relativePath);
      if (!filePath.startsWith(rootDir)) {
        response.writeHead(403);
        response.end("forbidden");
        return;
      }
      const resolvedPath = existsSync(filePath) ? filePath : `${filePath}/index.html`;
      const data = await fs.readFile(resolvedPath);
      response.writeHead(200, {
        "content-type": MIME_TYPES[path.extname(resolvedPath)] || "application/octet-stream",
      });
      response.end(data);
    } catch (_error) {
      response.writeHead(404);
      response.end("not found");
    }
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object" && "port" in address);
  return {
    url: `http://127.0.0.1:${address.port}/`,
    async close() {
      await closeHttpPreview(server);
    },
  };
}

export async function visibleRects(page, selectors) {
  return page.evaluate((passedSelectors) => {
    return passedSelectors.map((selector) => {
      const element = document.querySelector(selector);
      if (!element) return { selector, exists: false };
      const rect = element.getBoundingClientRect();
      return {
        selector,
        exists: true,
        width: rect.width,
        height: rect.height,
        top: rect.top,
        left: rect.left,
        right: rect.right,
        bottom: rect.bottom,
      };
    });
  }, selectors);
}

export function overlaps(left, right) {
  const x = Math.min(left.right, right.right) - Math.max(left.left, right.left);
  const y = Math.min(left.bottom, right.bottom) - Math.max(left.top, right.top);
  return x > 1 && y > 1;
}

export async function createDesktopShellRegressionEnvironment() {
  const hubPreview = ensureCopiedPreview("hub-gui");
  const installerPreview = ensureCopiedPreview("installer-gui");

  writePreviewMock(hubPreview.destination, hubMockSource());
  writePreviewMock(installerPreview.destination, installerMockSource());

  const hubServer = await serveDirectory(hubPreview.destination);
  const installerServer = await serveDirectory(installerPreview.destination);

  return {
    hubUrl: hubServer.url,
    installerUrl: installerServer.url,
    async cleanup() {
      await Promise.all([hubServer.close(), installerServer.close()]);
      rmSync(hubPreview.tempRoot, { recursive: true, force: true });
      rmSync(installerPreview.tempRoot, { recursive: true, force: true });
    },
  };
}

export async function assertNoPageErrors(page) {
  const errors = await page.evaluate(() => window.__mockErrors || []);
  assert.deepEqual(errors, []);
}

export async function assertTauriInvocations(page, expectedCommands) {
  const commands = await page.evaluate(() =>
    (window.__mockInvocations || []).map((entry) => entry.command),
  );
  for (const command of expectedCommands) {
    assert.ok(commands.includes(command), `expected Tauri invocation: ${command}`);
  }
}

export async function assertLanguageChange(page, language) {
  const before = await page.evaluate(
    (expectedLanguage) =>
      (window.__mockInvocations || []).filter(
        (entry) => entry.command === "set_global_language_preference"
          && entry.payload?.payload?.language === expectedLanguage,
      ).length,
    language,
  );
  await page.locator("#desktop-settings-open").click();
  await page.locator("#shell-language-select").selectOption(language);
  await page.waitForFunction(
    ({ expectedLanguage, count }) =>
      (window.__mockInvocations || []).filter(
        (entry) =>
          entry.command === "set_global_language_preference" &&
          entry.payload?.payload?.language === expectedLanguage,
      ).length > count,
    { expectedLanguage: language, count: before },
    { timeout: 5_000 },
  );
  assert.equal(await page.locator("#shell-language-select").inputValue(), language);
  await page.locator("#desktop-settings > button").click();
}

export async function assertActionInvokes(
  page,
  action,
  command,
  guardedAction,
  selector,
  { acceptConfirmation = false } = {},
) {
  const before = await page.evaluate(
    ({ expectedCommand, expectedAction }) =>
      (window.__mockInvocations || []).filter(
        (entry) =>
          entry.command === expectedCommand &&
          (!expectedAction || entry.payload?.payload?.action === expectedAction),
      ).length,
    { expectedCommand: command, expectedAction: guardedAction },
  );
  const button = selector
    ? page.locator(selector)
    : page.locator(`button[data-action="${action}"]:visible`).first();
  // A successful command can close its own menu before the receipt arrives.
  const installerAction = await button.getAttribute("data-action");
  if (acceptConfirmation) {
    page.once("dialog", (dialog) => dialog.accept());
  }
  await button.click();
  try {
    await page.waitForFunction(
      ({ expectedCommand, expectedAction, count }) =>
        (window.__mockInvocations || []).filter(
          (entry) =>
            entry.command === expectedCommand &&
            (!expectedAction || entry.payload?.payload?.action === expectedAction),
        ).length > count,
      { expectedCommand: command, expectedAction: guardedAction, count: before },
      { timeout: 5_000 },
    );
    const hasInstallerLifecycle = await page.evaluate(
      () => typeof window.__kyuubikiInstallerActionStatus === "string",
    );
    if (installerAction && hasInstallerLifecycle) {
      await page.waitForFunction(
        (expectedAction) =>
          window.__kyuubikiInstallerLastCompletedAction === expectedAction &&
          window.__kyuubikiInstallerActionStatus === "completed",
        installerAction,
        { timeout: 5_000 },
      );
    }
  } catch (error) {
    const observed = await page.evaluate(() => ({
      busy: document.body?.dataset?.busy || null,
      lastAction: window.__kyuubikiHubLastAction || null,
      lastCompletedAction: window.__kyuubikiHubLastCompletedAction || null,
      invocations: (window.__mockInvocations || []).map((entry) => entry.command),
    }));
    throw new Error(
      `action ${action} did not invoke ${command}: ${JSON.stringify(observed)}; ${String(error)}`,
    );
  }
}

export async function assertInstallerRegression(page, viewport) {
  await page.setViewportSize(viewport);
  await page.goto(page.url(), { waitUntil: "networkidle", timeout: 60_000 });

  await page.waitForSelector("#completion-banner:not([hidden])");
  await page.waitForFunction(() =>
    /Unified regression gate is warn/.test(
      document.querySelector("#completion-message")?.textContent || "",
    ),
  );
  assert.match(
    await page.locator("#completion-message").textContent(),
    /Unified regression gate is warn/,
  );
  assert.equal(await page.locator("#doctor-grid > *").count(), 3);
  assert.equal(await page.locator("#completion-banner").getAttribute("data-severity"), "warning");
  assert.match(await page.locator("#service-status").textContent(), /Runtime local .*local agents 2/);
  assert.equal(await page.locator("#service-status-plane .desktop-runtime-plane__card").count(), 4);
  assert.equal(await page.locator("#regression-gate-status").textContent(), "warn");
  assert.match(await page.locator("#regression-gate-reasons").textContent(), /Workflow catalog:/);
  await assertLanguageChange(page, "zh");

  await page.locator('button.sidebar-tab[data-tab="integrity"]').click();
  await page.waitForSelector('[data-panel="integrity"].panel-visible[aria-busy="false"] #integrity-headline');
  assert.match(
    await page.locator("#integrity-headline").textContent(),
    /Standard install contract is healthy/,
  );
  await assertActionInvokes(page, "refresh-integrity", "installation_integrity_report");

  await page.locator('button.sidebar-tab[data-tab="updates"]').click();
  await page.waitForSelector('[data-panel="updates"].panel-visible #update-state-headline');
  assert.match(await page.locator("#update-state-headline").textContent(), /Update state is unknown/);
  assert.equal(await page.locator("#update-source-output").textContent(), "local update source");
  await assertActionInvokes(page, "refresh-update-plan", "unified_update_plan");
  await assertActionInvokes(page, "refresh-update-preview", "unified_update_preview");

  const rects = await visibleRects(page, [
    '[data-panel="updates"].panel-visible .update-summary-card:nth-of-type(1)',
    '[data-panel="updates"].panel-visible .update-summary-card:nth-of-type(2)',
    '[data-panel="updates"].panel-visible .update-summary-card:nth-of-type(3)',
  ]);
  rects.forEach((rect) => {
    assert.equal(rect.exists, true, `${rect.selector} should exist`);
    assert.ok(rect.width > 40, `${rect.selector} should have width`);
    assert.ok(rect.height > 40, `${rect.selector} should have height`);
  });
  assert.equal(overlaps(rects[0], rects[1]), false, "Installer update cards should not overlap");
  assert.equal(overlaps(rects[1], rects[2]), false, "Installer update cards should not overlap");
  await page.locator('[data-panel="updates"] [data-installer-section-target="source"]').click();
  await assertActionInvokes(
    page,
    "save-update-source",
    "guarded_mutation_action",
    "write_update_source_config",
  );

  await page.locator('button.sidebar-tab[data-tab="services"]').click();
  await page.waitForSelector('[data-panel="services"].panel-visible #runtime-log');
  assert.equal(await page.locator("#runtime-log").textContent(), "runtime log mock");
  await assertActionInvokes(page, "service-start-local", "guarded_mutation_action", "service_start");
  await assertActionInvokes(page, "load-log", "read_runtime_log");

  await page.locator('button.sidebar-tab[data-tab="setup"]').click();
  await page.waitForSelector('[data-panel="setup"].panel-visible');
  await page.locator('[data-action-menu="environment"] > summary').click();
  await assertActionInvokes(
    page,
    "init-env",
    "guarded_mutation_action",
    "init_env",
  );
  await page.locator('button[data-action="use-cloud-mode"]:visible').first().click();
  await page.waitForFunction(() => /已选择云端 PostgreSQL 配置/.test(
    document.querySelector("#completion-message")?.textContent || "",
  ));

  await page.locator('button.sidebar-tab[data-tab="remote"]').click();
  await page.waitForSelector('[data-panel="remote"].panel-visible #remote-target-host');
  await assertActionInvokes(page, "refresh-remote-policy", "remote_deploy_policy");
  await assertActionInvokes(
    page,
    "save-remote-policy",
    "guarded_mutation_action",
    "write_remote_policy",
  );
  await page.locator('[data-panel="remote"] [data-installer-section-target="authority"]').click();
  await assertActionInvokes(
    page,
    "initialize-certificate-authority",
    "guarded_mutation_action",
    "initialize_certificate_authority",
  );
  await page.locator('[data-panel="remote"] [data-installer-section-target="fleet"]').click();
  await assertActionInvokes(page, "refresh-remote-nodes", "remote_node_registry");
  await assertActionInvokes(
    page,
    "probe-remote-node",
    "guarded_mutation_action",
    "probe_remote_node",
  );
  await page.locator('[data-panel="remote"] [data-installer-section-target="agent"]').click();
  await page.locator("#remote-model-artifact-max-bytes").fill("1200000000");
  await assertActionInvokes(
    page,
    "remote-start-agent",
    "guarded_mutation_action",
    "remote_start_agent",
  );
  const remoteAgentLimit = await page.evaluate(() => {
    const invocation = [...(window.__mockInvocations || [])]
      .reverse()
      .find((entry) => entry.payload?.payload?.action === "remote_start_agent");
    return invocation?.payload?.payload?.remoteAgent?.modelArtifactMaxBytes;
  });
  assert.equal(remoteAgentLimit, 1_200_000_000);

  await page.locator('button.sidebar-tab[data-tab="release"]').click();
  await page.waitForSelector('[data-panel="release"].panel-visible #release-platform');
  await assertActionInvokes(page, "stage-release", "guarded_mutation_action", "stage_release");
  await assertActionInvokes(page, "export-launch", "export_launch");
  await assertActionInvokes(
    page,
    "build-installer",
    "guarded_mutation_action",
    "build_installer_bundle",
  );

  await assertTauriInvocations(page, [
    "doctor_report",
    "installation_integrity_report",
    "unified_update_plan",
    "update_source_config",
    "service_status",
    "read_runtime_log",
    "read_env_file",
  ]);
  await assertNoPageErrors(page);
}
