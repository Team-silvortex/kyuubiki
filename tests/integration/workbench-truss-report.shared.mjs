import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { launchStudyBrowser } from "./hub-research.shared.mjs";
import { checkEvidence } from "./workbench-truss-evidence.shared.mjs";

const text = x=>String(x).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
const num = (x,n=4)=>x.toFixed(n);
const seconds = ms=>num(ms/1000,1)+" s";
const styles = `
:root{color-scheme:dark;--bg:#11171c;--panel:#192229;--ink:#eaf3f9;--sub:#aabac6;--accent:#76d5ed;--ok:#8ce2b1;--edge:#33424c}
*{box-sizing:border-box}body{margin:0;background:linear-gradient(150deg,#1b313d 0,transparent 400px),var(--bg);color:var(--ink);font:15px/1.65 "Avenir Next","PingFang SC","Microsoft YaHei",sans-serif}
main{width:min(1120px,92vw);margin:auto;padding:40px 0}header,section,figure{margin:0 0 26px}
header{border-bottom:1px solid var(--edge);padding-bottom:16px}
header>strong{font:600 13px/1.2 Menlo,monospace;letter-spacing:.15em;color:var(--accent)}
h1{font-size:clamp(24px,4vw,42px);line-height:1.2;margin:15px 0 8px}
h2{font-size:19px;letter-spacing:.02em;margin:0 0 10px}p,figcaption{color:var(--sub);margin:7px 0}
small,code,pre{overflow-wrap:anywhere}code,pre{font:13px/1.65 Menlo,monospace}pre{white-space:pre-wrap}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(215px,100%),1fr));gap:10px}
.grid div,.scroll,details,img{border:1px solid var(--edge);border-radius:6px;background:var(--panel)}
.grid div{padding:14px 16px;color:var(--sub);font-size:14px}.grid b{font-size:22px;display:block;color:var(--ink)}
.scroll{overflow:auto}table{width:100%;border-collapse:collapse;white-space:nowrap;font-variant-numeric:tabular-nums}
td,th{padding:9px 14px;text-align:right}td:first-child,th:first-child{text-align:left}th{font-weight:500;color:var(--sub)}
td{border-top:1px solid var(--edge)}.best{background:#21413f}.yes{color:var(--ok)}.no{color:#ffb58d}
details{padding:9px 14px;margin-top:8px}summary{cursor:pointer;color:var(--accent);overflow-wrap:anywhere}
img{width:100%;height:auto;display:block}footer{font-size:13px;color:var(--sub);overflow-wrap:anywhere}
@media print{body{background:white;color:black}*{color:black!important;background:white!important}figure,tr{break-inside:avoid}}
`;

