import assert from "node:assert/strict";
import test from "node:test";
import {
  buildRuntimeStatusModel as build,
  selectRuntimeStatusModelDetail as select,
  selectRuntimeStatusModelFilter as filter,
} from "../ui/runtime-status-model.js";

const local = agents => ({ deployment_mode: "local", agents });
const mesh = agents => ({ solver_agents: agents });
const selection = (snapshot, key) => select(snapshot, key).detailSelection;

test("runtime details open only for a current, explicit identity", () => {
  const model = build(local([{ id: "a" }]), null);
  assert.equal(model.detailSelection, null);
  assert.equal(selection(model, ""), null);
  assert.equal(selection(model, "runtime:local:missing"), null);
  assert.equal(selection(model, "runtime:frontend").detail.title, "Frontend runtime");
  assert.equal(selection(model, "runtime:local:a").detail.title, "a");
  assert.equal(selection(build(null, null), "runtime:frontend"), null);
});

test("a local service label follows its port, not the row number or a remote namesake", () => {
  const a = { label: "agent[5001]", status: "running" };
  const b = { label: "agent[5002]", status: "stopped" };
  const key = build(local([a, b]), null).runtimes[2].selectionKey;
  const remote = mesh([{ id: a.label }]);
  const refreshed = selection(build(local([b, { ...a, status: "stopped" }]), remote), key);
  assert.equal(refreshed.detail.title, a.label);
  assert.equal(refreshed.detail.fields.find(field => field.key === "status").value, "stopped");
  assert.equal(selection(build(local([b]), remote), key), null);
  assert.equal(selection(build(local([{ ...a, id: "replacement" }]), remote), key), null);
});

test("agent identity survives a rename but not a new ID with the same title", () => {
  const a = { id: "a", label: "Rack one" };
  const key = build(local([a]), null).runtimes[2].selectionKey;
  assert.equal(selection(build(local([{ ...a, label: "Lab" }]), null), key).detail.title, "Lab");
  assert.equal(selection(build(local([{ ...a, id: "b" }]), mesh([a])), key), null);
});

test("a filter cannot keep a hidden detail or make a duplicate ID unique", () => {
  const a = { id: "a", control_mode: "offline_mesh" };
  const b = { id: "b", control_mode: "orch_managed" };
  const key = "runtime:mesh:a";
  const picked = select(build(null, mesh([a, b])), key);
  assert.equal(filter(picked, "offline-mesh").detailSelection.key, key);
  assert.equal(filter(picked, "orch-managed").detailSelection, null);
  const collision = build(null, mesh([a, { ...b, id: "a" }]));
  assert.equal(selection(collision, key), null);
  assert.equal(selection(filter(collision, "offline-mesh"), key), null);
  assert.ok(collision.runtimes.every(item => !item.selectionKey));
});

test("anonymous rows cannot inherit selection; explicit mesh endpoints can be followed", () => {
  const a = { host: "localhost", port: 5001 };
  const b = { host: "localhost", port: 5002 };
  const initial = build(local([{}]), mesh([{}, a, b]));
  assert.equal(initial.runtimes[2].selectionKey, "");
  assert.equal(initial.runtimes[3].selectionKey, "");
  const key = initial.meshPanels.find(p => p.selectionKey === "panel:transport").items[1].selectionKey;
  assert.equal(selection(build(null, mesh([b, a])), key).detail.fields[0].value, "localhost:5001");
  assert.equal(selection(build(null, mesh([b])), key), null);
});

test("an authority group cannot silently transfer selection to a new session", () => {
  const group = { orch_id: "lab", orch_session_id: "first", control_mode: "orch_managed" };
  const groups = authority_groups => build(null, { remote_solver_registry: { authority_groups } });
  const key = groups([group]).topology.find(s => s.title === "Authority groups").items[0].selectionKey;
  assert.equal(selection(groups([{ orch_id: "other" }, group]), key).detail.title, "lab");
  assert.equal(selection(groups([{ ...group, orch_session_id: "second" }]), key), null);
});

test("duplicates outside the preview cannot make an ambiguous agent or group selectable", () => {
  const ids = ["a", "b", "c", "d", "e", "f", "a"];
  const snapshot = build(null, {
    solver_agents: ids.map(id => ({ id })),
    remote_solver_registry: { authority_groups: ids.map(orch_id => ({ orch_id })) },
  });
  const preview = id => snapshot.meshPanels.find(panel => panel.selectionKey === id).items;
  const groups = snapshot.topology.find(section => section.title === "Authority groups").items;
  for (const items of [snapshot.runtimes, preview("panel:transport"), preview("panel:registry"), groups]) {
    assert.equal(items[0].selectionKey, "");
    assert.ok(items[1].selectionKey, "unaffected identities remain selectable");
  }
  assert.equal(selection(snapshot, "panel-item:mesh:a"), null);
});
