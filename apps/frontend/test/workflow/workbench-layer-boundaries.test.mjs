import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const frontend = fileURLToPath(new URL("../../", import.meta.url));
const src = path.join(frontend, "src");
const shared = path.resolve(frontend, "../desktop-shared/src");
const config = ts.readConfigFile(path.join(frontend, "tsconfig.json"), ts.sys.readFile);
assert.ok(!config.error);
const { options, errors } = ts.parseJsonConfigFileContent(config.config, ts.sys, frontend);
assert.deepEqual(errors, []);
const cache = ts.createModuleResolutionCache(frontend, file => file, options);

function relative(file) {
  return path.relative(src, file).split(path.sep).join("/");
}

// Include re-exports, type-only references, and literal dynamic imports. Resolve
// with the production path aliases; external packages and styles aren't layers.
const graph = new Map();
for (const root of [src, shared]) {
  for (const name of readdirSync(root, { recursive: true })) {
    if (!/\.tsx?$/.test(name)) continue;
    const file = path.join(root, name);
    const edges = new Set();
    const imports = ts.preProcessFile(readFileSync(file, "utf8"), true, true).importedFiles;
    for (const { fileName } of imports) {
      if (!fileName.startsWith(".") && !fileName.startsWith("@/")) continue;
      if (/\.(css|json)$/.test(fileName)) continue;
      const result = ts.resolveModuleName(fileName, file, options, ts.sys, cache).resolvedModule;
      assert.ok(result, "Unresolved module: " + relative(file) + " -> " + fileName);
      edges.add(relative(result.resolvedFileName));
    }
    graph.set(relative(file), edges);
  }
}

