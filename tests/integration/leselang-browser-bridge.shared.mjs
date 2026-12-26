import assert from "node:assert/strict";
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
    const controls = scope.window === "installer" ? app.createInstallerLeselangSessionControls(profile)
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

export function checkLeseReceipt({ report, trace }, readOnly) {
  assert.equal(trace[0].op, "gui.list");
  const count = trace[0].value.length;
  // Exclude the pinned worker's initial and final inventory. Require an authored read.
  assert.deepEqual(trace.slice(1, 1 + 2 * count).map(t => t.op),
    trace[0].value.flatMap(() => ["gui.find", "gui.observe"]));
  assert.ok(trace.slice(-count).every(t => t.op === "gui.observe"));
  const body = trace.slice(1 + 2 * count, -count);
  const actions = body.filter(t => t.op === "gui.click" || t.op === "gui.set_text");
  const clicks = body.filter(t => t.op === "gui.click");
  assert.equal(clicks.length, readOnly ? 0 : 1, "Incorrect number of committed buttons");
  if (readOnly) assert.equal(actions.length, 0);
  const final = body.slice(body.lastIndexOf(actions.at(-1)) + 1)
    .findLast(t => t.op === "gui.observe" && t.target === "receipt");
  assert.ok(final && report.result.type === "string" && report.result.value === final.value.value,
    "Return the actual receipt string after the last action");
  return { receipt: JSON.parse(report.result.value), ops: body.map(t => [t.op, t.target]) };
}

async function executeBridge(options) {
  const { bridge } = options;
  try {
    return await executeBrowserLese(options);
  } finally {
    await bridge.evaluate(live => live.close());
    await bridge.dispose();
  }
}

// A Workbench-owned visit stays alive for host-side review after the worker exits.
export async function executeBrowserLese({ bridge, carrier, scope, program, args = {}, beforeClick, afterClick }) {
  const trace = [];
  const controller = new AbortController();
  let transportError;
  try {
    const raw = await carrier.execute({ scope, source: program, arguments: args, onRequest(req) {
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
  }
}
