import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

async function readPack(path) {
  return JSON.parse(await readFile(new URL("../../language-packs/" + path, import.meta.url), "utf8"));
}

async function languageCases() {
  const catalog = await readPack("catalog.json");
  const cases = [];
  for (const { surface, path, language } of catalog.packs) {
    if (surface !== "workbench") continue;
    const pack = await readPack(path);
    const fragment = pack.fragments.find(entry => entry.batch === "workflow-subgraph");
    assert.ok(fragment, language + " has no subgraph pack");
    const { open, assets, apply } = pack.overrides.workflowSubgraph;
    const { gateInvalid } = (await readPack("workbench/" + fragment.path)).overrides.workflowSubgraph;
    cases.push([language, open, assets, apply, gateInvalid]);
  }
  assert.equal(cases.length, 30);
  return [
    ...cases,
    ["es", "Lienzo de subgrafos", "Biblioteca de subgrafos", "Aplicar al borrador", "Control no válido"],
    ["ja", "サブグラフキャンバス", "サブグラフライブラリ", "下書きに適用", "判定ルールが無効です"],
    ["zh", "子图画布", "子图资产库", "应用到草稿", "规则无效"],
    ["en", "Subgraph canvas", "Subgraph library", "Apply to draft", "Invalid gate"],
  ];
}

export async function checkSubgraphLanguages(browser, runtime, openQualificationBuilder) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  try {
    const builder = await openQualificationBuilder(page);
    const opener = builder.locator('[data-workflow-subgraphs="open"]');
    await opener.click();
    const dialog = page.locator("dialog.sg-editor[open]:not(.sg-gate-editor)");
    const library = dialog.locator("[data-subgraph-assets]");
    await dialog.locator("header input[type=file]").dispatchEvent("cancel", { bubbles: true, cancelable: false });
    assert.ok(await dialog.isVisible(), "cancelling a package choice must not close the canvas");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await opener.click();
    await dialog.waitFor();
    async function switchLanguage(language, title) {
      await page.evaluate(language => window.__kyuubikiPwdt.invoke("settings/patch", { language }), language);
      await page.waitForFunction(([language, title]) => {
        const editor = document.querySelector("dialog.sg-editor[open]");
        return editor?.lang === language && editor.getAttribute("aria-label") === title;
      }, [language, title]);
      assert.ok((await opener.textContent()).includes(title), language);
    }
    await dialog.locator('.sg-tile[data-kind="solve"] .sg-node').first().click();
    await dialog.locator("[data-subgraph-create]").click();
    await dialog.getByRole("button", { name: "Save interface", exact: true }).click();
    await library.click();
    const name = "Beam · 梁 B";
    await dialog.locator('.sg-assets input[type="text"]').fill(name);
    await dialog.locator('[data-asset-action="create"]').click();
    const notice = dialog.locator('aside > [role="status"]');
    assert.equal(await notice.textContent(), "Updated: " + name + " v1");
    await switchLanguage("es", "Lienzo de subgrafos");
    assert.equal(await notice.textContent(), "Actualizado: " + name + " v1");
    await dialog.locator('[data-asset-action="gate"]').click();
    const gate = dialog.locator("dialog.sg-gate-editor[open]");
    await switchLanguage("ar", (await readPack("workbench/ar.json")).overrides.workflowSubgraph.open);
    const example = gate.locator(".sg-gate-settings bdi").filter({ hasText: "/nodes/*/displacement" });
    assert.equal(await example.evaluate(node => getComputedStyle(node).direction), "ltr");
    assert.equal(await gate.locator('[data-gate-field="path"]').evaluate(node => getComputedStyle(node).direction), "ltr");
    await switchLanguage("es", "Lienzo de subgrafos");
    await gate.locator("[data-gate-toggle]").click();
    const draft = '{"version": 1,';
    await gate.locator("[data-gate-json]").fill(draft);
    await gate.locator("[data-gate-import]").dispatchEvent("cancel", { bubbles: true, cancelable: false });
    assert.ok(await gate.isVisible(), "file cancellation must not discard an in-progress rule");
    assert.equal(await gate.locator("[data-gate-json]").inputValue(), draft);
    await gate.locator("[data-gate-save]").click();
    await gate.locator('[role="alert"]').waitFor({ state: "visible" });
    assert.equal(await gate.locator('[role="alert"]').textContent(), "Control no válido · JSON");
    await page.setViewportSize({ width: 720, height: 720 });
    for (const [language, title, assets, apply, invalid] of await languageCases()) {
      await switchLanguage(language, title);
      assert.equal(await library.innerText(), assets, language);
      assert.equal(await library.getAttribute("aria-pressed"), "true", language);
      assert.equal(await dialog.locator("[data-subgraph-apply]").innerText(), apply, language);
      assert.equal(await dialog.locator(".sg-assets > strong").textContent(), name + " · v1", language);
      assert.equal(await gate.locator('[role="alert"]').textContent(), invalid + " · JSON", language);
      assert.equal(await gate.locator("[data-gate-json]").inputValue(), draft, language);
      const layout = await dialog.evaluate(editor => {
        const gate = editor.querySelector(".sg-gate-editor");
        const rect = gate.getBoundingClientRect();
        const controls = [...gate.querySelectorAll("header button")];
        return {
          language: editor.lang,
          direction: getComputedStyle(gate).direction,
          canvas: getComputedStyle(editor.querySelector(".sg-viewport")).direction,
          json: getComputedStyle(gate.querySelector("[data-gate-json]")).direction,
          clipped: controls.filter(button => {
            const b = button.getBoundingClientRect();
            return b.left < rect.left || b.right > rect.right || b.top < rect.top || b.bottom > rect.bottom
              || button.scrollWidth > button.clientWidth + 1 || button.scrollHeight > button.clientHeight + 1;
          }).map(button => button.textContent),
        };
      });
      const direction = ["ar", "fa", "he", "ur"].includes(language) ? "rtl" : "ltr";
      assert.deepEqual(layout, { language, direction, canvas: "ltr", json: "ltr", clipped: [] });
    }
    await gate.getByRole("button", { name: "Cancel", exact: true }).click();
    await gate.waitFor({ state: "hidden" });
    assert.ok(await dialog.isVisible());
    page.once("dialog", prompt => void prompt.accept());
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(runtime.state.graphSubmissions, 0);
    assert.equal(runtime.state.catalogSubmissions, 0);
  } finally {
    await context.close();
  }
}
