import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { installShellAutomation } from "../ui/gui-automation.js";
import { createLeselangPageObservation } from "../ui/leselang-gui-observation.js";
import { createLeselangHubControls, createLeselangStudyControls } from "../ui/leselang-hub.js";
import { createLeselangInstallerControls } from "../ui/leselang-installer.js";
import { createRuntimeObservations } from "../ui/leselang-runtime.js";

test("Lese study progress exposes only bounded handoff roles and counts",()=>{
  const base={visible:true,phase:"planning",round:4,jobs:1,feasible:null};
  const clean={lastPlanner:"partner",transfers:1,remainingCalls:2};
  const data={...base,model:"private-profile",handoff:{...clean,endpoint:"private-url"}};
  const controls=createLeselangStudyControls({surface:"hub",state(){}},
    {read:()=>data,canOpen:()=>false,open:()=>assert.fail("not a navigation request")});
  const read=()=>JSON.parse(controls.study_progress.read().value);
  assert.deepEqual(read(),{...base,handoff:clean});
  for (const invalid of [{lastPlanner:"model-name"},{lastPlanner:"primary"},{remainingCalls:-1},
    {transfers:0},{transfers:4},{transfers:0.5}]) {
    data.handoff={...clean,...invalid};
    assert.deepEqual(read(),base);
  }
});

test("Lese process grant is single-use, visit-bound and never a solver grant", async () => {
  const panel = createRuntimeObservations();
  let route = 1, calls = 0;
  const summary = { frontend_status:"running", orchestrator_status:"running", active_agent_count:1,
    agent_count:2, agents:[{ label:"private-name", status:"running" },{ status:"blocked" }], rendered:"private log" };
  const host = { surface:"installer", state:()=>({page:"services"}), async invoke(name) {
    assert.equal(name,"runtime/refreshStatus"); calls++;
    panel.presented(panel.begin(),summary);
  } };
  const grant=()=>panel.controls(host,()=>route);
  const live={commit:fn=>fn()};
  const first=grant(), old=grant();
  assert.deepEqual(Object.keys(first).sort(),["process_status","refresh_status"]);
  assert.equal(first.process_status.read().value,"unchecked");
  await assert.rejects(first.refresh_status.click({commit(){}}),/uncommitted/);
  assert.equal(calls,0);
  await first.refresh_status.click(live);
  assert.equal(old.process_status.read().value,"expired");
  assert.deepEqual(JSON.parse(first.process_status.read().value),{
    scope:"local_processes",frontend:"running",orchestrator:"running",running:1,total:2,
  });
  await assert.rejects(first.refresh_status.click(live),/expired/);
  assert.equal(calls,1);
  route++;
  assert.equal(first.process_status.read().value,"expired");
  const cancelled=grant();
  await assert.rejects(cancelled.refresh_status.click({commit(fn){route++;fn();}}),/expired/);
  assert.equal(calls,1);
  for (const bad of [null,{...summary,agent_count:3},{...summary,active_agent_count:2},
      {...summary,frontend_status:"private"}, {...summary,agents:[null]}, {...summary,agents:undefined}]) {
    host.invoke=async()=>panel.presented(panel.begin(),bad);
    const c=grant();
    await c.refresh_status.click(live);
    assert.equal(c.process_status.read().value,"unavailable");
  }
  host.invoke=async()=>{
    const old=panel.begin();
    panel.presented(panel.begin(),summary);
    panel.presented(old,summary);
  };
  const raced=grant();
  await raced.refresh_status.click(live);
  assert.equal(raced.process_status.read().value,"expired");
  host.invoke=async()=>{panel.begin();throw Error("private address");};
  const failed=grant();
  await failed.refresh_status.click(live);
  assert.equal(failed.process_status.read().value,"unavailable");
});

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
  let revision = 0;
  const shell = installShellAutomation({ surface: "hub", pages: ["projects", "tools"],
    tabs: { list: section => tabs[section], current: section => current[section],
      open: (section, tab) => { current[section] = tab; revision++; } },
    page: () => page, navigate: next => { page = next; revision++; } });
  return { ...shell, visit: () => revision };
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
  const controls = createLeselangHubControls(shell, "library", shell.visit);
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
  assert.throws(() => button.click(commit), /not available/);
  const fresh = createLeselangHubControls(shell, "library", shell.visit);
  fresh.open_library.click(commit);
  assert.equal(fresh.current_location.read().value, "projects/library");
  assert.equal(fresh.open_library.read().clicks, 1);
  assert.equal(button.read().enabled, false);
  assert.equal(location.read().value, "expired");
  shell.openTab("projects", "start");
  shell.openTab("projects", "library");
  assert.equal(fresh.current_location.read().value, "expired");
  shell.dispose();
  assert.throws(() => button.click(commit), /GUI_CONTEXT_CHANGED/);
});

