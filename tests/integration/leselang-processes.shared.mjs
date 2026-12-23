import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runShellLese } from "./leselang-browser-bridge.shared.mjs";
import { shellCommandsSince } from "./desktop-shell-regression.shared.mjs";

export async function verifyProcessControls(surface) {
  const { page, endpoint } = surface;
  const hub = endpoint.window === "hub";
  const source = path => readFile(new URL("../../apps/"+path,import.meta.url),"utf8");
  const program = await source("desktop-shared/examples/leselang/inspect-processes.lese");
  const run = afterClick => runShellLese({ ...surface, program, profile:"processes", afterClick });
  const home = () => page.locator(hub ? "#nav-projects" : ".sidebar-tab[data-tab=overview]").click();
  const open = () => page.locator(hub ? "#nav-runtimes" : ".sidebar-tab[data-tab=services]").click();
  if (hub) await page.locator("#projects-tab-start").click();
  else await home();
  const skipped = await run();
  assert.equal(skipped.report.result.value, "expired");
  assert.ok(!skipped.trace.some(v=>v.op==="gui.click"));
  if (hub) {
    const result = await runShellLese({ ...surface, program:await source("hub-gui/examples/leselang/open-runtime.lese"),
      profile:"runtime" });
    assert.equal(result.report.result.value, "runtimes/local");
    await page.locator("#runtime-status-plane").waitFor({ state:"visible" });
  } else await open();
  const index = await page.evaluate(() => window.__mockInvocations.length);
  const observed = await run();
  const total = hub ? 1 : 2;
  assert.deepEqual(JSON.parse(observed.report.result.value), {
    scope:"local_processes",frontend:"running",orchestrator:"running",running:total,total,
  });
  assert.deepEqual(observed.trace.filter(v=>v.op==="gui.click").map(v=>v.target),["refresh_status"]);
  // The VM closes with an automatic inspection of all controls. It cannot
  // substitute for the program actually reading the post-click report.
  const click = observed.trace.findIndex(v=>v.op==="gui.click");
  const authored = observed.trace.slice(click + 1, -observed.trace[0].value.length);
  const read = authored.find(v=>v.op==="gui.observe" && v.target==="process_status");
  assert.equal(read?.value.value,observed.report.result.value);
  const interrupted = await run(async()=>{await home();await open();});
  assert.equal(interrupted.report.result.value,"expired");
  if (hub) {
    await page.evaluate(()=>{window.__mockHubStatusUnavailable=true;});
    assert.equal((await run()).report.result.value,"unavailable");
    await page.evaluate(()=>{window.__mockHubStatusUnavailable=false;});
    assert.equal((await run()).report.result.value,observed.report.result.value);
  }
  const actions = await shellCommandsSince(page,index);
  assert.deepEqual(actions,Array(hub ? 4 : 2).fill("service_status"));
  if (hub) {
    const hot = () => page.locator("[data-panel-page-group=runtimes][data-panel-page=hot]").click();
    const local = () => page.locator("[data-panel-page-group=runtimes][data-panel-page=local]").click();
    const stale = await run(async()=>{await hot();await local();});
    assert.equal(stale.report.result.value,"expired");
    // Reactivating the runtime page should not restore Hot on the way to Local.
    await hot();
    await home();
    const start = await page.evaluate(()=>window.__mockInvocations.length);
    const entered = await runShellLese({ ...surface, profile:"runtime",
      program:await source("hub-gui/examples/leselang/open-runtime.lese") });
    assert.equal(entered.report.result.value,"runtimes/local");
    assert.deepEqual(await shellCommandsSince(page,start),[]);
  }
}
