// Opt-in native qualification. Same Rust, Tauri, CSP and static frontend as the
// product, with separate application IDs, a disposable home and one rebound port.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { copyFile, cp, lstat, mkdir, readFile, rename, rmdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { once } from "node:events";
import path from "node:path";
import { promisify } from "node:util";
import { ROOT } from "./desktop-shell-regression.shared.mjs";

const exec = promisify(execFile);
const standard = "http://127.0.0.1:3000";
const read = file => readFile(file, "utf8");

// Activate the three signed test shells through the real installer, not the
// user's Applications directory. Verify the bytes again at the active location.
async function installTrial(home, env, candidates) {
  const installer = path.join(ROOT,"workers/rust/target/debug/kyuubiki-installer");
  const run = async (...args) => (await exec(installer,args,{cwd:home,env,timeout:60_000})).stdout.trim();
  const [version] = new Set(candidates.map(c=>c.version));
  assert.ok(candidates.every(c=>c.version===version));
  assert.match(version,/^\d+\.\d+\.\d+$/);
  const source=path.join(home,"Applications");
  const pkg=path.join(home,"desktop-package");
  await run("prepare-desktop-bundle-set",source,pkg,version,"macos");
  await run("verify-desktop-bundle-set",pkg,"macos");
  const receipt=await run("install-desktop-bundle-set",pkg);
  const root=await run("active-desktop-bundle-root");
  assert.equal(root,path.join(home,"Library/Application Support/kyuubiki/desktop-bundles/versions",version));
  assert.match(receipt,/^generation: 1$/m);
  assert.ok(receipt.includes("version: "+version+"\n"));
  const payloadSha256=receipt.match(/^payload_sha256: ([a-f0-9]{64})$/m)?.[1];
  assert.ok(payloadSha256);
  for (const c of candidates) {
    c.destination=path.join(root,"payload",path.relative(source,c.destination));
    assert.equal(createHash("sha256").update(await readFile(c.destination)).digest("hex"),c.sha256);
    await exec("/usr/bin/codesign",["--verify","--strict",path.dirname(path.dirname(path.dirname(c.destination)))]);
  }
  return {version,payloadSha256,generation:1,installerSha256:createHash("sha256").update(await readFile(installer)).digest("hex")};
}

async function reboundViewer(ui, frontend, api) {
  const entry=path.join(ui,"app.js");
  const body=await read(entry);
  const line='const environment = await invokeTauri("workbench_environment");';
  assert.equal(body.split(line).length,2);
  assert.equal(api,"http://127.0.0.1:"+new URL(api).port);
  for(const url of [frontend,api]) {
    const port=Number(new URL(url).port);
    assert.ok(port>1024 && ![3000,4000,5001,5002].includes(port));
  }
  await writeFile(entry,body.replace(line,line+"\n  Object.assign(environment,"+
    JSON.stringify({workbench_url:frontend,orchestrator_url:api})+");")
    .replaceAll(standard,frontend).replaceAll("http://127.0.0.1:4000",api));
}

export async function buildStudyCandidate(home, product, frontend, env, reopenApi, operator, trialId,
  target = path.join(ROOT,"target/desktop-cache/macos")) {
  const slug = product.toLowerCase();
  const location = path.join(ROOT,"apps",slug+"-gui");
  const name = "Kyuubiki "+product;
  const config = JSON.parse(await read(path.join(location,"src-tauri/tauri.conf.json")));
  const contents = path.join(home,"Applications",name+".app","Contents");
  const exe = "kyuubiki-"+slug+"-gui";
  const destination = path.join(contents,"MacOS",exe);
  const id = config.identifier+".trial"+(trialId??path.basename(home).split("-").at(-1).toLowerCase());
  const app = config.app;
  const main = app.windows[0];
  main.title = name+" Study Trial";
  main.incognito = true;
  const options = {identifier:id,app};
  if (product==="Hub") assert.ok(app.security.csp.includes("frame-src 'none'"));
  if (product==="Workbench") {
    assert.ok(app.security.csp.includes(standard));
    app.security.csp=app.security.csp.replaceAll(standard,frontend);
    const ui = path.join(home,slug+"-ui");
    await cp(path.join(location,"ui"),ui,{recursive:true,filter:async p=>!(await lstat(p)).isSymbolicLink()});
    // Every study frame uses the native journal, even without a second,
    // installed viewer. Bind both message receivers to the same single origin.
    const receivers=["study-window.js","shared/checkpoint-recovery-bridge.js"];
    if (operator) receivers.push("shared/store-download-bridge.js","shared/direct-execution-journal-bridge.js");
    for (const receiver of receivers) {
      const file=path.join(ui,receiver);
      const source=await read(file);
      assert.equal(source.split(standard).length,2,receiver);
      await writeFile(file,source.replace(standard,frontend));
    }
    if (reopenApi) await reboundViewer(ui,frontend,reopenApi);
    options.build = {frontendDist:ui};
  }

  console.log("Building",name,config.version);
  await exec("cargo",["build","--manifest-path",path.join(location,"src-tauri/Cargo.toml"),
    "--target-dir",target,"--release","--features","tauri/custom-protocol","--offline","--locked"],
    {timeout:300000,env:{PATH:process.env.PATH,HOME:process.env.HOME,LANG:"en_US.UTF-8",
      TAURI_CONFIG:JSON.stringify(options)}});
  await mkdir(path.dirname(destination),{recursive:true});
  await copyFile(path.join(target,"release",exe),destination);
  const plist = path.join(contents,"Info.plist");
  await writeFile(plist, JSON.stringify({
    CFBundleIdentifier:id,CFBundleName:name,CFBundleExecutable:exe,CFBundlePackageType:"APPL",
    CFBundleShortVersionString:config.version,CFBundleVersion:config.version,
    NSHighResolutionCapable:true, LSEnvironment:env,
  }),{flag:"wx"});
  await exec("/usr/bin/plutil",["-convert","xml1",plist]);
  await exec("/usr/bin/codesign",["--force","--sign","-",path.dirname(contents)]);
  await exec("/usr/bin/codesign",["--verify","--strict",path.dirname(contents)]);
  return {destination,id,product,version:config.version,sha256:createHash("sha256").update(await readFile(destination)).digest("hex")};
}

