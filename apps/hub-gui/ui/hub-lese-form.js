import { caseLoads, instrumentRack } from "./shared/truss-study.js";
import { studyPlan } from "./hub-study-plan.js";

const en={
  partner:"Lese · Partner model", single:"Primary only", partnerId:"Custom model ID",
  handedTo:"Handed off to",
  partnerNote:"Optional. Use the same connection. The models can hand off at confirmed steps within this run’s call limit. Rates may differ.",
  invalidPartner:"Choose another model on this connection, or use Primary only.",
  modelHandoff:"Invalid model handoff. This step was not sent. Review the model pair and the last saved version.",
  open:"Lese", rack:"Instrument support", beam:"Cantilever", title:"Design an instrument support",
  beamTitle:"Size a cantilever from a blank project",
  stand:"3D stand",standTitle:"Find a lighter 3D instrument stand",
  standIntro:"The model tests three designs using your loads and stock. It adjusts three or four legs after each solve set, keeping the least-volume design that passes every load.",
  field:"Field transfer", fieldTitle:"Follow a field through a single cell",
  fieldIntro:"The model chooses a starter by its potential constraints. It projects a synthetic heat load, then checks for a free temperature before computing thermal stress. This is not Joule heating.",
  fixed:"Control: prescribe all potentials and retain the heat result if all temperatures are fixed.",
  fieldScope:"1 project · 15 min · one approval",
  held:"All temperatures prescribed · heat result retained",
  fieldDone:"Thermoelastic response verified",
  beamIntro:"The model writes Lese to build, clamp and load a beam. It uses the first solve to choose the lightest compliant depth on a 0.1 mm grid. Workbench checks both versions.",
  beamScope:"2 versions · 15 min · one approval",
  intro:"Start with 11 mounting points and no bars. The model writes Lese to choose connections and resize members using verified FEM results.",
  goal:"Design preference (optional)",
  hint:"Reduce material while satisfying every disclosed load case.",
  check:"Installer checks running solvers only. Workbench creates a new project. No service changes.",
  reverse:"Also check reversed side loads (all 8 combinations)",
  bind:"Keep accepted Lese scripts in the new project (no automatic replay)",
  archive:"Save and verify project scripts", bound:"Verified scripts in Assets/Scripts",
  scripts:"Script save not confirmed. Check Assets/Scripts in this project before retrying.",
  scriptSupport:"Could not verify version-checked script storage. Update the local runtime or turn off script saving.",
  limit:n=>"6 designs × "+n+" load cases · 15 min · one approval",
  inspect:"Request inspection", installer:"Installer · inspect solvers",workbench:"Workbench · verified pool",
  build:"Build", read:"Read results", revise:"Resize", select:"Select", repair:"Correct script",
  window:"Keep bar centerlines outside the service window", cases:"Simultaneous forces",
  unavailable:"The Lese step did not finish. Check the last saved version before retrying.",
  inspectionRejected:"The model could not request inspection. No project was created. Try a different model or First study.",
  rejected:"No change committed for this step. Check the last saved version before restarting.",
  preflight:"Check the solver pool in Installer → Services. The model was not called.",
  bridge:"The Hub native connection is unavailable. Reopen the desktop Hub. No model call.",
  contract:"The solver check returned no matching pool. Verify the Hub build. No model call.",
  expired:"This approval expired. Review the scope and approve a new study.",
  approval:"Settings or the active study changed. Review the connection and approve again.",
  pool:"The editor and the inspected Agents differ. Check Installer → Services before a new study.",
  poolMismatch:"Installer could not match the approved Agents. Check their identities and builds in Services.",
  ticket:"No verified Installer receipt. Bring Installer to the front and check Services.",
  flow:"Hub could not start the study. Check the study settings. No project was created.",
  editor:"No verified Workbench connection. Check the editor runtime in Installer → Services.",
  unknown:"Execution not confirmed. Check the most recent saved project before retrying.",
};
const zh={
  partner:"Lese · 协作模型", single:"仅主模型", partnerId:"自定义模型 ID",
  handedTo:"已交接给",
  partnerNote:"可选。使用同一连接，步骤确认后模型可自主交接。共享本次调用上限，不同模型的单价可能不同。",
  invalidPartner:"请选择同一连接下的另一款模型，或选择「仅主模型」。",
  modelHandoff:"交接请求无效，本步骤未下发。请核对模型组合和上次保存的版本。",
  open:"Lese",rack:"仪器支架",beam:"悬臂梁",title:"设计仪器支架",
  beamTitle:"从空白项目设计悬臂梁",
  stand:"三维支架",standTitle:"为仪器设计更轻的三维支架",
  standIntro:"模型按指定载荷和可选截面试算三个方案。每轮根据结果调整三条或四条支腿，优先改进所有工况都达标且体积最小的方案。",
  field:"场传递", fieldTitle:"检查单元里的场传递",
  fieldIntro:"模型按电势边界选择初始单元，传递合成热载荷。有自由温度点才计算热应力。这个示例不是焦耳热仿真。",
  fixed:"对照组：指定所有节点电势，温度全被指定时保留热场。",
  fieldScope:"1 个新项目 · 15 分钟 · 一次授权",
  held:"温度均已指定，已保留热场", fieldDone:"热弹性响应已核对",
  beamIntro:"模型编写 Lese 脚本，建立梁、固定左端并加载。依据首轮求解，在 0.1 mm 步距中选择满足约束的最轻截面。工作台独立复核两个版本。",
  beamScope:"2 个版本 · 15 分钟 · 一次授权",
  intro:"从 11 个安装点和空白工程出发。模型编写 Lese，决定连杆布局，再根据核验过的求解结果逐轮调整截面。",
  goal:"设计偏好（可选）",hint:"在满足所有已知工况的前提下减少材料用量。",
  check:"Installer 只检查已运行的求解服务，不会启停服务。Workbench 会新建工程。",
  reverse:"同时检查反向侧载（全部 8 种组合）",
  bind:"将通过验收的 Lese 脚本保存到新项目（打开时不自动执行）",
  archive:"保存并核对项目脚本",bound:"已核对 Assets/Scripts 中的脚本",
  scripts:"脚本保存未确认。请先在当前项目的 Assets/Scripts 核对，再决定是否重试。",
  scriptSupport:"无法确认服务支持按版本保存脚本。请更新配套运行时，或取消勾选保存脚本。",
  limit:n=>"6 个设计 × "+n+" 组工况 · 15 分钟 · 一次批准",
  inspect:"申请检查", installer:"Installer · 核实求解服务",workbench:"Workbench · 已核对执行器",
  build:"建模",read:"读回结果",revise:"调整截面",select:"选择方案",repair:"修正脚本",
  window:"杆件中心线须避开检修窗口",cases:"同时施加的力",unavailable:"Lese 步骤未完成，请核对最后保存的版本再重试。",
  inspectionRejected:"模型没能生成有效的检查脚本，未创建项目。请切换模型或选择「首次研究」。",
  rejected:"这一步未提交，请核对已保存的版本再重新开始。",
  preflight:"请在 Installer → 服务中核对求解节点。本次未调用模型。",
  bridge:"Hub 原生连接不可用，请重新打开桌面版 Hub。未调用模型。",
  contract:"求解预检未返回对应节点，请核对 Hub 构建版本。未调用模型。",
  expired:"本次授权已过期，请重新核对并批准。",
  approval:"设置或当前研究已改变，请核对连接后重新批准。",
  pool:"编辑器和已检查的 Agent 不一致，请先到 Installer → 服务核对。",
  poolMismatch:"Installer 检查的求解节点与批准时不符。请到「服务」核对 Agent 身份和构建版本。",
  ticket:"未收到可核验的 Installer 回执。请把 Installer 切到前台并检查服务。",
  flow:"Hub 未能启动本轮研究，请检查设置。尚未创建工程。",
  editor:"Workbench 连接未确认，请到 Installer → 服务检查编辑器运行时。",
  unknown:"执行结果未确认，请先核对最后保存的项目再重试。",
};
export const leseLabels = lang => /^zh\b/i.test(lang) ? zh : en;

