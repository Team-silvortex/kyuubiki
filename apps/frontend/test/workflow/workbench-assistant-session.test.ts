import assert from "node:assert/strict";
import test from "node:test";
import { createWorkbenchAssistantSession } from "../../src/lib/workbench/assistant-session.ts";
import { beginWorkbenchScriptStep } from "../../src/lib/workbench/assistant-script-step.ts";
import type { WorkbenchSnapshot } from "../../src/lib/workbench/history.ts";
import { WorkbenchRunSuperseded } from "../../src/lib/workbench/operation-result.ts";

type Session = ReturnType<typeof createWorkbenchAssistantSession>;
type Plan = Parameters<Session["execute"]>[0];

function deferred() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}

function workspace() {
  const session = createWorkbenchAssistantSession();
  let edit = 1;
  const calls: string[] = [];
  const restored: number[] = [];
  const plan = (overrides: Partial<Plan> = {}): Plan => ({
    revision: session.read().revision,
    summary: "Beam",
    actions: [{ action: "job/run" }, { action: "nav/setTabs" }],
    snapshot: () => ({ memberDraftNodes: [edit] }) as WorkbenchSnapshot,
    restore: snapshot => {
      edit = snapshot.memberDraftNodes[0];
      restored.push(edit);
    },
    preview: async () => {},
    dispatch: async step => { calls.push(step.action); return { ok: true }; },
    ...overrides,
  });
  return { session, calls, restored, plan, edit: (value: number) => { edit = value; session.changed("inputs"); } };
}

for (const change of ["inputs", "material", "metadata", "binding", "view", "records", "result", "target", "authority"] as const) {
  test(`approval expires on a new ${change} revision before execution`, async () => {
    const { session, calls, plan } = workspace();
    const stale = plan({ snapshot: () => assert.fail("stale approval created history") });
    session.changed(change);
    assert.equal(await session.execute(stale), "stale");
    assert.deepEqual(calls, []);
  });
}

test("two handoffs: all six receipt orders preserve the third plan and its own undo point", async () => {
  const orders = ["012", "021", "102", "120", "201", "210"];
  for (const order of orders) {
    const { session, plan, edit, restored } = workspace();
    const steps = [0, 1, 2].map(() => ({ sent: deferred(), receipt: deferred() }));
    const pending: ReturnType<Session["execute"]>[] = [];
    for (const [i, step] of steps.entries()) {
      pending.push(session.execute(plan({
        summary: "Revision " + (i + 1),
        actions: [{ action: "job/run" }],
        async dispatch() {
          step.sent.release();
          await step.receipt.wait;
          if (i === 1) throw new Error("previous job failed");
          return { ok: true };
        },
      })));
      await step.sent.wait;
      if (i < 2) {
        assert.equal(session.takeOver(), "dispatched");
        edit(i + 2);
      }
    }

    for (const index of order) {
      const i = Number(index);
      const before = session.read();
      steps[i].receipt.release();
      assert.equal(await pending[i], i === 2 ? "completed" : "released", order);
      if (i !== 2) assert.equal(session.read(), before, order);
    }
    assert.deepEqual(restored, [], order);
    const { transactions, rollbackId } = session.read();
    assert.deepEqual(transactions.map(t => t.summary), ["Revision 3"], order);
    assert.equal(rollbackId, transactions[0].id);
    assert.equal(session.rollback(transactions[0].id, plan().restore), true);
    assert.deepEqual(restored, [3], order);
  }
});

test("a new owner can start immediately; late failures never clear its progress, roll back or navigate", async () => {
  const { session, calls, plan, edit, restored } = workspace();
  const pending = deferred(), first = deferred(), preview = deferred();
  const original = session.execute(plan({
    async dispatch(step, signal) {
      calls.push(step.action);
      first.release();
      await pending.wait;
      assert.equal(signal.aborted, true);
      throw new Error("late response");
    },
  }));
  await first.wait;
  assert.equal(await session.execute(plan()), "stale");
  assert.equal(session.takeOver(), "dispatched");
  assert.equal(session.read().progress, null);
  edit(2);
  const replacement = session.execute(plan({ summary: "Replacement", preview: () => preview.wait }));
  const next = session.read();
  pending.release();
  assert.equal(await original, "released");
  assert.equal(session.read(), next);
  assert.deepEqual(calls, ["job/run"]);
  assert.deepEqual(restored, []);
  preview.release();
  assert.equal(await replacement, "completed");
  assert.deepEqual(session.read().transactions.map(t => t.summary), ["Replacement"]);
  assert.deepEqual(calls, ["job/run", "job/run", "nav/setTabs"]);
});

