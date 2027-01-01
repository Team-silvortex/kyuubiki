import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  checkpointPrograms, dataProgram, type Bookmark, type Checkpoint, type Program,
} from "../../../desktop-shared/src/harness-checkpoint.ts";
import type { RecordOfTrial } from "../../../desktop-shared/src/harness-decision.ts";
import { inspectFinishCheckpoint } from "../../../desktop-shared/src/harness-finish-checkpoint.ts";

const methods = ["solve_truss_3d"];
const agents = ["fixture"];
const claim = {claim: "12345678-1234-4234-9234-123456789abc", after: 3};
const change = {metric: "max_displacement", unit: "mm", limit: 2, next: 1.5};
const invalid = {message: "harness:checkpoint_invalid"};

// Synthetic archived data only. The driver and trial texts are opaque.
function row(n: number): RecordOfTrial {
  const result: RecordOfTrial = {
    trial: n, base: n - 1, label: "Example " + n,
    projectId: "example", modelId: "m" + n, versionId: "v" + n, jobId: "j" + n,
    workerId: "rust-agent-rpc@fixture",
    input: {
      tool: methods[0],
      nodes: [
        [0, 0, 0, true, true, true, 0, 0, 0],
        [1, 0, 0, true, true, true, 0, 0, 0],
        [0, 1, 0, false, false, true, 0, -n, 0],
      ],
      members: [[0, 2, 1, 100], [1, 2, 1, 100]],
    },
    metrics: {max_displacement: n / 1000, max_stress: n},
    readings: [[0, 0, 0], [0, 0, 0], [0, -n / 1000, 0]],
  };
  if (n % 2 === 0) {
    result.inspect = ["select_loads", "view_iso", "focus"];
    result.inspected = result.inspect.slice();
  }
  return result;
}

function digest(files: Program[]) {
  return createHash("sha256").update(JSON.stringify(files)).digest("hex");
}

function fixture(amended = false, calls = 5) {
  const original: Checkpoint = {
    goal: "Maximum displacement at most 2 mm. Run at least 6 trials.", model: "original",
    history: [1, 2, 3].map(row),
    usage: Array.from({length: calls}, (_, i) => ({
      round: i + 1, status: 200, ms: i, tokens: {input: 30, output: 10},
    })),
  };
  const files = checkpointPrograms(original, {activate: "first", observe: "read"}, ["a", "b", "c"]);
  const ref = {projectId: "example", digest: digest(files)};
  files.push(
    dataProgram("Study-resumed.lese", amended ? {...claim, digest: ref.digest, change} : claim),
    {name: "Study-next-activate.lese", source: "second"},
    {name: "Study-next-observe.lese", source: "read again"},
  );
  for (const n of [4, 5, 6]) files.push(
    {name: "Study-trial-" + n + ".lese", source: "opaque " + n},
    dataProgram("Study-receipt-" + n + ".lese", row(n)),
  );
  return {files, ref, original};
}

const inspect = (files: unknown, ref: Bookmark) => inspectFinishCheckpoint(files, methods, agents, ref);

test("six archived trials retain the first bookmark, author, original goal and actual ledger", async () => {
  for (const calls of [4, 5]) {
    const {files, ref, original} = fixture(false, calls);
    const reordered = files.map(({name, source}) => ({source, name}));
    const result = await inspect(reordered, ref);
    assert.deepEqual(result, {
      programs: files, ref, goal: original.goal, digest: digest(files),
      data: {...original, history: [1, 2, 3, 4, 5, 6].map(row)},
    });
    assert.equal(JSON.stringify(result.programs), JSON.stringify(files));
    assert.notEqual(result.digest, ref.digest);
    assert.notEqual(result.data.history[5].inspect, result.data.history[5].inspected);
  }
});

test("only the effective goal reflects the archived change, bound to the original bookmark", async () => {
  const {files, ref, original} = fixture(true);
  const result = await inspect(files, ref);
  assert.deepEqual(result.change, change);
  assert.equal(result.goal, "Maximum displacement at most 1.5 mm. Run at least 6 trials.");
  assert.equal(result.data.goal, original.goal);
  assert.deepEqual(result.data.usage, original.usage);
  assert.deepEqual(result.ref, ref);
  assert.equal(result.digest, digest(files));
});

test("the hash covers opaque source bytes and the parser snapshots caller-owned data before awaiting", async () => {
  const {files, ref} = fixture();
  const first = await inspect(files, ref);
  files[7].source += "\n// \u4e59";
  files[13].source += " ";
  const saved = structuredClone(files);
  const expected = {...ref};
  const tools = methods.slice(), workers = agents.slice();
  const pending = inspectFinishCheckpoint(files, tools, workers, expected);
  files[14].source = "changed";
  expected.projectId = "different";
  tools.length = workers.length = 0;
  const result = await pending;
  assert.deepEqual(result.programs, saved);
  assert.deepEqual(result.ref, ref);
  assert.deepEqual(result.data, first.data);
  assert.notEqual(result.digest, first.digest);
  assert.equal(result.digest, digest(saved));
});

