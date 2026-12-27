import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, lstat, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

// Chromium's route adapter preserves :3000 as the document origin. WKWebView
// uses a real random port. Rebind only the editor's exact self-origin literal
// in a private asset copy; leave its parent, URL and capability checks intact.
export async function bindEditorOrigin(temp, assets, frontend) {
  const url = new URL(frontend);
  assert.equal(frontend, "http://127.0.0.1:" + url.port);
  assert.ok(+url.port > 1024 && ![3000, 4000, 5001, 5002].includes(+url.port));
  const root = path.join(temp, "editor-copy");
  await cp(assets, root, { recursive: true, filter: async file => {
    return !(await lstat(file)).isSymbolicLink();
  } });
  const chunks = path.join(root, "_next/static/chunks");
  let rebound = 0;
  for (const rel of await readdir(chunks, { recursive: true })) {
    if (!rel.endsWith(".js")) continue;
    const file = path.join(chunks, rel);
    const content = await readFile(file, "utf8");
    const next = content.replace(/"http:\/\/127\.0\.0\.1:3000"(?====([\w$]+)\.location\.origin&&\1\.location\.pathname\+\1\.location\.search===[\w$]+\+"&desktopLanguage=")/g,
      () => { rebound++; return JSON.stringify(frontend); });
    if (next !== content) await writeFile(file, next);
  }
  // The same isEditorStudy guard may be inlined into multiple route chunks.
  assert.ok(rebound > 0, "Missing the exact compiled study editor origin guard");
  return root;
}

export async function editorFingerprint(root) {
  const hash = createHash("sha256");
  const files = (await readdir(root, { recursive: true, withFileTypes: true }))
    .filter(entry => entry.isFile() && /\.(?:html|css|js)$/.test(entry.name))
    .map(entry => path.relative(root, path.join(entry.parentPath, entry.name)))
    .sort();
  assert.ok(files.includes("index.html") && files.includes("research/beam.html"));
  for (const rel of files) {
    const data = await readFile(path.join(root, rel));
    hash.update(JSON.stringify([rel, data.length]) + "\n").update(data);
  }
  return { files: files.length, sha256: hash.digest("hex") };
}

export async function isolatedEditor(home, assets, frontend, proof) {
  const root = await bindEditorOrigin(home, assets, frontend);
  proof.editor = { origin: frontend, original: await editorFingerprint(assets), served: await editorFingerprint(root) };
  assert.equal(proof.editor.original.files, proof.editor.served.files);
  assert.notEqual(proof.editor.original.sha256, proof.editor.served.sha256);
  return root;
}
