// Opt-in test instrumentation. The camera sees only this isolated fixture's pages,
// never the OS desktop, provider configuration, network payloads or user's projects.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

function readPanel() {
  const bar=document.querySelector("[data-stand-follow]");
  if (!bar) return;
  const jobs=bar.querySelector("bdi")?.textContent?.match(/^FEM (\d+)\/(\d+)$/);
  if (!jobs) return;
  const trials=[...document.querySelectorAll("[data-review-trial]")].map(button=>({
    volume:button.querySelector("span").textContent,
    demand:button.querySelector("bdi").textContent,
    status:button.querySelector("strong").textContent,
    passes:button.closest("li").dataset.passing==="true",
  }));
  return {jobs:Number(jobs[1]),total:Number(jobs[2]),trials,
    stage:bar.querySelector("strong").textContent};
}

// Fit the full unmodified page. The separate margin describes test actions
// and data already observed in the editor or the independent readback.
async function compose({image,ms,source,title,detail,progress,transfer,stamp,manual}) {
  const bitmap=await createImageBitmap(await (await fetch("data:image/jpeg;base64,"+image)).blob());
  const canvas=window.canvas??=document.createElement("canvas");
  canvas.width=1920;
  canvas.height=1080;
  const ctx=canvas.getContext("2d");
  const {jobs,total,trials}=progress;
  const ink="#f3f6fc",dim="#a1b3ca",mint="#7ce5c0",blue="#83c5ff",amber="#ffc38a";
  function rect(x,y,w,h,c) { ctx.fillStyle=c;ctx.fillRect(x,y,w,h); }
  function label(x,y,t,size,color=ink,bold=500,max=390) {
    ctx.font=bold+" "+size+"px -apple-system, 'PingFang SC', sans-serif";
    ctx.fillStyle=color;
    ctx.fillText(t,x,y,max);
  }
  rect(0,0,1920,1080,"#0d131e");
  rect(1488,0,432,1080,"#171f2d");
  rect(1488,0,432,5,mint);
  label(18,36,"KYUUBIKI",24,ink,750);
  label(166,36,"/   "+source,22,blue,600);
  label(510,36,"联测排练   ·   模型与桌面通信模拟   /   Lese 与 FEM 实算",20,amber,500,820);
  label(1363,36,new Date(ms).toISOString().slice(14,22),22,mint,600);
  const scale=Math.min(1460/bitmap.width,1010/bitmap.height);
  const w=Math.round(bitmap.width*scale),h=Math.round(bitmap.height*scale);
  ctx.drawImage(bitmap,14+Math.floor((1460-w)/2),55+Math.floor((1010-h)/2),w,h);
  bitmap.close();
  label(1518,55,"01    /    INSTRUMENT STAND",17,mint,650);
  label(1518,117,"三维仪器支架",39,ink,700);
  label(1518,159,"四种载荷下，哪一版过关？",23,dim);
  rect(1518,196,372,1,"#3b4a60");
  label(1518,241,"当前画面    /    "+source,18,blue,600);
  label(1518,294,title,29,ink,700,365);
  detail.forEach((s,i)=>label(1518,337+34*i,s,21,dim,500,368));
  rect(1518,411,372,1,"#3b4a60");
  label(1518,456,"自动任务已确认    /    FEM",18,blue,600);
  label(1518,529,String(jobs).padStart(2,"0"),60,ink,650);
  label(1607,525,"/  "+total,28,dim);
  label(1720,522,"同机双 Agent",20,dim);
  const dx=372/total;
  for (let i=0;i<total;i++) rect(1518+dx*i,554,dx-5,7,i<jobs?mint:"#34455b");
  for (let i=0;i<(manual?1:3);i++) {
    const t=trials[i],y=621+97*i;
    label(1518,y,t?.volume??"#"+(i+1),23,t?ink:dim,650);
    label(1815,y,t?.status??"待核",21,t?(t.passes?mint:amber):dim,600);
    if (t) label(1518,y+33,t.demand,19,dim,500,365);
    rect(1518,y+53,372,1,"#303e52");
  }
  if (manual) {
    label(1518,727,"人工追加    /    "+(manual.confirmed?"1 项已核对":"新工况"),18,blue,600);
    label(1518,775,"顶点 T    "+manual.from+"  →  "+manual.to+" N",25,ink,600);
    if (manual.confirmed) {
      label(1518,819,"应力   "+manual.oldStress+"  →  "+manual.newStress+" MPa",20,amber);
      label(1518,854,"原四项结果保留，自动流程已停止。",19,dim);
    } else label(1518,819,"不计入上面的自动任务。",20,dim);
  }
  label(1518,920,"规划交接    /    模拟",17,blue,600);
  label(1518,962,transfer,24,ink,600,370);
  label(1518,1039,"RUN   "+stamp+"     ·     浏览器联测",17,dim,500);
  return canvas.toDataURL("image/jpeg",.94).split(",")[1];
}

