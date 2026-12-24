// Native GUI trial support only. No store account, service manager or live user installation.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { ROOT } from "./desktop-shell-regression.shared.mjs";

const installer=path.join(ROOT,"workers/rust/target/debug/kyuubiki-installer");
const template=path.join(ROOT,"workers/rust/templates/operator-crate-template");
const exec=promisify(execFile);
const hash=async file=>createHash("sha256").update(await readFile(file)).digest("hex");
export const dataRoot=home=>path.join(home,"Library/Application Support/kyuubiki");

async function invoke(home,...args) {
  assert.equal(process.platform,"darwin");
  const temp=await realpath(os.tmpdir());
  const relative=path.relative(temp,await realpath(home));
  assert.match(relative,/^kyuubiki-study-(?:native-[\w]{6}|[\w]{6}\/owned-live-agent)$/);
  const env={HOME:home,TMPDIR:home,LANG:"en_US.UTF-8",PATH:process.env.PATH};
  const request=typeof args.at(-1)==="object" ? args.pop() : undefined;
  const result=exec(installer,args,{cwd:home,env,timeout:30000});
  if(request)result.child.stdin.end(JSON.stringify(request));
  return (await result).stdout.trim();
}

// Only accept an explicitly pinned, locally built Linux test pair. This tests
// the file handoff to Installer, NOT catalog authorization or signature review.
export function operatorTrialPeer(args) {
  if (args.length===1 && args[0]==="--installed")return null;
  assert.equal(args.length,6,"--installed-linux <forward-port> <agent-sha256> <files-root> <manifest-sha256> <library-sha256>");
  const [mode,port,sha256,source,manifest,library]=args;
  assert.equal(mode,"--installed-linux");
  assert.match(port,/^[1-9][0-9]{3,4}$/);
  for (const digest of [sha256,manifest,library])assert.match(digest,/^[a-f0-9]{64}$/);
  return {port:Number(port),sha256,source:path.resolve(source),manifest,library};
}

export async function stageForEditor(home,{source,manifest,library}) {
  const platform="linux-x86_64";
  assert.equal(await realpath(source),source);
  assert.ok((await lstat(path.join(source,platform))).isDirectory());
  const files=[];
  for (const [name,sha256,limit] of [["kyuubiki-operator.json",manifest,65536],["operator.so",library,32*1024*1024]]) {
    const relative=platform+"/"+name;
    const file=path.join(source,relative);
    const stat=await lstat(file);
    assert.ok(stat.isFile() && stat.size>0 && stat.size<=limit);
    assert.equal(await hash(file),sha256);
    files.push({path:relative,size_bytes:stat.size,sha256});
  }
  const request={schema_version:"kyuubiki.store-operator-install/v1",
    package_id:"operator.template.summary",package_version:"0.1.0",platform,files};
  const staged=JSON.parse(await invoke(home,"stage-store-operator-variant",source,request));
  assert.equal(staged.schema_version,"kyuubiki.operator-variant/v1");
  assert.equal(staged.platform,platform);
  assert.equal(staged.package.package_id,request.package_id);
  assert.equal(staged.package.package_version,request.package_version);
  assert.equal(staged.package.manifest_sha256,manifest);
  assert.equal(staged.package.entrypoint_sha256,library);
  assert.equal(staged.size_bytes,files[1].size_bytes);
  assert.equal(JSON.parse(await invoke(home,"operator-package-status")).installed_package_count,0);
  return staged;
}

async function cancellationFixture(home) {
  const source=path.join(home,"delayed-summary");
  await mkdir(source);
  const manifest=JSON.parse(await readFile(path.join(template,"kyuubiki-operator.json"),"utf8"));
  manifest.entrypoint="delayed.dylib";
  manifest.operators[0].entry_symbol="run_delayed_template_json";
  const deps=path.join(template,"target/debug");
  await exec("rustc",["--edition=2024","--crate-type=cdylib","-L","dependency="+path.join(deps,"deps"),
    "--extern","kyuubiki_operator_template="+path.join(deps,"libkyuubiki_operator_template.rlib"),
    path.join(ROOT,"workers/rust/crates/cli/tests/fixtures/operator_delayed_template.rs"),
    "-o",path.join(source,manifest.entrypoint)],{timeout:30000});
  await writeFile(path.join(source,"kyuubiki-operator.json"),JSON.stringify(manifest),{flag:"wx"});
  return source;
}

