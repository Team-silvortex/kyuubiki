import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { debuglog } from "node:util";

const execution = debuglog("kyuubiki-lese");
// Count completed scripts, not files opened by a fixture. Never log control values.
export function readLeseReport(surface, source, raw) {
  const report = JSON.parse(raw);
  if (execution.enabled && report?.result?.type) {
    execution("completed %s sha256=%s", surface, createHash("sha256").update(source).digest("hex"));
  }
  return report;
}

const snapshots = new Map();
export async function routeLeselangBridge(page, origin, dist) {
  let files = snapshots.get(dist);
  if (!files) {
    const bridge = await readFile(path.join(dist, "bridge.js"), "utf8");
    files = new Map([["bridge.js", bridge]]);
    // Older distributions inline this helper. Serve only the bridge's known browser modules.
    if (bridge.includes("./native-promise.js"))
      files.set("native-promise.js", await readFile(path.join(dist, "native-promise.js"), "utf8"));
    snapshots.set(dist, files);
  }
  const base = new URL("/__test_leselang/", origin);
  const routes = [];
  for (const [name, body] of files) {
    const url = new URL(name, base).href;
    const handler = route => route.fulfill({body, contentType:"text/javascript"});
    await page.route(url, handler);
    routes.push([url, handler]);
  }
  return {sdk:new URL("bridge.js", base).href, async close() {
    for (const [url, handler] of routes) await page.unroute(url, handler);
  }};
}

export async function runShellLese({ page, carrier, endpoint, sdk, program, profile, projectId, modelProfile, beforeClick, afterClick }) {
  const scope = { ...endpoint, session: randomUUID() };
  const bridge = await page.evaluateHandle(async ({ sdk, scope, profile, projectId, modelProfile }) => {
    const { Bridge } = await import(sdk);
    const app = await import("./app.js");
    const live = new Bridge(scope);
    const controls = scope.window === "installer" ? app.createInstallerLeselangSessionControls()
      : profile === "lookup" ? app.createHubLeselangProjectLookup(projectId)
      : app.createHubLeselangSessionControls(profile, modelProfile);
    for (const [name, control] of Object.entries(controls)) live.register(name, control);
    return live;
  }, { sdk, scope, profile, projectId, modelProfile });
  return executeBridge({ bridge, carrier, scope, program, beforeClick, afterClick });
}

export async function runGrantedLese({ controls, carrier, endpoint, sdk, program }) {
  const scope = { ...endpoint, session: randomUUID() };
  const bridge = await controls.evaluateHandle(async (entries, { sdk, scope }) => {
    const { Bridge } = await import(sdk);
    const live = new Bridge(scope);
    for (const [name, control] of Object.entries(entries)) live.register(name, control);
    return live;
  }, { sdk, scope });
  return executeBridge({ bridge, carrier, scope, program });
}

async function executeBridge({ bridge, carrier, scope, program, beforeClick, afterClick }) {
  const trace = [];
  const controller = new AbortController();
  let transportError;
  try {
    const raw = await carrier.execute({ scope, source: program, arguments: {}, onRequest(req) {
      void Promise.resolve().then(async () => {
        if (req.operation === "gui.click") await beforeClick?.();
        const reply = await bridge.evaluate((live, req) => live.handle(req), req);
        trace.push({ op: req.operation, target: req.arguments.target?.name, value: reply.value });
        if (req.operation === "gui.click" && reply.status === "ok") await afterClick?.();
        return carrier.reply(reply);
      }).catch(error => { transportError = error; controller.abort(); });
    } }, controller.signal);
    return { report: readLeseReport(scope.window, program, raw), trace };
  } catch (error) {
    throw transportError ?? error;
  } finally {
    await bridge.evaluate(live => live.close());
    await bridge.dispose();
  }
}