const root = process.env.KYUUBIKI_LESELANG_ROOT;
const entry = process.env.KYUUBIKI_LESELANG_BRIDGE_ENTRY || (root && path.resolve(root, "packages/javascript/dist/bridge.js"));
test("Installer grants a single Overview to Services navigation and no service command", t => {
  const hub = fixture(t);
  assert.throws(() => createLeselangInstallerControls(hub), /Installer/);
  let page = "overview", revision = 0;
  const shell = installShellAutomation({
    surface: "installer", pages: ["overview", "services", "setup"], page: () => page,
    navigate: next => { page = next; revision++; },
    commands: { "runtime/refreshStatus": () => assert.fail("unexpected service command") },
  });
  const grant = createLeselangInstallerControls(shell, "services", () => revision);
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
  assert.throws(() => button.click(live), /not available/);
  const fresh = createLeselangInstallerControls(shell, "services", () => revision);
  fresh.open_services.click(live);
  assert.equal(fresh.current_page.read().value, "services");
  assert.equal(fresh.open_services.read().clicks, 1);
  shell.openPage("overview");
  assert.equal(button.read().enabled, false);
  assert.throws(() => fresh.open_services.click(live), /not available/);
  for (const profile of ["repair", "updates", "__proto__", "remote", "doctor"]) {
    assert.throws(() => createLeselangInstallerControls(shell, profile, () => revision), /Unknown Installer profile/);
  }
  shell.dispose();
  assert.throws(() => grant.current_page.read(), /GUI_CONTEXT_CHANGED/);
});

test("Hub exposes only a fenced Tools navigation button and a read-only page", t => {
  const shell = fixture(t);
  const { current_page, open_tools, ...other } = createLeselangHubControls(shell, "tools", shell.visit);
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

test("desktop hosts, SDK adapter, authoring cards and native exports share the tested Lese revision", async () => {
  const { leseLock, verifyLesePackages } = await import("../../../tests/integration/leselang-version.shared.mjs");
  const { leseVersion, lesePrimer } = await import("../ui/lese-primer.js");
  const read = file => readFile(new URL("../../../" + file, import.meta.url), "utf8");
  assert.equal(leseVersion, leseLock.projectVersion);
  assert.ok(lesePrimer(1, true).join("\n").includes("Lese " + leseVersion));
  for (const app of ["hub", "workbench", "installer"]) {
    verifyLesePackages(await read("apps/" + app + "-gui/src-tauri/Cargo.lock"), "desktop");
  }
  const sdk = await read("sdks/rust/adapters/lese/Cargo.lock");
  verifyLesePackages(sdk, "sdk");
  assert.throws(() => verifyLesePackages(sdk.replace("#" + leseLock.revision, "#stale"), "sdk"),
    /differs from the pinned Lese commit/);
  const native = await read("apps/hub-gui/src-tauri/src/lese_evidence.rs");
  assert.equal(native.match(/const LESE_VERSION: &str = "([^"]+)";/)?.[1], leseVersion);
  for (const name of ["beam", "truss"]) {
    const cards = JSON.parse(await read("apps/frontend/examples/leselang/" + name + "-authoring-cards.json"));
    assert.ok(cards.title.includes("Lese " + leseVersion));
  }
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
