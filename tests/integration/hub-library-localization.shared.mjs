import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assertLanguageChange, assertNoPageErrors } from "./desktop-shell-regression.shared.mjs";

const read = file => JSON.parse(readFileSync(new URL("../../" + file, import.meta.url), "utf8"));
const pack = language => read("language-packs/hub/" + language.toLowerCase() + ".json").overrides;
const selection = "Beam $& {id}";
const key = "kyuubiki.hub.workloads.v1";

async function change(page, language, title = pack(language).library.managedWorkloads) {
  await assertLanguageChange(page, language);
  await page.waitForFunction(expected =>
    document.querySelector("#library-managed-workloads-label")?.textContent === expected, title);
}

export async function assertHubTranslatedRecovery(page, url) {
  await page.addInitScript(({ key, selection }) => {
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, JSON.stringify([
      { label: selection, projectId: "beam", bundlePath: "beam.kyuubiki",
        analysisDomains: ["mechanical"], analysisFamilies: ["beams_and_frames"] },
      { label: "Plate", projectId: "plate", analysisDomains: ["thermal"] },
    ]));
  }, { key, selection });
  await page.goto(url, { waitUntil: "networkidle" });
  await page.locator("#projects-tab-library").click();
  const initial = await page.evaluate(k => localStorage.getItem(k), key);
  await page.evaluate(() => {
    const original = window.__TAURI__.core.invoke;
    window.handoffs = [];
    window.__TAURI__.core.invoke = async (command, args) => {
      if (command === "project_bundle_inspect") return '{"project_id":"beam"}';
      if (command === "launch_workbench_gui") {
        window.handoffs.push(args.projectId);
        if (window.handoffs.length === 1) {
          await new Promise(resolve => { window.releaseCatalog = resolve; });
          throw Error("handoff:catalog_unavailable");
        }
        return args.projectId;
      }
      if (command === "launch_installer_gui") {
        window.handoffs.push(args.view);
        return args.view;
      }
      return original(command, args);
    };
  });

  const de = pack("de").dynamic;
  const fr = pack("fr").dynamic;
  const row = page.locator("#workload-library-list .hub-history-item").filter({ hasText: selection });
  const button = name => row.getByRole("button", { name, exact: true });
  const note = row.getByRole("status");
  await change(page, "de");
  await row.locator(".hub-history-item__summary").click();
  const output = page.locator("#workload-library-output");
  const receipt = await output.innerText();
  assert.ok(receipt.includes(selection));
  await change(page, "fr");
  assert.equal(await output.innerText(), receipt);
  await page.locator("#library-filter-mechanical").click();
  await page.locator("#library-filter-all").click();
  assert.equal(await output.innerText(), receipt);
  await change(page, "de");
  await button(de.handoffLaunch).click();
  await page.waitForFunction(() => typeof window.releaseCatalog === "function");
  await change(page, "fr");
  assert.equal(await button(fr.handoffLaunch).getAttribute("aria-busy"), "true");
  await page.evaluate(() => window.releaseCatalog());
  await button(fr.handoffCheckServices).waitFor();
  await note.filter({ hasText: fr.handoffLibraryUnavailable.replace("{id}", "beam") }).waitFor();
  await change(page, "de");
  assert.ok((await note.textContent()).includes(de.handoffLibraryUnavailable.replace("{id}", "beam")));
  for (const accept of [false, true]) {
    const confirmation = page.waitForEvent("dialog");
    const click = button(de.handoffCheckServices).click();
    const dialog = await confirmation;
    const message = dialog.message();
    if (accept) await dialog.accept();
    else await dialog.dismiss();
    await click;
    assert.equal(dialog.type(), "confirm");
    assert.ok(message.includes(de.handoffConfirmServices), message);
    if (!accept) {
      await note.filter({ hasText: de.handoffServicesCancelled }).waitFor();
      assert.deepEqual(await page.evaluate(() => window.handoffs), ["beam"]);
      assert.ok(await button(de.handoffCheckServices).isEnabled());
    }
  }
  await button(de.handoffResume.replace("{id}", "beam")).waitFor();
  await change(page, "fr");
  assert.equal(await note.textContent(), fr.handoffServicesOpened.replace("{id}", "beam"));
  assert.deepEqual(await page.evaluate(() => window.handoffs), ["beam", "services"]);
  await button(fr.handoffResume.replace("{id}", "beam")).click();
  await note.filter({ hasText: fr.handoffSelected.replace("{id}", "beam") }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.handoffs), ["beam", "services", "beam"]);
  assert.equal(await page.evaluate(k => localStorage.getItem(k), key), initial);
  await assertNoPageErrors(page);
}

