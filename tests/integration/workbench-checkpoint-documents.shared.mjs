import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const frontend = new URL("../../apps/frontend/", import.meta.url);
const requireFrontend = createRequire(new URL("package.json", frontend));
export const { chromium } = requireFrontend("playwright");
const ts = requireFrontend("typescript");

// Keep the test editor small. No Next server, other workspace tabs, or runtime services.
export async function documentPanelAssets({ library = false } = {}) {
  const code = [];
  for (const pkg of ["react", "react-dom"]) {
    const dir = path.dirname(requireFrontend.resolve(pkg));
    code.push(await readFile(path.join(dir, "umd", pkg + ".production.min.js"), "utf8"));
  }
  code.push("window.parts = { react: window.React };");
  const files = [
    "../desktop-shared/src/journal-session-client.ts", "../desktop-shared/src/checkpoint-recovery-bridge.ts",
    "src/lib/workbench/checkpoint-authority.ts", "src/lib/workbench/checkpoint-journal.ts", "src/lib/workbench/checkpoint-recovery.ts",
    "src/components/workbench/library/checkpoint-recovery-copy.ts", "src/components/workbench/library/checkpoint-recovery-panel.tsx",
  ];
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
  for (const name of ["foundation", "shell-layout", "data-panels"]) {
    styles.push(await readFile(new URL(`src/app/styles/globals-${name}.css`, frontend), "utf8"));
  }
  return { js: code.join("\n;\n"), css: styles.join("\n") };
}

export async function loadPanel(page) {
  const { js, css } = await documentPanelAssets();
  await page.addScriptTag({ content: js });
  await page.addStyleTag({ content: css });
}
