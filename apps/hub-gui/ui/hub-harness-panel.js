import { harness } from "./shared/harness-channel.js";
import { guidedCopy } from "./shared/beam-guided-copy.js";

const words=(language,zh,en)=>language.startsWith("zh") ? zh : en;
const tag=(name,value)=>{ const el=document.createElement(name); el.textContent=value; return el; };
const planningStages={
  connection:["Checking saved connection","检查已保存的连接"],
  request:["Waiting for model response","等待模型响应"],
  response:["Reading model response","读取模型回复"],
};
const phases={
  planning:["Planning the next action","规划下一步"],
  installer:["Checking services · Bring Installer to the front if hidden","核对服务中，若 Installer 被遮挡，请切回该窗口"],
  inspected:["Services confirmed · Connecting Workbench","已核对服务，正在连接 Workbench"],
  project:["Creating a blank project","创建空白工程"], preview:["Building geometry in Workbench","Workbench 建模"],
  save:["Saving a new model","保存新模型"], solve:["Solving","求解中"], verify:["Reading back the saved job","回读已保存任务"],
  verified:["Saved result matched","已核对保存结果"], proposal:["Preparing the experiment","准备试算"],
};

export function describeHarness(byId,language,live,reviewConnection) {
  const t=(zh,en)=>words(language,zh,en);
  byId("kicker").textContent="Harness  /  Lese";
  byId("author-label").textContent=t("让模型编写 Lese 脚本","Let the model write Lese scripts");
  byId("title").textContent=live ? t("试算记录","Experiment log") : t("从空白工程开始","Start from a blank project");
  byId("intro").textContent=t("按当前可用算子规划。每次读回真实结果后再决定下一步，条件不足会停下询问。",
    "Plan with available operators. After each verified result, adapt the design or stop. Missing inputs stop the run.");
  byId("start").textContent=t("批准并运行","Approve & run");
  if (!reviewConnection) byId("new").textContent=t("返回需求","Back to request");
  byId("scope").textContent=[
    t("最多 "+harness.maxCalls+" 次模型调用 · "+harness.maxSolves+" 次求解",
      "Up to "+harness.maxCalls+" model calls · "+harness.maxSolves+" solves"),
    ...(byId("author").checked ? [t("仅可操作本次试算的控件。脚本编写与纠错计入调用上限，不合规则暂停，不回退到模板。",
      "Only this study’s controls. Authoring and corrections count toward the limit. No template fallback.")] : []),
    t("向模型发送需求、算子说明、试算参数、数值和已确认的视图操作。Installer 只检查服务，不启动。Workbench 在新工程内建模、求解，可选点和切换三维视角。",
      "Shares your request, tool cards, inputs, results and confirmed view actions with the model. Installer checks services without starting them. Workbench models and solves in a new local project and may select nodes and change 3D views."),
  ].join("\n");
}

function scriptRejection(t,issue) {
  const match=/^lese_(driver_activate|driver_observe|proposal)_(syntax|admission)(?::([a-z0-9_]+))?(?::([1-9]\d{0,3})(?::([1-9]\d{0,3}))?)?$/.exec(issue);
  if (!match) return "";
  const [,stage,type,code,line,column]=match;
  const label=stage==="driver_activate" ? t("操作脚本","Action script") :
    stage==="driver_observe" ? t("回读脚本","Readback script") : t("方案脚本","Proposal script");
  if (type==="syntax" && line) {
    if (/^lse\d{4}$/.test(code) && column) {
      const hint={
        lse1006:t("函数结束后有多余内容，请检查末尾的计数或括号","Unexpected text after a function. Check for a trailing count or extra parenthesis."),
        lse1105:t("缺少参数名","Missing argument name"),
        lse1106:t("参数名后缺少冒号","Expected a colon after the argument name"),
        lse1107:t("缺少右括号","Expected a closing parenthesis"),
        lse1110:t("调用嵌套太深，请拆分表达式","Reduce nested calls in this expression"),
      }[code];
      const location=t("第 "+line+" 行，第 "+column+" 列","line "+line+", column "+column);
      return [label,code.toUpperCase(),location,hint].filter(Boolean).join(" · ");
    }
    // The stdio fallback reports a function index, not a VM source location.
    const fn=label+" · "+t("第 "+line+" 个函数","In function #"+line);
    if (code==="positional" && !column)
      return fn+t("，bind 参数名后应使用冒号。",", use a colon after the bind argument name.");
    if (code==="extra_close" && !column)
      return fn+t("，多了右括号。",", remove the extra closing parenthesis.");
    if (code==="missing_close" && column)
      return fn+t("，缺少 "+column+" 个右括号。",", missing closing parentheses: "+column+".");
    return "";
  }
  if (line) return "";
  if (stage==="proposal" && code==="control")
    return t("检查方案中的变量作用域与调用数，最多写入 3 个字段","Check proposal bindings and call count. Write at most 3 fields.");
  return label+" · "+(type==="syntax"?t("语法错误","Syntax error"):t("未通过编译","Not admitted"))+(code?" · "+code:"");
}

