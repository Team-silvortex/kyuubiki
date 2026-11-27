import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export async function verifyHubLibraryHandoff(page, pilot, archive) {
  const local = archive || "fixture-export.kyuubiki";
  const inspected = archive ? JSON.parse(execFileSync(fileURLToPath(new URL("../../scripts/kyuubiki", import.meta.url)),
    ["project", "inspect", archive, "--json"], { encoding: "utf8" })) :
    { project_id: pilot.project_id, job_count: 6, result_count: 6 };
  assert.equal(inspected.project_id, pilot.project_id);
  assert.equal(inspected.job_count, 6);
  assert.equal(inspected.result_count, 6);

  // Only replay the receipt for the file chosen by the test host; no browser-controlled path enters a process.
  await page.evaluate(({ inspected, local }) => {
    const original = window.__TAURI__.core.invoke;
    window.__TAURI__.core.invoke = (command, args) => command === "project_bundle_inspect" && args?.payload?.path === local
      ? Promise.resolve(JSON.stringify(inspected)) : original(command, args);
  }, { inspected, local });
  const row = page.locator("#workload-library-list .hub-history-item").filter({
    has: page.getByText("project " + pilot.project_id, { exact: true }),
  });
  // After attachment the same alias line also includes the schema and attachment timestamp.
  const attached = page.locator("#workload-library-list .hub-history-item").filter({
    has: page.locator(".hub-history-item__alias").filter({ hasText: "project " + pilot.project_id + " ·" }),
  });
  const launch = target => target.getByRole("button", { name: /launch Workbench/i });
  const countLaunches = () => page.evaluate(() => window.__mockInvocations.filter(call => call.command === "launch_workbench_gui").length);
  const before = await countLaunches();
  assert.ok(await launch(row).isDisabled());
  assert.ok(await row.getByRole("button", { name: "Download", exact: true }).isDisabled());
  const choose = async name => {
    await page.locator("#projects-tab-bundles").click();
    await page.locator("#project-bundle-path").fill(name);
    await page.locator("#projects-tab-library").click();
    await row.getByRole("button", { name: /Attach current bundle/i }).click();
  };
  await choose("wrong-project.kyuubiki");
  await row.getByRole("status").filter({ hasText: "ui-project" }).waitFor();
  assert.ok(await launch(row).isDisabled());
  assert.equal(await countLaunches(), before);

  await choose(local);
  await launch(attached).click();
  await page.locator("#workload-library-output").filter({ hasText: "not project selection" }).waitFor();
  assert.equal(await countLaunches(), before + 1);
  assert.ok((await page.locator("#workload-library-output").innerText()).includes(local));
}
