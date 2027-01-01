import { bookmark, bookmarkText, handoffAt, handoffMode, readBookmarkText } from "./shared/harness-checkpoint.js";
import { guidedCopy } from "./shared/beam-guided-copy.js";

const storageKey="kyuubiki.hub.harness-bookmarks.v1";
const usageKey=ref=>"kyuubiki.hub.harness-attempts.v1."+bookmarkText(ref);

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
  // Local high-water mark, not a bill or a transferable grant. The project
  // separately consumes the one-off decision grant before the request.
  function attempts(ref) {
    const value=storage().getItem(usageKey(ref));
    if (value==null) return 0;
    if (!/^(?:[1-9]|1[0-2])$/.test(value)) throw Error("harness:attempts_changed");
    return Number(value);
  }
  return {
    read,attempts,
    pending(ref) {
      try { return storage().getItem(usageKey(ref)+".final")==="pending"; }
      catch { return false; }
    },
    markPending(ref) {
      storage().setItem(usageKey(ref)+".final","pending");
      if (!this.pending(ref)) throw Error("harness:checkpoint_index");
      this.remember(ref);
    },
    async charge(ref,round) {
      const key=usageKey(ref);
      const reserve=()=>{
        try {
          if (!Number.isSafeInteger(round) || round<=attempts(ref) || round>12) throw Error();
          storage().setItem(key,String(round));
          if (attempts(ref)!==round) throw Error();
        } catch { throw Error("harness:attempts_changed"); }
      };
      try {
        const locks=globalThis.navigator?.locks;
        if (!locks) return reserve();
        // A stale grant must not wake up and dispatch after another visit.
        await locks.request(key,{ifAvailable:true},async lock=>{
          if (!lock) throw Error("harness:attempts_changed");
          reserve();
        });
      } catch { throw Error("harness:attempts_changed"); }
    },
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
      if (this.pending(ref)) storage().removeItem(usageKey(ref)+".final");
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
  const stop=byId("checkpoint"),review=byId("review"),author=byId("author");
  const decision=byId("decision"),attempts=byId("attempts");
  const tr=(zh,en)=>language().startsWith("zh")?zh:en;
  // Session receipts apply to the exact reference, including a pasted copy.
  // A cold Hub must recheck the archive; the index holds only ID + digest.
  const reviewOnly=new Map();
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
    const hold=ref && reviewOnly.get(bookmarkText(ref));
    const left=hold?.left;
    note.toggleAttribute("data-held",!!hold);
    const entering=edited && advanced.open && !!field.value.trim();
    if (!edited) field.value=ref ? bookmarkText(ref) : "";
    label.textContent=tr("接续码","Study reference");
    field.placeholder=tr("粘贴另一端的接续码","Paste a reference from another device");
    field.setAttribute("aria-invalid",String(!!error));
    if (hold?.retired) note.textContent=tr("此接续码已使用。请在 Workbench 核对，勿从旧存档重跑。",
      "This reference was already used. Check Workbench; do not replay the old checkpoint.");
    else if (hold?.superseded) note.textContent=guidedCopy(language()).superseded;
    else if (left!==undefined) note.textContent=tr("本次调用次数不足。请在 Workbench 核对已存结果。",
      "Not enough calls to resume. Review the saved results in Workbench.");
    else if (hold) note.textContent=tr("存档未确认。请在 Workbench 核对，勿重复提交。",
      "Checkpoint not confirmed. Check Workbench; do not resubmit.");
    else note.textContent=error || tr("复制或粘贴接续码。两端须使用同一工程库，接续前需重新批准。",
      "Copy or paste a reference. Both devices need the same project library. Approval is required again.");
    // Never offer "Review plan" for a pasted locator. It is not a prompt.
    newRequest.hidden=entering;
    list.hidden=entering || items.length<2;
    button.toggleAttribute("data-reference",entering);
    button.hidden=!ref && !error;
    const caption=ref && !hold && index.pending(ref) ? tr("仅终选","Final choice only") :
      !hold ? tr("接续试算","Resume study") : left===undefined ? tr("仅供核对","Review only") :
      tr("仅供核对 · 还剩 "+left+" 次","Review only · "+left+" calls left");
    button.textContent=caption+(ref && (items.length<2 || edited)?" · "+ref.projectId.slice(0,8):"");
    button.disabled=!ref || !!hold || busy();
    return hold ? undefined : ref;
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
    review.checked=false;
    decision.checked=decision.disabled=index.pending(selected);
    attempts.value="";
    composer.resume(tr("接续工程 ","Resume project ")+selected.projectId+" · "+selected.digest.slice(0,12)+
      " · "+tr("待核对工程存档","Project verification pending"));
    byId("connection").open=true;
  });
  stop.addEventListener("change",context);
  review.addEventListener("change",context);
  decision.addEventListener("change",()=>{review.checked=false;attempts.value="";context();});
  attempts.addEventListener("input",context);
  function choice() {
    if (composer.resuming && decision.checked) {
      const priorAttempts=Number(attempts.value);
      return {resume:selected,finish:{priorAttempts,ceiling:priorAttempts+1}};
    }
    if (composer.resuming) return {resume:selected,...(review.checked?{review:true}:{})};
    if (author.checked && stop.checked) return {stopAfter:handoffAt};
  }
  function preview(free) {
    const resume=free && composer.resuming;
    byId("checkpoint-field").hidden=!free || !author.checked || resume;
    byId("decision-field").hidden=!resume || busy();
    byId("attempts-field").hidden=!resume || !decision.checked || busy();
    byId("review-field").hidden=!resume || decision.checked || busy();
    byId("decision-label").textContent=tr("已存满 6 组，只有终选未完成","All 6 trials saved; only the final choice is missing");
    byId("attempts-label").textContent=tr("此前累计调用次数（含断线、结果未知）","Prior attempts, including interrupted or unknown calls");
    byId("review-label").textContent=tr("接续前，在 Workbench 预览并调整一项上限。","Review and change a limit in Workbench before resuming.");
    byId("checkpoint-label").textContent=tr("核对第 3 组后暂停，把需求、脚本和回执存入工程，供换模型接续。",
      "Pause after trial 3. Save request, scripts and receipts in the project for another model.");
    if (!free || busy()) return;
    if (resume) {
      byId("author-field").hidden=true;
      if (decision.checked) {
        const {priorAttempts,ceiling}=choice().finish;
        const valid=Number.isSafeInteger(priorAttempts) && priorAttempts>=8 && priorAttempts<=11;
        attempts.setAttribute("aria-invalid",String(!valid && !!attempts.value));
        byId("title").textContent=tr("仅恢复终选","Resume final choice only");
        byId("intro").textContent=tr("先核对原工程的 6 组回执，再授权新模型选出一组。不重新求解。",
          "Verify all 6 saved results before asking a fresh model to choose one. No new solves.");
        byId("start").textContent=tr("批准 1 次终选","Approve 1 final call");
        byId("scope").textContent=(valid ?
          tr("已占用 "+priorAttempts+" 次，新增最多 1 次，累计上限 "+ceiling+" 次。",
            priorAttempts+" prior attempts + 1 call, "+ceiling+" total maximum.") :
          tr("核对跨会话用量后输入 8 到 11 的整数。","Check all sessions and enter a total from 8 to 11."))+" "+
          tr("仅发送需求、试算参数和已核对的读数，不发旧对话。调用前在工程中占用名额，失败不重试。成功后保存终选。",
            "Shares the goal, inputs and verified readings, not past chat. Reserves the call in the project first. No retry. Saves the confirmed choice.");
        return;
      }
      byId("title").textContent=tr("从工程接续","Resume from project");
      byId("intro").textContent=review.checked
        ? tr("先回读原工程。你在 Workbench 确认后，才按所选条件联系模型。","Review saved readings in Workbench. No model calls until you confirm the limits.")
        : tr("请核对下方模型。先在 Workbench 回读原工程，匹配后才联系模型。",
        "Check the model below. Workbench verifies the original project before any model call.");
      byId("start").textContent=review.checked ? tr("打开工程核对","Open for review") : tr("重新批准并接续","Approve & resume");
      byId("scope").textContent=tr(
        "发送确认后的需求、最后一份已确认的 Lese 方案、试算参数和已核对读数，不发送旧对话。Installer 仅检查服务。在原工程追加脚本及试算，两段合计最多 10 次调用、6 次求解。",
        "Shares the confirmed request, last verified Lese proposal, inputs and verified readings, not the previous chat. Installer checks only. Appends scripts and trials to this project. Total across both visits: 10 calls, 6 solves.");
    } else if (choice()) {
      byId("scope").textContent+="\n"+tr("存档只记录已确认的步骤，不保留授权。","Only confirmed steps are saved, not the approval.");
    }
  }
  return {
    refresh,choice,preview,
    checkIndex() {
      const handoff=choice();
      if (handoff?.finish) {
        try { handoffMode(handoff); } catch { throw Error("harness:decision_budget"); }
        if (index.attempts(selected)>handoff.finish.priorAttempts) throw Error("harness:attempts_changed");
      }
      if (!composer.resuming || !external) index.check();
    },
    precharge(ref,round) { return index.charge(ref,round); },
    settle(outcome,resume) {
      const ref=outcome.saved ?? resume;
      if (!ref) return;
      const key=bookmarkText(ref);
      if (resume && !decision.checked && outcome.archivedThrough===6 && outcome.jobs===6 && outcome.issue==="provider") {
        index.markPending(ref);
        list.value="";
        return;
      }
      const gap=/^(?:resume|repair)_budget:\d+:(\d+)$/.exec(outcome.issue);
      if (gap) reviewOnly.set(key,{left:Number(gap[1])});
      if (!outcome.saved && outcome.phase!=="done" && !outcome.archivedThrough) {
        if (outcome.issue==="superseded" || outcome.reason==="superseded") reviewOnly.set(key,{superseded:true});
        else if (["checkpoint_write","checkpoint_changed","checkpoint_invalid","result_mismatch"].includes(outcome.issue))
          reviewOnly.set(key,{retired:false});
        return;
      }
      stop.checked=false;
      review.checked=false;
      edited=false;
      field.value="";
      if (outcome.saved) {
        index.remember(ref);
        // remember prepends the new checkpoint. Don't restore an older selection on refresh.
        list.value="";
      } else {
        reviewOnly.set(key,{retired:true});
        if (!external || index.pending(ref)) index.forget(ref);
      }
    },
  };
}
