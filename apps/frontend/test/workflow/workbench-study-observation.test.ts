import assert from "node:assert/strict";
import test from "node:test";
import { createWorkbenchStudyObserver } from "../../src/lib/workbench/study-observation.ts";

test("switching projects detaches a displayed study regardless of the receipt's arrival order", () => {
  for (const finished of [false, true]) {
    const observation = createWorkbenchStudyObserver();
    const first = observation.acquire(() => true, "display")!;
    assert.equal(first.isCurrent(), true);
    if (finished) first.release();
    assert.equal(observation.detachBinding(), true);
    assert.equal(first.isCurrent(), false);
    assert.equal(observation.detachBinding(), false);
    const replacement = observation.acquire(() => true, "display")!;
    first.release();
    assert.equal(replacement.isCurrent(), true);
    assert.equal(observation.acquire(() => true, "batch"), null);
  }
});

test("detaching a stale solve cannot clear a newly attached history entry or checkpoint", () => {
  const observation = createWorkbenchStudyObserver();
  const first = observation.acquire(() => true, "display")!;
  ++observation.current;
  const history = observation.current;
  assert.equal(observation.detachBinding(), false);
  assert.equal(first.isCurrent(), false);
  first.release();
  assert.equal(observation.current, history);
});

test("a batch borrows control but never acquires ownership of a history result", () => {
  const observation = createWorkbenchStudyObserver();
  const batch = observation.acquire(() => true, "batch")!;
  assert.equal(observation.detachBinding(), false);
  assert.equal(batch.isCurrent(), false);
  assert.ok(observation.acquire(() => true, "display"));
});
