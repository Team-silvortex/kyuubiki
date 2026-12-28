import { bookmark, handoffAt } from "./shared/harness-checkpoint.js";

const storageKey="kyuubiki.hub.harness-bookmarks.v1";

// This local index is not a study store. A bookmark has no prompt, scripts,
// provider, jobs or capability. Workbench must read the project from scratch.
export function harnessBookmarks(storage) {
  function read() {
    const items=JSON.parse(storage().getItem(storageKey) ?? "[]");
    if (!Array.isArray(items)) throw Error("harness:checkpoint_index");
    return items.map(bookmark);
  }
  function write(items) {
    const serialized=JSON.stringify(items);
    storage().setItem(storageKey,serialized);
    if (JSON.stringify(read())!==serialized) throw Error("harness:checkpoint_index");
  }
  return {
    read,
    check() { write(read()); },
    remember(raw) {
      const ref=bookmark(raw);
      write([ref,...read().filter(x=>x.projectId!==ref.projectId)]);
    },
    forget(raw) {
      const ref=bookmark(raw);
      write(read().filter(x=>x.digest!==ref.digest || x.projectId!==ref.projectId));
    },
  };
}

export function bindHarnessContinuation({byId,language,composer,busy,context}) {
  const index=harnessBookmarks(()=>localStorage);
  const list=document.getElementById("home-study-checkpoints");
  const button=document.getElementById("home-study-resume");
  const stop=byId("checkpoint"),author=byId("author");
  const tr=(zh,en)=>language().startsWith("zh")?zh:en;
  let selected;
  function refresh() {
    let items;
    try { items=index.read(); } catch { items=[]; }
    const previous=list.value;
    list.replaceChildren(...items.map(r=>new Option(r.projectId,r.digest)));
    if (items.some(r=>r.digest===previous)) list.value=previous;
    list.hidden=items.length<2;
    list.setAttribute("aria-label",tr("待接续工程","Saved projects"));
    button.hidden=!items.length;
    if (items.length) button.textContent=tr("接续试算","Resume study")+
      (items.length===1?" · "+items[0].projectId.slice(0,8):"");
    button.disabled=busy();
  }
  button.addEventListener("click",()=>{
    if (busy() || byId("room").open) return;
    try { selected=index.read().find(item=>item.digest===list.value); } catch { selected=undefined; }
    if (!selected) return refresh();
    author.checked=true;
    composer.resume(tr("接续工程 ","Resume project ")+selected.projectId+" · "+tr("已核对 3 组","3 checked"));
    byId("connection").open=true;
  });
  stop.addEventListener("change",context);
  function choice() {
    if (composer.resuming) return {resume:selected};
    if (author.checked && stop.checked) return {stopAfter:handoffAt};
  }
  function preview(free) {
    const resume=free && composer.resuming;
    byId("checkpoint-field").hidden=!free || !author.checked || resume;
    byId("checkpoint-label").textContent=tr("核对第 3 组后暂停，把需求、脚本和回执存入工程，供换模型接续。",
      "Pause after trial 3. Save request, scripts and receipts in the project for another model.");
    if (!free || busy()) return;
    if (resume) {
      byId("author-field").hidden=true;
      byId("title").textContent=tr("从工程接续","Resume from project");
      byId("intro").textContent=tr("请核对下方模型。先在 Workbench 回读原工程，匹配后才联系模型。",
        "Check the model below. Workbench verifies the original project before any model call.");
      byId("start").textContent=tr("重新批准并接续","Approve & resume");
      byId("scope").textContent=tr(
        "发送原需求、最后一份已确认的 Lese 方案、试算参数和已核对读数，不发送旧对话。Installer 仅检查服务。在原工程追加脚本及试算，两段合计最多 10 次调用、6 次求解。",
        "Shares the original request, last verified Lese proposal, inputs and verified readings, not the previous chat. Installer checks only. Appends scripts and trials to this project. Total across both visits: 10 calls, 6 solves.");
    } else if (choice()) {
      byId("scope").textContent+="\n"+tr("存档只记录已确认的步骤，不保留授权。","Only confirmed steps are saved, not the approval.");
    }
  }
  return {refresh,choice,preview,index,reset(){stop.checked=false;}};
}
