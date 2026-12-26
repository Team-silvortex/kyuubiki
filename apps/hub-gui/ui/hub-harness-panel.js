import { harness } from "./shared/harness-channel.js";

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
  byId("title").textContent=live ? t("试算记录","Experiment log") : t("从空白工程开始","Start from a blank project");
  byId("intro").textContent=t("按当前可用算子规划。每次读回真实结果后再决定下一步，条件不足会停下询问。",
    "Plan with available operators. After each verified result, adapt the design or stop. Missing inputs stop the run.");
  byId("start").textContent=t("批准并运行","Approve & run");
  if (!reviewConnection) byId("new").textContent=t("返回需求","Back to request");
  byId("scope").textContent=[
    t("最多 "+harness.maxCalls+" 次模型调用 · "+harness.maxSolves+" 次求解",
      "Up to "+harness.maxCalls+" model calls · "+harness.maxSolves+" solves"),
    t("将需求、算子说明、试算参数和数值发给所选模型。Installer 只读检查，Workbench 只新建本地工程和模型。不会启动服务。",
      "Shares your request, tool cards, trial inputs and numbers with the selected model. Installer only checks services. Workbench creates a new local project and models. No service startup."),
  ].join("\n");
}

export function harnessStatus(language,outcome) {
  const t=(zh,en)=>words(language,zh,en);
  if (outcome.phase==="done") return t("已核对 "+outcome.jobs+" 次保存结果，请复核设计条件",
    "Saved results matched: "+outcome.jobs+" · Review design conditions")+
    (outcome.exportUnavailable?t(" · 记录不完整，无法导出"," · Incomplete record, cannot export"):"");
  if (outcome.reason==="ask") return t("请补充条件，尚未完成","More information needed");
  if (outcome.reason==="unsupported") return t("当前能力无法完成这个请求","Outside current capabilities");
  if (outcome.reason==="runtime") return t("请先在 Installer 检查本地服务和可用算子","Check local services and available operators in Installer");
  if (outcome.issue==="inspection_stopped") return t("已在 Installer 停止，未创建工程。","Stopped in Installer. No project created.");
  if (outcome.reason==="manual") return t("已交回工作台","Workbench handed back");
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
  if (outcome.issue==="invalid_json") return t("模型未返回有效的 JSON 决策。请确认所选模型支持结构化回复。",
    "Invalid model JSON. Check that the selected model supports structured replies.");
  const limit=/^limit_exceeded:(\d+):/.exec(outcome.issue);
  if (limit) return t("推荐方案在试算 #"+limit[1]+" 超限，未接受本次选择。请核对各工况。",
    "Selection rejected: trial #"+limit[1]+" exceeded a limit. Review the load cases.");
  if (/^missing_load_case:/.test(outcome.issue)) return t("该方案缺少第二档载荷结果，未接受本次选择。",
    "Selection rejected: a second load case is missing for this design.");
  if (/^fixed_(temperature|readback)/.test(outcome.issue))
    return t("恒温端与指定温度不符。请检查边界条件和摄氏温度。","Fixed temperature mismatch. Review boundary conditions in °C.");
  if (/^temperature_/.test(outcome.issue))
    return t("温度场未通过核对。请检查来源试算、参考温度和网格。","Temperature transfer failed. Check the source trial, reference and mesh.");
  if (outcome.issue==="journal_unavailable") return t("Workbench 保存日志不可用，未创建工程。请重新连接工作台。",
    "Workbench save journal unavailable. No project created. Reconnect Workbench.");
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
  const entries=new Map();
  let keys,trialFacts;
  async function load() {
    const {toolFor}=await import("./shared/harness-tools.js");
    ({trialFacts}=await import("./hub-harness-report.js"));
    keys=id=>toolFor(id,[id]);
  }
  function notify(event) {
    if (task.controller.signal.aborted) return;
    if (event.phase==="available") {
      const inventory=tag("details","");
      inventory.append(tag("summary",t("可用算子","Available operators")+" · "+event.methods.length),
        tag("code",event.methods.map(s=>s.slice(6)).join(" · ")));
      top.after(inventory);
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
      body.append(tag("small",row.workerId+" · "+row.projectId+" / "+row.modelId+" / "+row.versionId+" / "+row.jobId));
      const facts=tag("div","");
      for (const {name,value,detail,within} of trialFacts(row,language,goal)) {
        const metric=tag("span",name+" ");
        metric.title=detail;
        if (within!==undefined) metric.dataset.within=String(within);
        metric.append(tag("bdi",value));
        facts.append(metric);
      }
      entry.append(facts);
      task.jobs=row.trial;
    }
    const title=(planningStages[event.step]??phases[phase])?.[Number(language.startsWith("zh"))];
    if (title && !task.paused) feedback([title,event.round && event.round+"/"+harness.maxCalls,event.feedback].filter(Boolean).join(" · "));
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