async function verifyLibraryGuards(page) {
  const { library, dynamic } = pack("de");
  const saved = () => page.evaluate(k => localStorage.getItem(k), key);
  const initial = await saved();
  await page.locator("#library-intro-label").click();
  const openMenu = async () => {
    const menu = page.locator('details[data-action-menu="library"]');
    if (!(await menu.evaluate(el => el.open))) await menu.locator("summary").click();
  };
  for (const [json, message] of [
    ["{", dynamic.workloadInvalidJson],
    ['{"wrong":[]}', dynamic.workloadInvalidList],
    ['{"workloads":[{"projectId":"new","label":"Draft"},null]}', dynamic.workloadInvalidEntry],
  ]) {
    await openMenu();
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.locator("#library-action-import").click(),
    ]);
    await chooser.setFiles({ name: "library.json", mimeType: "application/json", buffer: Buffer.from(json) });
    await page.waitForFunction(text => document.querySelector("#workload-library-output").textContent === text, message);
    assert.equal(await saved(), initial, "invalid imports must not partially replace the library");
    assert.equal(await page.locator("#workload-library-list").getAttribute("data-load-state"), "load_failed");
    assert.equal(await page.locator("#workload-library-list strong").textContent(), selection);
  }

  async function cancel(selector) {
    const pending = page.waitForEvent("dialog");
    const click = page.locator(selector).click();
    const dialog = await pending;
    await dialog.dismiss();
    await click;
    assert.equal(dialog.type(), "confirm");
    assert.equal(await saved(), initial);
    return dialog.message();
  }
  await openMenu();
  assert.ok((await cancel("#library-action-clear")).includes(dynamic.workloadConfirmClear));
  let requests = 0;
  const origin = "https://catalog.example.invalid";
  await page.route(origin + "/**", route => { requests++; return route.abort(); });
  await page.locator("#workload-catalog-url").fill(origin + "/catalog.json");
  const warning = await cancel("#library-action-sync-remote");
  assert.ok(warning.includes(library.syncRemote) && warning.includes(dynamic.workloadTrust), warning);
  assert.ok(warning.split("\n").includes(origin), warning);
  await page.waitForFunction(() => window.__kyuubikiHubActionStatus !== "running");
  assert.equal(requests, 0, "cancellation must not make a request");
  assert.equal(await page.evaluate(() => window.__kyuubikiHubActionStatus), "cancelled");
  await page.locator("#library-managed-workloads-label").click();
  const list = page.locator("#workload-library-list");
  assert.equal(await list.getAttribute("data-load-state"), "load_failed", "cancel must preserve the prior state");
  assert.ok(await list.getByText(dynamic.managedWorkloadsLoadFailed, { exact: true }).isVisible());
  assert.equal(await list.locator("strong").textContent(), selection);
  await page.locator("#workload-library-search").fill("no such workload");
  await list.locator(".hub-history-item").waitFor({ state: "hidden" });
  assert.ok((await list.textContent()).includes(dynamic.managedWorkloadsLoadFailed));
  assert.equal(await list.getAttribute("data-empty"), "false");
  assert.ok(await page.locator("#library-search-clear").isVisible());
  await page.locator("#library-search-clear").press("Enter");
  await list.locator(".hub-history-item").nth(1).waitFor();
  assert.ok(await page.locator("#workload-library-search").evaluate(el => el === document.activeElement));
  assert.equal(await page.locator("#library-search-clear").isVisible(), false);
  assert.equal(await saved(), initial);
}

