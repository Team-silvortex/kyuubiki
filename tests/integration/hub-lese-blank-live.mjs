// Read-only preflight against an isolated, populated editor. The host shell
// is a browser fixture. Stop on reservation: no author, handoff or mutation.
import assert from "node:assert/strict";
import { chromium } from "./desktop-shell-regression.shared.mjs";
import { instrumentRack, trussLeseStudy } from "../../apps/desktop-shared/ui/truss-study.js";
const [origin]=process.argv.slice(2);
const url=new URL(origin);
assert.equal(origin,"http://127.0.0.1:"+url.port);
assert.ok(+url.port>1024 && ![3000,4000,5001,5002].includes(+url.port));
const browser=await chromium.launch({headless:true});
try {
  const page=await browser.newPage({serviceWorkers:"block",viewport:{width:1400,height:920}});
  const parent="http://tauri.localhost";
  let projects=0, blockedTelemetry=0;
  const writes=[],errors=[];
  page.on("pageerror",e=>errors.push(e.name));
  page.on("requestfailed",r=>{ if (r.method()==="GET") errors.push([new URL(r.url()).pathname,r.failure()?.errorText]); });
  page.on("response",r=>{ if(r.status()>=400) errors.push([new URL(r.url()).pathname,r.status()]); });
  await page.route("**/*",async route=>{
    const request=route.request(), dest=new URL(request.url());
    if (request.method()!=="GET") {
      if (request.method()==="POST" && dest.origin===origin && dest.pathname==="/api/v1/security-events") blockedTelemetry++;
      else writes.push(request.method()+" "+dest.pathname);
      return route.abort();
    }
    if (dest.href===parent+"/") return route.fulfill({contentType:"text/html",body:"<!doctype html><body></body>"});
    if (dest.origin!==origin) return route.abort();
    const response=await route.fetch({maxRedirects:0});
    try {
      if (dest.pathname==="/api/v1/projects") projects=(await response.json()).projects.length;
      return await route.fulfill({response});
    } finally { await response.dispose(); }
  });
  await page.goto(parent);
  const outcome=await page.evaluate(({origin,study,brief})=>new Promise(resolve=>{
    const frame=document.createElement("iframe");
    frame.width=1200;
    frame.height=800;
    const probe=setInterval(()=>frame.contentWindow.postMessage({type:study.protocol,operation:"probe"},origin),200);
    let linked=false;
    const timeout=setTimeout(()=>done(linked ? "catalog timeout" : "handshake timeout"),30000);
    function done(state) {
      clearInterval(probe);
      clearTimeout(timeout);
      resolve(state);
    }
    function ready(event) {
      if(event.source!==frame.contentWindow || event.origin!==origin ||
        event.data?.type!==study.protocol || event.data.operation!=="ready" || event.data.verifiedVersions!==true) return;
      linked=true;
      clearInterval(probe);
      window.removeEventListener("message",ready);
      const {port1,port2}=new MessageChannel();
      port1.onmessage=({data})=>{
        if (data?.type==="pause") return;
        const target=data?.offer?.target;
        done(data.type==="reserve" && target?.host==="workbench" && target.object==="blank_truss"
          && data.peers?.length>0 ? "reserved" : data.type);
        port1.close();
      };
      frame.contentWindow.postMessage({type:study.protocol,operation:"begin",approvedAt:Date.now(),language:"en",
        observePause:true,brief},origin,[port2]);
    }
    window.addEventListener("message",ready);
    frame.src=origin+study.path+"&desktopLanguage=en";
    document.body.append(frame);
  }),{origin,study:{protocol:trussLeseStudy.protocol,path:trussLeseStudy.path},brief:instrumentRack()});
  const selection=await page.frames().find(f=>f.url().startsWith(origin+"/research/truss"))?.evaluate(()=>{
    const s=window.__kyuubikiGui?.state();
    return s && {loaded:s.projectCatalogLoaded,project:!!s.selectedProjectId,model:!!s.selectedModelId,version:!!s.selectedVersionId};
  });
  console.log({projects,outcome,selection,writes,blockedTelemetry,errors:errors.slice(0,5)});
  assert.ok(projects>0);
  assert.deepEqual(writes,[]);
  assert.deepEqual(selection,{loaded:true,project:false,model:false,version:false});
  assert.equal(outcome,"reserved");
} finally { await browser.close(); }
