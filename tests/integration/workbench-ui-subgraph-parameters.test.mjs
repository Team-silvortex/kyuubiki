import assert from "node:assert/strict";
import test from "node:test";
import { launchIntegrationBrowser } from "./playwright-browser.shared.mjs";
import { chromium, openQualificationBuilder, startIsolatedWorkbenchUiRuntime } from "./workbench-ui-isolated.shared.mjs";
import { exportWorkflowPackage, rampPackage } from "./workbench-subgraph-package.shared.mjs";

async function importCopyInFreshWorkspace(browser, runtime, file, copy) {
  // A new context can't recover the declaration from the original editor cache.
  const page = await browser.newPage({ viewport: { width: 1360, height: 850 } });
  try {
    const builder = await openQualificationBuilder(page, runtime);
    page.setDefaultTimeout(7500);
    await builder.locator('[data-workflow-subgraphs="open"]').click();
    const dialog = page.locator("dialog.sg-editor[open]");
    await dialog.locator("header input[type=file]").setInputFiles(file);
    await dialog.locator(`aside .sg-fields button[title="${copy}"]`).click();
    const field = dialog.locator(".sg-param");
    const input = field.locator("input[type=number]");
    assert.match(await field.textContent(), /Area factor.*×/);
    assert.equal(await input.inputValue(), "0.75");
    assert.equal(await input.getAttribute("min"), "0.25");
    assert.equal(await input.getAttribute("max"), "0.85");
    await input.fill("0.24");
    await input.press("Enter");
    assert.equal(await input.inputValue(), "0.75");
    assert.ok(await field.getByRole("alert").isVisible());
  } finally {
    await page.close();
  }
}

test("Workbench: edit, reuse and reopen bounded parameter controls from a workflow package",
  { timeout: 160_000 }, async t => {
    const payload = await rampPackage();
    const runtime = await startIsolatedWorkbenchUiRuntime();
    t.after(() => runtime.stop());
    const browser = await launchIntegrationBrowser(chromium);
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1360, height: 850 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const builder = await openQualificationBuilder(page, runtime);
    page.setDefaultTimeout(7500);
    const open = () => builder.locator('[data-workflow-subgraphs="open"]').click();
    const dialog = page.locator("dialog.sg-editor[open]");
    const shot = async name => {
      if (process.env.KYUUBIKI_PANEL_SHOTS) await dialog.screenshot({path: process.env.KYUUBIKI_PANEL_SHOTS + "/" + name + ".png"});
    };
    await open();
    try {
      await dialog.locator("header input[type=file]").setInputFiles(payload);
      await dialog.locator("aside .sg-fields button").filter({hasText:"Thin bar"}).click();
      const active = dialog.locator('.sg-tile[data-active="true"]');
      const original = await active.getAttribute("data-id");
      const control = dialog.locator(".sg-param input[type=number]");
      // Browsers accept this literal as a valid zero when no minimum is set.
      await control.fill("1e-999");
      await control.press("Enter");
      assert.equal(await control.inputValue(), "0.5", "underflow must not silently change the model");
      assert.equal(await control.getAttribute("aria-invalid"), "true");
      await control.fill("0e-1");
      await control.press("Enter");
      assert.equal(await control.inputValue(), "0", "an explicit zero is still valid");
      await control.fill("5e-1");
      await control.press("Enter");
      assert.equal(await control.inputValue(), "0.5");
      await dialog.locator('[data-group-action="edit"]').click();
      const range = dialog.locator(".sg-range");
      await range.locator("summary").click();
      const lower = range.locator('[data-range="min"]'), upper = range.locator('[data-range="max"]');
      const save = dialog.locator("aside .sg-primary");
      await range.locator('[data-range="unit"]').fill("×");
      await lower.fill("0.6");
      assert.ok(await save.isDisabled(), "must include the current 0.5 value");
      assert.equal(await lower.getAttribute("aria-invalid"), "true");
      await lower.fill("0.25");
      await upper.fill("1e-");
      assert.ok(await save.isDisabled());
      await upper.fill("0.85");
      const filter = dialog.locator("aside input[type=search]");
      await filter.fill("not a match");
      await filter.fill("");
      await range.locator("summary").click();
      assert.equal(await lower.inputValue(),"0.25");
      assert.equal(await upper.inputValue(),"0.85");
      await shot("numeric-edit");
      await save.click();
      const checkRange = async value => {
        assert.equal(await control.inputValue(), value);
        assert.equal(await control.getAttribute("min"), "0.25");
        assert.equal(await control.getAttribute("max"), "0.85");
        assert.match(await dialog.locator(".sg-param").textContent(), /Area factor.*×/);
      };
      await checkRange("0.5");
      await dialog.locator('[data-group-action="reuse"]').click();
      const copy = await active.getAttribute("data-id");
      assert.notEqual(copy, original);
      await checkRange("0.5");
      await control.fill("0.86");
      await control.press("Enter");
      await checkRange("0.5");
      assert.ok(await dialog.locator(".sg-param [role=alert]").isVisible());
      await control.fill("0.75");
      await control.press("Enter");
      await checkRange("0.75");
      if (process.env.KYUUBIKI_UPDATE_DOC_SCREENSHOTS === "1") {
        const aside = await dialog.locator("aside").boundingBox();
        const commands = await dialog.locator("aside .sg-commands").boundingBox();
        await page.screenshot({ path: "docs/assets/screenshots/workbench-subgraph-parameters.png",
          clip: { ...aside, height: Math.min(aside.height, commands.y + commands.height - aside.y + 14) } });
      }
      await shot("numeric-control");
      await dialog.locator("[data-subgraph-apply]").click();
      await dialog.waitFor({ state: "hidden" });
      const file = await exportWorkflowPackage(page, builder);
      const { workflow } = JSON.parse(file.buffer.toString("utf8"));
      assert.equal(Object.hasOwn(workflow.graph, "editor_subgraphs"), false);
      assert.deepEqual(workflow.editor_subgraphs.find(g => g.id === copy).parameters[0].numeric,
        { unit: "×", min: 0.25, max: 0.85 });
      await importCopyInFreshWorkspace(browser, runtime, file, copy);
      await open();
      for (const [id, value] of [[original, "0.5"], [copy, "0.75"]]) {
        await dialog.locator('.sg-tile[data-id="' + id + '"] .sg-node').click();
        await checkRange(value);
      }
      await page.setViewportSize({width:390, height:710});
      await page.evaluate(() => window.__kyuubikiPwdt.invoke("settings/patch", {language:"ar"}));
      await page.waitForSelector('dialog.sg-editor[dir="rtl"]');
      await checkRange("0.75");
      assert.equal(await control.evaluate(el => getComputedStyle(el).direction), "ltr");
      assert.ok(await dialog.locator("aside").evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      assert.ok(await control.evaluate(el => {
        const rect=el.getBoundingClientRect();
        return document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)===el;
      }),"the active parameter must be visible without a scroll, even in compact RTL");
      await shot("numeric-mobile");
      assert.equal(runtime.state.graphSubmissions, 0);
      assert.equal(runtime.state.catalogSubmissions, 0);
      assert.deepEqual(errors, []);
    } catch (error) {
      if (await dialog.isVisible()) await shot("numeric-failure");
      else if (process.env.KYUUBIKI_PANEL_SHOTS)
        await page.screenshot({ path: process.env.KYUUBIKI_PANEL_SHOTS + "/export-failure.png" });
      if (errors.length) t.diagnostic(errors.join("\n"));
      throw error;
    }
  });
