import assert from "node:assert/strict";
import test from "node:test";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { installShellAutomation } from "../ui/gui-automation.js";
import { createLeselangPageObservation } from "../ui/leselang-gui-observation.js";
import { createLeselangHubControls } from "../ui/leselang-hub.js";
import { createLeselangInstallerControls } from "../ui/leselang-installer.js";

function fixture(t) {
  const previous = globalThis.window;
  globalThis.window = {};
  t.after(() => {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  let page = "projects";
  const tabs = { projects: ["start", "library", "bundles"], tools: ["console"] };
  const current = { projects: "start", tools: "console" };
  return installShellAutomation({ surface: "hub", pages: ["projects", "tools"],
    tabs: { list: section => tabs[section], current: section => current[section], open: (section, tab) => { current[section] = tab; } },
    page: () => page, navigate: next => { page = next; } });
}

test("Leselang observation reads the current page, grants no actions, and expires with its host", async t => {
  const { host, dispose } = fixture(t);
  const control = createLeselangPageObservation(host);
  assert.deepEqual(Object.keys(control), ["read"]);
  assert.equal(control.read().value, "projects");
  await host.invoke("nav/open", { page: "tools" });
  assert.equal(control.read().value, "tools");
  dispose();
  assert.throws(control.read, /GUI_CONTEXT_CHANGED/);
});

test("Library grants a fixed shortcut only on Projects / Start; stale controls cannot redirect a new session", t => {
  const shell = fixture(t);
  const controls = createLeselangHubControls(shell, "library");
  assert.deepEqual(Object.keys(controls).sort(), ["current_location", "open_library"]);
  assert.throws(() => createLeselangHubControls(shell, "unknown"), /Unknown Hub navigation profile/);
  const { current_location: location, open_library: button } = controls;
  assert.equal(location.read().value, "projects/start");
  assert.equal(button.read().enabled, true);
  const commit = { commit: callback => callback() };
  shell.openPage("tools");
  assert.equal(button.read().enabled, false);
  assert.throws(() => button.click(commit), /not available/);
  assert.equal(location.read().value, "tools/console");
  assert.equal(button.read().clicks, 0);
  shell.openPage("projects");
  button.click(commit);
  assert.equal(location.read().value, "projects/library");
  assert.equal(button.read().clicks, 1);
  assert.equal(button.read().enabled, false);
  shell.dispose();
  assert.throws(() => button.click(commit), /GUI_CONTEXT_CHANGED/);
});

const root = process.env.KYUUBIKI_LESELANG_ROOT;
const entry = process.env.KYUUBIKI_LESELANG_BRIDGE_ENTRY || (root && path.resolve(root, "packages/javascript/dist/bridge.js"));
test("Installer grants a single Overview to Services navigation and no service command", t => {
  const hub = fixture(t);
  assert.throws(() => createLeselangInstallerControls(hub), /Installer/);
  let page = "overview";
  const shell = installShellAutomation({
    surface: "installer", pages: ["overview", "services", "setup"], page: () => page,
    navigate: next => { page = next; },
    commands: { "runtime/refreshStatus": () => assert.fail("unexpected service command") },
  });
  const grant = createLeselangInstallerControls(shell);
  assert.deepEqual(Object.keys(grant).sort(), ["current_page", "open_services"]);
  const button = grant.open_services;
  assert.equal(button.read().enabled, true);
  assert.throws(() => button.click({ commit() { throw Error("cancelled"); } }), /cancelled/);
  assert.equal(page, "overview");
  const live = { commit: fn => fn() };
  shell.openPage("setup");
  assert.throws(() => button.click(live), /not available/);
  assert.equal(page, "setup");
  shell.openPage("overview");
  button.click(live);
  assert.equal(grant.current_page.read().value, "services");
  assert.equal(button.read().clicks, 1);
  shell.openPage("overview");
  assert.equal(button.read().enabled, false);
  assert.throws(() => button.click(live), /not available/);
  shell.dispose();
  assert.throws(() => grant.current_page.read(), /GUI_CONTEXT_CHANGED/);
});

test("Hub exposes only a fenced Tools navigation button and a read-only page", t => {
  const shell = fixture(t);
  const { current_page, open_tools, ...other } = createLeselangHubControls(shell);
  assert.deepEqual(other, {});
  assert.equal(current_page.read().role, "text_field");
  assert.equal(current_page.read().editable, false);
  const stopped = { commit() { throw Error("cancelled"); } };
  assert.throws(() => open_tools.click(stopped), /cancelled/);
  assert.equal(current_page.read().value, "projects");
  assert.equal(open_tools.read().clicks, 0);
  const active = { commit: mutation => mutation() };
  open_tools.click(active);
  assert.equal(current_page.read().value, "tools");
  assert.equal(open_tools.read().clicks, 1);
  assert.equal(open_tools.read().enabled, false);
  shell.dispose();
  assert.throws(() => open_tools.click(active), /GUI_CONTEXT_CHANGED/);
});

test("Lese host lock rejects missing, duplicate and mixed native versions without a local checkout", async () => {
  const { leseLock, verifyLesePackages } = await import("../../../tests/integration/leselang-version.shared.mjs");
  const pkg = (name, version = leseLock.projectVersion) =>
    `[[package]]\r\nname = "leselang-${name}"\r\nversion = "${version}"\r\n`;
  const hosts = pkg("tauri-host") + pkg("registered-host");
  const valid = hosts + pkg("vm");
  verifyLesePackages(valid);
  assert.throws(() => verifyLesePackages(hosts), /exactly one leselang-vm/);
  assert.throws(() => verifyLesePackages(valid + pkg("vm", "0.0.1")), /exactly one leselang-vm/);
  assert.throws(() => verifyLesePackages(hosts + pkg("vm", "0.0.1")), /leselang-vm differs/);
  assert.throws(() => verifyLesePackages(valid + pkg("runtime-core", "0.0.1")), /runtime-core differs/);
});

test("real Leselang bridge finds and observes a Kyuubiki control but cannot click it", { skip: !entry }, async t => {
  const { verifyLeseCheckout } = await import("../../../tests/integration/leselang-version.shared.mjs");
  await verifyLeseCheckout(root || path.resolve(path.dirname(entry), "../../.."), entry);
  const { Bridge } = await import(pathToFileURL(entry).href);
  const { host } = fixture(t);
  const scope = { window: "hub", epoch: "test-instance", session: "test-session" };
  const bridge = new Bridge(scope);
  t.after(() => bridge.close());
  bridge.register("current_page", createLeselangPageObservation(host));
  let id = 0;
  const send = (operation, args) => bridge.handle({ transport_version: 1, ...scope,
    request_id: ++id, budget_ms: 1000, operation, arguments: args });
  const found = await send("gui.find", { name: "current_page" });
  assert.equal(found.status, "ok");
  const target = found.value;
  assert.equal((await send("gui.observe", { target })).value.value, "projects");
  await host.invoke("nav/open", { page: "tools" });
  const after = await send("gui.observe", { target });
  assert.equal(after.value.value, "tools");
  assert.equal((await send("gui.set_text", { target, expected_revision: after.value.revision, text: "projects" })).error, "not_editable");
  assert.equal((await send("gui.click", { target, expected_revision: after.value.revision })).status, "rejected");
});
