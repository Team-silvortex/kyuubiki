import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const bridgeSnapshots = new Map();

// Run only the checked-in program in the real VM with the profile's scoped controls, not the page.
export async function runPanelLese(page, root, program, boundary, profile = "refine") {
  const dist = path.resolve(root, "packages/javascript/dist");
  // Resolve before routing: a concurrent rebuild must not strand a browser module request.
  const body = bridgeSnapshots.get(dist) ?? await readFile(path.join(dist, "bridge.js"));
  bridgeSnapshots.set(dist, body);
  const { createNodeAgentTransport } = await import(pathToFileURL(path.join(dist, "node/index.js")));
  const source = await readFile(new URL("../../apps/frontend/examples/leselang/" + program, import.meta.url), "utf8");
  const scope = { window: "workbench", epoch: randomUUID(), session: randomUUID() };
  const sdk = new URL("/__test_panel_bridge.js", page.url()).href;
  await page.route(sdk, route => route.fulfill({ body, contentType: "text/javascript" }));
  const carrier = createNodeAgentTransport({ executable: path.resolve(root, "target/lean/examples/agent_worker"), catalog: raw => raw });
  const bridge = await page.evaluateHandle(async ({ sdk, scope, boundary, profile }) => {
    const { Bridge } = await import(sdk);
    const bridge = new Bridge(scope);
    const controls = boundary?.side ? await window.__kyuubikiSolidFaceLeseControls(boundary.side, boundary.force)
      : boundary ? await window.__kyuubikiPanelEdgeLeseControls(boundary.edge, boundary.edit)
      : window.__kyuubikiPanelLeseControls(profile);
    for (const [id, control] of Object.entries(controls)) bridge.register(id, control);
    return bridge;
  }, { sdk, scope, boundary, profile });
  const controller = new AbortController();
  let transportError;
  const ops = [];
  try {
    const raw = await carrier.execute({ scope, source, arguments: {}, onRequest(req) {
      ops.push(req.operation);
      void bridge.evaluate((live, req) => live.handle(req), req).then(reply => carrier.reply(reply))
        .catch(error => { transportError = error; controller.abort(); });
    } }, controller.signal);
    const report = JSON.parse(raw);
    assert.equal(report.result?.type, "string", raw);
    return { value: report.result.value, clicks: ops.filter(op => op === "gui.click").length };
  } catch (error) { throw transportError ?? error; }
  finally {
    await carrier.close(scope);
    await bridge.evaluate(live => live.close());
    await bridge.dispose();
    await page.unroute(sdk);
  }
}