test("the original bookmark is mandatory and must match both identity and exact prefix bytes", async () => {
  const {files, ref} = fixture();
  for (const wrong of [undefined, null, {...ref, approved: true}, {...ref, projectId: "another"},
    {...ref, digest: digest(files)}, {...ref, digest: ref.digest.toUpperCase()}]) {
    await assert.rejects(inspect(files, wrong as Bookmark), invalid);
  }
  files[1].source += " ";
  await assert.rejects(inspect(files, ref), invalid);
  await assert.rejects(inspectFinishCheckpoint(fixture().files, [], agents, ref), invalid);
  await assert.rejects(inspectFinishCheckpoint(fixture().files, methods, [], ref), invalid);
});

test("only the exact fifteen ordered programs are a pending decision", async () => {
  const {files, ref} = fixture();
  const finish = {name: "Study-finish.lese", source: "finish"};
  const completed = dataProgram("Study-completed.lese", {selection: 1, count: 6});
  for (const wrong of [null, {}, files.slice(0, 6), files.slice(0, 14), [...files, finish],
    [...files, finish, completed], [...files.slice(0, 13), finish, completed],
    files.toSpliced(7, 2, files[8], files[7]), files.toSpliced(10, 1, files[12])]) {
    await assert.rejects(inspect(wrong, ref), invalid);
  }
  for (const i of files.keys()) {
    const wrong = structuredClone(files);
    wrong[i].name = "Study-unexpected.lese";
    await assert.rejects(inspect(wrong, {...ref, digest: digest(wrong.slice(0, 6))}), invalid);
  }
});

test("reject sparse lists, extra fields, empty text and oversized UTF-8 programs", async () => {
  const {files, ref} = fixture();
  const sparse = files.slice();
  delete sparse[7];
  await assert.rejects(inspect(sparse, ref), invalid);
  for (const replacement of [null, {...files[7], guid: "extra"}, {...files[7], source: 3},
    ...[" \n", "\0", "\ud800", "\u4e59".repeat(2731)].map(source => ({...files[7], source}))]) {
    const wrong: unknown[] = files.slice();
    wrong[7] = replacement;
    await assert.rejects(inspect(wrong, ref), invalid);
  }
});

test("checkpoint, claim and receipts are single canonical data literals, not expressions", async () => {
  const {files, ref} = fixture();
  for (const i of [0, 6, 10, 12, 14]) {
    const source = files[i].source;
    const entry = "fn main() = ";
    const json: string = JSON.parse(source.slice(entry.length));
    const duplicate = i === 0 ? '"model":"other",' : i === 6 ? '"after":2,' : '"trial":1,';
    for (const invalidSource of [source + "\n", source + " + other()", entry + json,
      entry + JSON.stringify("{" + duplicate + json.slice(1)), entry + '"not JSON"']) {
      const wrong = files.with(i, {...files[i], source: invalidSource});
      await assert.rejects(inspect(wrong, {...ref, digest: digest(wrong.slice(0, 6))}), invalid);
    }
  }
});

test("the resumed claim allows neither extra authority nor unbound or invalid amendments", async () => {
  const {files, ref} = fixture();
  const amended = {...claim, digest: ref.digest, change};
  for (const raw of [{...claim, after: 4}, {...claim, claim: "not-a-guid"}, {...claim, selection: 1},
    {...claim, digest: ref.digest}, {...claim, change}, {...amended, digest: "0".repeat(64)},
    {...amended, change: null}, {...amended, change: {...change, next: change.limit}},
    {...amended, change: {...change, unit: "m"}}, {...amended, change: {...change, limit: 3}},
    {...amended, change: {...change, goal: "other"}}]) {
    await assert.rejects(inspect(files.with(6, dataProgram(files[6].name, raw)), ref), invalid);
  }
});

test("receipt validation spans the prefix and every prior continuation row", async () => {
  const {files, ref} = fixture();
  for (const patch of [
    {trial: 5}, {projectId: "other"}, {jobId: "j1"}, {versionId: "v4"}, {modelId: "m5"},
    {workerId: "rust-agent-rpc@other"}, {modelId: ""}, {jobId: undefined}, {label: " "},
    {base: 6}, {input: row(1).input}, {input: row(4).input}, {metrics: {max_stress: 1}},
    {readings: [[0]]}, {readings: [[0, 0, 0], [0, 0, 0], [0, null, 0]]},
    {selection: 1}, {usage: []}, {inspected: undefined}, {inspect: undefined},
    {inspected: ["view_iso", "select_loads", "focus"]}, {inspect: ["focus"], inspected: ["focus"]},
    {inspect: ["unknown"], inspected: ["unknown"]},
  ]) {
    const wrong = files.with(14, dataProgram(files[14].name, {...row(6), ...patch}));
    await assert.rejects(inspect(wrong, ref), invalid, Object.keys(patch).join(","));
  }
  const unsolicited = dataProgram(files[12].name, {...row(5), inspected: ["view_iso"]});
  await assert.rejects(inspect(files.with(12, unsolicited), ref), invalid);
});
