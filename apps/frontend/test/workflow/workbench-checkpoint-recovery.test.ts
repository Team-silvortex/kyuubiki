import test from "node:test";
import assert from "node:assert/strict";
import { checkpointReply } from "../support/checkpoint-receipt.ts";
import { checkpointDigest, createCheckpointJournal, validateCheckpointIntent, type CheckpointIntent, type CheckpointRecoveryJournal } from "../../src/lib/workbench/checkpoint-journal.ts";
import { WorkbenchRequestError } from "../../src/lib/api/request-errors.ts";
import { createCheckpointRetry } from "../../src/lib/workbench/checkpoint-retry.ts";
import { createCheckpointRecovery } from "../../src/lib/workbench/checkpoint-recovery.ts";
import type { CheckpointReceipt, ModelVersionRecord } from "../../src/lib/api/project-types.ts";

const input = { name: "Private geometry", payload: { h: 1.5 }, request_id: undefined as string | undefined };
const committed = { status: "committed", project_id: "project", model_id: "model", version_id: "version" } as const;
function fixture() {
  const entries = new Map<string, CheckpointIntent>();
  const digests = new Map<string, string>();
  const journal: CheckpointRecoveryJournal = {
    async bindReceipt(intent, digest, check) {
      check?.();
      const previous = digests.get(intent.key);
      if (previous && previous !== digest) throw new Error("checkpoint:receipt_changed");
      digests.set(intent.key, digest);
    },
    async reserve(value) {
      const previous = entries.get(value.key);
      if (previous) return { intent: previous, isNew: false };
      entries.set(value.key, structuredClone(value));
      return { intent: value, isNew: true };
    },
    list: async () => structuredClone([...entries.values()]),
    async remove(key, requestId, check) {
      check?.();
      if (entries.get(key)?.requestId === requestId) { entries.delete(key); digests.delete(key); }
    },
  };
  let scope = "https://private-server:4000 secret-token";
  const options = { journal, scope: () => scope };
  const reads: string[][] = [];
  let receipt: unknown = committed;
  const recovery = createCheckpointRecovery({ ...options, lookup: async (...identity) => {
    reads.push(identity);
    const [operation, parentId, requestId] = identity;
    return checkpointReply({ operation, parentId, requestId }, receipt as CheckpointReceipt);
  } });
  const fail = async () => { throw new Error("response lost"); };
  const prepare = async () => {
    await assert.rejects(createCheckpointRetry(options)("model", "project", input, fail), /response lost/);
    return (await recovery.list())[0];
  };
  return { journal, entries, options, recovery, reads, prepare, setScope: (value: string) => { scope = value; }, setReceipt: (value: unknown) => { receipt = value; } };
}

test("a fresh retry manager recovers the automatic identity without persisting payload or authority", async () => {
  const f = fixture();
  const original = await f.prepare();
  assert.doesNotMatch(JSON.stringify([...f.entries.values()]), /Private|geometry|private-server|secret-token|https/);
  assert.deepEqual(Object.keys(original).sort(), ["createdAt", "key", "operation", "parentId", "requestId", "scope"]);
  assert.doesNotMatch(JSON.stringify(original), /Private|geometry|private-server|secret-token|https/);
  assert.equal(await createCheckpointRetry(f.options)("model", "project", input, async (body) => body.request_id), original.requestId);
  assert.equal(f.entries.size, 0);
});

for (const action of ["check", "open", "acknowledge"] as const) {
  test(`an old recovery reference cannot ${action} a second identical save`, async () => {
    const f = fixture();
    await f.prepare();
    const [original] = await f.recovery.list();
    const [slot] = f.entries.keys();
    await f.recovery.acknowledge(original.key);
    assert.equal(f.entries.size, 0);
    await f.prepare();
    const [second] = await f.recovery.list();
    assert.deepEqual([...f.entries.keys()], [slot], "the payload slot must be identical");
    assert.notEqual(second.requestId, original.requestId);
    let opens = 0;
    const old = action === "open" ? f.recovery.open(original.key, async () => {
      opens++;
      return { ok: true };
    }) : f.recovery[action](original.key);
    await assert.rejects(old, /checkpoint:pending_not_found/);
    assert.equal(opens, 0);
    assert.equal(f.reads.length, 1, "no request for the replacement identity");
    assert.deepEqual(await f.recovery.list(), [second]);
    assert.notEqual(second.key, original.key);
    assert.deepEqual(await f.recovery.acknowledge(second.key), committed);
    assert.equal(f.entries.size, 0);
  });
}

test("journal storage failure stops a save before transport and does not leak in-flight capacity", async () => {
  const f = fixture();
  const journal = { ...f.journal, reserve: async () => { throw new Error("denied"); } };
  const retry = createCheckpointRetry({ journal, limit: 1 });
  let writes = 0;
  for (const parent of ["first", "second"]) {
    await assert.rejects(retry("model", parent, input, async () => { writes += 1; }), /denied/);
  }
  assert.equal(writes, 0);
  await assert.rejects(createCheckpointJournal(() => undefined).list(), /journal_unavailable/);
});

