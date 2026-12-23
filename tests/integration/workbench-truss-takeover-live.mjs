// Negative controls only. Directly stage a small triangle to isolate the
// human/dispatch boundary; this is not evidence of model or Lese authorship.
import assert from "node:assert/strict";
import { launchStudyBrowser } from "./hub-research.shared.mjs";
import { withStudyServices } from "./hub-research-live.shared.mjs";
import { get } from "./workbench-project-lese.shared.mjs";

const brief = {spanMm:600,loadPointMm:[300,180],modulusGPa:69,
  forcesN:[[0,-150],[40,-110]],calls:2,displacementMm:0.35,stressMPa:35};

async function prepare(page,frontend) {
  await page.goto(frontend+"/research/truss?newProject=manual&study=truss-lese&desktopLanguage=en",
    {waitUntil:"networkidle"});
  await page.waitForFunction(()=>window.__kyuubikiBeginTrussLese &&
    window.__kyuubikiGui?.state().healthStatus==="ok" && window.__kyuubikiGui.state().projectCatalogLoaded);
  const session = await page.evaluateHandle(b=>window.__kyuubikiBeginTrussLese(b),brief);
  await assert.rejects(page.evaluate(b=>window.__kyuubikiBeginTrussLese(b),brief),/unavailable/);
  const fields = await session.evaluateHandle(s=>s.controls());
  const proof = await fields.evaluate(c=>{
    const ctx = {commit:f=>f()};
    c.nodes_mm.setText("[[0,0],[600,0],[300,180]]",ctx);
    c.boundary.setText("[0,1,2,69]",ctx);
    c.members.setText("[[0,1,10],[0,2,10],[1,2,10]]",ctx);
    c.run_cases.click(ctx);
    return c.receipt.read().value;
  });
  assert.equal(JSON.parse(proof).status,"prepared");
  return {session,fields,proof};
}

await withStudyServices(async ({frontend,api})=>{
  const browser = await launchStudyBrowser();
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  const writes = [], errors = [];
  page.on("pageerror",error=>errors.push(error.message));
  page.on("request",request=>{
    const url = new URL(request.url());
    if (request.method()==="POST" && url.pathname!=="/api/v1/security-events") writes.push(url.pathname);
  });
  const pause = page.locator("[data-follow-pause]");
  const take = page.locator("[data-follow-take]");
  try {
    await page.goto(frontend+"/?newProject=manual",{waitUntil:"networkidle"});
    assert.equal(await page.evaluate(()=>typeof window.__kyuubikiBeginTrussLese),"undefined");
    const first = await prepare(page,frontend);
    await pause.click();
    assert.equal(await first.session.evaluate(s=>s.status().paused),true);
    await pause.click();
    assert.equal(await first.session.evaluate(s=>s.status().paused),false);
    await page.keyboard.press("Escape");
    await page.locator('[data-editor-mode="manual"]').waitFor();
    assert.equal(await first.session.evaluate(s=>s.next),null);
    await assert.rejects(first.fields.evaluate(c=>c.receipt.read()),/context_changed|inactive/);
    await assert.rejects(first.session.evaluate((s,text)=>s.confirm(text),first.proof),/context_changed/);
    assert.deepEqual(writes,[]);

    const second = await prepare(page,frontend);
    let committed;
    const held = new Promise(resolve=>{ committed=resolve; });
    let release;
    const handback = new Promise(resolve=>{ release=resolve; });
    await page.route(/\/api\/v1\/projects\/[\w-]+\/models$/,async route=>{
      if (route.request().method()!=="POST") return route.continue();
      const response = await route.fetch({maxRedirects:0});
      try {
        committed(response.ok());
        await handback;
        await route.fulfill({response});
      } finally { await response.dispose(); }
    });
    await pause.click();
    const completion = second.session.evaluate((s,text)=>s.confirm(text),second.proof)
      .then(()=>"unexpected success",error=>error.message);
    await page.waitForTimeout(200);
    assert.deepEqual(writes,[]);
    await pause.click();
    let timer;
    try {
      assert.equal(await Promise.race([held,completion,
        new Promise(resolve=>{ timer=setTimeout(()=>resolve("save timeout"),15000); })]),true);
      assert.equal(await second.session.evaluate(s=>s.status().pending),"save");
      await take.click();
      await page.locator('[data-editor-mode="manual"] [data-write-unconfirmed="save"]').waitFor();
    } finally {
      clearTimeout(timer);
      release();
    }
    assert.match(await completion,/context_changed/);
    await assert.rejects(second.session.evaluate((s,text)=>s.confirm(text),second.proof),/context_changed/);
    assert.equal(writes.length,2);
    assert.equal(writes[0],"/api/v1/projects");
    const match = /^\/api\/v1\/projects\/([\w-]+)\/models$/.exec(writes[1]);
    const bundle = await get(api+"/api/v1/projects/"+match[1]+"/bundle");
    assert.equal(bundle.models.length,1);
    assert.equal(bundle.model_versions.length,1);
    assert.equal(bundle.jobs.length,0);
    assert.deepEqual(errors,[]);
    console.log("Paused: 0 writes. Manual takeover during saved revision: 1 project, 1 version, 0 solves, no retry.");
  } finally { await browser.close(); }
});