function selectionRejection(t,issue) {
  const limit=/^limit_exceeded:(\d+):/.exec(issue);
  if (limit) return t("试算 #"+limit[1]+" 超限",
    "Trial #"+limit[1]+" exceeded a limit");
  const missing=/^unmeasured_limit:(\d+):([a-z_]+)$/.exec(issue);
  if (missing) return t("试算 #"+missing[1]+" 缺少限值所需的读数，请核对所选方案和算子。",
    "Trial #"+missing[1]+" has a limit that was not measured. Check the selected trial and operator.")+" · "+missing[2];
  if (/^missing_load_case:/.test(issue)) return t("该方案缺少第二档载荷结果。",
    "A second load case is missing for this design.");
  return "";
}

export function harnessStatus(language,outcome,{hint,stage}={}) {
  const t=(zh,en)=>words(language,zh,en);
  // Provider diagnostics describe the call, not the disposition of earlier
  // engineering work. Always keep the last confirmed archive visible.
  const n=outcome.archivedThrough;
  const archive=n && t("工程已存至第 "+n+" 组，请核对记录，勿从旧存档重跑。",
    "Archived through trial "+n+". Review the project; do not replay the old checkpoint.");
  const detail=hint && [hint.evidence,hint.title,hint.action].filter(Boolean).join(" · ");
  return [archive,detail || studyStatus(t,outcome,language,stage)].filter(Boolean).join(" · ");
}