test("failure to clean a confirmed receipt is not reported as a failed save", async () => {
  const f = fixture();
  const journal = { ...f.journal, remove: async () => { throw new Error("quota/storage failure"); } };
  assert.equal(await createCheckpointRetry({ ...f.options, journal })("model", "project", input, async () => "saved"), "saved");
  assert.equal(f.entries.size, 1);
  assert.equal((await f.recovery.check((await f.recovery.list())[0].key)).status, "committed");
});

test("remove only a newly issued conditional save definitively rejected on its own route", async () => {
  const path = "/api/v1/models/m/versions/after/base";
  for (const variant of ["fresh", "retry", "foreign", "retired", "explicit", "conflict", "timeout"]) {
    const f = fixture();
    const candidate = { ...input, expected_version_id: "base",
      ...(variant === "explicit" && { request_id: "explicit-request-id" }) };
    const save = (write: () => Promise<never>) => createCheckpointRetry(f.options)("version", "m", candidate, write);
    if (variant === "retry") await assert.rejects(save(async () => { throw Error("lost"); }), /lost/);
    const old = [...f.entries.values()][0];
    await assert.rejects(save(async () => {
      if (variant === "retired") f.setScope("next");
      throw new WorkbenchRequestError({ kind: variant === "timeout" ? "timeout" : "http", statusCode: 409,
        message: "refused", url: variant === "foreign" ? path + "2" : path,
        responseMessage: variant === "conflict" ? "checkpoint_request_conflict" : "checkpoint_superseded" });
    }), /refused/);
    assert.equal(f.entries.size, variant === "fresh" ? 0 : 1, variant);
    if (old) assert.deepEqual([...f.entries.values()][0], old);
  }
});

test("a rejected retry cannot erase an earlier uncertain commit", async () => {
  const f = fixture();
  const entry = await f.prepare();
  await assert.rejects(createCheckpointRetry(f.options)("model", "project", input, async () => {
    throw Object.assign(new Error("temporarily unauthorized"), { statusCode: 401 });
  }));
  assert.equal([...f.entries.values()][0].requestId, entry.requestId);
});

test("persistent retry coalesces concurrent calls and reserves once", async () => {
  const f = fixture();
  let writes = 0;
  let reserves = 0;
  let started!: () => void;
  let release!: () => void;
  const writing = new Promise<void>((resolve) => { started = resolve; });
  const held = new Promise<void>((resolve) => { release = resolve; });
  const retry = createCheckpointRetry({ ...f.options, journal: { ...f.journal, reserve: async (entry) => {
    reserves += 1; return f.journal.reserve(entry);
  } } });
  const requests = Array.from({ length: 8 }, () => retry("model", "project", input, async () => {
    writes += 1; started(); await held; return "saved";
  }));
  await writing;
  // Allow all real digest promises to reach the in-flight registry before release.
  await new Promise((resolve) => setTimeout(resolve, 20));
  release();
  assert.deepEqual(await Promise.all(requests), Array(8).fill("saved"));
  assert.equal(writes, 1);
  assert.equal(reserves, 1);
});

test("read-only recovery requires the original scope and strips unexpected server fields", async () => {
  const f = fixture();
  const entry = await f.prepare();
  f.setReceipt({ ...committed, payload: { secret: true }, token: "secret" });
  assert.deepEqual(await f.recovery.check(entry.key), committed);
  assert.deepEqual(f.reads, [["model", "project", entry.requestId]]);
  assert.equal(f.entries.size, 1, "check does not acknowledge or remove");
  f.setScope("other-authority");
  assert.deepEqual(await f.recovery.list(), []);
  await assert.rejects(f.recovery.check(entry.key), /pending_not_found/);
  assert.equal(f.reads.length, 1);
});

test("unknown receipt can neither be opened nor acknowledged", async () => {
  const f = fixture();
  const entry = await f.prepare();
  f.setReceipt({ status: "unknown" });
  assert.deepEqual(await f.recovery.check(entry.key), { status: "unknown" });
  await assert.rejects(f.recovery.acknowledge(entry.key), /commit_unconfirmed/);
  await assert.rejects(f.recovery.open(entry.key, async () => assert.fail("must not open")), /commit_unconfirmed/);
  assert.equal(f.entries.size, 1);
});

test("deleted saved result can be acknowledged, never resurrected", async () => {
  const f = fixture();
  const entry = await f.prepare();
  f.setReceipt({ ...committed, status: "deleted" });
  await assert.rejects(f.recovery.open(entry.key, async () => assert.fail("must not open")), /result_deleted/);
  assert.equal((await f.recovery.acknowledge(entry.key)).status, "deleted");
  assert.equal(f.entries.size, 0);
});