test("frontend library contracts and services never import the component or page layer", () => {
  const backwards = [];
  for (const [file, dependencies] of graph) {
    for (const target of dependencies) {
      if ((file.startsWith("lib/") && /^(app|components)\//.test(target)) ||
          (file.startsWith("../") && !target.startsWith("../"))) {
        backwards.push(file + " -> " + target);
      }
    }
  }
  assert.deepEqual(backwards.sort(), []);
});

test("API contracts do not depend on scripting or load an editor runtime to inspect a job", () => {
  const backwards = [];
  for (const [file, dependencies] of graph) {
    if (!file.startsWith("lib/api/")) continue;
    for (const target of dependencies) {
      if (target.startsWith("lib/scripting/") ||
          (file === "lib/api/fem-shared.ts" && target.endsWith("-client.ts"))) {
        backwards.push(file + " -> " + target);
      }
    }
  }
  assert.deepEqual(backwards.sort(), []);
});

test("Workbench and shared desktop modules have no import cycles, including type-only back edges", () => {
  const done = new Set(), visiting = new Set(), cycles = [];
  function visit(file) {
    if (done.has(file)) return;
    if (visiting.has(file)) {
      const stack = [...visiting];
      cycles.push([...stack.slice(stack.indexOf(file)), file].join(" -> "));
      return;
    }
    visiting.add(file);
    for (const target of graph.get(file) ?? []) visit(target);
    visiting.delete(file);
    done.add(file);
  }
  for (const file of graph.keys()) visit(file);
  assert.deepEqual(cycles, []);
});

function assertNoDependencyPath(start, forbidden) {
  const paths = new Map([[start, [start]]]);
  assert.ok(graph.has(start), "missing boundary module " + start);
  for (const [file, chain] of paths) {
    for (const target of graph.get(file) ?? []) {
      if (paths.has(target)) continue;
      const next = [...chain, target];
      assert.doesNotMatch(target, forbidden, next.join(" -> "));
      paths.set(target, next);
    }
  }
}

test("following the beam in Workbench does not depend on Lese scripts or their checkpoint codec", () => {
  assertNoDependencyPath("lib/scripting/guided-beam-port.ts", /\/leselang-/);
});

function assertHostFree(entries, allowSharedArchive = false) {
  const modules = new Set(entries);
  // Follow emitted imports only: sharing a wire/client type must not load its implementation.
  for (const file of modules) {
    const absolute = path.join(src, file);
    const { outputText } = ts.transpileModule(readFileSync(absolute, "utf8"), {
      fileName: absolute, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    });
    assert.doesNotMatch(outputText, /["']use client["']|\b(window|document|localStorage|sessionStorage|navigator)\s*\??\.|\bfetch\s*\(/,
      file + " acquired a host effect");
    for (const { fileName } of ts.preProcessFile(outputText, true, true).importedFiles) {
      assert.doesNotMatch(fileName, /^(?:react(?:-dom)?(?:\/|$)|@tauri-apps\/|node:|next\/)/, file + " -> " + fileName);
      if (!fileName.startsWith(".") && !fileName.startsWith("@/")) continue;
      const resolved = ts.resolveModuleName(fileName, absolute, options, ts.sys, cache).resolvedModule;
      assert.ok(resolved, file + " -> " + fileName);
      const target = relative(resolved.resolvedFileName);
      const sharedCodec = allowSharedArchive && /^\.\.\/\.\.\/desktop-shared\/src\/harness-[\w-]+\.ts$/.test(target);
      if (!sharedCodec) assert.doesNotMatch(target, /^(?:\.\.\/|components\/|app\/|lib\/(?:scripting|assistant)\/|lib\/api\/(?:core|backend-target|auth-context|.*-client)\.ts$)/,
        file + " -> " + target);
      modules.add(target);
    }
  }
}

test("study exchange and batch execution can run without a GUI, VM, storage or default backend", () => {
  assertHostFree([
    "lib/workbench/study-request.ts", "lib/workbench/study-exchange.ts",
    "lib/workbench/documents.ts",
    "lib/workbench/headless-workflow-backend-service-core.ts",
    "lib/workbench/study-transfer.ts", "lib/workbench/headless-execution-core.ts",
    "lib/workbench/study-session-receipt.ts", "lib/workbench/study-session.ts", "lib/workbench/study-session-desk.ts",
  ]);
});

test("session receipts are independent of polling, document ownership and the workspace", () => {
  const receipt = "lib/workbench/study-session-receipt.ts";
  const desk = "lib/workbench/study-session-desk.ts";
  assertNoDependencyPath(receipt, /\/(?:study-session(?:-desk)?|documents|project-context|study-control|.*-client)\.ts$/);
  assertNoDependencyPath("lib/workbench/study-session.ts", /\/(?:study-session-desk|documents|project-context)\.ts$/);
  for (const file of [receipt, desk, "components/workbench/workbench-study-session.tsx"]) {
    const code = readFileSync(path.join(src, file), "utf8");
    assert.doesNotMatch(code, /\b(?:setTimeout|setInterval|port\.request)\s*\(|\/api\/v1\//, file + " acquired transport logic");
  }
});

test("project state and study grants share no host or authority; archive reads have no editor effects", () => {
  for (const file of ["lib/workbench/project-binding.ts", "lib/workbench/study-control.ts"]) {
    assert.deepEqual([...directDependencies(file)], [], file);
  }
  assertHostFree(["lib/workbench/project-context.ts", "lib/workbench/study-control.ts"]);
  assertHostFree(["lib/workbench/study-archive.ts"], true);
  assertNoDependencyPath("lib/workbench/study-archive.ts",
    /(?:study-control|project-context|editor-study-host|assistant-session)\.ts$/);
  for (const file of ["harness-run.ts","harness-editor-session.ts","harness-project-checkpoint.ts"]) {
    const source = readFileSync(path.join(src, "lib/scripting", file), "utf8");
    assert.doesNotMatch(source, /\b(?:window|Window|document|localStorage|sessionStorage|__kyuubiki\w*)\b|\bfetch\s*\(|api\/(?:auth-context|authority-document-lifecycle|.*-client)/, file);
  }
});

test("headless panels use host document ports instead of browser files or direct API calls", () => {
  for (const name of ["study-transfer.tsx", "study-session.tsx", "headless-workflow-panel.tsx", "headless-workflow-panel-controls.tsx",
    "headless-handoff-history.tsx", "headless-handoff-controller.ts", "workflow-documents.ts"]) {
    const file = "components/workbench/workbench-" + name;
    for (const dep of directDependencies(file)) {
      assert.doesNotMatch(dep, /workbench-file-helpers|workbench-workflow-builder-utils|workbench-controller-services/,
        file + " -> " + dep);
    }
    const code = readFileSync(path.join(src, file), "utf8");
    assert.doesNotMatch(code, /\b(File|FileReader|Blob|localStorage|sessionStorage)\b|\bfetch\s*\(|type=["']file["']|URL\.createObjectURL/,
      file + " acquired a platform operation");
  }
});

test("state cannot reach controllers, views or the plan executor through a helper or type alias", () => {
  assertNoDependencyPath("components/workbench/workbench-root-state.ts",
    /\.tsx$|-(?:composition|controllers?|controller-services|automation-host|assistant-execution)\.ts$|\/(?:assistant-session|openai-compatible)\.ts$/);
});

function directDependencies(file) {
  assert.ok(graph.has(file), "missing boundary module " + file);
  return graph.get(file);
}

test("workspace state has no controller, panel, automation or provider dependency", () => {
  for (const name of ["root-state", "workspace-state", "study-inputs", "project-state", "result-state"]) {
    const file = "components/workbench/workbench-" + name + ".ts";
    for (const dep of directDependencies(file)) {
      assert.doesNotMatch(dep, /\.tsx$|-(?:composition|controllers?)\.ts$|^lib\/(?:scripting|assistant)\/|assistant-(?:session|execution)/,
        file + " -> " + dep);
    }
  }
});

test("layouts and approval UI cannot host automation, own the solver or select a provider", () => {
  for (const name of ["shell-frame", "main-shell-mount", "assistant-float", "assistant-panel"]) {
    const file = "components/workbench/workbench-" + name + ".tsx";
    for (const dep of directDependencies(file)) {
      assert.doesNotMatch(dep, /(?:automation-host|project-handoff|gui-host|script-browser-bridge|run-controller|study-actions|assistant-session|controller-services|openai-compatible)\.ts$|^lib\/api\//,
        file + " -> " + dep);
    }
  }
});

test("assistant ownership and observation do not depend on each other or a provider", () => {
  for (const file of ["lib/workbench/assistant-session.ts", "lib/workbench/study-observation.ts"]) {
    for (const dep of directDependencies(file)) {
      assert.doesNotMatch(dep, /(?:assistant-session|study-observation)\.ts$|^lib\/(?:api|assistant|scripting)\//, file + " -> " + dep);
    }
    const imports = ts.preProcessFile(readFileSync(path.join(src, file), "utf8")).importedFiles;
    assert.ok(imports.every(entry => !entry.fileName.startsWith("react")), file + " depends on React");
  }
  for (const dep of directDependencies("components/workbench/workbench-script-snapshot.ts")) {
    assert.doesNotMatch(dep, /editor-history|assistant-session|assistant-audit|script-invoker|script-orchestration|system-actions/);
  }
});
