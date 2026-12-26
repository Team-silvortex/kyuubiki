import assert from "node:assert/strict";
import test from "node:test";
import type { Request, Snapshot, Target } from "../../../desktop-shared/src/lese-bridge.ts";
import { createWorkbenchProjectContext } from "../../src/lib/workbench/project-context.ts";
import { openParameterVisit, type ParameterVisit, type ParameterScalar } from "../../src/lib/scripting/leselang-workflow-parameters.ts";
import { mountWorkflowInspector, workflowParameterHost } from "../../src/lib/scripting/workflow-parameter-port.ts";

const base = { projectId: "project", modelId: "m1", versionId: "v1" };

function fixture() {
  const owner = { document: { hidden: false } } as unknown as Window;
  const project = createWorkbenchProjectContext(base);
  const state = { active: true, available: true, writes: 0, failRead: false,
    value: 0.5 as ParameterScalar, preview: undefined as ParameterScalar | undefined };
  let signal = new AbortController();
  const foreground = () => {
    signal.abort();
    const ctl = signal = new AbortController();
    return { signal: ctl.signal, valid: () => !ctl.signal.aborted, stop: () => ctl.abort() };
  };
  const host = () => workflowParameterHost(owner, () => project, () => state.active, foreground);
  const api = host();
  const attach = () => mountWorkflowInspector(owner, {
    workflow: "ramp", instance: "group-1", label: "Section",
    fields: Array.from({ length: 75 }, (_, i) => ({
      name: "scale " + i, type: "number" as const, numeric: { unit: "×", min: 0.25, max: 0.85 },
    })),
    available: () => state.available,
    open(field, access, lease) {
      return openParameterVisit(field, access, {
        instance: "group-1", read: () => state.value,
        parse: text => ({ value: Number(text) }),
        preview: value => { state.preview = value; },
        apply(value) {
          state.writes++;
          state.value = value;
          if (state.failRead) throw Error("input no longer mounted");
          return state.value;
        },
      }, lease);
    },
  });
  const detach = attach();
  const grant = () => ({ binding: api.describe()!.binding, name: "scale 74", access: "propose" as const });
  return { api, host, attach, detach, project, state, grant, takeOver: () => signal.abort() };
}

// Exercise the actual registered bridge without requiring a browser or a local
// VM checkout. Integration runs use the .lese files and the upstream worker.
async function exchange(visit: ParameterVisit, readAfterClick = true) {
  let sequence = 0;
  const send = async (operation: Request["operation"], args = {}) => {
    const r = await visit.handle({ ...visit.scope, transport_version: 1, request_id: ++sequence,
      budget_ms: 1000, operation, arguments: args });
    assert.equal(r.status, "ok", String(r.error));
    return r.value;
  };
  const names = await send("gui.list") as string[];
  const controls = new Map<string, Target>();
  const observe = async (name: string) => await send("gui.observe", { target: controls.get(name) }) as Snapshot;
  for (const name of names) {
    controls.set(name, await send("gui.find", { name }) as Target);
    await observe(name);
  }
  await send("gui.set_text", { target: controls.get("parameter"), text: "0.75",
    expected_revision: (await observe("parameter")).revision });
  await send("gui.click", { target: controls.get("propose"),
    expected_revision: (await observe("propose")).revision });
  let value = readAfterClick ? (await observe("receipt")).value : "";
  for (const name of names) {
    const snapshot = await observe(name);
    if (!readAfterClick && name === "receipt") value = snapshot.value;
  }
  return value;
}

test("only a current single-field grant can visit the selected inspector", () => {
  const { api, grant, detach, attach, host, state, project } = fixture();
  const card = api.describe()!;
  card.fields[74].numeric!.max = 9;
  const first = grant();
  assert.equal(first.binding, card.binding);
  assert.throws(() => host().open(first), /parameter:stale/);
  assert.throws(() => api.open({ ...first, name: "rules.0.scale" }), /parameter:grant/);
  const visit = api.open(first);
  assert.equal(visit.card.numeric!.max, 0.85);
  assert.deepEqual(visit.card.controls, ["receipt", "parameter", "propose"]);
  assert.throws(() => api.open(first), /parameter:stale/);
  assert.throws(() => visit.confirm("not verified"), /parameter:receipt/);
  const expired = grant();
  const remove = attach();
  detach();
  assert.throws(() => api.open(expired), /parameter:stale/);
  const opening = project.beginOpen("model", "m1");
  assert.equal(api.describe(), null);
  opening.finish();
  state.available = false;
  assert.equal(api.describe(), null);
  state.available = true;
  const fresh = grant();
  assert.deepEqual(api.open({ ...fresh, access: "read" }).card.controls, ["receipt"]);
  remove();
  assert.equal(api.describe(), null);
  assert.equal(state.writes, 0);
});

test("the VM's closing inventory alone does not authorize a draft", async () => {
  const { api, grant, state } = fixture();
  const visit = api.open(grant());
  const observed = await exchange(visit, false);
  assert.equal(JSON.parse(observed).phase, "prepared");
  assert.throws(() => visit.verify(observed), /lese:readback/);
  assert.throws(() => visit.confirm(observed), /parameter:stale/);
  assert.equal(state.preview, undefined);
  assert.equal(state.writes, 0);
});

test("a pending proposal cannot cross a navigation, human takeover or a superseding visit", async () => {
  for (const interrupt of ["switch", "opening", "takeover", "supersede", "dispose", "extra-command"]) {
    const { api, grant, state, project, takeOver } = fixture();
    const visit = api.open(grant());
    const observed = await exchange(visit);
    assert.equal(visit.verify(observed).phase, "prepared");
    assert.equal(state.preview, 0.75);
    if (interrupt === "switch") { project.update({ ...base, modelId: "m2" }); project.update(base); }
    if (interrupt === "opening") project.beginOpen("version", "v1").finish();
    if (interrupt === "takeover") takeOver();
    if (interrupt === "supersede") api.open({ ...grant(), access: "read" }).close();
    if (interrupt === "dispose") { project.dispose(); project.mount(); }
    if (interrupt === "extra-command") await assert.rejects(visit.handle({ ...visit.scope,
      transport_version: 1, request_id: 100, operation: "gui.list", budget_ms: 100, arguments: {} }), /consumed/);
    assert.throws(() => visit.confirm(observed), /parameter:stale/, interrupt);
    assert.equal(state.preview, undefined);
    assert.equal(state.writes, 0);
  }
});

test("a write with lost readback requires inspecting the draft and cannot be replayed", async () => {
  const { api, grant, state } = fixture();
  const visit = api.open(grant());
  const observed = await exchange(visit);
  visit.verify(observed);
  state.failRead = true;
  assert.throws(() => visit.confirm(observed), /parameter:unconfirmed_check_draft/);
  assert.throws(() => visit.confirm(observed), /parameter:stale/);
  assert.equal(state.value, 0.75);
  assert.equal(state.writes, 1);
  assert.equal(state.preview, undefined);
});
