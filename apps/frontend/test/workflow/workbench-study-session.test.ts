import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createStudySessionDesk, type SessionView } from "../../src/lib/workbench/study-session-desk.ts";
import type { WorkbenchDocuments } from "../../src/lib/workbench/documents.ts";
import { createStudySessionClient, type StudySessionPort } from "../../src/lib/workbench/study-session.ts";
import { parseStudySession, parseStudyWorkflow, type StudySession } from "../../src/lib/workbench/study-session-receipt.ts";
import {
  isJobStatusDetailConsistent, isWorkflowRunActiveStatus, isWorkflowRunTerminalStatus,
  type JobStatusDetail,
} from "../../src/lib/api/job-status.ts";

const golden = JSON.parse(readFileSync(new URL(
  "../../../../sdks/rust/fixtures/study-session.paused.json", import.meta.url), "utf8"));
const paused = () => parseStudySession(structuredClone(golden));
const id = golden.session_id;
const graph = { id: "w", nodes: golden.node_ids.map((id: string) => ({ id })) };
const draft = { graph, input_artifacts: { a: { x: 1 } } };
const read = "/api/v1/study-sessions/" + id;

function completed(): StudySession {
  return {
    ...paused(), revision: 2, phase: "completed",
    receipts: [...paused().receipts, { node_id: "b", status: "skipped" }, { node_id: "out", status: "completed" }],
    segments: [...paused().segments, { controller: "workbench", from: 1, stop_after: 3 }],
  };
}

const running = (): StudySession => ({ ...completed(), phase: "running", receipts: paused().receipts });
const flush = () => new Promise<void>(resolve => setImmediate(resolve));

function job() {
  return {
    job: { job_id: id, project_id: "p", model_version_id: null, status: "completed", progress: 1 },
    result: {
      workflow_id: "w", node_runs: completed().receipts, completed_nodes: ["a", "out"],
      skipped_nodes: ["b"], failed_nodes: [] as string[], artifacts: { "out.x": 42 },
      recovery: { state: "completed", envelope_sha256: golden.envelope_sha256 },
    },
  };
}

function host(request: StudySessionPort["request"], file: unknown = golden) {
  let state: SessionView = { id: "" };
  let last: string | null = null;
  let epoch = 1;
  const calls: { route: string; body?: object }[] = [];
  const saves: string[] = [];
  const port: StudySessionPort = {
    lastId: () => last, rememberId: value => { last = value; }, newId: () => id,
    request: async (route, signal, body) => {
      calls.push({ route, body });
      return request(route, signal, body);
    },
  };
  const attach = (files: WorkbenchDocuments = {}) => createStudySessionDesk(port, {
    choose: async () => ({ size: 256, text: async () => JSON.stringify(file) }),
    save: (name, text) => { saves.push(name, text); return true; },
    ...files,
  }, () => {
    const saved = epoch;
    return () => epoch === saved;
  }, "p", value => { state = value; });
  return {
    attach, calls, port, saves, revoke: () => { epoch++; }, state: () => state,
    client: createStudySessionClient(port, new AbortController().signal, () => epoch === 1, "p"),
  };
}

test("the Rust and Workbench fixture is data only; enforce exact identity, ordered boundaries and node coverage", () => {
  assert.deepEqual(paused(), golden);
  assert.deepEqual(parseStudyWorkflow(draft), draft);
  const s = completed();
  for (const bad of [
    { url: "service" }, { revision: 1 }, { schema_version: "future" }, { session_id: "../other" },
    { project_id: "" }, { total_nodes: 2 }, { node_ids: ["a", "a", "out"] }, { phase: "paused" },
    { receipts: [s.receipts[0], s.receipts[0], s.receipts[2]] },
    { receipts: [...paused().receipts, { node_id: "lost", status: "completed" }] },
    { receipts: [...paused().receipts] },
    { segments: [s.segments[0], { ...s.segments[1], from: 0 }] },
    { segments: [s.segments[0], { ...s.segments[1], controller: "other" }] },
  ]) assert.throws(() => parseStudySession({ ...s, ...bad }));
  assert.throws(() => parseStudyWorkflow({ ...draft, url: "service" }));
  assert.throws(() => parseStudyWorkflow({ ...draft, graph: { ...graph, nodes: [{ id: "a" }, { id: "a" }] } }));
  // Parallel work may finish past the requested stop. That actual count, not the target, is next.
  const drained = { ...paused(), receipts: s.receipts.slice(0, 2) };
  assert.equal(parseStudySession(drained).receipts.length, 2);
});

