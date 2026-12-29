import assert from "node:assert/strict";
import path from "node:path";
import { chromium, ROOT } from "./desktop-shell-regression.shared.mjs";
import { launchIntegrationBrowser } from "./playwright-browser.shared.mjs";

// Only the named UI assets are available. No backend, native bridge or live profile.
export async function mount(t, shell, names, html) {
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true, serviceWorkers: "block" });
  page.setDefaultTimeout(3500);
  const unexpected = [];
  page.on("pageerror", error => unexpected.push(error.message));
  t.after(() => assert.deepEqual(unexpected, []));
  const origin = "https://offline.invalid/";
  await page.route("**/*", route => {
    const url = route.request().url();
    if (url === origin) return route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="en"><body>' + html });
    const name = names.find(key => url === origin + key + ".js");
    if (name) return route.fulfill({ contentType: "text/javascript", path: path.join(ROOT, "apps", shell, "ui", name + ".js") });
    unexpected.push(url);
    return route.abort();
  });
  await page.goto(origin);
  await page.evaluate(async name => { window.panel = await import("./" + name + ".js"); }, names[0]);
  return page;
}

export const first = "notes/A/Record.kyuubiki";
export const second = "notes/B/Record.kyuubiki";
export const other = "archive/Other.kyuubiki";

export async function home(t, language = "en") {
  const page = await mount(t, "hub-gui", [
    "hub-project-history-panel", "hub-project-history", "hub-app-config", "hub-project-bundles", "hub-home-copy", "hub-recent-actions",
    "hub-static-partials", "hub-elements", "hub-bundle-creation", "hub-bundle-creation-copy", "shared/first-study-guidance",
    "hub-action-runner", "hub-confirmation", "hub-operator-errors", "hub-action-contexts",
    "hub-project-actions", "hub-runtime-actions", "hub-desktop-actions", "hub-workload-actions", "hub-message", "hub-i18n-en",
  ], '<button id="other">Outside</button><div id="hub-projects-panel-slot"></div>');
  await page.evaluate(async ({ paths, language }) => {
    await import("./hub-static-partials.js");
    const { collectHubElements } = await import("./hub-elements.js");
    const { bindHubBundleCreation, renderBundleCreationCopy } = await import("./hub-bundle-creation.js");
    const { createHubActionRunner } = await import("./hub-action-runner.js");
    const { hubMessage } = await import("./hub-message.js");
    const { HUB_I18N_EN } = await import("./hub-i18n-en.js");
    const elements = collectHubElements(document);
    document.getElementById("bundle-history-details").open = true;
    document.querySelector('[data-action-menu="history"]').open = true;
    const state = { language, historyFilter: "all" };
    const setProjectBundleOutput = msg => {
      window.receipts.push(msg);
      elements.projectBundleOutput.textContent = msg;
      document.getElementById("bundle-result-details").open = true;
    };
    window.chosen = [];
    const noop = () => {};
    window.attempts = [];
    window.receipts = [];
    window.calls = [];
    const setProjectBundlePath = path => {
      elements.projectBundlePath.value = path;
      elements.projectBundlePath.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const view = window.panel.createHubProjectHistoryPanel({
      elements, state, hubMessage, setProjectBundlePath,
      projectActionLabels: { "project create": "project-create" },
      hubCopy: () => ({}), hubI18n: { en: HUB_I18N_EN }, formatProjectActionTime: () => "",
      setProjectBundleOutput, setBusy: noop,
      invokeTauri: async command => {
        window.calls.push(command);
        if (window.holdCreate && command === "guarded_mutation_action") {
          return new Promise(resolve => { window.creationReceipt = resolve; });
        }
        if (window.rejectRead) throw Error("document not found");
        return window.reply ?? "verified";
      },
      loadHubRecents: () => structuredClone(window.records),
      saveHubRecents: records => {
        window.attempts.push(records);
        if (window.full) throw Error("history unavailable");
        window.records = records;
        view.renderHubRecents(records);
      },
      selectRecentBundle: path => window.chosen.push(path),
      renderHubWorkloadLibrary: noop, renderAssistantContext: noop, renderHubAssistantLocalCards: noop,
    });
    window.view = view;
    const { bindHubRecentActionControls } = await import("./hub-recent-actions.js");
    const history = await import("./hub-project-history.js");
    bindHubRecentActionControls({
      state, elements, renderHubRecents: view.renderHubRecents, setProjectBundleOutput,
      loadReviewedHistory: view.loadReviewedHistory, saveHubRecents: view.saveHubRecents,
      mergeProjectActionHistory: history.mergeProjectActionHistory, reportHistoryImport: view.reportHistoryImport,
    });
    window.refresh = (bundles, actions = []) => {
      window.records = { bundles, compares: [], outputs: [], actions };
      view.renderHubRecents(window.records);
    };
    window.refresh(paths);
    window.visits = 0;
    renderBundleCreationCopy(language);
    const runner = createHubActionRunner({
      state, elements, setProjectBundlePath, setProjectBundleOutput, setBusy: noop,
      runProjectBundleAction: view.runProjectBundleAction, formatHubOperatorError: String, setOperationOutput: noop,
    });
    window.createFromField = () => runner.runActionWithOptions("project-create", { skipConfirmation: true });
    bindHubBundleCreation({
      isBusy: () => false, language: () => language, routeRevision: () => window.visits,
      showBundleTools: () => window.visits++, setProjectBundlePath,
      invokeTauri: async command => {
        if (command !== "project_bundle_pick_path") throw Error("unexpected command");
        if (window.holdPicker) return new Promise((resolve, reject) => { window.picker = { resolve, reject }; });
        return window.picked ?? null;
      },
      runActionWithOptions: runner.runActionWithOptions,
    });
  }, { paths: [first, second, other], language });
  return {
    page, search: page.locator("#home-project-search"), selected: () => page.evaluate(() => window.chosen),
    redraw: paths => page.evaluate(items => window.refresh(items), paths),
  };
}
