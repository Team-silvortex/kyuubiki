import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchIntegrationBrowser } from "./playwright-browser.shared.mjs";

const frontend = new URL("../../apps/frontend/", import.meta.url);
const requireFrontend = createRequire(new URL("package.json", frontend));
export const { chromium } = requireFrontend("playwright");
const ts = requireFrontend("typescript");

// Keep the test editor small. No Next server, other workspace tabs, or runtime services.
export async function documentPanelAssets({ library = false, panel = "recovery" } = {}) {
  const code = [];
  for (const pkg of ["react", "react-dom"]) {
    const dir = path.dirname(requireFrontend.resolve(pkg));
    code.push(await readFile(path.join(dir, "umd", pkg + ".production.min.js"), "utf8"));
  }
  code.push("window.parts = { react: window.React };");
  const files = [];
  if (["draft", "session", "handoff", "transfer"].includes(panel)) files.push("src/components/workbench/workbench-document-save-copy.ts");
  if (panel === "editor") {
    files.push("src/components/workbench/workbench-script-workspace-copy.ts",
      "src/components/workbench/workbench-code-edit.ts", "src/components/workbench/workbench-code-editor.tsx");
  } else if (panel === "session") {
    // The host and artifact renderer are outside this document round trip.
    code.push(`parts["workbench-study-host"] = { WorkbenchHeadlessHost: React.createContext(null) };
      parts.model = { summarizeFields() { throw Error("unexpected result view"); } };`);
    files.push("src/lib/api/job-status.ts", "src/lib/workbench/same-records.ts", "src/lib/workbench/documents.ts",
      "src/lib/workbench/workflow-executable.ts", "src/lib/workbench/study-session-receipt.ts",
      "src/lib/workbench/study-session.ts",
      "src/lib/workbench/study-session-desk.ts", "src/components/workbench/workbench-file-helpers.ts",
      "src/components/workbench/workbench-workflow-documents.ts",
      "src/components/workbench/workbench-study-session-copy.ts", "src/components/workbench/workbench-study-session.tsx");
  } else if (panel === "transfer") {
    code.push('parts["workbench-study-host"] = { useWorkbenchHeadlessHost: () => window.fileHost };');
    files.push("src/lib/workbench/documents.ts", "src/lib/workbench/study-transfer.ts",
      "src/components/workbench/workbench-workflow-documents.ts",
      "src/components/workbench/workbench-study-transfer-copy.ts", "src/components/workbench/workbench-study-transfer.tsx");
  } else if (panel === "project-files") {
    code.push('parts["project-scripts"] = { __esModule: true, default: {} };');
    files.push("src/components/workbench/workbench-code-edit.ts");
    files.push("src/lib/projects/project-lese.ts", "src/lib/workbench/project-script-service.ts",
      "src/components/workbench/library/project-script-entry-copy.ts", "src/components/workbench/library/project-script-copy.ts",
      "src/components/workbench/library/use-project-scripts.ts", "src/components/workbench/library/project-script-editor.tsx");
  } else if (panel === "groups") {
    code.push("Object.assign(parts, window.groupFixtures);");
    for (const name of ["library/workbench-library-samples-panel", "study/workbench-study-sidebar",
      "workbench-model-content", "workflow/workbench-workflow-control-flow-plane-card"]) {
      files.push("src/components/workbench/" + name + ".tsx");
    }
  } else if (panel === "handoff") {
    code.push('parts["workbench-study-host"] = { useWorkbenchHeadlessHost: () => window.fileHost };');
    files.push("src/lib/workbench/documents.ts", "src/lib/workbench/governance.ts",
      "src/lib/scripting/workbench-headless-agent-dispatch.ts", "src/lib/scripting/workbench-headless-dispatch-override.ts",
      "src/lib/scripting/workbench-headless-orchestra-handoff.ts", "src/components/workbench/workbench-workflow-documents.ts",
      "src/components/workbench/workbench-headless-workflow-panel-helpers.ts", "src/components/workbench/workbench-headless-handoff-history.tsx");
  } else if (panel === "draft") {
    code.push("Object.assign(parts, window.draftFixtures);");
    files.push("src/lib/workbench/documents.ts", "src/components/workbench/workbench-file-helpers.ts",
      "src/lib/scripting/workbench-headless-workflow-contract.ts",
      "src/lib/scripting/workbench-headless-workflow-export.ts", "src/components/workbench/workbench-headless-workflow-registry.ts");
    for (const name of [
      "workflow-documents.ts", "headless-workflow-panel-helpers.ts", "headless-workflow-panel-controls.tsx",
      "headless-workflow-panel-state.ts", "headless-reference-mapper.tsx", "headless-workflow-step-editor.tsx",
      "headless-workflow-step-list.tsx", "headless-workflow-panel.tsx",
    ]) files.push("src/components/workbench/workbench-" + name);
  } else {
    files.push(
      "../desktop-shared/src/journal-session-client.ts", "../desktop-shared/src/checkpoint-recovery-bridge.ts",
      "src/lib/workbench/checkpoint-authority.ts", "src/lib/workbench/checkpoint-journal.ts", "src/lib/workbench/checkpoint-recovery.ts",
      "src/components/workbench/library/checkpoint-recovery-copy.ts", "src/components/workbench/library/checkpoint-recovery-panel.tsx",
    );
  }
  if (library) {
    for (const name of [
      "api/authority-revisions", "api/authority-document-lifecycle", "api/backend-target", "api/authority-storage-events",
      "api/agent-api-access", "workbench/governance", "workbench/workbench-secrets", "api/auth-context",
      "api/request-errors", "api/core", "api/project-client", "projects/project-lese", "workbench/project-script-service",
      "workbench/checkpoint-retry", "workbench/project-library-backend-service-core", "workbench/project-library-backend-service",
    ]) files.push("src/lib/" + name + ".ts");
  }
  for (const name of files) {
    const fileName = fileURLToPath(new URL(name, frontend));
    const { outputText } = ts.transpileModule(await readFile(fileName, "utf8"), {
      fileName, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
    });
    code.push(`(function(exports, require, process) { ${outputText}\n})(parts["${path.parse(name).name}"] = {}, key => {
      const value = parts[key.split("/").pop().split(".")[0]];
      if (!value) throw new Error("Missing panel module: " + key);
      return value;
    }, { env: {} });`);
  }
  const styles = [];
  for (const name of ["foundation", "shell-layout", "data-panels", ...(panel === "groups" ? ["workflow-builder"] : [])]) {
    styles.push(await readFile(new URL(`src/app/styles/globals-${name}.css`, frontend), "utf8"));
  }
  return { js: code.join("\n;\n"), css: styles.join("\n") };
}