function html(e,shot) {
  const {doc,jobs,agents,elapsedMs,modelMs,maxError,uniform,rejected,scripts,input,output,bundle} = e;
  const {brief,designs,best,modelCalls,profile,worker} = doc;
  const winner = designs[best-1], first = designs[0], last = designs.at(-1);
  const firstPass = designs.find(d=>d.pass);
  const delta = winner && 100*(1-winner.volumeCm3/firstPass.volumeCm3);
  const kpi = (key,value)=>`<div>${key}<b>${text(value)}</b></div>`;
  const table = (heads,body)=>`<div class="scroll"><table><thead><tr>${heads.map(s=>"<th>"+s+"</th>").join("")}</tr></thead><tbody>${body}</tbody></table></div>`;
  const trials = designs.map(d=>`<tr class="${d===winner?"best":""}" data-round="${d.number}">
    <td># ${d.number} ${d===winner?" · 推荐":""}</td><td>${num(d.volumeCm3,3)}</td>
    <td>${num(d.maxMm,6)}</td><td>${num(d.peakMPa,4)}</td>
    <td class="${d.pass?"yes":"no"}">${d.pass?"达标":"超限"}</td>
    <td>${d.results[0].version}–${d.results.at(-1).version}</td></tr>`).join("");
  const cases = designs.flatMap(d=>d.results.map((r,k)=>`<tr data-job="${text(r.jobId)}">
    <td>${d.number} / ${k+1}</td><td>${brief.forcesN[k].join(", ")}</td>
    <td>${num(r.maxMm,6)}</td><td>${num(r.peakMPa,5)}</td><td>B${r.criticalBar}</td>
    <td>${r.energyJ.toExponential(5)}</td><td>V${r.version} · ${text(r.jobId)}</td></tr>`)).join("");
  const bars = first.design.bars.map(([i,j],index)=>`<tr><td>B${index}</td><td>N${i} → N${j}</td>
    ${designs.map(d=>`<td>${d.design.bars[index][2]}</td>`).join("")}</tr>`).join("");
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>仪器支架 · Kyuubiki 自主建模实验</title><style>${styles}</style></head>
    <body><main><header><strong>KYUUBIKI / WORKBENCH · LESE ${text(worker.projectVersion)}</strong>
    <h1>仪器支架 · 从空白工程到截面优化</h1>
    <p>本机模型 API · ${text(profile.model)} · ${text(profile.quantization)} · ${agents.length} 个实际执行的本机 Rust Agent</p>
    <p>任务给定安装点、支座、材料和载荷。模型编写 Lese，选择连杆、修改截面、读取结果并选出已验证方案。工作台负责版本保存、逐工况求解和回读。</p></header>
    <section class="grid">
    ${kpi("核对完成",jobs+" / "+jobs+" 工况")}
    ${kpi("达标方案",designs.filter(d=>d.pass).length+" / "+designs.length)}
    ${kpi("已测最低达标体积",winner?"#"+best+" · "+num(winner.volumeCm3,2)+" cm³":"未找到")}
    ${kpi("相比首个达标方案节材",winner?num(delta,2)+"%":"不适用")}
    </section>
    <section><h2>设计比较</h2>
    <p>跨度 ${brief.spanMm} mm · 弹性模量 ${brief.modulusGPa} GPa · 全部工况均需满足 |u| ≤ ${brief.displacementMm} mm 和 |σ| ≤ ${brief.stressMPa} MPa。</p>
    ${brief.sectionStockMm2?"<p>模拟备料规格（mm²）："+brief.sectionStockMm2.join(" · ")+"。只允许采用表内截面。</p>":""}
    ${table(["方案","体积 cm³","峰值位移 mm","峰值应力 MPa","检查","保存版本"],trials)}
    <p>${first.pass?"首轮达标。":"首轮不达标，体积对比不能当作同等性能下的减重。"} 仅比较已算方案，不是全局最优。二维线弹性铰接桁架未验证屈曲、连接、制造公差或实物安全。</p>
    <p>事后对照：固定模型选定的拓扑，所有杆同截面时，线性缩放得到最低面积 ${num(uniform.areaMm2,4)} mm²。
    ${uniform.withinRange ? "对应体积 "+num(uniform.volumeCm3,3)+" cm³。"+(winner?
      "推荐体积是这一对照的 "+num(winner.volumeCm3/uniform.volumeCm3,3)+" 倍。":"") : "超出允许的截面范围。"}
    此项是独立推算，未提供给模型，不计入实际求解次数。</p>
    ${brief.sectionStockMm2?"<p>同规格表下的等截面对照："+(uniform.stockAreaMm2?
      uniform.stockAreaMm2+" mm² · "+num(uniform.stockVolumeCm3,3)+" cm³。"+(winner?
        "推荐体积是该对照的 "+num(100*winner.volumeCm3/uniform.stockVolumeCm3,2)+"%。":""):"不存在达标等截面规格。")+"</p>":""}</section>
    <figure><img alt="Workbench 最后一次求解的实际视口" src="data:image/png;base64,${shot}">
    <figcaption>实际工作台截图：当前视口是最后计算的 # ${last.number}，工况 ${brief.forcesN.length}，变形已放大。${winner?"推荐方案是 # "+best+"。":"没有达标方案。"}</figcaption></figure>
    <section><h2>从版本到求解</h2>
    ${table(["方案 / 工况","Fx, Fy (N)","位移 mm","应力 MPa","控制杆","应变能 J","版本 · 任务"],cases)}
    <details><summary>逐杆截面 · mm²</summary>${table(["杆件","端点",...designs.map(d=>"# "+d.number)],bars)}</details>
    <p>用独立的杆力与节点位移联立方程复算，最大绝对差：位移 ${maxError.displacementMm.toExponential(3)} mm，应力 ${maxError.stressMPa.toExponential(3)} MPa，应变能 ${maxError.energyJ.toExponential(3)} J。</p>
    <p>工程导出后逐项重读，重启隔离服务后核对 ${jobs} 项任务及 ${scripts.length} 个脚本。导入副本没有重复派发任务。</p></section>
    <section><h2>脚本与模型调用</h2><p>${modelCalls.length} 次模型 API 调用 · 输入 ${input} / 输出 ${output} tokens · 模型 ${seconds(modelMs)} · 含重开验证共 ${seconds(elapsedMs)}。</p>
    <p>${rejected.length} 次写入前驳回。首轮生成的只读脚本在后续轮次复用，读取每次实际求解的报告。以下为随工程保存的源码，不会在此页面执行。</p>
    ${rejected.map(x=>`<p class="no">调用 ${x.call} · ${text(x.stage)} · ${text(x.reason)}</p>`).join("")}
    ${scripts.map(s=>`<details data-script><summary>${text(s.name)} · 调用 ${s.call}</summary><pre>${text(s.source)}</pre><small>SHA-256 · ${s.sha256}</small></details>`).join("")}
    </section><footer>Study.kyuubiki · SHA-256 ${bundle}<br>${text(profile.model)} · ${text(profile.digest)}
    <br>Lese · ${text(worker.revision)}<br>${text(agents.join(" / "))}</footer></main></body></html>`;
}

export async function publishLocalReport(out) {
  const evidence = await checkEvidence(out);
  const shot = await readFile(path.join(out,"completed.png"),"base64");
  const file = path.join(out,"Study.html");
  await writeFile(file,html(evidence,shot),{flag:"wx",mode:0o600});
  const browser = await launchStudyBrowser();
  try {
    const page = await browser.newPage({offline:true,javaScriptEnabled:false});
    await page.goto(pathToFileURL(file).href);
    const ids = await page.locator("[data-job]").evaluateAll(rows=>rows.map(r=>r.dataset.job));
    assert.deepEqual(ids,evidence.doc.designs.flatMap(d=>d.results.map(r=>r.jobId)));
    assert.ok(await page.locator("img").evaluate(img=>img.complete && img.naturalWidth>0));
    assert.deepEqual(await page.locator("[data-script] pre").allTextContents(),evidence.scripts.map(s=>s.source.replace(/\r\n?/g,"\n")));
    for (const width of [1366,390]) {
      await page.setViewportSize({width,height:860});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
    }
  } finally { await browser.close(); }
  return {jobs:evidence.jobs,calls:evidence.doc.modelCalls.length,input:evidence.input,output:evidence.output,uniform:evidence.uniform,
    rejected:evidence.rejected.length,best:evidence.doc.best,elapsedMs:evidence.elapsedMs};
}