export async function standFilm({browser,folder,hub,workbench,installer,total,calls}) {
  assert.equal(total,12);
  assert.ok(await hub.locator("#assistant-api-key").isHidden());
  const studio=await browser.newContext({offline:true,serviceWorkers:"block"});
  const compositor=await studio.newPage();
  const sources={Hub:hub,Workbench:workbench,Installer:installer};
  const fps=10, marks=[], changes=[], stamp=path.basename(folder).slice(-6);
  const partial=path.join(folder,"work-in-progress.mp4");
  const ff=spawn("ffmpeg",["-loglevel","error","-nostdin","-n","-f","image2pipe",
    "-framerate",String(fps),"-vcodec","mjpeg","-i","pipe:0","-an","-c:v","libx264",
    "-threads","3","-preset","veryfast","-crf","16","-pix_fmt","yuv420p","-movflags","+faststart",partial],
    {stdio:["pipe","ignore","inherit"]});
  let error,ended=false,scene,manual,frames=0,samples=0,maxGap=0,previous=0;
  const exit=once(ff,"close").catch(e=>{error=e;});
  ff.stdin.on("error",e=>{error=e;});
  const epoch=performance.now(),elapsed=()=>Math.round(performance.now()-epoch);
  const show=(source,title,...detail)=>{
    assert.ok(sources[source]);
    scene={source,title,detail};
    marks.push({ms:elapsed(),...scene});
  };
  let progress={jobs:0,total,trials:[],stage:""};
  show("Hub","从载荷和约束出发","测试程序批准一次。","三版设计，每版计算四次。");
  const pump=(async()=>{
    let previousFrame;
    while (!ended && !error) {
      const current=scene, page=sources[current.source];
      const editor=workbench.frames().find(f=>f.url().startsWith("http://127.0.0.1:3000/"));
      if (editor) {
        const value=await editor.evaluate(readPanel).catch(()=>null);
        if (value && value.jobs>=progress.jobs && value.trials.length>=progress.trials.length) {
          assert.equal(value.total,total);
          if (JSON.stringify(value)!==JSON.stringify(progress)) changes.push({ms:elapsed(),...value});
          progress=value;
        }
      }
      const img=await page.screenshot({type:"jpeg",quality:94,timeout:4000});
      const ms=elapsed();
      maxGap=Math.max(maxGap,ms-previous);
      previous=ms;
      const roles=calls.map(c=>c.model==="design-fixture"?"协作":"主规划");
      const transfer=roles.filter((v,i)=>v!==roles[i-1]).join("   →   ") || "等待批准";
      const caption=current.source==="Workbench" && !current.title && progress.stage;
      const picture=await compositor.evaluate(compose,{...current,manual,title:caption||current.title||"打开工作台",
        image:img.toString("base64"),ms,progress,transfer,stamp});
      const data=Buffer.from(picture,"base64");
      // Duplicate only for elapsed wall time when encoding or capture lags.
      const index=Math.round(ms*fps/1000);
      for (;frames<=index;frames++) {
        if (!ff.stdin.write(frames<index && previousFrame ? previousFrame : data))
          await once(ff.stdin,"drain");
      }
      previousFrame=data;
      samples++;
      await delay(Math.max(0,frames*1000/fps-elapsed()-32));
    }
  })().catch(e=>{error=e;});
  async function hold(ms=1500) {
    await delay(ms);
    if (error) throw error;
  }
  async function report() {
    const proof=JSON.parse(await readFile(path.join(folder,"independent.json"),"utf8"));
    assert.equal(proof.meta.jobs,total);
    const page=await studio.newPage();
    const url=pathToFileURL(path.join(folder,"stand-study.html")).href;
    await page.setViewportSize({width:1460,height:1010});
    await page.route("**/*",r=>r.request().url()===url && r.request().isNavigationRequest()
      ? r.continue() : r.abort());
    await page.goto(url);
    sources.HTML=page;
    const chosen=progress.trials[proof.winner-1];
    assert.ok(chosen?.passes);
    show("HTML","离线重开，逐项核对","本轮通过："+chosen.volume,
      "独立枚举最小值："+proof.oracle.best[0].volumeCm3+" cm³");
    await hold(3400);
  }
  return {show,hold,report,operator(value){manual=value;},async close(ok) {
    ended=true;
    await pump;
    ff.stdin.end();
    const code=await exit;
    await studio.close();
    if (!ok) return;
    if (error) throw error;
    assert.equal(code?.[0],0);
    assert.ok(samples>0);
    const final=scene.source==="HTML";
    assert.equal(progress.jobs,final?total:4);
    assert.ok(marks.some(m=>m.source==="Installer"));
    assert.ok(marks.some(m=>m.source==="Workbench"));
    const metadata={scope:"browser fixture, synthetic planning and IPC, real Lese and two local Rust Agents",
      stamp,frames,fps,samples,maxGapMs:maxGap,elapsedMs:previous,marks,changes,manual};
    await writeFile(path.join(folder,"film.json"),JSON.stringify(metadata,null,2)+"\n",{flag:"wx",mode:0o600});
    await rename(partial,path.join(folder,"stand-live.mp4"));
    console.log({frames,fps,samples,maxGap,elapsed:previous});
  }};
}
