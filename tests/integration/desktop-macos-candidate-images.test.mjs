import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdtemp, readFile, readdir, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);
const root = fileURLToPath(new URL("../../", import.meta.url));
const bundle = path.join(root, "target/desktop-cache/macos/release/bundle");
const enabled = process.platform === "darwin" && process.env.KYUUBIKI_TEST_MACOS_IMAGES === "1";

async function signature(app) {
  await exec("/usr/bin/codesign", ["--verify", "--deep", "--strict", app]);
  const { stderr } = await exec("/usr/bin/codesign", ["-dv", "--verbose=4", app]);
  const cdhash = stderr.match(/^CDHash=([0-9a-f]+)$/m)?.[1];
  assert.ok(cdhash, "missing code-directory digest: " + app);
  return cdhash;
}

test("mounted macOS candidate images contain the signed apps from the assembled set", {
  skip: enabled ? false : "requires a packaged macOS set and KYUUBIKI_TEST_MACOS_IMAGES=1",
}, async t => {
  const names = await readdir(path.join(bundle, "dmg"));
  for (const surface of ["hub", "workbench", "installer"]) {
    const config = JSON.parse(await readFile(path.join(root, "apps", surface + "-gui/src-tauri/tauri.conf.json"), "utf8"));
    const arch = process.arch === "arm64" ? "aarch64" : "x64";
    const name = config.productName + "_" + config.version + "_" + arch + ".dmg";
    assert.ok(names.includes(name), "missing candidate: " + name);
    const dmg = path.join(bundle, "dmg", name);
    await exec("/usr/bin/hdiutil", ["verify", dmg]);
    const expected = await signature(path.join(bundle, "macos", config.productName + ".app"));
    const mount = await mkdtemp(path.join(tmpdir(), "kyuubiki-verify-image-"));
    try {
      await exec("/usr/bin/hdiutil", ["attach", "-readonly", "-nobrowse", "-noautoopen", "-mountpoint", mount, dmg]);
      try {
        const app = path.join(mount, config.productName + ".app");
        const field = async key => (await exec("/usr/bin/plutil", ["-extract", key, "raw", "-o", "-", path.join(app, "Contents/Info.plist")])).stdout.trim();
        assert.equal(await field("CFBundleIdentifier"), config.identifier);
        assert.equal(await field("CFBundleShortVersionString"), config.version);
        const exe = await field("CFBundleExecutable");
        assert.equal(path.basename(exe), exe);
        await exec("/usr/bin/lipo", ["-verify_arch", process.arch === "arm64" ? "arm64" : "x86_64", path.join(app, "Contents/MacOS", exe)]);
        assert.equal(await signature(app), expected);
        const hash = createHash("sha256");
        for await (const bytes of createReadStream(dmg)) hash.update(bytes);
        t.diagnostic(name + " SHA-256 " + hash.digest("hex"));
      } finally { await exec("/usr/bin/hdiutil", ["detach", mount]); }
    } finally { await rmdir(mount); }
  }
});
