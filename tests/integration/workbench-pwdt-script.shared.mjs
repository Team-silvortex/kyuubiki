import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";

export async function startPython(page, program) {
  // Optional offline copy of the actual pinned distribution; do not stub the interpreter.
  const dist = process.env.KYUUBIKI_PANEL_PYODIDE_DIST;
  if (dist) {
    const { name, version } = JSON.parse(await readFile(path.join(dist, "package.json"), "utf8"));
    assert.equal(name, "pyodide");
    const types = { "pyodide.js": "application/javascript", "pyodide.asm.js": "application/javascript",
      "pyodide.asm.wasm": "application/wasm", "python_stdlib.zip": "application/zip", "pyodide-lock.json": "application/json" };
    for (const [file, contentType] of Object.entries(types)) {
      await page.route("https://cdn.jsdelivr.net/pyodide/v" + version + "/full/" + file, route =>
        route.fulfill({ path: path.join(dist, file), contentType, headers: { "access-control-allow-origin": "*" } }));
    }
  }
  await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("system"));
  await page.locator('[data-workbench-system-surface-tab="settings"]').click();
  await page.locator('[data-workbench-system-settings-page="scripts"]').click();
  const loader = page.getByRole("button", { name: "Load runtime", exact: true });
  const section = loader.locator("xpath=ancestor::section[1]");
  await loader.click();
  await section.locator(".status-chip--good, .status-chip--risk").first().waitFor({ timeout: 65_000 });
  assert.equal(await section.locator(".status-chip--risk").count(), 0,
    "WASM initialization: " + (await page.locator("pre.script-panel__output").allTextContents()).join("\n"));
  await page.locator("textarea.script-panel__editor").first().fill(await readFile(
    new URL("../../apps/frontend/examples/pwdt/" + program, import.meta.url), "utf8"));
  await section.getByRole("button", { name: "Run script", exact: true }).click();
  return section;
}

export async function runPython(page, program, marker) {
  const section=await startPython(page,program);
  await section.locator(".status-chip--risk").or(page.locator("pre.script-panel__output").filter({ hasText: marker }))
    .first().waitFor({ timeout: 65_000 });
  assert.equal(await section.locator(".status-chip--risk").count(), 0, (await page.locator("pre.script-panel__output").allTextContents()).join("\n"));
}
