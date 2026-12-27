// Local feedback only: share a freshly compiled UI, never test state or a running service.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { startIsolatedWorkbenchUiRuntime } from "./workbench-ui-isolated.shared.mjs";

const names = process.argv.slice(2);
assert.ok(names.length && names.length === new Set(names).size, "Specify unique Workbench project suite names");
const suites = [];
for (const name of names) {
  assert.match(name, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  const file = new URL("./workbench-ui-" + name + ".test.mjs", import.meta.url);
  const source = await readFile(file, "utf8");
  assert.match(source, /^installProjectWorkbenchTestHooks\(\);/m, "Not a project fixture: " + name);
  suites.push({ name, file });
}

const started = performance.now();
let editor;
let current;
let interrupted = false;
function interrupt() {
  interrupted = true;
  current?.kill("SIGTERM");
}
process.on("SIGINT", interrupt);
process.on("SIGTERM", interrupt);
try {
  editor = await startIsolatedWorkbenchUiRuntime({ frontendOnly: true });
  console.log("Fresh editor started in %d ms", Math.round(performance.now() - started));
  for (const { name, file } of suites) {
    assert.ok(!interrupted, "Workbench quick run interrupted");
    let registered = false;
    const test = fork(file, ["--workbench-quick"]);
    current = test;
    test.once("message", request => {
      if (request !== "project-editor") return;
      registered = true;
      test.send(editor.frontendUrl);
    });
    const [code, signal] = await once(test, "exit");
    current = undefined;
    assert.equal(signal, null, name + " terminated by " + signal);
    assert.equal(code, 0, "Suite failed: " + name);
    assert.ok(registered, "Suite did not request the shared editor: " + name);
  }
} finally {
  process.off("SIGINT", interrupt);
  process.off("SIGTERM", interrupt);
  await editor?.stop();
  console.log("Finished in %d ms", Math.round(performance.now() - started));
}