const reasons = {
  boundary_mismatch:["check the number of free potentials","电势自由度不符"],
  hold_mismatch:["a temperature is free","仍有自由温度点"],
  "correction:repeat":["Repeated correction stopped before another model call","重复修正请求已拦截，未再次调用模型"],
  "correction:budget":["Correction limit reached","修正次数已达上限"],
  "correction:replay_rejected":["Saved observation script no longer matches","已保存的观察脚本与当前状态不匹配"],
  clamp_end:["clamp must be at the left end","夹具应在左端"],
  load_end:["load must be at the right end","载荷应在右端"],
  changed_input:["input differs from the approved task","输入与已批准的工况不同"],
  sizing:["depth is not the lightest passing size","厚度不是满足约束的最轻规格"],
  syntax:["script not admitted","脚本未通过执行检查"],
  readback:["no matching readback","缺少匹配的回读"],
  "study:busy":["busy","暂时繁忙"],
  "study:unreachable":["unreachable","连接失败"],
  "study:configuration":["configuration","配置不符"],
  "study:identity":["identity","身份不符"],
  "study:capability":["capability","求解能力不符"],
  "study:build":["build","没有构建标识"],
  "study:changed":["changed","运行环境已变更"],
  "ipc:missing":["missing command","命令未注册"],
  "ipc:denied":["permission denied","未授权"],
  "ipc:type":["type mismatch","参数类型不符"],
  "ipc:missing_shell":["desktop only","仅限桌面版"],
  "ipc:invoke":["no response","未收到回执"],
  "handoff:unconfirmed":["unconfirmed","未确认"],
  "handoff:expired":["expired","回执过期"],
  "handoff:busy":["busy","正在处理另一项交接"],
};
export function preflightIssue(error) {
  const code=typeof error==="string" ? error : error?.message;
  if (Object.hasOwn(reasons,code)) return {leseIssue:"preflight",code};
  const category=error instanceof TypeError ? "type" :
    /not found|unknown command/i.test(code) ? "missing" :
    /not allowed|denied/i.test(code) ? "denied" :
    /Tauri runtime is not available/.test(code) ? "missing_shell" : "invoke";
  return {leseIssue:"bridge",code:"ipc:"+category};
}
export function leseIssue(lang, step, code) {
  const t=leseLabels(lang);
  if (!Object.hasOwn(t,step)) return t.unknown;
  const note=Object.hasOwn(reasons,code) ? reasons[code][t===zh?1:0] : undefined;
  if (note && (step==="rejected" || step==="inspectionRejected")) return note+" · "+t[step];
  return note ? t[step]+" ("+note+")" : t[step];
}