function studyStatus(t,outcome,language,stage) {
  if (outcome.issue==="checkpoint_index") return t("无法保存接续入口。请先核对工程脚本，勿重复提交。",
    "The resume shortcut could not be saved. Check the project scripts; do not resubmit.");
  if (outcome.saved) return t("已核对并存档 3 组。重开后在首页选择「接续试算」，再批准新模型。",
    "3 trials saved and verified. Reopen Hub, select Resume study and approve the next model.")+" · "+outcome.saved.projectId;
  if (outcome.issue?.startsWith("checkpoint_")) return t(
    "工程存档、任务或版本未核对通过。请在 Workbench 核对记录，不要重新提交。",
    "Checkpoint not confirmed. Review project scripts, saved jobs and versions in Workbench. Do not resubmit.");
  if (outcome.phase==="done") return t("已核对 "+outcome.jobs+" 次保存结果，请复核设计条件",
    "Saved results matched: "+outcome.jobs+" · Review design conditions")+
    (outcome.exportUnavailable?t(" · 记录不完整，无法导出"," · Incomplete record, cannot export"):"");
  if (outcome.reason==="ask") return t("请补充条件，尚未完成","More information needed");
  if (outcome.reason==="unsupported") return t("当前能力无法完成这个请求","Outside current capabilities");
  if (outcome.reason==="runtime") return t("请先在 Installer 检查本地服务和可用算子","Check local services and available operators in Installer");
  if (outcome.issue==="inspection_stopped") return t("已在 Installer 停止，未创建工程。","Stopped in Installer. No project created.");
  if (outcome.reason==="manual") return t("已交回工作台","Workbench handed back");
  if (outcome.issue==="superseded" || outcome.reason==="superseded") return guidedCopy(language).superseded;
  if (outcome.issue==="result_mismatch") return t(
    "工作台结果无效或与回读记录不一致。请核对版本和任务历史，勿重复提交。",
    "Invalid or inconsistent Workbench result. Check the saved version and job history; do not resubmit.");
  if (outcome.issue==="selection_unconfirmed") return t(
    "结果已保存，工作台显示的所选方案未确认。请核对记录，勿重复提交。",
    "Selected trial not confirmed in Workbench. Review the saved jobs; do not resubmit.");
  if (outcome.issue==="viewport_unconfirmed") return t(
    "求解结果已核对，但三维视图未确认。自动操作已停止，请在 Workbench 查看已保存结果，勿重复提交。",
    "Result verified, but 3D view not confirmed. Automation stopped. Review the saved result in Workbench; do not resubmit.");
  if (outcome.issue==="inspection_unconfirmed") return t(
    "Installer 未确认核验页面，未创建工程。重试时请将服务页保持在前台，直到自动切回 Workbench。",
    "Installer view not confirmed. No project created. On retry, keep Services in front until Workbench returns.");
  if (outcome.issue==="inspection_timeout") return t(
    "Installer 核验超时，未创建工程。请在重试时将 Installer 保持在前台，直到核验完成。",
    "Installer inspection timed out. No project created. Keep Installer in front until verification completes on retry.");
  if (outcome.issue==="pool_blocked") return t("求解服务不可用，未创建工程。请在 Installer 检查服务和可用算子。",
    "Solver unavailable. No project created. Check services and available operators in Installer.");
  if (outcome.issue==="pool_changed") return t("核验时可用服务发生变化，未创建工程。请在 Installer 重新检查服务。",
    "Services changed during inspection. No project created. Recheck services in Installer.");
  if (outcome.issue==="inspection_failed" || outcome.issue==="pairing") return t(
    "未能完成 Installer 核验，未创建工程。请检查服务并确认 Installer 能正常打开。",
    "Installer inspection incomplete. No project created. Check services and confirm Installer can open.");
  if (outcome.issue==="pool_recheck") return t("无法再次确认求解服务。先在 Workbench 核对在途任务，勿重复提交。",
    "Unable to recheck solver services. Check pending Workbench jobs before resubmitting.");
  if (outcome.issue==="lese_transport") return t("Lese 执行未确认，已停止。先在 Workbench 核对进度，勿重复提交。",
    "Lese execution unconfirmed. Check Workbench before retrying.");
  const rejected=scriptRejection(t,outcome.issue);
  if (rejected) return t("本轮未提交求解","No solve submitted this round")+" · "+rejected;
  if (outcome.issue?.startsWith("lese_")) return t("模型脚本未通过核对。请检查最后一次已保存的试算。",
    "Model script not confirmed. Review the last saved trial.")+" · "+outcome.issue;
  if (outcome.issue==="invalid_json") return t("模型未返回有效的 JSON 决策。请确认所选模型支持结构化回复。",
    "Invalid model JSON. Check that the selected model supports structured replies.");
  const conflict=selectionRejection(t,outcome.issue);
  if (conflict) return t("已拒绝本次选择","Selection rejected")+" · "+conflict;
  if (/^fixed_(temperature|readback)/.test(outcome.issue))
    return t("恒温端与指定温度不符。请检查边界条件和摄氏温度。","Fixed temperature mismatch. Review boundary conditions in °C.");
  if (/^temperature_/.test(outcome.issue))
    return t("温度场未通过核对。请检查来源试算、参考温度和网格。","Temperature transfer failed. Check the source trial, reference and mesh.");
  if (outcome.issue==="journal_unavailable" && !outcome.jobs) return t("Workbench 保存日志不可用，未创建工程。请重新连接工作台。",
    "Workbench save journal unavailable. No project created. Reconnect Workbench.");
  if (outcome.issue==="journal_unavailable") return t("Workbench 保存日志不可用。请核对工程和待确认的保存记录，勿重复提交。",
    "Workbench save journal unavailable. Check the project and pending saves; do not resubmit.");
  if (outcome.phase==="failed" && ["editor","unconfirmed","read",undefined].includes(outcome.issue)) {
    if (stage==="save") return t("模型保存未确认。请在 Workbench 核对工程版本和待确认的保存记录，勿重复保存。",
      "Model save not confirmed. Check project versions and pending saves in Workbench; do not save again.");
    if (stage==="solve" || stage==="verify") return t("求解结果未确认。请在 Workbench 按版本检查任务历史，勿重复提交。",
      "Solve not confirmed. Check job history for this version in Workbench; do not resubmit.");
  }
  if (outcome.phase==="stopped") return t("已停止自动操作，请核对在途计算","Stopped. Check any job in flight.");
  if (outcome.issue==="call_budget") return t("已达调用上限，保留已核对结果","Call limit reached. Verified results retained.");
  if (outcome.reason==="disconnected") return t("未收到 Workbench 回执。请核对版本和任务，勿重复提交。","Missing Workbench receipt. Check versions and jobs before resubmitting.");
  return [t("未通过核对，已停止","Stopped before confirmation"),outcome.issue].filter(Boolean).join(" · ");
}

