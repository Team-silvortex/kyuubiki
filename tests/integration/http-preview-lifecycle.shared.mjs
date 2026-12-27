import assert from "node:assert/strict";
import { existsSync, promises as fs } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";

const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml; charset=utf-8",
};

export async function waitForFrontend(url, child, readLog, timeoutMs = 150_000) {
  const signal = AbortSignal.timeout(timeoutMs);
  let serverErrorCount = 0;
  while (!signal.aborted) {
    if (child.exitCode != null || child.signalCode != null) {
      throw new Error(`isolated Next process exited with ${child.exitCode ?? child.signalCode}\n${readLog()}`);
    }
    // The port may not be listening yet. Do not catch our own server diagnostics.
    const response = await fetch(url, { signal }).catch(() => null);
    if (response) {
      await response.body?.cancel().catch(() => {});
      if (response.ok) return;
      serverErrorCount = response.status >= 500 ? serverErrorCount + 1 : 0;
      if (serverErrorCount >= 3) {
        throw new Error(`isolated Workbench returned ${response.status}\n${readLog()}`);
      }
    }
    if (!signal.aborted) await new Promise(resolve => setTimeout(resolve, 350));
  }
  throw new Error(`timed out waiting for isolated Workbench at ${url}\n${readLog()}`);
}

export async function serveDirectory(rootDir) {
  const server = createServer(async (request, response) => {
    try {
      const requestUrl = new URL(request.url || "/", "http://127.0.0.1");
      let relativePath = decodeURIComponent(requestUrl.pathname);
      if (relativePath === "/") relativePath = "/index.html";
      const filePath = path.join(rootDir, relativePath);
      if (!filePath.startsWith(rootDir + path.sep)) {
        response.writeHead(403);
        response.end("forbidden");
        return;
      }
      const resolvedPath = existsSync(filePath) ? filePath : `${filePath}/index.html`;
      const data = await fs.readFile(resolvedPath);
      response.writeHead(200, {
        "content-type": MIME_TYPES[path.extname(resolvedPath)] || "application/octet-stream",
      });
      response.end(data);
    } catch (_error) {
      response.writeHead(404);
      response.end("not found");
    }
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address === "object" && "port" in address);
  return {
    url: `http://127.0.0.1:${address.port}/`,
    async close() {
      await closeHttpPreview(server);
    },
  };
}

export function closeHttpPreview(server) {
  return new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    // Only isolated fixtures: unfinished browser requests must not hold test cleanup open.
    server.closeAllConnections();
  });
}