test("opening validates exact checkpoint identity before workspace mutation", async () => {
  const f = fixture();
  const entry = await f.prepare();
  let opens = 0;
  assert.deepEqual(await f.recovery.open(entry.key, async (id, validate) => {
    assert.equal(id, committed.version_id);
    await validate(committed as unknown as ModelVersionRecord);
    opens += 1;
    return { ok: true };
  }), committed);
  assert.equal(opens, 1);
  assert.equal(f.entries.size, 1, "opening does not silently acknowledge");
  await assert.rejects(f.recovery.open(entry.key, async (_id, validate) => {
    await validate({ ...committed, version_id: "another-version" } as unknown as ModelVersionRecord);
    return { ok: true };
  }), /receipt_mismatch/);
  await assert.rejects(f.recovery.open(entry.key, async (_id, validate) => {
    await validate({} as ModelVersionRecord);
    return { ok: true };
  }), /invalid_response/);
  assert.equal(f.entries.size, 1);
});

for (const action of ["check", "open", "acknowledge"] as const) {
  test(`a new recovery instance refuses a changed receipt before ${action}`, async () => {
    const f = fixture();
    const { key } = await f.prepare();
    assert.deepEqual(await f.recovery.check(key), committed);
    for (const changed of [{ version_id: "other-version" }, { model_id: "other-model" }]) {
      const reopened = createCheckpointRecovery({ ...f.options, lookup: async (operation, parentId, requestId) =>
        checkpointReply({ operation, parentId, requestId }, { ...committed, ...changed }) });
      const attempt = action === "open"
        ? reopened.open(key, async () => assert.fail("must not request or open a different version"))
        : reopened[action](key);
      await assert.rejects(attempt, /checkpoint:receipt_changed/);
      assert.equal(f.entries.size, 1);
    }
    f.setReceipt({ status: "unknown" });
    assert.deepEqual(await f.recovery.check(key), { status: "unknown" });
    f.setReceipt({ ...committed, status: "deleted" });
    assert.equal((await f.recovery.acknowledge(key)).status, "deleted");
    assert.equal(f.entries.size, 0);
  });
}

for (const action of ["check", "open", "acknowledge"] as const) {
  test(`first ${action} rejects a misdirected receipt without pinning it`, async () => {
    const f = fixture();
    const entry = await f.prepare();
    const original = checkpointReply(entry, committed).checkpoint;
    assert.equal(original.status, "committed");
    const wrongRequest = checkpointReply({ ...entry, requestId: "article-other-attempt" },
      { ...committed, version_id: "other" }).checkpoint;
    for (const [checkpoint, code] of [
      [committed, "receipt_unverified"],
      [{ ...original, write_identity: "invalid" }, "receipt_unverified"],
      [{ ...original, version_id: "previous" }, "receipt_mismatch"],
      [{ ...original, model_id: "sibling" }, "receipt_mismatch"],
      [{ ...original, status: "deleted" }, "receipt_mismatch"],
      [wrongRequest, "receipt_mismatch"],
    ] as const) {
      const recovery = createCheckpointRecovery({ ...f.options, lookup: async () => ({ checkpoint }) });
      const attempt = action === "open"
        ? recovery.open(entry.key, async () => assert.fail("must not fetch an unverified version"))
        : recovery[action](entry.key);
      await assert.rejects(attempt, new RegExp("checkpoint:" + code));
      assert.deepEqual(await f.recovery.list(), [entry]);
    }
    assert.deepEqual(await f.recovery.check(entry.key), committed);
  });
}

test("authority changes during receipt or version fetch reject before use", async () => {
  const f = fixture();
  const entry = await f.prepare();
  const service = createCheckpointRecovery({ ...f.options, lookup: async () => {
    f.setScope("new-server"); return { checkpoint: committed };
  } });
  await assert.rejects(service.check(entry.key), /context_changed/);
  f.setScope("https://private-server:4000 secret-token");
  await assert.rejects(f.recovery.open(entry.key, async (_id, validate) => {
    f.setScope("new-server"); await validate(committed as unknown as ModelVersionRecord); return { ok: true };
  }), /context_changed/);
  assert.equal(f.entries.size, 1);
});

test("corrupt, wrong-parent or failed lookup keeps the uncertain journal entry", async () => {
  const f = fixture();
  const entry = await f.prepare();
  for (const receipt of [null, {}, { status: "committed" }]) {
    f.setReceipt(receipt);
    await assert.rejects(f.recovery.check(entry.key), /invalid_response/);
  }
  f.setReceipt({ ...committed, project_id: "elsewhere" });
  await assert.rejects(f.recovery.check(entry.key), /receipt_mismatch/);
  const service = createCheckpointRecovery({ ...f.options, lookup: async () => { throw new Error("offline"); } });
  await assert.rejects(service.acknowledge(entry.key), /offline/);
  assert.equal(f.entries.size, 1);
});

test("journal validator rejects extra sensitive fields and malformed metadata", async () => {
  const f = fixture();
  const entry = await f.prepare();
  for (const value of [null, { ...entry, payload: {} }, { ...entry, token: "x" }, { ...entry, requestId: "short" },
    { ...entry, key: "bad" }, { ...entry, createdAt: NaN }, { ...entry, operation: "delete" }]) {
    assert.throws(() => validateCheckpointIntent(value), /journal_corrupt/);
  }
  assert.equal(await checkpointDigest("a"), "ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb");
});