test("reuse only identical progress, never the host's mutable storage or a revision number alone", async () => {
  let raw = running();
  const h = host(async () => raw);
  const accepted = await h.client.read(id);
  assert.notEqual(accepted.receipts[0], raw.receipts[0]);
  assert.notEqual(accepted.segments[0], raw.segments[0]);
  raw = running();
  assert.equal(await h.client.observe(accepted), accepted);
  raw.receipts[0].status = "failed";
  await assert.rejects(h.client.observe(accepted), /:changed/);
  raw = running();
  raw.segments[0].controller = "headless";
  await assert.rejects(h.client.observe(accepted), /:changed/);
  raw = running();
  raw.node_ids.reverse();
  await assert.rejects(h.client.observe(accepted), /:changed/);
  raw = running();
  Object.assign(raw.receipts[0], { extra: undefined });
  await assert.rejects(h.client.observe(accepted), /:invalid/);
  raw = running();
  delete raw.node_ids[2];
  await assert.rejects(h.client.observe(accepted), /:invalid/);
  raw = completed();
  const done = await h.client.observe(accepted);
  raw.receipts[2].status = "failed";
  raw.segments[1].stop_after = 2;
  raw.node_ids.reverse();
  assert.deepEqual(done, completed());
  assert.deepEqual(accepted, running());
  assert.ok(h.calls.every(call => call.route === read && !call.body));
});

test("running polls do not republish unchanged rows; completion still needs independent readback", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let reads = 0;
  const h = host(async path => path === read ? ++reads <= 3 ? running() : completed() : job());
  const views: SessionView[] = [];
  const desk = createStudySessionDesk(h.port, {}, () => () => true, "p", view => views.push(view));
  desk.enter(id);
  const pending = desk.run("read");
  for (let i = 1; i <= 3; ++i) {
    await flush();
    assert.equal(reads, i);
    t.mock.timers.tick(200);
  }
  await pending;
  assert.deepEqual(views.filter(v => v.snapshot).map(v => v.snapshot!.phase), ["running", "completed"]);
  assert.deepEqual(views.at(-1)?.result, job());
  assert.deepEqual(h.calls.map(call => call.route), [read, read, read, read, read, "/api/v1/jobs/" + id]);
  assert.ok(h.calls.every(call => !call.body));
});

test("closing a waiting desk releases the timer without another request or a late view", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = host(async () => running());
  const desk = h.attach();
  desk.enter(id);
  let settled = false;
  const pending = desk.run("read").then(() => { settled = true; });
  await flush();
  const last = h.state();
  assert.equal(last.snapshot?.phase, "running");
  desk.close();
  await flush();
  assert.ok(settled, "closing must not wait for another clock tick");
  t.mock.timers.tick(200);
  await pending;
  assert.equal(h.state(), last);
  assert.equal(h.calls.length, 1);
});

test("a poll budget stops observation, not research, without reporting completion", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = host(async () => running());
  const desk = h.attach();
  desk.enter(id);
  const pending = desk.run("read");
  for (let i = 0; i < 100; ++i) {
    await flush();
    t.mock.timers.tick(200);
  }
  await pending;
  assert.equal(h.calls.length, 101);
  assert.ok(h.calls.every(call => call.route === read && !call.body));
  assert.deepEqual(h.state(), { id, snapshot: running() });
});

test("detaching aborts only the observer; a lost start is reconciled by id without a second submission", async () => {
  let accept!: (s: StudySession) => void;
  const late = new Promise<StudySession>(resolve => { accept = resolve; });
  const h = host(async (_, __, body) => body ? late : paused(), draft);
  const desk = h.attach();
  await desk.run("load");
  assert.equal(h.calls.length, 0);
  const submitting = desk.run("submit", 1);
  await desk.run("submit", 1);
  assert.equal(h.port.lastId(), id);
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.calls[0].body, {
    ...draft, controller: "workbench", schema_version: golden.schema_version,
    project_id: "p", session_id: id, stop_after: 1,
  });
  desk.close();
  const other = h.attach();
  other.reopen();
  assert.deepEqual(h.state(), { id });
  accept(paused());
  await submitting;
  assert.deepEqual(h.state(), { id });
  await other.run("read");
  assert.deepEqual(h.state().snapshot, paused());
  assert.deepEqual(h.calls.map(c => c.route), ["/api/v1/study-sessions", read]);
});

