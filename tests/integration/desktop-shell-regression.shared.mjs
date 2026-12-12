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
import { INSTALLER_RUNTIME_PAYLOAD_STATUS } from "./desktop-shell-regression-fixtures.mjs";
import { closeHttpPreview } from "./http-preview-lifecycle.shared.mjs";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export const { chromium } = createRequire(`${ROOT}/apps/frontend/package.json`)("playwright");

const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml; charset=utf-8",
};

const HUB_REGRESSION_GATE = {
  schema_version: "kyuubiki.regression-gate-report/v1",
  generated_at_unix_s: 1782022702,
  catalog_path: "tmp/regression-lane-catalog.json",
  overall_gate_status: "warn",
  failing_lane_count: 0,
  warning_lane_count: 1,
  lanes: [
    {
      id: "workflow-mesh",
      title: "Workflow mesh",
      category: "workflow-regression",
      status: "pass",
      gate_status: "pass",
      gate_reasons: [],
      generated_at_unix_s: 1782021499,
      links: ["workflow-mesh-regression/index.json"],
    },
    {
      id: "direct-mesh-docker",
      title: "Direct-mesh Docker",
      category: "benchmark",
      status: "pass",
      gate_status: "pass",
      gate_reasons: [],
      generated_at_unix_s: 1782009037,
      links: ["direct-mesh-benchmark-container/latest/summary.json"],
    },
    {
      id: "workflow-catalog",
      title: "Workflow catalog",
      category: "workflow-benchmark",
      status: "pass",
      gate_status: "warn",
      gate_reasons: [
        "workflow.heat-thermo-quad-benchmark-json median regression 308% exceeded warn threshold 20%",
        "workflow.heat-thermo-quad-benchmark-json average regression 126.667% exceeded warn threshold 30%",
      ],
      generated_at_unix_s: 1781942450,
      links: ["workflow-catalog-benchmark/latest/compare.json"],
    },
  ],
  rendered: "overall gate: warn | failing lanes: 0 | warning lanes: 1",
};

