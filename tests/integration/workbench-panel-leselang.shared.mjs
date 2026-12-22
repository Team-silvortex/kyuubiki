import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { readLeseReport, routeLeselangBridge } from "./leselang-browser-bridge.shared.mjs";
import { describeLeselang, leseWorker } from "./leselang-version.shared.mjs";

// Run only the checked-in program in the real VM with the profile's scoped controls, not the page.
export async function runPanelLese(page, root, program, boundary, profile = "refine", existingControls, projectSource) {
  await describeLeselang(root);
  const dist = path.resolve(root, "packages/javascript/dist");
  const { createNodeAgentTransport } = await import(pathToFileURL(path.join(dist, "node/index.js")));
  const source = await readFile(new URL("../../apps/frontend/examples/leselang/" + program, import.meta.url), "utf8");
  const controls = existingControls ?? await page.evaluateHandle(async ({ boundary, profile }) =>
    boundary?.runId ? await window.__kyuubikiSolidStudyLeseReport(boundary.runId)
      : boundary?.side ? await window.__kyuubikiSolidFaceLeseControls(boundary.side, boundary.edit ?? boundary.force)
      : boundary ? await window.__kyuubikiPanelEdgeLeseControls(boundary.edge, boundary.edit)
      : window.__kyuubikiPanelLeseControls(profile), {boundary,profile});
  const {sdk,close}=await routeLeselangBridge(page,await controls.evaluate(() => location.href),dist);
  try {
    if (projectSource !== undefined) assert.equal(projectSource, source, "only the checked-in script may run");
    const first=await execute(projectSource ?? source,{});
    if (program!=="inspect-solid-meshes.lese") return first;
    const header=JSON.parse(first.value);
    if (header.format!=="kyuubiki.mesh-report.parts/v1") return first;
    assert.ok(header.bytes > 4096 && header.parts.length >= 2 && header.parts.length <= 62);
    const reader=await readFile(new URL("../../apps/frontend/examples/leselang/inspect-solid-mesh-part.lese",import.meta.url),"utf8");
    let value="",clicks=first.clicks;
    for (const [i,part] of header.parts.entries()) {
      assert.equal(part,"mesh_part_"+i);
      const pageRead=await execute(reader,{part});
      const bytes = Buffer.byteLength(pageRead.value);
      assert.ok(bytes > 0 && bytes <= 4096);
      value+=pageRead.value;clicks+=pageRead.clicks;
    }
    assert.equal(Buffer.byteLength(value),header.bytes);
    return {value,clicks,parts:header.parts.length};
  } finally {if (!existingControls) await controls.dispose();await close();}

  async function execute(source,args) {
    const scope = { window: "workbench", epoch: randomUUID(), session: randomUUID() };
    const bridge=await controls.evaluateHandle(async (controls,{scope,sdk})=>{
      const {Bridge}=await import(sdk),bridge=new Bridge(scope);
      for (const [id,control] of Object.entries(controls)) bridge.register(id,control);
      return bridge;
    },{sdk,scope});
    const carrier = createNodeAgentTransport({ executable: leseWorker(root), catalog: raw => raw });
    const controller = new AbortController();
    let transportError;
    const ops = [];
    try {
      const raw = await carrier.execute({ scope, source, arguments: args, onRequest(req) {
        ops.push(req.operation);
        void bridge.evaluate((live, req) => live.handle(req), req).then(reply => carrier.reply(reply))
          .catch(error => { transportError = error; controller.abort(); });
      } }, controller.signal);
      const report = readLeseReport(scope.window, source, raw);
      assert.equal(report.result?.type, "string", raw);
      return { value: report.result.value, clicks: ops.filter(op => op === "gui.click").length };
    } catch (error) { throw transportError ?? error; }
    finally {
      await carrier.close(scope);
      await bridge.evaluate(live => live.close());
      await bridge.dispose();
    }
  }
}
