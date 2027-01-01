import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const exec=promisify(execFile);
export const leseLock = JSON.parse(await readFile(new URL("../../config/leselang-test-lock.json", import.meta.url), "utf8"));
export const leseWorker = root => path.resolve(root, "target/lean/examples", process.platform === "win32" ? "agent_worker.exe" : "agent_worker");
const digest = async file => createHash("sha256").update(await readFile(file)).digest("hex");

// Inspect the worker's actual resolved packages, not just the version advertised
// by the JS bridge. A second, older VM must not be hidden by the first match.
export function verifyLesePackages(lock, consumer = "worker") {
  const required = {
    worker: ["leselang-vm", "leselang-registered-host", "leselang-tauri-host"],
    desktop: ["leselang-vm", "leselang-registered-host"],
    sdk: ["leselang-vm"],
  }[consumer];
  const packages = lock.split(/^\[\[package\]\]\s*$/m).slice(1)
    .map(p => [p.match(/^name = "([^"]+)"/m)?.[1], p.match(/^version = "([^"]+)"/m)?.[1],
      p.match(/^source = "([^"]+)"/m)?.[1]])
    .filter(([name]) => name?.startsWith("leselang-"));
  for (const name of required) {
    assert.equal(packages.filter(([pkg]) => pkg === name).length, 1, "Expected exactly one " + name);
  }
  for (const [name, version, source] of packages) {
    assert.equal(version, leseLock.projectVersion, name + " differs from the pinned Lese version");
    // The upstream worker uses local crates; the desktop hosts and optional SDK adapter pin Git.
    if (consumer !== "worker") {
      assert.equal(source, "git+" + leseLock.repository + "?rev=" +
        leseLock.revision + "#" + leseLock.revision, name + " differs from the pinned Lese commit");
    }
  }
}

// This is a compatibility lock for opt-in test hosts, not a packaged runtime.
// Compare the emitted modules (including the transitive node transport), not maps or platform binaries.
async function javascriptDigest(dir) {
  const hash = createHash("sha256");
  const files = (await readdir(dir, { recursive: true })).filter(f => f.endsWith(".js"))
    .map(f => f.split(path.sep).join("/")).sort();
  for (const name of files) {
    const source = await readFile(path.join(dir, name), "utf8");
    hash.update(name + "\0").update(source.replace(/\r\n/g, "\n")).update("\0");
  }
  return hash.digest("hex");
}

export async function verifyLeseCheckout(root, entry) {
  const read=(name)=>readFile(path.resolve(root,name),"utf8");
  const git=async(...args)=>(await exec("git",["-C",root,...args])).stdout.trim();
  const dist = path.resolve(root, "packages/javascript/dist");
  if (entry) assert.equal(path.resolve(entry), path.join(dist, "bridge.js"), "Leselang bridge/root mismatch");
  const revision = await git("rev-parse", "HEAD");
  assert.equal(revision, leseLock.revision, "Use the exact Leselang commit in config/leselang-test-lock.json");
  assert.equal(await git("status", "--porcelain", "--untracked-files=normal"), "", "Build from a clean Leselang checkout");
  const meta = JSON.parse(await read("project/version.json"));
  assert.deepEqual([meta.schema_version, meta.project_version, meta.source_revision],
    [1, leseLock.projectVersion, leseLock.sourceRevision], "Leselang project metadata mismatch");
  const {name,version}=JSON.parse(await read("packages/javascript/package.json"));
  assert.deepEqual([name,version], [leseLock.bridgePackage,leseLock.bridgeVersion], "Unexpected bridge package");
  verifyLesePackages(await read("hosts/tauri/Cargo.lock"));
  assert.equal(await javascriptDigest(dist), leseLock.javascriptSha256, "Rebuild all JS bridge modules from the pinned source");
  return { projectVersion:meta.project_version, bridgeVersion:version, revision, dirty:false,
    bridgeSha256:await digest(path.join(dist,"bridge.js")) };
}

export async function describeLeselang(root) {
  const source = await verifyLeseCheckout(root, process.env.KYUUBIKI_LESELANG_BRIDGE_ENTRY);
  const worker = leseWorker(root);
  const catalog=JSON.parse((await exec(worker,["--describe"],{timeout:5000})).stdout);
  assert.deepEqual({ profile:catalog.profile, schema:catalog.schema_version, protocol:catalog.protocol_version,
    catalog:catalog.catalog_version }, leseLock.registered, "Review the Leselang registered-worker catalog before using the new version.");
  for (const [name,params,cap] of [["gui.list",[],"gui.read"],["gui.find",["name"],"gui.read"],
    ["gui.observe",["target"],"gui.read"],["gui.click",["target","expected_revision"],"gui.write"],
    ["gui.set_text",["target","expected_revision","text"],"gui.write"]]) {
    const op=catalog.operations.find(o=>o.name===name);
    assert.equal(op?.required_capability,cap,name);
    assert.deepEqual(op.parameters.filter(p=>p.required).map(p=>p.name),params,name);
  }
  return {...source, profile:catalog.profile, catalogVersion:catalog.catalog_version,
    protocolVersion:catalog.protocol_version, workerSha256:await digest(worker)};
}
