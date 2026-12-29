import assert from "node:assert/strict";
import { assertNoPageErrors } from "./desktop-shell-regression.shared.mjs";

async function setup(page) {
  await page.waitForSelector('html[data-hub-ready="true"]');
  await page.evaluate(() => {
    const invoke = window.__TAURI__.core.invoke;
    window.createCalls = 0;
    window.__TAURI__.core.invoke = async (command, payload) => {
      if (command === "project_bundle_pick_path") {
        return new Promise((resolve, reject) => {
          window.finishPicker = value => {
            delete window.finishPicker;
            if (value === "failed") reject(new Error("Folder unavailable"));
            else resolve(value);
          };
        });
      }
      if (command === "guarded_mutation_action" && payload.payload?.action === "project_bundle_create") {
        window.createCalls++;
        window.lastCreate = payload.payload;
        throw new Error("A file with this name already exists");
      }
      return invoke(command, payload);
    };
  });
  const press = key => page.keyboard.press(key);
  async function tabTo(id) {
    for (let i = 0; i < 60; i++) {
      if (await page.evaluate(id => document.activeElement.id === id, id)) return;
      await press("Tab");
    }
    assert.fail(`Tab did not reach ${id}`);
  }
  async function focused(id) {
    const active = await page.evaluate(() => ({
      id: document.activeElement.id || document.activeElement.tagName,
      visible: document.activeElement.matches(":focus-visible"),
    }));
    assert.deepEqual(active, { id, visible: true });
  }
  async function reply(value) {
    await page.waitForFunction(() => Boolean(window.finishPicker));
    await page.evaluate(value => window.finishPicker(value), value);
    await page.waitForFunction(() => !document.querySelector("#home-project-open").disabled);
  }
  await tabTo("home-project-open");
  await focused("home-project-open");
  return { press, tabTo, focused, reply };
}

export async function checkCreateKeyboard(page) {
  const { press, tabTo, focused, reply } = await setup(page);
  await press("Enter");
  await reply(null);
  await focused("home-project-open");
  await press("Tab");
  await focused("home-project-create");
  await press("Enter");
  await focused("bundle-create-name");
  await page.keyboard.type("Notes");
  await press("Tab");
  await focused("bundle-create-directory");
  await page.keyboard.type("/notes");
  await press("Tab");
  for (const value of [null, "failed", "/documents"]) {
    await focused("bundle-create-browse");
    await press("Space");
    await reply(value);
    await focused("bundle-create-browse");
    assert.equal(await page.locator("#bundle-create-directory").inputValue(), value === "/documents" ? value : "/notes");
  }
  await tabTo("bundle-create-submit");
  await press("Enter");
  await page.locator("#bundle-create-error").filter({ hasText: "already exists" }).waitFor();
  await focused("bundle-create-name");
  assert.equal(await page.locator("#bundle-create-name").inputValue(), "Notes");
  assert.equal(await page.evaluate(() => window.createCalls), 1);
  await press("ControlOrMeta+a");
  await page.keyboard.type("Notes 2.kyuubiki.KYUUBIKI");
  const preview = await page.locator("#bundle-create-target").textContent();
  assert.equal(preview, "/documents/Notes 2.kyuubiki");
  await press("Tab");
  await focused("bundle-create-directory");
  await press("Enter");
  await page.waitForFunction(() => window.createCalls === 2);
  await focused("bundle-create-directory");
  const submitted = await page.evaluate(() => window.lastCreate);
  assert.equal(submitted.path, preview);
  assert.equal(submitted.name, "Notes 2");
  assert.equal(await page.locator("#bundle-create-directory").inputValue(), "/documents");
  await press("Escape");
  await focused("home-project-create");
  await assertNoPageErrors(page);
}

export async function checkLatePicker(page, move) {
  const { press, tabTo, focused, reply } = await setup(page);
  const path = page.locator("#project-bundle-path");
  const original = await path.inputValue();
  await press("Enter");
  await page.waitForFunction(() => Boolean(window.finishPicker));
  if (move === "keyboard") {
    await press("Tab");
    await focused("home-project-create");
  } else {
    // A host route change need not focus an element or edit the path.
    await page.locator("#projects-tab-bundles").evaluate(node => node.click());
    assert.equal(await page.locator("#home-project-open").isVisible(), false);
    assert.equal(await page.locator("#bundles-action-browse").isVisible(), true);
    await page.locator("#projects-tab-start").evaluate(node => node.click());
    assert.equal(await page.locator("#home-project-open").isVisible(), true);
  }
  await reply("/notes/late.kyuubiki");
  if (move === "keyboard") await focused("home-project-create");
  assert.equal(await path.inputValue(), original, "an older picker cannot silently select another file");
  assert.equal(await page.locator("#home-project-open").isVisible(), true);
  await tabTo("home-project-open");
  await press("Space");
  await reply("/notes/next.kyuubiki");
  assert.equal(await path.inputValue(), "/notes/next.kyuubiki");
  await focused("bundles-action-inspect");
  assert.equal(await page.evaluate(() => window.createCalls), 0);
  await assertNoPageErrors(page);
}
