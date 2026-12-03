import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const exec=promisify(execFile);
export async function describeLeselang(root) {
  const worker=path.resolve(root,"target/lean/examples/agent_worker");
  const read=(name)=>readFile(path.resolve(root,name),"utf8");
  const git=async(...args)=>(await exec("git",["-C",root,...args])).stdout.trim();
  const digest=async file=>createHash("sha256").update(await readFile(file)).digest("hex");
  const readme=await read("README.md");
  const projectVersion=readme.match(/\bProject version (\d+\.\d+\.\d+)\b/i)?.[1];
  const {name,version}=JSON.parse(await read("packages/javascript/package.json"));
  const catalog=JSON.parse((await exec(worker,["--describe"],{timeout:5000})).stdout);
  assert.ok(projectVersion,"Cannot identify upstream project version; review the compatibility baseline.");
  assert.equal(name,"@leselang/bridge");
  assert.deepEqual([catalog.profile,catalog.schema_version,catalog.protocol_version,catalog.catalog_version],
    ["javascript.registered",1,1,1],"Review the Leselang registered-worker catalog before using the new version.");
  for (const [name,params,cap] of [["gui.find",["name"],"gui.read"],["gui.observe",["target"],"gui.read"],
    ["gui.click",["target","expected_revision"],"gui.write"]]) {
    const op=catalog.operations.find(o=>o.name===name);
    assert.equal(op?.required_capability,cap,name);
    assert.deepEqual(op.parameters.filter(p=>p.required).map(p=>p.name),params,name);
  }
  // A checkout may have uncommitted bridge work. Do not attribute those binaries to a release tag.
  return {projectVersion,bridgeVersion:version,revision:await git("rev-parse","HEAD"),
    dirty:Boolean(await git("status","--porcelain")),profile:catalog.profile,catalogVersion:catalog.catalog_version,
    protocolVersion:catalog.protocol_version,workerSha256:await digest(worker),
    bridgeSha256:await digest(path.resolve(root,"packages/javascript/dist/bridge.js"))};
}