test("receiving on a fresh host, a lost advance is never retried, even on reopen", async () => {
  let current = paused();
  const h = host(async (_, __, body) => {
    if (!body) return current;
    current = completed();
    throw new Error("lost reply");
  });
  const desk = h.attach();
  await desk.run("load");
  assert.equal(h.port.lastId(), null);
  await desk.run("submit", 3);
  assert.equal(h.state().error, "unknown");
  assert.equal(h.port.lastId(), id);
  assert.deepEqual(h.calls.at(-1)?.body, {
    controller: "workbench", schema_version: golden.schema_version, expected_revision: 1,
    envelope_sha256: golden.envelope_sha256, stop_after: 3,
  });
  desk.close();
  const next = h.attach();
  next.reopen();
  assert.deepEqual(h.state(), { id });
  assert.equal(h.calls.filter(c => c.body).length, 1);
});

test("a different project, incarnation, receipt or a concurrent claimant cannot authorize a write", async () => {
  for (const change of [{ project_id: "q" }, { envelope_sha256: "b".repeat(64) }, completed(),
    { receipts: [{ node_id: "b", status: "completed" }] }]) {
    const h = host(async () => ({ ...paused(), ...change }));
    await assert.rejects(h.client.advance(paused(), 3), /changed/);
    assert.deepEqual(h.calls.map(c => c.route), [read]);
  }
  const h = host(async () => paused());
  const desk = h.attach();
  await desk.run("load");
  h.revoke();
  await desk.run("submit", 3);
  assert.equal(h.state().error, "context");
  assert.equal(h.calls.length, 1);
});

test("human takeover during reconciliation suppresses late data, writes and exports", async () => {
  for (const action of ["submit", "receipt"] as const) {
    const h = host(async () => {
      if (h.calls.length === 2) h.revoke();
      return paused();
    });
    const desk = h.attach();
    await desk.run("load");
    await desk.run(action, 3);
    assert.equal(h.state().error, "context");
    assert.equal(h.calls.length, 2);
    assert.ok(!h.calls.some(c => c.body));
    assert.deepEqual(h.saves, []);
  }
});

test("a refused advance retires the review and never retries the write", async () => {
  for (const [statusCode, reason] of [
    [401, "denied"], [403, "denied"], [409, "changed"], [422, "invalid"], [503, "unknown"],
  ] as const) {
    const h = host(async (_route, _signal, body) => {
      if (body) throw Object.assign(new Error("host detail"), { statusCode });
      return paused();
    });
    const desk = h.attach();
    await desk.run("load");
    await desk.run("submit", 3);
    assert.deepEqual(h.state(), { id, error: reason });
    assert.deepEqual(h.calls.map(c => c.route), [read, read, read + "/advance"]);
    assert.equal(h.calls.filter(c => c.body).length, 1);
    assert.deepEqual(h.saves, []);
  }
});

test("only a matching failed job can explain the stopped segment", async () => {
  const failed: StudySession = { ...running(), phase: "failed" };
  for (const match of [true, false]) {
    const { job: metadata, result } = job();
    const h = host(async route => route === read ? failed : {
      job: { ...metadata, status: "failed", progress: 0 },
      result: {
        ...result,
        recovery: {
          state: "failed", envelope_sha256: match ? failed.envelope_sha256 : "0".repeat(64),
          failure: { node_id: "b", reason_code: "no_matching_agent" },
        },
      },
    });
    const desk = h.attach();
    desk.enter(id);
    await desk.run("read");
    if (match) {
      assert.deepEqual(h.state(), { id, snapshot: failed, issue: { node: "b", code: "no_matching_agent" } });
    } else {
      assert.deepEqual(h.state(), { id, error: "result" });
    }
    assert.deepEqual(h.calls.map(c => c.route), [read, "/api/v1/jobs/" + id]);
    assert.deepEqual(h.saves, []);
  }
});

test("independent result readback rejects missing, reordered or misclassified rows and wrong binding", async () => {
  for (const alter of [
    (r: ReturnType<typeof job>) => { r.job.project_id = "other"; },
    (r: ReturnType<typeof job>) => { r.result.recovery.envelope_sha256 = "0".repeat(64); },
    (r: ReturnType<typeof job>) => { r.result.node_runs.reverse(); },
    (r: ReturnType<typeof job>) => { r.result.node_runs.pop(); },
    (r: ReturnType<typeof job>) => { delete r.result.node_runs[1]; },
    (r: ReturnType<typeof job>) => { delete r.result.completed_nodes[1]; },
    (r: ReturnType<typeof job>) => { r.result.completed_nodes.reverse(); },
    (r: ReturnType<typeof job>) => { r.result.completed_nodes[0] = "b"; },
    (r: ReturnType<typeof job>) => { r.result.failed_nodes.push("b"); },
    (r: ReturnType<typeof job>) => { r.result.skipped_nodes = []; },
  ]) {
    const r = job();
    alter(r);
    const h = host(async url => url === read ? completed() : r, completed());
    const desk = h.attach();
    await desk.run("load");
    assert.equal(h.state().error, "result");
    assert.equal(h.state().result, undefined);
    assert.deepEqual(h.saves, []);
    assert.deepEqual(h.calls.map(c => c.route), [read, read, "/api/v1/jobs/" + id]);
  }
});

