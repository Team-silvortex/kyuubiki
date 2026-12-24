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
