// Exercise the same write journal and offline report gate in every browser study.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { ROOT } from "./desktop-shell-regression.shared.mjs";

const exec=promisify(execFile);

export async function inspectEditor({workbench,frontend,windows,errors,calls,solvers,separateModels=false,manual}) {
  const writes=[],total=solvers.length;
  // Preserve the editor origin without ever touching the regular :3000 service.
  const checkpoints=[];
  await workbench.route("http://127.0.0.1:3000/**",async route=>{
    const req=route.request(),url=new URL(req.url());
    try {
      assert.ok(!req.headers().authorization && !req.postData()?.includes("test-session-only"));
      if (!["GET","HEAD"].includes(req.method()) && url.pathname!=="/api/v1/security-events") {
        manual?.checkRequest?.(req,url.pathname);
        const i=writes.length;
        const create=i===1 || (separateModels && i<total*2 && i%2===1);
        const expected=i===0?/^projects$/:create?/^projects\/[\w-]+\/models$/:
          i===total*2+1?/^projects\/[\w-]+\/lese$/:i%2===0?null:
          /^models\/[\w-]+\/versions\/after\/[\w-]+$/;
        assert.ok(calls.length>0 && i<=total*2+1 && url.pathname.startsWith("/api/v1/"));
        if (expected) assert.match(url.pathname.slice(8),expected);
        else {
          const slug=solvers[i/2-1].replace(/^solve_/,"").replaceAll("_","-");
          assert.equal(url.pathname,"/api/v1/fem/"+slug+"/jobs");
        }
        if (i%2===1 && i<total*2) {
          const pending=[...windows.journal.pending.values()];
          assert.equal(pending.length,1);
          const {intent}=pending[0];
          assert.equal(intent.operation,create?"model":"version");
          assert.equal(intent.parentId,url.pathname.split("/")[4]);
          assert.equal(intent.requestId,req.postDataJSON().request_id);
          checkpoints.push(intent);
        }
        writes.push(url.pathname);
      }
      const response=await route.fetch({url:frontend+url.pathname+url.search,maxRedirects:0});
      try { await route.fulfill({response}); } finally {await response.dispose();}
    } catch (e) {
      errors.push(url.pathname+": "+e.message.slice(0,200));
      await route.abort().catch(()=>{});
    }
  });
  return {writes,checkpoints};
}

export async function exportAndReopen(folder,api) {
  const rel=path.relative(ROOT,folder);
  await exec("cargo",["test","--locked","--offline","--target-dir","target/desktop-cache/macos",
    "--manifest-path","apps/hub-gui/src-tauri/Cargo.toml","native_export_from_study_receipts","--","--ignored"],
    {cwd:ROOT,env:{...process.env,KYUUBIKI_STUDY_RUN:path.basename(folder),CARGO_PROFILE_TEST_DEBUG:"0",CARGO_INCREMENTAL:"0"}});
  const {stdout}=await exec(process.execPath,["tests/integration/hub-lese-reopen.mjs",rel,api],{cwd:ROOT});
  console.log(stdout);
}
