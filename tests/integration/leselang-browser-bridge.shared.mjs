import { readFile } from "node:fs/promises";
import path from "node:path";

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