test("a verified completion can export the original job, not just the node counts", async () => {
  const h = host(async (url, _, body) => body || url === read && h.calls.length >= 3
    ? completed() : url === read ? paused() : job());
  const desk = h.attach();
  await desk.run("load");
  await desk.run("submit", 3);
  assert.deepEqual(h.state().result, job());
  await desk.run("result");
  assert.equal(h.saves[0], id + ".result.json");
  assert.deepEqual(JSON.parse(h.saves[1]), job());
});

test("the reviewed text draft is independent of later edits to the builder's objects", async () => {
  const note = {
    graph: structuredClone(graph),
    input_artifacts: { text: { title: "Reviewed note" } },
  };
  const expected = structuredClone(note);
  const h = host(async () => paused());
  const desk = h.attach();
  desk.stage(note);
  note.graph.nodes[0].id = "changed";
  note.input_artifacts.text.title = "Revised later";
  assert.deepEqual(h.state().draft, expected);
  await desk.run("submit", 1);
  assert.deepEqual(h.calls.map(item => item.body), [{
    ...expected, schema_version: golden.schema_version, session_id: id, controller: "workbench",
    stop_after: 1, project_id: "p",
  }]);
  assert.deepEqual(h.state().snapshot, paused());
});

test("a host reusing an object cannot silently replace a reviewed receipt before export", async () => {
  const shared = paused();
  const h = host(async () => shared);
  const desk = h.attach();
  desk.enter(id);
  await desk.run("read");
  Object.assign(shared, completed());
  await desk.run("receipt");
  assert.equal(h.state().error, "changed");
  assert.deepEqual(h.saves, []);
  assert.deepEqual(h.calls.map(c => c.route), [read, read]);
});

test("an exported text result cannot change when the host updates its cache after review", async () => {
  const shared = { ...job(), result: { ...job().result, artifacts: { note: { title: "Reviewed" } } } };
  const expected = structuredClone(shared);
  const h = host(async route => route === read ? completed() : shared);
  const desk = h.attach();
  desk.enter(id);
  await desk.run("read");
  assert.deepEqual(h.state().result, expected);
  shared.result.artifacts.note.title = "Not reviewed";
  shared.job.project_id = "other";
  await desk.run("result");
  assert.deepEqual(h.state().result, expected);
  assert.equal(h.saves.length, 2);
  assert.deepEqual(JSON.parse(h.saves[1]), expected);
  assert.equal(h.calls.every(c => c.body === undefined), true);
});

test("an unreadable local file cannot erase the last reviewed receipt or issue a request", async () => {
  for (const choose of [
    async () => ({ size: 1, text: async () => "{" }),
    async () => ({ size: 2, text: async () => "{}" }),
    async () => ({ size: 0, text: async () => "" }),
    async () => { throw Error("local picker failed"); },
  ]) {
    const h = host(async () => paused());
    const desk = h.attach({ choose });
    desk.enter(id);
    await desk.run("read");
    await desk.run("load");
    assert.equal(h.state().error, "invalid");
    assert.deepEqual(h.state().snapshot, paused());
    assert.deepEqual(h.calls.map(call => call.route), [read]);
    desk.close();
  }
});

test("cancelling a picker cannot renew a retired view's permission to export", async () => {
  const h = host(async () => paused());
  const desk = h.attach({ choose: async () => null });
  desk.enter(id);
  await desk.run("read");
  h.revoke();
  await desk.run("load");
  await desk.run("receipt");
  assert.equal(h.state().error, "context");
  assert.equal(h.state().snapshot, undefined);
  assert.deepEqual(h.calls.map(call => call.route), [read]);
  assert.deepEqual(h.saves, []);
});

test("a well-formed but stale imported receipt never falls back to the previous reviewed version", async () => {
  let remote = paused();
  const h = host(async () => remote);
  const desk = h.attach();
  await desk.run("load");
  remote = completed();
  await desk.run("load");
  assert.deepEqual(h.state(), {id, error: "changed"});
  assert.equal(h.calls.some(c => c.body), false);
  assert.deepEqual(h.saves, []);
});

