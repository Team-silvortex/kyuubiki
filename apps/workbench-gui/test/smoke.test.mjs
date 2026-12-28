import test from "node:test";
import assert from "node:assert/strict";
import {
  assertMatches,
  createFixtureReader,
  createFixtureRoot,
} from "../../desktop-shared/test/smoke-test-helpers.mjs";

const ROOT = createFixtureRoot(import.meta.url);
const read = createFixtureReader(ROOT);

test("desktop shell defines a least-privilege main-window capability", () => {
  const tauriConfig = JSON.parse(read("src-tauri/tauri.conf.json"));
  const capability = JSON.parse(read("src-tauri/capabilities/main.json"));
  const permissions = read("src-tauri/permissions/workbench.toml");

  assert.equal(tauriConfig.app.windows[0]?.label, "main");
  assert.equal(capability.identifier, "main");
  assert.deepEqual(capability.windows, ["main"]);
  assert.ok(capability.permissions.includes("core:default"));
  assert.ok(capability.permissions.includes("allow-guarded-mutation-action"));
  assert.ok(capability.permissions.includes("allow-read-runtime-log"));
  assert.ok(capability.permissions.includes("allow-workbench-environment"));
  assert.ok(capability.permissions.includes("allow-get-workbench-panel-layout"));
  assert.ok(capability.permissions.includes("allow-set-workbench-panel-layout"));
  assert.ok(capability.permissions.includes("allow-checkpoint-recovery"));
  assert.equal(capability.remote, undefined, "embedded pages must not gain native IPC capability");
  assert.match(permissions, /identifier = "allow-guarded-mutation-action"/);
  assert.match(permissions, /commands\.allow = \["guarded_mutation_action"\]/);
});

test("desktop shell pins a restrictive WebView security policy", () => {
  const tauriConfig = JSON.parse(read("src-tauri/tauri.conf.json"));
  const csp = tauriConfig.app.security.csp;

  assert.equal(tauriConfig.build.frontendDist, "../ui");
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /base-uri 'self'/);
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-eval'/);
  assert.doesNotMatch(csp, /default-src\s+\*/);
});

test("desktop shell exposes runtime and log panels", () => {
  const html = read("ui/index.html");

  assertMatches(html, [
    /data-console-tab="status"/,
    /data-console-tab="logs"/,
    /data-log-service="frontend"/,
    /data-log-service="orchestrator"/,
    /data-shell-page="control"/,
    /data-shell-page="workbench"/,
    /data-shell-pane="control"/,
    /data-shell-pane="workbench"/,
    /workflow-ribbon/,
    /workflow-step--primary/,
    /shell-shell shell-shell--workbench/,
    /shell-tab is-active" data-shell-page="workbench"/,
    /id="workbench-frame"/,
  ]);
});

test("desktop shell registers local runtime actions and shortcuts", () => {
  const html = read("ui/index.html");
  const js = read("ui/app.js");
  const bridge = read("ui/shared/tauri-bridge.js");
  const platform = read("ui/shared/platform.js");

  assert.doesNotMatch(html, /shortcut-list|brand-workbench-role-chip/);
  for (const action of ["start-local", "refresh", "restart-local", "stop"]) {
    assert.equal(html.split(`data-action="${action}"`).length - 1, 1, action);
  }
  assert.match(js, /aria-keyshortcuts/);
  assertMatches(js, [
    /guarded_mutation_action/,
    /invokeGuardedMutation/,
    /read_runtime_log/,
    /watchDesktopLanguagePreference/,
    /setShellPage/,
    /renderShellPages/,
    /shellPage: "workbench"/,
    /workbenchShellLanguageOptions/,
    /loadDesktopLanguagePack/,
    /ensureShellLanguage/,
    /"pt-BR", "Português \(Brasil\)"/,
    /"zh-TW", "繁體中文 · Traditional Chinese"/,
    /normalizeDesktopPlatform/,
    /__kyuubikiWorkbenchLastCompletedAction/,
    /__kyuubikiWorkbenchActionStatus/,
    /keydown/,
  ]);
  assert.match(bridge, /export async function invokeTauri/);
  assert.match(bridge, /export function applyDesktopState/);
  assert.doesNotMatch(bridge, /desktop-shared\/ui\/tauri-bridge\.js/);
  assert.match(platform, /export function normalizeDesktopPlatform/);
  assert.doesNotMatch(platform, /desktop-shared\/ui\/platform\.js/);
});

test("tauri backend exposes workbench runtime commands", () => {
  const rust = read("src-tauri/src/main.rs");

  assertMatches(rust, [
    /service_status/,
    /guarded_mutation_action/,
    /read_runtime_log/,
    /workbench_environment/,
    /get_workbench_panel_layout/,
    /set_workbench_panel_layout/,
    /list_checkpoint_intents/,
    /reserve_checkpoint_intent/,
    /bind_checkpoint_receipt/,
    /remove_checkpoint_intent/,
  ]);
});

test("native Workbench shell installs the scoped layout relay before loading its opted-in frame", () => {
  const js = read("ui/app.js");
  assert.match(js, /installWorkbenchPanelLayoutHost\(elements.frame, invokeTauri\)/);
  assert.match(js, /nextUrl.searchParams.set\("desktopLayout", "1"\)/);
  assert.ok(js.indexOf("installWorkbenchPanelLayoutHost(elements.frame") < js.indexOf("async function boot()"));
  assert.ok(js.indexOf("installWorkbenchCheckpointHost(elements.frame") < js.indexOf("async function boot()"));
});

test("guarded Workbench mutations use the verified desktop provenance ledger", () => {
  const rust = read("src-tauri/src/main.rs");
  const ledgerGuard = rust.indexOf("prepare_desktop_provenance_ledger");
  const mutationDispatch = rust.indexOf("let result = match payload.action.as_str()");

  assertMatches(rust, [
    /kyuubiki\.workbench-guarded-mutation-provenance\/v1/,
    /workbench-guarded-mutations\.jsonl/,
    /append_desktop_provenance_record/,
    /append_workbench_guarded_mutation_audit\(&payload, "ok", detail\)/,
    /append_workbench_guarded_mutation_audit\(&payload, "failed", detail\)/,
    /Workbench action completed but provenance persistence failed/,
  ]);
  assert.ok(ledgerGuard >= 0);
  assert.ok(mutationDispatch > ledgerGuard);
});
