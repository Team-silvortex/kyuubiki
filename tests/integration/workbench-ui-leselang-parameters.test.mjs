import assert from "node:assert/strict";
import test from "node:test";
import { begin, describe, parameterRunner } from "./workbench-leselang-parameter.shared.mjs";
import { launchIntegrationBrowser } from "./playwright-browser.shared.mjs";
import { exportWorkflowPackage, rampPackage } from "./workbench-subgraph-package.shared.mjs";
import { chromium, openQualificationBuilder, startIsolatedWorkbenchUiRuntime } from "./workbench-ui-isolated.shared.mjs";

const root = process.env.KYUUBIKI_LESELANG_ROOT;
const numeric = { unit: "×", min: 0.25, max: 0.85 };
const fields = [
  { name: "Area factor", node: "narrow", path: ["rules", "0", "scale"], numeric },
  { name: "Keep unmapped", node: "narrow", path: ["copy_unmapped"] },
  { name: "输入字段", node: "narrow", path: ["rules", "0", "source"] },
];

async function resumeOnAnotherHost(browser, runtime, file, old, original) {
  const page = await browser.newPage({ viewport: { width: 1360, height: 850 } });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  try {
    const builder = await openQualificationBuilder(page, runtime);
    page.setDefaultTimeout(8000);
    await builder.locator('[data-workflow-subgraphs="open"]').click();
    const dialog = page.locator("dialog.sg-editor[open]");
    // The package is a library. Importing an entry instantiates a new group,
    // not a restored editor session, even if its public interface is identical.
    const importInstance = async id => {
      await dialog.locator("header input[type=file]").setInputFiles(file);
      await dialog.locator('aside .sg-fields button[title="' + id + '"]').click();
      const selected = await dialog.locator('.sg-tile[data-active="true"]').getAttribute("data-id");
      const card = await describe(page);
      assert.equal(card.instance, selected);
      return card;
    };
    const fresh = await importInstance(old.instance);
    assert.deepEqual(fresh.fields, old.fields);
    assert.notEqual(fresh.binding, old.binding);
    await assert.rejects(begin(page, { binding: old.binding, name: fields[0].name, access: "propose" }), /stale/);
    const runner = await parameterRunner(page, root);
    for (const [index, value] of [0.75, false, "length"].entries()) {
      await runner.visit(fields[index].name, undefined, r => {
        assert.equal(r.phase, "observed");
        assert.equal(r.before, value);
      });
    }
    await runner.visit(fields[0].name, "0.85", async (r, confirm) => {
      assert.equal(r.phase, "prepared");
      assert.equal(r.before, 0.75);
      assert.equal((await confirm()).actual, 0.85);
    });
    await runner.visit(fields[0].name, undefined, r => assert.equal(r.before, 0.85));
    const sibling = await importInstance(original);
    assert.notEqual(sibling.instance, fresh.instance);
    await runner.visit(fields[0].name, undefined, r => assert.equal(r.before, 0.5));
    await dialog.locator('.sg-tile[data-id="' + fresh.instance + '"] .sg-node').click();
    await runner.visit(fields[0].name, undefined, r => assert.equal(r.before, 0.85));
    await page.setViewportSize({ width: 390, height: 710 });
    await page.evaluate(() => window.__kyuubikiPwdt.invoke("settings/patch", { language: "ar" }));
    await page.waitForSelector('dialog.sg-editor[dir="rtl"]');
    await runner.visit(fields[0].name, "0.25", async (r, confirm) => {
      assert.equal(r.before, 0.85);
      for (const phase of ["preview", "draft"]) {
        if (phase === "draft") assert.equal((await confirm()).actual, 0.25);
        const badge = dialog.locator('[data-sg-lese="' + phase + '"]');
        await badge.waitFor({ state: "visible" });
        assert.match(await badge.textContent(), /0\.85 → 0\.25 ×/);
        assert.ok(await badge.evaluate(el => {
          const value = el.querySelector('bdi[dir="ltr"]');
          const rect = value.getBoundingClientRect();
          const host = el.closest("aside");
          return host.scrollWidth <= host.clientWidth + 1 && getComputedStyle(value).direction === "ltr"
            && value.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
        }), "compact RTL must keep the change in view with the correct number order");
      }
    });
    assert.deepEqual(errors, []);
    return runner.completed;
  } finally { await page.close(); }
}