test("receipt exports distinguish host confirmation, cancellation, pending download and file errors", async () => {
  for (const [outcome, expected] of [
    [true, "saved"], [false, "cancelled"], ["download-requested", "download-requested"], ["failure", undefined],
  ] as const) {
    const h = host(async () => paused());
    const desk = h.attach({
      save: (filename, text) => {
        assert.equal(filename, id + ".study-session.json");
        assert.deepEqual(JSON.parse(text), golden);
        if (outcome === "failure") throw Error("not writable");
        return outcome;
      },
    });
    await desk.run("load");
    await desk.run("receipt");
    assert.equal(h.state().save, expected);
    assert.equal(h.state().error, outcome === "failure" ? "export" : undefined);
    assert.deepEqual(h.state().snapshot, paused());
    assert.deepEqual(h.calls.map(call => call.route), [read, read]);
    await desk.run("read");
    assert.equal(h.state().save, undefined);
    assert.equal(h.state().error, undefined);
  }
});

test("closing or changing the owner during save suppresses late confirmations without a second save", async () => {
  for (const action of ["close", "takeover"] as const) {
    const h = host(async () => paused());
    let finish!: (value: boolean) => void;
    let started!: () => void;
    const startedSaving = new Promise<void>(resolve => { started = resolve; });
    let count = 0;
    const desk = h.attach({
      save() {
        count++;
        started();
        return new Promise<boolean>(resolve => { finish = resolve; });
      },
    });
    await desk.run("load");
    const saving = desk.run("receipt");
    await startedSaving;
    await desk.run("receipt");
    if (action === "close") {
      desk.close();
      h.attach().enter("different");
    } else h.revoke();
    finish(true);
    await saving;
    assert.equal(count, 1);
    assert.deepEqual(h.state(), action === "close" ? { id: "different" } : { id, error: "context" });
    assert.deepEqual(h.calls.map(c => c.route), [read, read]);
  }
});

for (const kind of ["receipt", "result"] as const) {
  test("a reopened desk cannot duplicate a pending " + kind + " or inherit its reply", async () => {
    const h = host(async route => route === read ? completed() : job());
    const names: string[] = [];
    let release!: (saved: boolean) => void;
    let writing!: () => void;
    const entered = new Promise<void>(resolve => { writing = resolve; });
    const documents: WorkbenchDocuments = {
      save(name) {
        names.push(name);
        if (names.length !== 1) return true;
        writing();
        return new Promise<boolean>(resolve => { release = resolve; });
      },
    };
    let view: SessionView = { id: "" };
    const open = async () => {
      const desk = createStudySessionDesk(h.port, documents, () => () => true, "p", next => { view = next; });
      desk.enter(id);
      await desk.run("read");
      return desk;
    };
    const first = await open();
    const pending = first.run(kind);
    await entered;
    first.close();
    const next = await open();
    const reviewed = view;
    const reads = h.calls.length;
    await next.run(kind);
    assert.equal(names.length, 1);
    assert.equal(h.calls.length, reads);
    assert.deepEqual(view, reviewed);
    await next.run(kind === "receipt" ? "result" : "receipt");
    assert.equal(names.length, 2);
    assert.notEqual(names[0], names[1]);
    const other = view;
    release(false);
    await pending;
    assert.deepEqual(view, other);
    assert.equal(other.save, "saved");
    await next.run(kind);
    assert.equal(names.length, 3);
    assert.equal(names[0], names[2]);
    assert.equal(h.calls.every(call => !call.body), true);
  });
}

test("a parked session is not a failed job, a live solver or a timeout candidate", () => {
  const detail: JobStatusDetail = {
    lifecycle: "paused", active: false, terminal: false, recoverable: false,
    timing: { phase: "paused", execution_elapsed_ms: 25, queue_wait_ms: 2, total_elapsed_ms: 27,
      queue_timeout_ms: 50, execution_timeout_ms: 100, effective_timeout_ms: null, job_submission_deadline: null,
      execution_started_at: null, effective_deadline: null },
  };
  assert.equal(isWorkflowRunActiveStatus("paused"), false);
  assert.equal(isWorkflowRunTerminalStatus("paused"), false);
  assert.ok(isJobStatusDetailConsistent("paused", detail));
  assert.ok(!isJobStatusDetailConsistent("paused", { ...detail, active: true }));
  assert.ok(!isJobStatusDetailConsistent("paused", { ...detail, timing: { ...detail.timing, effective_timeout_ms: 1 } }));
});