test("receipts contain confirmed steps only and handoff revokes even explicit rollback", async () => {
  const { session, plan, restored } = workspace();
  const started = deferred(), blocked = deferred();
  const run = session.execute(plan({ dispatch: async step => {
    if (step.action === "nav/setTabs") { started.release(); await blocked.wait; }
    return { ok: true };
  } }));
  await started.wait;
  session.takeOver();
  const receipt = session.read().transactions[0];
  blocked.release();
  assert.equal(await run, "released");
  assert.deepEqual(receipt.executedActions, ["job/run"]);
  assert.equal("snapshot" in receipt, false);
  assert.equal(session.rollback(receipt.id, plan().restore), false);
  assert.deepEqual(restored, []);
});

for (const action of ["runtime/refreshAll", "model/save", "macro/run", "model/checkPanelMeshes"]) {
  test(`an unrelated input change during ${action} is a handoff even before the old step replies`, async () => {
    const { session, calls, plan, edit, restored } = workspace();
    const outcome = await session.execute(plan({
      actions: [{ action }, { action: "job/run" }],
      dispatch: async (step, signal) => {
        calls.push(step.action);
        edit(2);
        return { ok: !signal.aborted };
      },
    }));
    assert.equal(outcome, "released");
    assert.deepEqual(restored, []);
    assert.deepEqual(calls, [action]);
  });
}

test("a reviewed edit can advance its own state; explicit rollback is single-use and expires on manual input", async () => {
  const { session, plan, edit, restored } = workspace();
  const run = () => session.execute(plan({
    actions: [{ action: "state/replaceBeamModel" }],
    dispatch: async ({ action }, signal) => {
      const leave = beginWorkbenchScriptStep(session, action, {}, signal);
      edit(2);
      leave?.();
      return { ok: true };
    },
  }));
  assert.equal(await run(), "completed");
  const { rollbackId } = session.read();
  assert.ok(rollbackId);
  assert.equal(session.rollback(rollbackId, plan().restore), true);
  assert.equal(session.rollback(rollbackId, plan().restore), false);
  await run();
  const id = session.read().transactions[0].id;
  edit(3);
  assert.equal(session.rollback(id, plan().restore), false);
  assert.deepEqual(restored, [1]);
});

test("only the most recent of twelve receipts can hold a rollback, and no receipt exposes editor state", async () => {
  const { session, plan, restored } = workspace();
  for (let index = 0; index < 18; index++) {
    await session.execute(plan({ summary: String(index) }));
  }
  const { transactions, rollbackId } = session.read();
  assert.deepEqual(transactions.map(t => t.summary), Array.from({ length: 12 }, (_, index) => String(17 - index)));
  assert.ok(transactions.every(receipt => !("snapshot" in receipt)));
  assert.equal(session.rollback(transactions[1].id, plan().restore), false);
  assert.equal(rollbackId, transactions[0].id);
  assert.equal(session.rollback(transactions[0].id, plan().restore), true);
  assert.equal(restored.length, 1);
});

test("only the current dispatch owns changes, and a macro's child cannot grant authority to its parent", async () => {
  const { session, plan, calls, restored } = workspace();
  const outcome = await session.execute(plan({
    actions: [{ action: "macro/run" }, { action: "job/run" }],
    dispatch: async (step, signal) => {
      calls.push(step.action);
      const exit = beginWorkbenchScriptStep(session, step.action, {}, signal);
      assert.throws(() => session.expectChanges(new AbortController().signal, ["binding"]), WorkbenchRunSuperseded);
      const saved = beginWorkbenchScriptStep(session, "model/save", {}, signal);
      session.changed("binding");
      saved?.();
      assert.equal(signal.aborted, false);
      session.changed("binding");
      assert.equal(signal.aborted, true);
      exit?.();
      assert.throws(() => session.expectChanges(signal, ["view"]), WorkbenchRunSuperseded);
      return { ok: true };
    },
  }));
  assert.equal(outcome, "released");
  assert.deepEqual(calls, ["macro/run"]);
  assert.deepEqual(restored, []);
});