export async function assertHubLibraryLanguageMatrix(page) {
  const rows = page.locator("#workload-library-list .hub-history-item");
  const search = page.locator("#workload-library-search");
  const stored = () => page.evaluate(() =>
    ["hub.copy-overrides.v1", "hub.copy-import-manifest.v1"].map(k => localStorage.getItem(k)));
  const before = await stored();
  await search.fill("beams_and_frames");
  await page.waitForFunction(() => document.querySelectorAll("#workload-library-list .hub-history-item").length === 1);
  for (const { language } of read("config/localization/mainstream-language-pack-locales.json").locales) {
    const { library, dynamic } = pack(language);
    await change(page, language);
    assert.equal(await page.locator("#workflow-catalog-label").textContent(), library.workflowCatalogLabel, language);
    assert.equal(await page.locator("#library-intro-label").textContent(), library.introLabel, language);
    assert.equal(await page.locator("#workload-label").getAttribute("placeholder"), library.notePlaceholder, language);
    const dir = ["ar", "fa", "he", "ur"].includes(language) ? "rtl" : "ltr";
    const direction = locator => locator.evaluate(el => getComputedStyle(el).direction);
    assert.equal(await direction(page.locator("#library-tasks")), dir, language);
    assert.equal(await direction(page.locator("#workload-catalog-url")), "ltr", language);
    assert.equal(await direction(rows.locator("strong")), "ltr", language);
    assert.equal(await search.inputValue(), "beams_and_frames", language);
    await search.fill(library.mechanical);
    await rows.locator(".hub-history-item__meta mark").first().waitFor();
    assert.equal(await rows.count(), 1, language);
    const meta = await rows.locator(".hub-history-item__meta").textContent();
    for (const term of [library.sourceLocal, library.mechanical, library.beams]) assert.ok(meta.includes(term), language + "/" + term);
    assert.equal(await rows.locator("strong").textContent(), selection, language);
    assert.equal(await rows.locator(".hub-history-item__provenance").textContent(), library.sourceHub, language);
    for (const name of [dynamic.handoffLaunch, dynamic.workloadInspect, dynamic.workloadValidate, dynamic.workloadRemove]) {
      const control = rows.getByRole("button", { name, exact: true });
      assert.ok(await control.isVisible(), language + "/" + name);
    }
    const clipped = await rows.locator("button:visible").evaluateAll(buttons => buttons
      .filter(control => control.scrollWidth > control.clientWidth + 1 || control.scrollHeight > control.clientHeight + 1)
      .map(control => control.innerText));
    assert.deepEqual(clipped, [], language + ": clipped project actions");
    await search.fill("beams_and_frames");
    await rows.first().waitFor();
  }
  assert.deepEqual(await stored(), before, "loading a shipped pack must not write a user pack");
  await page.evaluate(async () => {
    const { importHubCopyPayload } = await import("./hub-copy-registry.js");
    importHubCopyPayload({ schema_version: "kyuubiki.language-pack/v1", language: "de", id: "lab", name: "Labor",
      targetSurface: "hub", overrides: { library: { managedWorkloads: "Mein Labor" } } });
  });
  const custom = await stored();
  assert.notDeepEqual(custom, before);
  await change(page, "de", "Mein Labor");
  await change(page, "fr");
  await change(page, "de", "Mein Labor");
  assert.deepEqual(await stored(), custom);
  assert.equal(await page.locator("#workflow-catalog-label").textContent(), pack("de").library.workflowCatalogLabel);
  await verifyLibraryGuards(page);
  await assertNoPageErrors(page);
}
