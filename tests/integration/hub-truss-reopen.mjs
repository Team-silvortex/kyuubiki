// Re-open only the opt-in synthetic live harness's native HTML export.
import assert from "node:assert/strict";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { launchStudyBrowser } from "./hub-research.shared.mjs";
import { compareSolves } from "./hub-truss-check.shared.mjs";

const dir = process.argv[2];
assert.match(dir, /^outputs\/truss-study-[a-zA-Z0-9]{6}$/);
const root = await realpath(ROOT);
async function verifiedPath(name) {
  const file = path.resolve(root,dir,name);
  assert.equal(await realpath(file),file);
  return file;
}
const read = async name => JSON.parse(await readFile(await verifiedPath(name),"utf8"));
const doc = await read("report.json");
assert.deepEqual(await read("truss-study.json"),doc);
compareSolves(doc,await read("solves.json"),doc.designs[0].design.nodes.length===3);
const url = pathToFileURL(await verifiedPath("truss-study.html")).href;
const browser = await launchStudyBrowser();
try {
  // Some WebKit builds block even file: when the entire browser is offline.
  const ctx = await browser.newContext({javaScriptEnabled:false,viewport:{width:1120,height:840}});
  await ctx.route(/^https?:/,route=>route.abort());
  const page = await ctx.newPage();
  const network = [];
  page.on("request", req => { if (req.url() !== url) network.push(req.resourceType()); });
  await page.goto(url);
  assert.equal(await page.locator("script,iframe,link,object").count(),0);
  assert.equal(await page.locator("h1").textContent(),doc.readout.title);
  assert.deepEqual(await page.locator("dd").allTextContents(),doc.readout.facts.map(([,value])=>value));
  assert.deepEqual(await page.locator("main > p").allTextContents(),doc.readout.notes);
  assert.deepEqual(JSON.parse(await page.locator("pre").textContent()),doc);
  assert.deepEqual(network,[]);
  await page.screenshot({path:path.join(root,dir,"offline.png")});
  console.log("Verified offline HTML, JSON, stored SI inputs/results:",dir,doc.progress.jobs,"jobs");
} finally { await browser.close(); }