test("observation can coexist with an assistant solve but a new command or authority change cannot", async () => {
  for (const takeover of ["authority", "command", "target"] as const) {
    const { session, calls, plan } = workspace();
    const outcome = await session.execute(plan({
      dispatch: async (step, signal) => {
        calls.push(step.action);
        const leave = beginWorkbenchScriptStep(session, step.action, {}, signal);
        session.changed("result");
        session.changed("records");
        beginWorkbenchScriptStep(session, "selection/listSets");
        assert.equal(signal.aborted, false);
        if (takeover === "command") beginWorkbenchScriptStep(session, "selection/set");
        else session.changed(takeover);
        assert.equal(signal.aborted, true);
        leave?.();
        return { ok: true };
      },
    }));
    assert.equal(outcome, "released");
    assert.deepEqual(calls, ["job/run"]);
  }
});

test("binding or target transitions never grant undo into the next workspace", async () => {
  for (const [action, change] of [["model/save", "binding"], ["settings/patch", "target"]] as const) {
    const { session, plan, restored } = workspace();
    const outcome = await session.execute(plan({
      actions: [{ action }],
      dispatch: async (step, signal) => {
        const leave = beginWorkbenchScriptStep(session, step.action, {}, signal);
        session.changed(change);
        leave?.();
        return { ok: true };
      },
    }));
    assert.equal(outcome, "completed");
    assert.equal(session.read().rollbackId, null);
    assert.equal(session.rollback(session.read().transactions[0].id, plan().restore), false);
    assert.deepEqual(restored, []);
  }
});

test("workspace scoping is local: an edit during preview in one editor cannot stop another", async () => {
  const a = workspace(), b = workspace();
  const blocked = deferred();
  const run = (ctx: typeof a) => ctx.session.execute(ctx.plan({ preview: () => blocked.wait }));
  const first = run(a), second = run(b);
  a.edit(2);
  blocked.release();
  assert.deepEqual(await Promise.all([first, second]), ["released", "completed"]);
  assert.deepEqual(a.calls, []);
  assert.deepEqual(b.calls, ["job/run", "nav/setTabs"]);
});

test("failure restores the owned snapshot only; context changes and superseded observations are not failures to undo", async () => {
  const { session, plan, restored } = workspace();
  await assert.rejects(session.execute(plan({ dispatch: async () => ({ ok: false }) })), /Assistant action failed/);
  assert.deepEqual(restored, [1]);
  const changed = await session.execute(plan({ dispatch: async () => ({ contextChanged: true }) }));
  assert.equal(changed, "changed");
  const superseded = await session.execute(plan({ dispatch: async () => { throw new WorkbenchRunSuperseded(); } }));
  assert.equal(superseded, "changed");
  assert.deepEqual(restored, [1]);
});

for (const action of ["model/save", "model/saveAs"]) {
  test(`${action} only owns requested metadata, never human navigation`, async () => {
    for (const [payload, expected] of [[{}, false], [{ name: "Revision" }, true]] as const) {
      const { session, plan, calls, restored } = workspace();
      const outcome = await session.execute(plan({
        actions: [{ action, payload }, { action: "job/run" }],
        dispatch: async (step, signal) => {
          calls.push(step.action);
          const leave = beginWorkbenchScriptStep(session, step.action, step.payload, signal);
          session.changed("metadata");
          assert.equal(signal.aborted, !expected);
          session.changed("view");
          assert.equal(signal.aborted, true);
          leave?.();
          return { ok: true };
        },
      }));
      assert.equal(outcome, "released");
      assert.deepEqual(calls, [action]);
      assert.deepEqual(restored, []);
    }
  });
}