test("Lese visits one selected parameter, verifies a preview and changes only the approved draft",
  { skip: !root, timeout: 180_000 }, async t => {
    const runtime = await startIsolatedWorkbenchUiRuntime();
    t.after(() => runtime.stop());
    const browser = await launchIntegrationBrowser(chromium);
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1360, height: 850 } });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const builder = await openQualificationBuilder(page, runtime);
    page.setDefaultTimeout(8000);
    const dialog = page.locator("dialog.sg-editor[open]");
    const number = dialog.locator(".sg-param input[type=number]");
    const select = id => dialog.locator('.sg-tile[data-id="' + id + '"] .sg-node').click();
    const active = () => dialog.locator('.sg-tile[data-active="true"]').getAttribute("data-id");
    const undo = () => dialog.getByRole("button", { name: "Undo", exact: true }).click();
    const feedback = phase => dialog.locator('[data-sg-lese="' + phase + '"]');
    await page.waitForFunction(() => !!window.__kyuubikiWorkflowParameterLese);
    assert.equal(await describe(page), null);
    await builder.locator('[data-workflow-subgraphs="open"]').click();
    await dialog.locator("header input[type=file]").setInputFiles(await rampPackage(fields));
    await dialog.locator("aside .sg-fields button").filter({ hasText: "Thin bar" }).click();
    const original = await active();
    const originalCard = await describe(page);
    assert.equal(originalCard.instance, original);
    assert.deepEqual(originalCard.fields, [
      { name: fields[0].name, type: "number", numeric },
      { name: fields[1].name, type: "boolean" },
      { name: fields[2].name, type: "string" },
    ]);
    await dialog.locator('[data-group-action="reuse"]').click();
    const copy = await active();
    assert.notEqual(copy, original);
    assert.equal(await number.inputValue(), "0.5");
    await assert.rejects(begin(page, { binding: originalCard.binding, name: "Area factor", access: "propose" }), /stale/);
    const { binding } = await describe(page);
    await assert.rejects(begin(page, { binding, name: "rules.0.scale", access: "propose" }), /parameter:grant/);
    await assert.rejects(begin(page, { binding, name: "Area factor", access: "save" }), /parameter:grant/);

    const runner = await parameterRunner(page, root);
    const visit = (index, ...args) => runner.visit(fields[index].name, ...args);
    const observe = (index, expected) => visit(index, undefined, async (r, confirm) => {
      assert.equal(r.phase, "observed");
      assert.equal(r.before, expected);
      await assert.rejects(confirm(), /stale/);
    });
    const prepare = (index, candidate, expected) => visit(index, candidate, async (r, confirm) => {
      assert.equal(r.phase, "prepared");
      assert.equal(r.proposed, expected);
      const field = dialog.getByRole(["spinbutton", "checkbox", "textbox"][index], { name: fields[index].name, exact: true });
      await feedback("preview").waitFor({ state: "visible" });
      assert.equal(await field.count(), 1, "preview should not change the accessible name");
      if (index === 0) {
        assert.equal(await number.inputValue(), String(r.before), "approval pending");
        assert.match(await feedback("preview").textContent(), /0\.5 → 0\.75 ×/);
      }
      const saved = await confirm();
      assert.equal(saved.phase, "draft");
      assert.equal(saved.actual, expected);
      await feedback("draft").waitFor({ state: "visible" });
      assert.equal(await field.count(), 1, "draft should not change the accessible name");
      await assert.rejects(confirm(), /stale/);
    });

    await observe(0, 0.5);
    await visit(0, "0.5", async (r, confirm) => {
      assert.equal(r.phase, "unchanged");
      await assert.rejects(confirm(), /stale/);
    });
    await visit(0, "0.86", async (r, confirm) => {
      assert.equal(r.phase, "rejected");
      assert.equal(r.reason, "outside_range");
      assert.deepEqual(r.numeric, numeric);
      await assert.rejects(confirm(), /stale/);
    });
    for (const [index, text, reason] of [[0, "0.75 ×", "invalid_number"], [0, "1e-400", "invalid_number"],
      [1, "yes", "invalid_boolean"], [2, "梁".repeat(171), "invalid_string"]]) {
      await visit(index, text, async (r, confirm) => {
        assert.equal(r.phase, "rejected");
        assert.equal(r.reason, reason);
        await assert.rejects(confirm(), /stale/);
      });
    }
    assert.equal(await number.inputValue(), "0.5");
    await visit(0, "0.7", async (r, confirm) => {
      assert.equal(r.phase, "prepared");
      await assert.rejects(confirm(JSON.stringify({ ...r, proposed: 0.8 })), /parameter:receipt/);
      await assert.rejects(confirm(), /stale/);
    });
    assert.equal(await number.inputValue(), "0.5");
    await assert.rejects(visit(0, "0.75", () => assert.fail("interrupted visit returned a proposal"), {
      beforeClick: async () => {
        await number.fill("0.55");
        await number.press("Enter");
      },
    }), /parameter:stale/);
    assert.equal(await number.inputValue(), "0.55");
    await undo();
    assert.equal(await number.inputValue(), "0.5");
    await prepare(0, "7.5e-1", 0.75);
    assert.equal(await number.inputValue(), "0.75");
    await observe(0, 0.75);
    await undo();
    assert.equal(await number.inputValue(), "0.5");
    await visit(0, "0.6", async (_, confirm) => {
      await select(original);
      await select(copy);
      await assert.rejects(confirm(), /stale/);
    });
    await visit(0, "0.75", async (_, confirm) => {
      await number.fill("0.65");
      await number.press("Enter");
      await assert.rejects(confirm(), /stale/);
    });
    assert.equal(await number.inputValue(), "0.65");
    await undo();
    assert.equal(await number.inputValue(), "0.5");
    await prepare(1, "false", false);
    assert.equal(await dialog.locator(".sg-param input[type=checkbox]").isChecked(), false);
    await observe(1, false);
    await prepare(2, "length", "length");
    assert.equal(await dialog.locator(".sg-param input[type=text]").inputValue(), "length");
    await observe(2, "length");
    await prepare(0, "0.75", 0.75);
    await select(original);
    assert.equal(await feedback("draft").count(), 0, "the original must not inherit its copy's feedback");
    await observe(0, 0.5);
    await select(copy);
    assert.equal(await feedback("draft").count(), 0, "do not revive an old visit on reselect");
    await observe(0, 0.75);
    await dialog.locator("[data-subgraph-apply]").click();
    assert.equal(await describe(page), null);
    await builder.locator('[data-workflow-subgraphs="open"]').click();
    await select(copy);
    await observe(0, 0.75);
    const old = await describe(page);
    assert.equal(await dialog.locator("[data-subgraph-apply]").isDisabled(), true, "observing leaves the graph clean");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    const file = await exportWorkflowPackage(page, builder);
    assert.ok(!file.buffer.includes(old.binding), "a reusable workflow must not carry its editor grant");
    await page.close();
    const resumed = await resumeOnAnotherHost(browser, runtime, file, old, original);
    assert.equal(runtime.state.graphSubmissions, 0);
    assert.equal(runtime.state.catalogSubmissions, 0);
    assert.deepEqual(errors, []);
    t.diagnostic("Lese " + runner.version.bridgeVersion + ", " + runner.completed + " initial + " + resumed
      + " fresh-context receipts, 0 jobs");
  });
