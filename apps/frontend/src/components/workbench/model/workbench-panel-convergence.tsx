"use client";

import { useSyncExternalStore } from "react";
import type { PanelSession } from "@/lib/models/panel-check-session";
import { MAX_PANEL_DIVISIONS } from "@/lib/models/modeler-generators";
import { DISPLACEMENT_TOLERANCE, MAX_CHECK_NODES, type PanelCheck } from "@/lib/models/panel-convergence";
import { panelSupportIssues, type PanelSupportIssue } from "@/lib/models/panel-support-check";

const zhSupportIssues: Record<PanelSupportIssue, string> = {
  free_xy: "板在 X 和 Y 方向均可自由平移，请声明限制这两个方向的支承。",
  free_x: "板可沿 X 方向自由平移，请补充 X 向约束。",
  free_y: "板可沿 Y 方向自由平移，请补充 Y 向约束。",
  free_rotation: "板仍可自由转动。请在不同 Y 坐标处约束 X 位移，或在不同 X 坐标处约束 Y 位移。",
};

const en = {
  title: "Mesh convergence", source: "Check parameters", draft: "Panel generator inputs", reference: "40.23 mm reference panel",
  editor: "Editor mesh with declared edges", editorHint: "Uses the current rectangular mesh. Declare its loaded and supported edges first. Each refinement reapplies the same edge conditions without replacing the editor result.",
  readback: "Boundary readback · latest grid", sides: { left: "Left", right: "Right", top: "Top", bottom: "Bottom" },
  counts: "nodes; fixed X / Y", force: "nodal sum (includes corners)", moments: "Applied / reaction moment",
  reaction: "Support reaction", applied: "Applied force", residual: "Net force", moment: "Net moment about",
  noReactions: "This solver did not report support reactions.", shown: "Supports shown",
  hint: "Checks the generator inputs or reference panel, preserving their nodal forces. Select the editor mesh to check your boundary edits instead.",
  rule: "Stable only if both successive changes in peak displacement are within {n}% of the finer result.",
  run: "Compare three meshes", running: "Checking meshes", grid: "Grid", peak: "Peak |u| (m)", change: "Change",
  refine: "Refine to", restart: "Start a new comparison", budget: "Next grid {grid} exceeds the interactive limit ({nodes} nodes, {axis} divisions per axis). No further job was submitted.",
  unstable: "Displacement is not stable. Do not rely on this mesh for a final value.",
  stable: "Peak displacement meets the tolerance in both refinements. This does not verify stresses or physical accuracy.",
  failed: "Check incomplete; no convergence verdict.", triangle: "Triangles", quad: "Quadrilaterals",
};
const zh: typeof en = {
  title: "网格收敛检查", source: "检查参数来源", draft: "板生成器当前参数", reference: "40.23 mm 基准板",
  editor: "当前编辑网格及已声明的边", editorHint: "使用当前矩形网格。请先声明受力边和约束边。每档都重新施加相同的边界条件，不替换编辑器结果。",
  readback: "最近一档 · 边界回读", sides: { left: "左边", right: "右边", top: "上边", bottom: "下边" },
  counts: "个节点；约束数 X / Y", force: "边上节点合力（含角点）", moments: "外载荷力矩 / 支反力矩",
  reaction: "支承反力", applied: "外载荷", residual: "合力余量", moment: "合力矩（参考点）",
  noReactions: "此求解器未返回支承反力。", shown: "已显示支点",
  hint: "生成器参数与基准板模式保留原始节点力。要检查修改后的边界条件，请改选当前编辑网格。",
  rule: "相邻两档最大位移之差除以较细网格的位移，连续两次不超过 {n}% 才标为稳定。",
  run: "比较三档网格", running: "正在求解网格", grid: "网格", peak: "最大位移 (m)", change: "相对变化",
  refine: "继续加密至", restart: "重新开始比较", budget: "下一档 {grid} 超过交互预算（最多 {nodes} 个节点，每轴最多 {axis} 等分），未提交新任务。",
  unstable: "最大位移尚未稳定。不要将此网格的位移作为最终值。",
  stable: "最大位移连续两次满足容差。这不代表应力已收敛，也不代表已通过物理验证。",
  failed: "检查未完成，不能判断收敛。", triangle: "三角形", quad: "四边形",
};