export async function offlineDocumentPage(t) {
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true, serviceWorkers: "block" });
  page.setDefaultTimeout(5000);
  const unexpected = [];
  page.on("request", req => unexpected.push(req.resourceType()));
  page.on("pageerror", error => unexpected.push(error.message));
  await page.setContent("<main></main>");
  return { page, unexpected };
}

export async function plainTextEditor(t, initial = "first second") {
  const { page, unexpected } = await offlineDocumentPage(t);
  await loadPanel(page, { panel: "editor" });
  await page.evaluate(text => {
    window.changes = [];
    function Note() {
      const [value, set] = React.useState(text);
      window.replaceNote = set;
      return React.createElement(parts["workbench-code-editor"].WorkbenchCodeEditor, {
        value, language: "en", syntax: "json", label: "Note",
        onChange(next) { changes.push(next); set(next); },
        onRun() { throw new Error("unexpected run"); },
      });
    }
    const main = document.querySelector("main");
    for (const side of ["before", "after"]) {
      const button = document.createElement("button");
      button.textContent = side;
      main[side](button);
    }
    ReactDOM.createRoot(main).render(React.createElement(Note));
  }, initial);
  const note = page.getByRole("textbox", { name: "Note" });
  return { page, note, unexpected };
}

export async function draftEditor(t, language = "en", { browserFiles = false } = {}) {
  const { page, unexpected } = await offlineDocumentPage(t);
  await page.evaluate(() => {
    // No execution service. A synthetic document host controls the timing of replies.
    window.draftSaves = [];
    window.restored = [];
    const host = { backendService: {}, documents: {
      save: (name, contents, signal) => new Promise((resolve, reject) => {
        window.pendingSave = { name, contents, resolve, reject, signal };
        window.draftSaves.push(window.pendingSave);
      }),
      choose: async signal => ({ size: 100, text: () => new Promise((resolve, reject) => {
        window.pendingRead = { resolve, reject, signal };
      }) }),
    } };
    const hidden = () => null;
    window.draftFixtures = {
      "workbench-study-host": { useWorkbenchHeadlessHost: () => host },
      "headless-service-action-contracts": { __esModule: true, default: [] },
      "workbench-headless-workflow-panel-library": {
        WorkbenchHeadlessFrontendAssetCatalog: hidden, WorkbenchHeadlessTemplateCatalog: hidden, WorkbenchHeadlessActionButtons: hidden,
      },
      "workbench-headless-handoff-history": { WorkbenchHeadlessHandoffHistory: hidden },
      "workbench-headless-handoff-controller": { useHeadlessHandoffs: () => ({ history: [] }) },
      "workbench-headless-workflow-panel-actions": {},
    };
  });
  await loadPanel(page, { panel: "draft" });
  if (unexpected.length) throw new Error(unexpected.join("; "));
  await page.evaluate(({ language, browserFiles }) => {
    if (browserFiles) {
      parts["workbench-study-host"].useWorkbenchHeadlessHost().documents = parts["workbench-file-helpers"].browserWorkbenchDocuments;
    }
    parts["workbench-headless-workflow-registry"].HEADLESS_WORKFLOW_TEMPLATES = [{ steps: [{ action: "note", payload: {} }] }];
    const Panel = parts["workbench-headless-workflow-panel"].WorkbenchHeadlessWorkflowPanel;
    const root = ReactDOM.createRoot(document.querySelector("main"));
    window.renderDraft = language => root.render(React.createElement(Panel, {
      language, frontendMacroAssets: [], onRestoreFrontendMacro: draft => window.restored.push(draft),
    }));
    window.renderDraft(language);
  }, { language, browserFiles });
  const name = page.getByLabel(/^(Draft ID|草稿 ID|ドラフト ID)$/);
  const editor = page.locator("textarea.script-panel__editor");
  async function choose() {
    await page.evaluate(() => { window.pendingRead = null; });
    await page.locator("[data-headless-import]").click();
    await page.waitForFunction(() => !!window.pendingRead);
  }
  return { page, name, editor, choose, unexpected };
}

