import { bookmark, bookmarkText, handoffAt, readBookmarkText } from "./shared/harness-checkpoint.js";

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
      const items=read();
      const rest=items.filter(x=>x.digest!==ref.digest || x.projectId!==ref.projectId);
      if (rest.length!==items.length) write(rest);
    },
  };
}

export function bindHarnessContinuation({byId,language,composer,busy,context,index}) {
  const list=document.getElementById("home-study-checkpoints");
  const button=document.getElementById("home-study-resume");
  const advanced=document.getElementById("home-study-advanced");
  const field=document.getElementById("home-study-reference");
  const label=document.getElementById("home-study-reference-label");
  const note=document.getElementById("home-study-reference-note");
  const newRequest=document.getElementById("home-study-action");
  const request=document.getElementById("home-study-request");
  const stop=byId("checkpoint"),author=byId("author");
  const tr=(zh,en)=>language().startsWith("zh")?zh:en;
  let selected, edited=false, external=false;
  function candidate(items) {
    if (!edited || !advanced.open) return items.find(item=>item.digest===list.value);
    if (!field.value.trim()) return;
    const ref=readBookmarkText(field.value);
    if (items.some(item=>item.projectId===ref.projectId && item.digest!==ref.digest))
      throw Error("harness:checkpoint_conflict");
    return ref;
  }
  function update(items) {
    let ref, error;
    try { ref=candidate(items); }
    catch (e) {
      error=e.message==="harness:checkpoint_conflict"
        ? tr("同一工程在本机有不同的存档，请核对版本。","This project has a different local bookmark. Check the version.")
        : tr("请粘贴完整接续码：工程编号#摘要。","Paste the complete reference: project ID#digest.");
    }
    const entering=edited && advanced.open && !!field.value.trim();
    if (!edited) field.value=ref ? bookmarkText(ref) : "";
    label.textContent=tr("接续码","Study reference");
    field.placeholder=tr("粘贴另一端的接续码","Paste a reference from another device");
    field.setAttribute("aria-invalid",String(!!error));
    note.textContent=error || tr("复制或粘贴接续码。两端须使用同一工程库，接续前需重新批准。",
      "Copy or paste a reference. Both devices need the same project library. Approval is required again.");
    // Never offer "Review plan" for a pasted locator. It is not a prompt.
    newRequest.hidden=entering;
    list.hidden=entering || items.length<2;
    button.toggleAttribute("data-reference",entering);
    button.hidden=!ref && !error;
    button.textContent=tr("接续试算","Resume study")+
      (ref && (items.length<2 || edited)?" · "+ref.projectId.slice(0,8):"");
    button.disabled=!ref || busy();
    return ref;
  }
  function entries() {
    try { return index.read(); } catch { return []; }
  }
  function refresh() {
    const items=entries();
    const previous=list.value;
    list.replaceChildren(...items.map(r=>new Option(r.projectId,r.digest)));
    if (items.some(r=>r.digest===previous)) list.value=previous;
    list.setAttribute("aria-label",tr("待接续工程","Saved projects"));
    update(items);
  }
  field.addEventListener("focus",()=>field.select());
  field.addEventListener("input",()=>{edited=true;update(entries());});
  field.addEventListener("keydown",event=>{
    if (event.key!=="Enter" || event.isComposing || event.repeat) return;
    event.preventDefault();
    if (!button.hidden && !button.disabled) button.click();
  });
  request.addEventListener("input",()=>{ if (edited) { edited=false; refresh(); } });
  list.addEventListener("change",()=>{edited=false;update(entries());});
  advanced.addEventListener("toggle",()=>{
    if (!advanced.open) { edited=false; refresh(); }
  });
  button.addEventListener("click",()=>{
    if (busy() || byId("room").open) return;
    const items=entries();
    selected=update(items);
    if (!selected) return refresh();
    external=!items.some(item=>item.digest===selected.digest && item.projectId===selected.projectId);
    author.checked=true;
    composer.resume(tr("接续工程 ","Resume project ")+selected.projectId+" · "+selected.digest.slice(0,12)+
      " · "+tr("待回读 3 组","3 trials to verify"));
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
  return {
    refresh,choice,preview,
    checkIndex() { if (!composer.resuming || !external) index.check(); },
    saved(ref) { index.remember(ref); },
    consumed(ref) { if (!external) index.forget(ref); },
    reset() { stop.checked=false; edited=false; field.value=""; },
  };
}