export function scriptCorrection(lang,code) {
  const t=leseLabels(lang);
  return Object.hasOwn(reasons,code) ? t.repair+" · "+reasons[code][t===zh?1:0] : t.repair;
}

export function describeLese(byId,language,tc) {
  const text=leseLabels(language);
  const brief=instrumentRack(byId("reverse").checked);
  byId("reverse-label").textContent=text.reverse;
  byId("bind-label").textContent=text.bind;
  byId("kicker").textContent="Hub / Installer / Workbench";
  byId("title").textContent=text.title;
  byId("intro").textContent=text.intro;
  byId("goal-label").textContent=text.goal;
  byId("goal").placeholder=text.hint;
  const plan = studyPlan("lese", {brief});
  byId("scope").textContent=[text.limit(brief.forcesN.length), tc.calls+" ≤ "+plan.calls,
    tc.jobs+" ≤ "+plan.jobs, text.check,
    ...(byId("bind").checked ? [text.archive+" × "+(brief.calls+3)] : [])].join(" · ");
  const detail=byId("spec");
  detail.textContent="L = 1200 mm · E = 69 GPa · |u| ≤ 0.50 mm · |σ| ≤ 25 MPa";
  for (const line of [
    text.window+" [555,40] : [645,118] mm",text.cases+" (N)",
    ...brief.forcesN.map((_,i)=>"#"+(i+1)+"   "+caseLoads(brief,2,i).map(([j,x,y])=>"N"+j+" ("+x+", "+y+")").join(" · ")),
    tc.caution,
  ]) detail.append(document.createElement("br"),line);
}