export function harnessPanel({stage,language,task,feedback,goal}) {
  const t=(zh,en)=>words(language,zh,en);
  const top=tag("div","");
  top.className="harness-head";
  const text=tag("bdi",goal);
  text.dir="auto";
  const focus=stage.querySelector("button");
  focus.hidden=true;
  top.append(text,focus);
  const list=tag("ol","");
  stage.replaceChildren(top,list);
  const entries=new Map(), limitReadouts=new Map();
  const reason=issue=>[scriptRejection(t,issue)||selectionRejection(t,issue)||issue,limitReadouts.get(issue)]
    .filter(Boolean).join(" · ");
  let keys,trialFacts,scripts;
  async function load() {
    const {toolFor}=await import("./shared/harness-tools.js");
    ({trialFacts}=await import("./hub-harness-report.js"));
    keys=id=>toolFor(id,[id]);
  }
  function notify(event) {
    if (task.controller.signal.aborted) return;
    if (event.phase==="restored") {
      goal=event.goal;
      text.textContent=goal;
      for (const row of event.history) {
        notify({phase:"proposal",trial:row,index:row.trial,restored:true});
        notify({phase:"verified",row,restored:true});
        const slot=entries.get(row.trial);
        slot.dataset.restored="";
        slot.prepend(tag("strong",t("工程回读","Project readback")));
      }
      list.before(tag("small",t("已回读 ","Read back ")+event.history.length+" · "+event.model+" · API × "+event.calls));
      return;
    }
    if (event.phase==="available") {
      const inventory=tag("details","");
      inventory.append(tag("summary",t("可用算子","Available operators")+" · "+event.methods.length),
        tag("code",event.methods.map(s=>s.slice(6)).join(" · ")));
      top.after(inventory);
      return;
    }
    if (["drivers","program","rejected"].includes(event.phase)) {
      if (!scripts) {
        scripts=tag("details","");
        scripts.className="harness-source";
        scripts.append(tag("summary",t("查看模型编写的 Lese","View model-authored Lese")));
        list.before(scripts);
      }
      const title=event.phase==="rejected" ? t("已拒绝","Rejected")+" · "+reason(event.issue) :
        event.drivers ? t("操作与回读","Action and readback") : event.button+" · "+event.fields.join(", ");
      scripts.append(tag("small","API #"+event.round+" · "+title));
      for (const source of event.drivers ? [event.drivers.activate,event.drivers.observe] : [event.source]) {
        const pre=tag("pre",source);
        pre.dir="ltr";
        scripts.append(pre);
      }
      return;
    }
    if (event.phase==="pause") {
      task.paused=event.paused;
      task.waitingVisibility=event.hidden;
      if (event.paused) return feedback(t("已暂停 · 回到 Workbench 继续","Paused · resume in Workbench"));
      return feedback(t("继续执行","Resuming"));
    }
    const autoScroll=stage.scrollTop+stage.clientHeight>=stage.scrollHeight-20;
    const {phase,trial,index,row}=event;
    task.phase=phase;
    task.dispatched=["project","save","solve","verify"].includes(phase);
    if (phase==="planning") {
      task.round=event.round;
      task.explained=true;
    }
    if (phase==="proposal") {
      const slot=tag("li","");
      slot.dataset.trial=String(index);
      const details=tag("details","");
      const title=tag("summary","");
      const name=tag("bdi",trial.label);
      name.dir="auto";
      const source=trial.temperatureFrom;
      title.append(tag("code","#"+index+" · "+trial.input.tool.slice(6)+
        (source?" ← #"+source.trial:"")),name);
      if (source) title.title=t("温度场来源","Temperature field")+" #"+source.trial;
      details.append(title);
      const tool=keys(trial.input.tool);
      const columns=items=>items.map(([key,unit])=>key+" ["+unit+"]").join(" | ");
      if (trial.base) details.append(tag("small",t("基于试算 ","Based on trial ")+"#"+trial.base));
      if (source) details.append(tag("small",t("节点温度","Nodal temperatures")+" #"+source.trial+" · "+
        t("参考温度","Reference")+" "+source.referenceC+" °C · ΔT [K]"));
      details.append(tag("pre",columns(tool.nodes)+"\n"+trial.input.nodes.map(r=>r.join(" | ")).join("\n")+"\n\n"+
        "i | j | "+columns(tool.members)+"\n"+trial.input.members.map(r=>r.join(" | ")).join("\n")));
      slot.append(details);
      entries.set(index,slot);
      list.append(slot);
    }
    if (phase==="inspected") focus.hidden=false;
    if (phase==="verified") {
      const entry=entries.get(row.trial);
      const tool=keys(row.input.tool);
      const body=entry.querySelector("details");
      body.append(tag("pre",Object.entries(tool.probes).map(([key,u])=>key+" ["+u+"]").join(" | ")+"\n"+
        row.readings.map((r,i)=>"n"+i+": "+r.join(" | ")).join("\n")));
      if (row.inspect) {
        const progress=tag("small",event.restored ?
          t("原记录视图：","Previously verified views: ")+row.inspected.join(" → ") :
          t("三维视图已确认 ","3D views confirmed ")+"0/"+row.inspect.length);
        progress.dataset.viewProgress="";
        body.append(progress);
      }
      body.append(tag("small",row.workerId+" · "+row.projectId+" / "+row.modelId+" / "+row.versionId+" / "+row.jobId));
      const facts=tag("div","");
      for (const {name,value,detail,within,metric:key} of trialFacts(row,language,goal)) {
        if (within===false) limitReadouts.set("limit_exceeded:"+row.trial+":"+key,name+" "+value);
        const metric=tag("span",name+" ");
        metric.title=detail;
        if (within!==undefined) metric.dataset.within=String(within);
        metric.append(tag("bdi",value));
        facts.append(metric);
      }
      entry.append(facts);
      task.jobs=row.trial;
    }
    if (phase==="viewport") {
      const progress=t("三维视图已确认 ","3D views confirmed ")+event.completed+"/"+event.total;
      const status=entries.get(index).querySelector("[data-view-progress]");
      status.textContent=progress;
      if (event.choice) {
        let actions=status.parentElement.querySelector("[data-view-actions]");
        if (!actions) {
          actions=tag("small","");
          actions.dataset.viewActions="";
          actions.dir="ltr";
          status.after(actions);
        }
        actions.textContent=[actions.textContent,event.choice].filter(Boolean).join(" → ");
      }
      if (!task.paused) feedback("#"+index+" · "+progress,"",false);
    }
    const title=(planningStages[event.step]??phases[phase])?.[Number(language.startsWith("zh"))];
    if (title && !task.paused && !event.restored) feedback([title,event.round && event.round+"/"+harness.maxCalls,
      reason(event.feedback)].filter(Boolean).join(" · "));
    if (autoScroll) stage.scrollTop=stage.scrollHeight;
  }
  function complete(outcome) {
    focus.remove();
    if (outcome.selection && outcome.phase==="done") {
      const row=entries.get(outcome.selection);
      row?.setAttribute("data-selected","");
      row?.prepend(tag("strong",t("模型选择","Model selection")));
    }
    if (outcome.note) {
      const note=tag("aside","");
      note.dir="auto";
      note.append(tag("strong",outcome.phase==="done" ? t("模型解读","Model interpretation") : t("模型反馈","Model feedback")),
        tag("p",outcome.note));
      top.after(note);
      stage.scrollTop=0;
    }
  }
  return {load,notify,complete};
}