export function WorkbenchPanelConvergence({ language, session, check }: {
  language: string; session: PanelSession; check: PanelCheck;
}) {
  const t = language.startsWith("zh") ? zh : en;
  const { source, kind, parameters: input, status, rows, error, supportIssue, next, targetLevels, contextId, revision } =
    useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  const boundaries = rows.at(-1)?.boundaries;
  const balance = rows.at(-1)?.forceBalance;
  const format = (pair: (number | null)[]) => "(" + pair.map(n => n === null ? "—" : Number(n.toPrecision(6))).join(", ") + ")";
  async function run(extend: boolean) {
    try {
      await session.invoke(extend ? "model/refinePanelMesh" : "model/checkPanelMeshes",
        { contextId, revision, ...(extend ? { afterJobId: rows.at(-1)?.jobId } : { source }) }, check);
    } catch {
      // Solver errors are published in the card; stale UI events do not replace newer results.
    }
  }
  return <details className="sidebar-card" data-workbench-panel-convergence>
    <summary>{t.title}</summary>
    <p className="card-copy">{source === "editor" ? t.editorHint : t.hint}</p>
    <label>{t.source}
      <select value={source} disabled={status === "running"} onChange={e => session.select(e.target.value as typeof source)}>
        <option value="draft">{t.draft}</option><option value="reference">{t.reference}</option><option value="editor">{t.editor}</option>
      </select>
    </label>
    <p className="card-copy">{kind === "plane_quad_2d" ? t.quad : t.triangle}{input && ` · ${input.divisionsX} × ${input.divisionsY} · ${input.loadY} N`}</p>
    {status === "unstable" && next?.allowed && <button type="button" className="solve-button" data-mesh-check-action="refine" onClick={() => run(true)}>
      {t.refine} {next.nx} × {next.ny}
    </button>}
    <button type="button" className={status === "idle" ? "solve-button" : undefined} data-mesh-check-action="run" disabled={status === "running"} onClick={() => run(false)}>
      {status === "running" ? `${t.running} (${Math.min(rows.length + 1, targetLevels)}/${targetLevels})` : status === "idle" ? t.run : t.restart}
    </button>
    {rows.length > 0 && <table><thead><tr><th>{t.grid}</th><th>{t.peak}</th><th>{t.change}</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.nx} title={row.jobId}><td>{row.nx} × {row.ny}</td>
        <td>{row.displacement.toExponential(4)}</td><td>{row.change === null ? "—" : `${(row.change * 100).toPrecision(3)}%`}</td></tr>)}</tbody></table>}
    <p className="card-copy">{t.rule.replace("{n}", String(100 * DISPLACEMENT_TOLERANCE))}</p>
    {boundaries && <details><summary>{t.readback}</summary><ul>
      {boundaries.map(b => <li key={b.edge}>{t.sides[b.edge]}: {b.nodes} {t.counts} {b.fixedX} / {b.fixedY};
        {" "}{t.force} ({Number(b.totalX.toPrecision(6))}, {Number(b.totalY.toPrecision(6))}) N</li>)}
    </ul><div data-panel-force-balance>
      {balance ? <>
        <p>{t.applied}: {format(balance.appliedN)} N · {t.reaction}: {format(balance.reactionN)} N</p>
        <p>{t.residual}: {format(balance.residualN)} N<br/>{t.moment} {format(balance.originM)} m: {balance.residualMomentNm.toExponential(3)} N·m</p>
        <p>{t.moments}: {format([balance.appliedMomentNm, balance.reactionMomentNm])} N·m</p>
        <p>{t.shown}: {balance.supports.length} / {balance.supportCount}</p>
        <ul>{balance.supports.map(p => <li key={p.atM.join(",")}>{format(p.atM)} m: {format(p.reactionN)} N</li>)}</ul>
      </> : t.noReactions}
    </div></details>}
    {(status === "unstable" || status === "failed") && <p role="alert"><strong>{t[status]}</strong> {supportIssue
      ? (t === zh ? zhSupportIssues : panelSupportIssues)[supportIssue] : error}
      {status === "unstable" && next && !next.allowed && t.budget.replace("{grid}", `${next.nx} × ${next.ny}`)
        .replace("{nodes}", String(MAX_CHECK_NODES)).replace("{axis}", String(MAX_PANEL_DIVISIONS))}
    </p>}
    {status === "stable" && <p role="status">{t.stable}</p>}
  </details>;
}