// Only inspect executables in this disposable, unique application root.
async function trialPids(destination) {
  const escaped=destination.replace(/^\/private\/var\//,"/var/").replace(/[.*+?^$()|[\]{}\\]/g,"\\$&");
  try {
    const {stdout}=await exec("/usr/bin/pgrep",["-f","^(/private)?"+escaped+"( |$)"]);
    return stdout.trim().split(/\s+/).map(Number).filter(pid=>Number.isSafeInteger(pid) && pid>1);
  } catch(e) { if (e.code===1) return []; throw e; }
}

// A normal sign-in session is opt-in for manual BYOK trials. Use only the
// existing paired debug location so Hub never falls back to /Applications.
async function stageLoginTrial(home,candidates) {
  const folder=path.join(ROOT,"target/desktop-cache/macos/debug/bundle/macos");
  const source=path.join(home,"Applications");
  await mkdir(path.dirname(folder),{recursive:true});
  await mkdir(folder,{mode:0o700}); // fail if any other build already owns it
  const staged=[];
  async function restore() {
    for(const {product,destination} of staged) {
      const name="Kyuubiki "+product+".app";
      assert.deepEqual(await trialPids(destination),[]);
      await rename(path.join(folder,name),path.join(source,name));
    }
    await rmdir(folder);
  }
  try {
    for(const item of candidates) {
      const name="Kyuubiki "+item.product+".app";
      await rename(path.join(source,name),path.join(folder,name));
      item.destination=path.join(folder,path.relative(source,item.destination));
      staged.push(item);
      assert.equal(createHash("sha256").update(await readFile(item.destination)).digest("hex"),item.sha256);
    }
  } catch(error) {await restore();throw error;}
  return restore;
}

export async function openTrial(home,{frontend,api,ports,replacement,installed},
  {install=false, checkpointOwner=false,loginSession=false,trialId}={}) {
  assert.equal(process.platform,"darwin");
  if (checkpointOwner) assert.ok(install && !installed && !replacement);
  const entry=installed || checkpointOwner ? "Workbench" : "Hub";
  if (installed) assert.ok(install && !replacement);
  if (loginSession) assert.ok(!install && !replacement && !checkpointOwner && process.env.HOME && process.stdin.isTTY);
  // Launch Services caches the bundle ID at the paired debug path. Rebuilds
  // may keep a previous isolated trial identity, never a product identifier.
  if (trialId!==undefined) assert.ok(loginSession && /^[a-z0-9]{6}$/.test(trialId));
  assert.ok(/^http:\/\/127\.0\.0\.1:\d+$/.test(frontend) && frontend!==standard);
  const port=Number(new URL(frontend).port);
  assert.ok(port>1024 && ![3000,4000,5001,5002].includes(port));
  const env = {HOME:home,LANG:"en_US.UTF-8",KYUUBIKI_DESKTOP_SOURCE_MODE:"1",
    KYUUBIKI_RUNTIME_STATE_ROOT:path.join(home,"state"),KYUUBIKI_AGENT_DISCOVERY:"static",
    KYUUBIKI_FRONTEND_PORT:new URL(frontend).port,KYUUBIKI_ORCHESTRATOR_PORT:new URL(api).port,
    KYUUBIKI_AGENT_ENDPOINTS:ports.map(port=>"127.0.0.1:"+port).join(",")};
  const candidates = [], children = [];
  let installerEnv,restore;
  const windows=async()=>{
    const visible={};
    for (const {product,destination} of candidates) {
      const pids=await trialPids(destination);
      if (pids.length) visible[product]=pids;
    }
    return visible;
  };
  const close = async () => {
    for (const {product,destination} of candidates) {
      if (product==="Hub") continue;
      for (const pid of await trialPids(destination)) {
        try { process.kill(pid,"SIGTERM"); } catch (error) { if (error.code!=="ESRCH") throw error; }
      }
    }
    for (const child of children.reverse()) {
      if (!child.pid || child.exitCode!==null || child.signalCode!==null) continue;
      const end=once(child,"exit");
      child.kill("SIGTERM");
      const timer=setTimeout(()=>child.kill("SIGKILL"),5000);
      try {await end;} finally {clearTimeout(timer);}
    }
    if (restore) {
      for (let i=0;i<80 && Object.keys(await windows()).length;i++)
        await new Promise(resolve=>setTimeout(resolve,50));
      await restore();
    }
  };
  try {
    for (const product of ["Installer","Workbench","Hub"]) {
      let target=env;
      if (product==="Installer" && replacement) {
        assert.ok(install && ports.length===2);
        target={...env,KYUUBIKI_AGENT_ENDPOINTS:[ports[0],replacement.port].map(p=>"127.0.0.1:"+p).join(",")};
        installerEnv=target;
      }
      candidates.push(await buildStudyCandidate(home,product,frontend,target,install?api:null,Boolean(installed),trialId));
    }
    if (loginSession) restore=await stageLoginTrial(home,candidates);
    const installation=install ? await installTrial(home,env,candidates) : undefined;
    // An app launched via 'open' can inherit the Hub's pool instead of the
    // bundle default. Exercise the real, already-open Installer case with an
    // independently configured pool and require the same process to sign off.
    if (installerEnv) {
      const {destination}=candidates.find(c=>c.product==="Installer");
      const child=spawn(destination,[],{cwd:home,stdio:"ignore",env:{...installerEnv,PATH:process.env.PATH}});
      children.push(child);
      await once(child,"spawn");
      assert.deepEqual(await trialPids(destination),[child.pid]);
      installation.preopenedInstallerPid=child.pid;
    }
    for (const {destination,id,product} of candidates) {
      if (product!==entry) continue;
      const entryEnv={...env,PATH:process.env.PATH};
      if (loginSession) entryEnv.HOME=process.env.HOME;
      const child=spawn(destination,[],{cwd:home,stdio:"ignore",env:entryEnv});
      children.push(child);
      await once(child,"spawn");
      console.log(id,child.pid);
    }
    async function restartWorkbench(onExit) {
      assert.ok(installation && typeof onExit==="function");
      const {destination,sha256}=candidates.find(c=>c.product==="Workbench");
      const old=await trialPids(destination);
      assert.equal(old.length,1,"only one owned Workbench can be interrupted");
      const killed=Date.now();
      process.kill(old[0],"SIGKILL");
      for (let i=0;i<80 && (await trialPids(destination)).length;i++) {
        await new Promise(r=>setTimeout(r,50));
      }
      assert.deepEqual(await trialPids(destination),[]);
      await onExit();
      assert.equal(createHash("sha256").update(await readFile(destination)).digest("hex"),sha256);
      const child=spawn(destination,[],{cwd:home,stdio:"ignore",env:{...env,PATH:process.env.PATH}});
      children.push(child);
      await once(child,"spawn");
      assert.notEqual(child.pid,old[0]);
      return {old:old[0],killed,reopened:Date.now(),pid:child.pid,sha256};
    }
    async function secondWorkbench() {
      assert.ok(installation && (installed || checkpointOwner) && entry==="Workbench");
      const {destination,sha256}=candidates.find(c=>c.product==="Workbench");
      const before=await trialPids(destination);
      assert.equal(before.length,1);
      assert.equal(createHash("sha256").update(await readFile(destination)).digest("hex"),sha256);
      const child=spawn(destination,[],{cwd:home,stdio:"ignore",env:{...env,PATH:process.env.PATH}});
      children.push(child);
      await once(child,"spawn");
      assert.deepEqual(new Set(await trialPids(destination)),new Set([...before,child.pid]));
      return child.pid;
    }
    return {close,windows,installation,restartWorkbench,secondWorkbench,builds:candidates.map(({id,sha256,product})=>({id,sha256,product,
      ...(product===entry && {pid:children.at(-1).pid})}))};
  } catch(error) {await close(); throw error;}
}
