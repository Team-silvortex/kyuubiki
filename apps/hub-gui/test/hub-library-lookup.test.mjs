import assert from "node:assert/strict";
import test from "node:test";
import { loadHubWorkloadLibrary } from "../ui/hub-workload-library.js";
import { createHubWorkloadPanel } from "../ui/hub-workload-panel.js";

test("a missing saved index is empty; unreadable or malformed storage is not", t => {
  let raw = null;
  const previous = globalThis.window;
  globalThis.window = { localStorage: { getItem() { if (raw instanceof Error) throw raw; return raw; } } };
  t.after(() => {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  const panel = createHubWorkloadPanel({ loadHubWorkloadLibrary: () => loadHubWorkloadLibrary("fixture") });
  assert.equal(panel.lookupLibraryProject("pilot"), "not_found");
  for (raw of ["", "{", "{}", "[null]", "[{}]", '[{"projectId":[]}]', new Error("storage unavailable")]) {
    assert.equal(panel.lookupLibraryProject("pilot"), "load_failed");
  }
  raw = JSON.stringify([{ label: "pilot", projectId: "other" }]);
  assert.equal(panel.lookupLibraryProject("pilot"), "not_found");
  raw = JSON.stringify([{ label: "renamed", projectId: "pilot" }]);
  assert.equal(panel.lookupLibraryProject("pilot"), "found");
});
