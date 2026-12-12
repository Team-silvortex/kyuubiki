import assert from "node:assert/strict";
import { assertNoPageErrors } from "./desktop-shell-regression.shared.mjs";

export async function assertHubHandoffRace(page, url) {
  await page.addInitScript(() => {
    localStorage.setItem("kyuubiki.hub.workloads.v1", JSON.stringify([
      { label: "Project A", projectId: "a", bundlePath: "a.kyuubiki" },
      { label: "Project B", projectId: "b" },
    ]));
  });
  await page.goto(url, { waitUntil: "networkidle" });
  await page.locator("#projects-tab-library").click();
  await page.evaluate(() => {
    const original = window.__TAURI__.core.invoke;
    window.launches = [];
    window.__TAURI__.core.invoke = async (command, args) => {
      if (!["project_bundle_inspect", "launch_workbench_gui"].includes(command)) return original(command, args);
      if (command === "launch_workbench_gui") window.launches.push(args.projectId);
      if (command === window.pauseAt) {
        window.pauseAt = "";
        await new Promise((resolve, reject) => {
          window.release = failure => {
            if (failure === "error") reject(Error("handoff:catalog_unavailable"));
            else if (failure === "string") reject("handoff:project_not_found");
            else resolve();
          };
        });
      }
      return command === "project_bundle_inspect" ? '{"project_id":"a"}' : args.projectId;
    };
  });
  const row = label => page.locator("#workload-library-list .hub-history-item")
    .filter({ has: page.getByText(label, { exact: true }) });
  const a = row("Project A");
  const b = row("Project B");
  const select = r => r.locator(".hub-history-item__summary").click();
  const open = a.getByRole("button", { name: /open existing project in workbench/i });
  const output = page.locator("#workload-library-output");
  const key = "kyuubiki.hub.workloads.v1";
  const initial = await page.evaluate(k => localStorage.getItem(k), key);
  for (const [stage, failure, reselect, expected] of [
    ["project_bundle_inspect", null, false, /selection changed/i],
    ["project_bundle_inspect", null, true, /selection changed/i],
    ["launch_workbench_gui", null, false, /confirmed project a/i],
    ["launch_workbench_gui", "error", false, /could not verify/i],
    ["launch_workbench_gui", "string", false, /has no project with ID a/i],
  ]) {
    await select(a);
    await page.evaluate(stage => { window.pauseAt = stage; window.release = null; }, stage);
    const before = await page.evaluate(() => window.launches.length);
    await open.click();
    await page.waitForFunction(() => typeof window.release === "function");
    await select(b);
    if (reselect) await select(a);
    const selectedFeedback = await output.innerText();
    assert.ok(selectedFeedback.includes(reselect ? "Project A" : "Project B"));
    await page.evaluate(failure => window.release(failure), failure);
    await open.and(page.locator(":enabled")).waitFor();
    assert.equal(await page.evaluate(() => window.launches.length), before + Number(stage === "launch_workbench_gui"),
      "changing selection during inspection must prevent dispatch, even when the path is unchanged");
    assert.equal(await output.innerText(), selectedFeedback, "a late receipt must not overwrite current selection feedback");
    assert.match(await a.getByRole("status").innerText(), expected);
  }
  await select(a);
  await page.evaluate(() => { window.pauseAt = "project_bundle_inspect"; window.release = null; });
  await a.getByRole("button", { name: /reattach bundle/i }).click();
  await page.waitForFunction(() => typeof window.release === "function");
  await select(b);
  const beforeAttachReceipt = await output.innerText();
  await page.evaluate(() => window.release());
  await a.getByRole("status").filter({ hasText: /selection changed/i }).waitFor();
  assert.equal(await output.innerText(), beforeAttachReceipt);
  assert.equal(await page.evaluate(k => localStorage.getItem(k), key), initial);

  await open.click();
  await output.filter({ hasText: "Workbench confirmed project a" }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.launches), ["a", "a", "a", "a"]);
  assert.equal(await page.evaluate(k => localStorage.getItem(k), key), initial);

  const libraryTab = page.locator("#projects-tab-library");
  async function navigate(route) {
    if (route === "tab") {
      await page.locator("#projects-tab-bundles").click();
      await page.locator("[data-projects-pane=bundles]").waitFor({ state: "visible" });
      await libraryTab.click();
    } else if (route === "task") {
      await page.locator('[aria-controls="library-task-intake"]').click();
      await page.locator('[aria-controls="library-task-browse"]').click();
    } else if (route === "section") {
      await page.locator(".hub-nav__item[data-target=tools]").click();
      await page.locator("#tools-panel").waitFor({ state: "visible" });
      await page.locator(".hub-nav__item[data-target=projects]").click();
    } else {
      await libraryTab.click();
    }
    await page.locator("[data-projects-pane=library]").waitFor({ state: "visible" });
  }
  for (const [stage, route, failure] of [
    ["project_bundle_inspect", "tab", null],
    ["project_bundle_inspect", "section", null],
    ["project_bundle_inspect", "task", null],
    ["launch_workbench_gui", "task", null],
    ["launch_workbench_gui", "tab", null],
    ["launch_workbench_gui", "section", "error"],
    ["project_bundle_inspect", "same", null],
  ]) {
    await select(a);
    await page.evaluate(stage => { window.pauseAt = stage; window.release = null; }, stage);
    const before = await page.evaluate(() => window.launches.length);
    await open.click();
    await page.waitForFunction(() => typeof window.release === "function");
    await navigate(route);
    const feedback = await output.innerText();
    await page.evaluate(failure => window.release(failure), failure);
    await open.and(page.locator(":enabled")).waitFor();
    const shouldLaunch = route === "same" || stage === "launch_workbench_gui";
    assert.equal(await page.evaluate(() => window.launches.length), before + Number(shouldLaunch),
      `wrong launch count for ${route} navigation during ${stage}`);
    if (route === "same") assert.match(await output.innerText(), /confirmed project a/i);
    else assert.equal(await output.innerText(), feedback, "prior library visit must not publish in the new visit");
  }
  await select(a);
  await page.evaluate(() => { window.pauseAt = "project_bundle_inspect"; window.release = null; });
  const beforeHide = await page.evaluate(() => window.launches.length);
  await open.click();
  await page.waitForFunction(() => typeof window.release === "function");
  const search = page.locator("#workload-library-search");
  await search.fill("no-matching-project-for-this-filter");
  await a.waitFor({ state: "detached" });
  await search.fill("");
  await open.and(page.locator(":disabled")).waitFor();
  const afterReturn = await output.innerText();
  await page.evaluate(() => window.release());
  await open.and(page.locator(":enabled")).waitFor();
  assert.equal(await page.evaluate(() => window.launches.length), beforeHide, "revealing the same row cannot revive its withdrawn launch");
  assert.equal(await output.innerText(), afterReturn);
  await select(a);
  await page.evaluate(() => { window.pauseAt = "project_bundle_inspect"; window.release = null; });
  await a.getByRole("button", { name: /reattach bundle/i }).click();
  await page.waitForFunction(() => typeof window.release === "function");
  await navigate("tab");
  const feedback = await output.innerText();
  await page.evaluate(() => window.release());
  await a.getByRole("status").filter({ hasText: /selection changed/i }).waitFor();
  assert.equal(await output.innerText(), feedback);
  assert.equal(await page.evaluate(k => localStorage.getItem(k), key), initial);
  await assertNoPageErrors(page);
}