export async function installForEditor(home,source=template) {
  const library=path.join(source,source===template?"target/debug/libkyuubiki_operator_template.dylib":"delayed.dylib");
  assert.ok((await lstat(library)).isFile());
  const status=async()=>JSON.parse(await invoke(home,"operator-package-status"));
  const clean=await status();
  assert.equal(clean.store_root,path.join(dataRoot(home),"operator-packages"));
  assert.equal(clean.installed_package_count,0);
  const receipt=JSON.parse(await invoke(home,"install-operator-package",source));
  assert.equal(receipt.package_id,"operator.template.summary");
  assert.equal(receipt.manifest_sha256,await hash(path.join(source,"kyuubiki-operator.json")));
  assert.equal(receipt.entrypoint_sha256,await hash(library));
  assert.deepEqual((await status()).installed_packages,[receipt]);
  return {receipt,packages:clean.packages_root};
}

export async function installForAgent(home,binary,{delayed=false}={}) {
  const version=JSON.parse(await readFile(path.join(ROOT,"apps/workbench-gui/src-tauri/tauri.conf.json"),"utf8")).version;
  const root=path.join(home,"agent-package");
  await invoke(home,"prepare-agent-update",binary,root,version,"macos");
  const installed=await invoke(home,"install-agent-update",root);
  assert.match(installed,/^generation: 1$/m);
  const active=await invoke(home,"active-agent-binary");
  const relative=path.relative(await realpath(path.join(dataRoot(home),"agent")),await realpath(active));
  assert.ok(relative && !relative.startsWith("..") && !path.isAbsolute(relative));
  const digest=await hash(active);
  assert.equal(digest,await hash(binary));
  const source=delayed?await cancellationFixture(home):template;
  return {active,version,digest,source,...await installForEditor(home,source)};
}

export async function pending(home) {
  try {
    const file=path.join(dataRoot(home),"desktop-direct-execution.json");
    const log=JSON.parse(await readFile(file,"utf8"));
    assert.equal(log.version,1);
    return log.pending;
  } catch(e) {
    if (e.code!=="ENOENT") throw e;
    return [];
  }
}

// Read-only native gateway inspection. Never submit a task to manufacture a receipt.
export async function inspectTrialExecution(suite,handle,target=0) {
  assert.equal(handle.endpoint,"127.0.0.1:"+suite.ports[target]);
  assert.equal(handle.study_kind,"operator_task");
  assert.match(handle.execution_id,/^[0-9a-f]{32}$/);
  assert.match(handle.store_id,/^[0-9a-f]{32}$/);
  const response=await fetch(suite.frontend+"/api/direct-mesh/tasks/inspect",{
    method:"POST",redirect:"error",signal:AbortSignal.timeout(5000),
    headers:{"Content-Type":"application/json",Origin:suite.frontend},
    body:JSON.stringify({execution_id:handle.execution_id,expected_store_id:handle.store_id,endpoints:[handle.endpoint]})
  });
  assert.equal(response.status,200);
  const {execution,endpoint,gateway_runtime}=await response.json();
  assert.equal(gateway_runtime,"rust-native");
  assert.equal(endpoint,handle.endpoint);
  assert.equal(execution.execution_id,handle.execution_id);
  assert.equal(execution.store_id,handle.store_id);
  return execution;
}

export async function observeExecution(suite,handle,expected=suite.installed.receipt,target=0) {
  const execution=await inspectTrialExecution(suite,handle,target);
  assert.equal(execution.status,"completed");
  assert.equal(execution.response.ok,true);
  const {operator_package_execution:run,provenance_receipt:proof,result}=execution.response.result;
  assert.equal(run.entrypoint_sha256,expected.entrypoint_sha256);
  assert.equal(run.integrity_verified,true);
  assert.equal(run.isolation.mode,"per_call_process");
  assert.equal(proof.operator_id,"extract.template_summary");
  assert.equal(proof.lineage.digest_verified,true);
  assert.match(proof.task_digest,/^[a-f0-9]{64}$/);
  assert.ok(proof.task_id);
  assert.equal(result.summary.count,3);
  assert.equal(result.summary.max,8);
  assert.equal(result.summary.sum,14);
  return {id:execution.execution_id,store:execution.store_id,task:proof.task_id,digest:proof.task_digest,
    operator:proof.operator_id,library:run.entrypoint_sha256,sum:result.summary.sum,mode:run.isolation.mode,
    responseSha256:createHash("sha256").update(JSON.stringify(execution.response)).digest("hex")};
}
