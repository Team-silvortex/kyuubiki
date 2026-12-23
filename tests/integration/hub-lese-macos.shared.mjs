// Opt-in native qualification. Same Rust, Tauri, CSP and static frontend as the
// product, with separate application IDs, a disposable home and one rebound port.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { copyFile, cp, lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { once } from "node:events";
import path from "node:path";
import { promisify } from "node:util";
import { ROOT } from "./desktop-shell-regression.shared.mjs";

const exec = promisify(execFile);
const standard = "http://127.0.0.1:3000";
const read = file => readFile(file, "utf8");

async function candidate(home, product, frontend, env) {
  const slug = product.toLowerCase();
  const location = path.join(ROOT,"apps",slug+"-gui");
  const name = "Kyuubiki "+product;
  const config = JSON.parse(await read(path.join(location,"src-tauri/tauri.conf.json")));
  const contents = path.join(home,"Applications",name+".app","Contents");
  const exe = "kyuubiki-"+slug+"-gui";
  const destination = path.join(contents,"MacOS",exe);
  const id = config.identifier+".trial"+path.basename(home).split("-").at(-1).toLowerCase();
  const app = config.app;
  const main = app.windows[0];
  main.title = name+" Study Trial";
  main.incognito = true;
  const options = {identifier:id,app};
  if (product==="Hub") {
    assert.ok(app.security.csp.includes(standard+"/research/truss"));
    app.security.csp=app.security.csp.replaceAll(standard,frontend);
    const ui = path.join(home,"hub-ui");
    await cp(path.join(location,"ui"),ui,{recursive:true,filter:async p=>!(await lstat(p)).isSymbolicLink()});
    const channel = path.join(ui,"hub-study-channel.js");
    const body = await read(channel);
    assert.equal(body.split(standard).length,2);
    await writeFile(channel,body.replace(standard,frontend));
    options.build = {frontendDist:ui};
  }
  const target = path.join(ROOT,"target/desktop-cache/macos");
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
  return {destination,id,sha256:createHash("sha256").update(await readFile(destination)).digest("hex")};
}

export async function openTrial(home,{frontend,api,ports}) {
  assert.equal(process.platform,"darwin");
  assert.ok(/^http:\/\/127\.0\.0\.1:\d+$/.test(frontend) && frontend!==standard);
  const env = {HOME:home,LANG:"en_US.UTF-8",KYUUBIKI_DESKTOP_SOURCE_MODE:"1",
    KYUUBIKI_RUNTIME_STATE_ROOT:path.join(home,"state"),KYUUBIKI_AGENT_DISCOVERY:"static",
    KYUUBIKI_FRONTEND_PORT:new URL(frontend).port,KYUUBIKI_ORCHESTRATOR_PORT:new URL(api).port,
    KYUUBIKI_AGENT_ENDPOINTS:ports.map(port=>"127.0.0.1:"+port).join(",")};
  const candidates = [], children = [];
  const close = async () => {
    for (const child of children.reverse()) {
      if (!child.pid || child.exitCode!==null || child.signalCode!==null) continue;
      const end=once(child,"exit");
      child.kill("SIGTERM");
      const timer=setTimeout(()=>child.kill("SIGKILL"),5000);
      try {await end;} finally {clearTimeout(timer);}
    }
  };
  try {
    for (const product of ["Installer","Hub"]) candidates.push(await candidate(home,product,frontend,env));
    for (const {destination,id} of candidates) {
      const child=spawn(destination,[],{cwd:home,stdio:"ignore",env:{...env,PATH:process.env.PATH}});
      children.push(child);
      await once(child,"spawn");
      console.log(id,child.pid);
    }
    return {close,builds:candidates.map(({id,sha256},i)=>({id,sha256,pid:children[i].pid}))};
  } catch(error) {await close(); throw error;}
}