const INSTALLER_REGRESSION_GATE = {
  schema_version: "kyuubiki.regression-gate-report/v1",
  generated_at_unix_s: 1782022702,
  catalog_path: "tmp/regression-lane-catalog.json",
  overall_gate_status: "warn",
  failing_lane_count: 0,
  warning_lane_count: 1,
  lanes: HUB_REGRESSION_GATE.lanes,
  rendered: "overall gate: warn | failing lanes: 0 | warning lanes: 1",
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

function hubMockSource() {
  return `(() => {
  window.__mockErrors = [];
  window.__mockInvocations = [];
  Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => {} }, configurable: true });
  let currentLanguage = "en";
  window.addEventListener("error", (event) => {
    window.__mockErrors.push({
      type: "error",
      message: event.message,
      filename: event.filename,
    });
  });
  window.addEventListener("unhandledrejection", (event) => {
    window.__mockErrors.push({
      type: "unhandledrejection",
      message: String(event.reason?.message || event.reason || "unknown rejection"),
    });
  });

  const regressionGateReport = ${JSON.stringify(HUB_REGRESSION_GATE, null, 2)};
  const directMeshSnapshot = {
    baseline_path: "tests/integration/benchmarks/direct-mesh-docker-baseline.json",
    output_root: "tmp/direct-mesh-benchmark-container/latest",
    baseline_mean_elapsed_s: 53.457,
    baseline_mean_rss_kib: 84725,
    repeat: 3,
    docker_run_network: "host",
    latest_exists: true,
    latest_generated_at: "2026-06-21T05:57:48Z",
    latest_mean_elapsed_s: 54.771,
    latest_mean_rss_kib: 85102,
    elapsed_delta_pct: 2.458,
    rss_delta_pct: 0.445,
    status: "within_baseline",
  };

  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.url, window.location.href);
    if (url.origin === "http://127.0.0.1:4000" || url.origin === "http://localhost:4000") {
      if (url.pathname === "/api/health") {
        return new Response(JSON.stringify({ status: "ok" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname === "/api/v1/workloads/catalog") {
        return new Response(JSON.stringify({ schema_version: "kyuubiki.workload-catalog/v1", workloads: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname === "/api/v1/workflows/catalog") {
        return new Response(JSON.stringify({ workflows: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname.startsWith("/api/v1/jobs/")) {
        return new Response(JSON.stringify({ status: "completed", rendered: "workflow job completed" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname === "/api/v1/security-events") {
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return originalFetch(input, init);
  };

  window.__TAURI__ = {
    core: {
      invoke: async (command, payload) => {
        window.__mockInvocations.push({ command, payload });
        switch (command) {
          case "get_global_language_preference":
            return { language: currentLanguage };
          case "set_global_language_preference":
            currentLanguage = payload?.payload?.language || "en";
            return { language: currentLanguage };
          case "hub_environment":
            return {
              deployment_mode: "orchestrated_gui",
              host_platform: "macos",
              installer_gui_hint: "apps/installer-gui",
              workbench_gui_hint: "apps/workbench-gui",
              workbench_url: "http://127.0.0.1:3000",
              orchestrator_url: "http://127.0.0.1:4000",
            };
          case "hub_direct_mesh_regression_snapshot":
            return directMeshSnapshot;
          case "service_status":
            if (window.__mockHubStatusUnavailable) throw new Error("offline fixture");
            return { rendered: "services available", summary: { overall_status: "healthy", entries: [] } };
          case "hub_regression_gate_report":
            return regressionGateReport;
          case "launch_workbench_gui":
            return "workbench launch mock";
          case "doctor_report":
            return { rendered: "doctor ok" };
          case "project_bundle_pick_path":
            return payload?.payload?.kind === "directory" ? "/tmp" : "/tmp/existing.kyuubiki";
          case "guarded_mutation_action":
            return payload?.payload?.action === "project_bundle_create"
              ? JSON.stringify({
                  created: true,
                  path: "/tmp/ui-created.kyuubiki",
                  summary: {
                    project_id: "ui-created-project",
                    project_name: "ui-created",
                    schema: "kyuubiki.project/v2",
                    layout: "kyuubiki.project-layout/v1",
                  },
                })
              : "guarded mutation mock";
          case "open_docs_index":
            return "docs index mock";
          case "project_bundle_inspect":
            return JSON.stringify({ project_id: "ui-project", project_name: "UI project", schema: "kyuubiki.project/v2", layout: "kyuubiki.project-layout/v1", models: [], versions: [], jobs: [], results: [] });
          case "project_bundle_validate":
            return "project bundle validate mock";
          default:
            return null;
        }
      },
    },
    event: {
      listen: async () => () => {},
    },
  };
})();`;
}

function installerMockSource() {
  return `(() => {
  window.__mockErrors = [];
  window.__mockInvocations = [];
  let currentLanguage = "en";
  let downloadedUpdateRecord = null;
  let appliedUpdateRecord = null;
  let savedEnvironment = null;
  window.addEventListener("error", (event) => {
    window.__mockErrors.push({
      type: "error",
      message: event.message,
      filename: event.filename,
    });
  });
  window.addEventListener("unhandledrejection", (event) => {
    window.__mockErrors.push({
      type: "unhandledrejection",
      message: String(event.reason?.message || event.reason || "unknown rejection"),
    });
  });

  const regressionGateReport = ${JSON.stringify(INSTALLER_REGRESSION_GATE, null, 2)};
  const doctorReport = {
    platform: "macos",
    workspace: ".",
    checks: [
      { label: "Rust toolchain", ok: true },
      { label: "Node runtime", ok: true },
      { label: "Release layout", ok: true },
    ],
    rendered: "doctor ok",
  };

  window.__TAURI__ = {
    core: {
      invoke: async (command, payload) => {
        window.__mockInvocations.push({ command, payload });
        switch (command) {
          case "get_global_language_preference":
            return { language: currentLanguage };
          case "set_global_language_preference":
            currentLanguage = payload?.payload?.language || "en";
            return { language: currentLanguage };
          case "doctor_report":
            if (window.__installerDoctorUnavailable) throw new Error("fixture doctor unavailable");
            return doctorReport;
          case "installation_integrity_report":
            return {
              schema_version: "kyuubiki.installation-integrity/v1",
              platform: "macos",
              workspace: ".",
              current_version: "2.0.0",
              contract_rules: [],
              layout: [],
              version_checks: [],
              residues: [],
              issues: [],
              rendered: "integrity clear",
            };
          case "unified_update_plan":
            return {
              schema_version: "kyuubiki.unified-update-plan/v1",
              workspace: ".",
              current_version: "2.0.0",
              target_channel: "stable",
              target_tag: "moxi",
              target_version: "2.0.0",
              update_state: "unknown",
              summary: "No update pending.",
              contract_rules: [],
              artifacts: [],
              rendered: "update plan ready",
            };
          case "update_source_config":
            return {
              schema_version: "kyuubiki.update-source-config/v1",
              catalog_path: "tmp/unified-update/catalog.json",
              artifact_root: "tmp/unified-update/artifacts",
              download_dir: "tmp/unified-update/downloads",
              rendered: "local update source",
            };
          case "unified_update_preview":
            return {
              schema_version: "kyuubiki.unified-update-preview/v1",
              channel: "stable",
              target_version: "1.13.0",
              overall_status: "ready_for_apply",
              blocking_issues: 0,
              removable_residue: 0,
              steps: [],
              rendered: "preview ready",
            };
          case "runtime_payload_status":
            return ${JSON.stringify(INSTALLER_RUNTIME_PAYLOAD_STATUS)};
          case "installer_provenance_status":
            return {
              status: "verified",
              record_count: 1,
              head_digest: "d".repeat(64),
              ledger_schema: "kyuubiki.desktop-audit-ledger/v1",
              ledger_path: ".kyuubiki/installer/provenance.jsonl",
              rendered: "installer provenance verified",
            };
          case "latest_downloaded_update_record":
            return downloadedUpdateRecord;
          case "latest_applied_update_record":
            return appliedUpdateRecord;
          case "latest_staged_update_record":
          case "read_env_file":
            return savedEnvironment;
          case "guarded_mutation_action": {
            const action = payload?.payload?.action;
            if (action === "write_env_file") {
              const form = payload.payload.envPayload;
              savedEnvironment = {
                deployment_mode: form.deploymentMode,
                storage_backend: form.storageBackend,
                agent_discovery: form.agentDiscovery,
                sqlite_database_path: form.sqliteDatabasePath,
                database_url_configured: Boolean(form.databaseUrlConfigured || form.databaseUrl),
              };
              return "environment written";
            }
            if (action === "download_update") {
              downloadedUpdateRecord = {
                channel: "stable",
                target_version: "2.7.1",
                download_dir: "dist/downloads/stable-2.7.1",
                manifest_path: "dist/downloads/stable-2.7.1/manifests/downloaded-update.json",
                downloaded_paths: ["dist/downloads/stable-2.7.1/installer/app/installer.bin"],
                rendered: "downloaded and digest verified",
              };
              return "downloaded and digest verified";
            }
            if (action === "apply_downloaded_update") {
              if (!downloadedUpdateRecord) throw new Error("download is required before apply");
              appliedUpdateRecord = {
                channel: downloadedUpdateRecord.channel,
                target_version: downloadedUpdateRecord.target_version,
                apply_dir: "dist/downloads/applied/stable-2.7.1",
                manifest_path: "dist/downloads/applied/stable-2.7.1/manifests/applied-update.json",
                source_download_manifest_path: downloadedUpdateRecord.manifest_path,
                rendered: "applied after digest revalidation",
              };
              return "applied after digest revalidation";
            }
            return "guarded mutation mock";
          }
          case "remote_deploy_policy":
            return {
              allowed_hosts: "solver-a",
              allowed_workspace_roots: "/opt/kyuubiki",
              effective_allowed_hosts: "solver-a",
              effective_allowed_workspace_roots: "/opt/kyuubiki",
              config_path: "config/installer-remote-policy.json",
              rendered: "remote policy mock",
            };
          case "certificate_authority_policy":
            return {
              storage_root: ".kyuubiki/credentials/installer/certificates",
              root_common_name: "kyuubiki-test-ca",
              default_validity_days: 365,
              require_for_orchestrated: true,
              require_for_offline_mesh: true,
              allow_ssh_trust_bootstrap: false,
              ca_initialized: false,
              config_path: "config/installer-certificate-policy.json",
              inventory_path: ".kyuubiki/credentials/installer/certificates/inventory.json",
              certificates: [],
              active_certificate_count: 0,
              revoked_certificate_count: 0,
              rendered: "certificate policy mock",
            };
          case "remote_node_registry":
            return {
              nodes: [{ label: "solver-a", target_host: "192.0.2.10", ssh_user: "kyuubiki", ssh_port: 22, workspace: "/opt/kyuubiki", control_mode: "orchestrated" }],
              rendered: "remote node registry mock",
            };
          case "service_status":
            return {
              rendered: "frontend healthy | orchestrator healthy | agents healthy",
              summary: {
                deployment_mode: "local",
                frontend_status: "running",
                orchestrator_status: "running",
                agent_count: 2,
                active_agent_count: 2,
                agents: [{ id: "agent-a", status: "running" }, { id: "agent-b", status: "running" }],
              },
            };
          case "regression_gate_report":
            return regressionGateReport;
          case "read_runtime_log":
            return {
              service: payload?.service || "orchestrator",
              rendered: "runtime log mock",
            };
          case "start_log_stream":
          case "stop_log_stream":
            return "ok";
          default:
            return null;
        }
      },
    },
    event: {
      listen: async () => () => {},
    },
  };
})();`;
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
  await page.waitForSelector('[data-panel="integrity"].panel-visible #integrity-headline');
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