export async function loadPanel(page, options) {
  const { js, css } = await documentPanelAssets(options);
  await page.addScriptTag({ content: js });
  await page.addStyleTag({ content: css });
}

export async function sessionPage(t, receipt, holdWrites = false) {
  const { page, unexpected } = await offlineDocumentPage(t);
  await loadPanel(page, { panel: "session" });
  await page.evaluate(({ receipt, holdWrites }) => {
    const Host = parts["workbench-study-host"].WorkbenchHeadlessHost;
    const Panel = parts["workbench-study-session"].default;
    window.reads = [];
    window.servedReceipt = receipt;
    const port = {
      lastId: () => null,
      request: async (path, signal, body) => {
        window.reads.push({ path, write: body !== undefined });
        if (body || signal.aborted || path !== "/api/v1/study-sessions/" + receipt.session_id) throw Error("unexpected request");
        return structuredClone(window.servedReceipt);
      },
    };
    const documents = { ...parts["workbench-file-helpers"].browserWorkbenchDocuments };
    window.sessionWrites = [];
    if (holdWrites) documents.save = (name, data, signal) => new Promise(resolve => {
      window.sessionWrites.push({ name, data, signal, resolve });
    });
    const host = {
      documents,
      backendService: { studySessions: port, readControl: () => ({ frontendRuntimeMode: "orchestrated_gui" }) },
      session: {
        capture: () => () => true,
        context: { current: () => ({ projectId: receipt.project_id }), selection: {
          subscribe: reset => { window.resetDesk = reset; return () => { window.resetDesk = null; }; },
        } },
      },
    };
    ReactDOM.createRoot(document.querySelector("main")).render(React.createElement(Host.Provider, { value: host },
      React.createElement(Panel, { language: "zh" })));
  }, { receipt, holdWrites });
  const panel = page.locator("[data-study-session]");
  await panel.locator("summary").first().click();
  const stop = panel.locator("[data-session-stop]");
  const idle = () => panel.locator('[data-session-phase][aria-busy="false"]').waitFor();
  async function open(files) {
    const event = page.waitForEvent("filechooser");
    await panel.locator("[data-session-import]").click();
    await (await event).setFiles(files);
    await idle();
    assert.equal(await page.locator('input[type="file"]').count(), 0);
  }
  async function verifyReads(count) {
    assert.deepEqual(await page.evaluate(() => window.reads), Array.from({ length: count },
      () => ({ path: "/api/v1/study-sessions/" + receipt.session_id, write: false })));
    assert.deepEqual(unexpected, []);
  }
  return { page, panel, open, stop, idle, verifyReads };
}
