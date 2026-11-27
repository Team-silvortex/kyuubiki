"use client";

import { useMemo, useState } from "react";
import type { createPanelEdgeBinding, PanelEdgeEdit, PanelSide } from "@/lib/models/panel-edge";

type Props = { language: string; binding: ReturnType<typeof createPanelEdgeBinding>;
  action: (id: string, payload: Record<string, unknown>) => unknown };
const en = {
  title: "Boundary conditions · editor mesh", edge: "Straight edge", left: "Left", right: "Right", top: "Top", bottom: "Bottom",
  nodes: "nodes", fixed: "Fixed X / Y", resultant: "Resultant", kind: "Replace", force: "Total force (N)",
  xy: "Fix X and Y", x: "Fix X only", y: "Fix Y only", free: "Release X and Y", apply: "Apply to this edge",
  hint: "Includes both corners. Force replaces both components, distributed by segment length. Supports leave loads unchanged.",
};
const zh: typeof en = {
  title: "边界条件 · 当前编辑网格", edge: "直边", left: "左边", right: "右边", top: "上边", bottom: "下边",
  nodes: "个节点", fixed: "约束数 X / Y", resultant: "合力", kind: "替换", force: "总力 (N)",
  xy: "固定 X、Y", x: "仅固定 X", y: "仅固定 Y", free: "释放 X、Y", apply: "应用到此边",
  hint: "包含两端角点。总力按边段长度分配，替换两个方向原有的节点力；修改约束不改变载荷。",
};

export function WorkbenchPanelEdge(props: Props) {
  const [open, setOpen] = useState(false);
  const t = props.language.startsWith("zh") ? zh : en;
  return <details className="sidebar-card" data-workbench-panel-edge onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>{t.title}</summary>
    {open && <EdgeForm {...props} t={t} />}
  </details>;
}

function EdgeForm({ binding, action, t }: Props & { t: typeof en }) {
  const [edge, setEdge] = useState<PanelSide>("right");
  const [mode, setMode] = useState("force");
  const [x, setX] = useState("0"), [y, setY] = useState("");
  const [failure, setFailure] = useState("");
  const observation = useMemo(() => {
    try { return { data: binding.inspect(edge) }; }
    catch (err) { return { error: String(err) }; }
  }, [binding, edge]);
  const data = observation.data;
  const valid = mode !== "force" || [x, y].every(s => s.trim() && Number.isFinite(Number(s)));
  function apply() {
    if (!data || !valid) return;
    const edit: PanelEdgeEdit = mode === "force" ? { kind: "totalLoad", x: Number(x), y: Number(y) } :
      { kind: "supports", x: mode.includes("x"), y: mode.includes("y") };
    try { action("model/applyPanelEdge", { edge, edgeToken: data.edgeToken, edit }); setFailure(""); }
    catch (error) { setFailure(String(error)); }
  }
  return <>
    <label>{t.edge}<select value={edge} onChange={e => { setEdge(e.target.value as PanelSide); setFailure(""); }}>
      {(["left", "right", "bottom", "top"] as const).map(v => <option value={v} key={v}>{t[v]}</option>)}
    </select></label>
    {data && <p className="card-copy" role="status">{data.nodes} {t.nodes} · {t.fixed} {data.fixedX} / {data.fixedY}<br/>
      {t.resultant} (X, Y): ({Number(data.totalX.toPrecision(6))}, {Number(data.totalY.toPrecision(6))}) N</p>}
    <label>{t.kind}<select value={mode} onChange={e => { setMode(e.target.value); setFailure(""); }}>
      {(["force", "xy", "x", "y", "free"] as const).map(v => <option value={v} key={v}>{t[v]}</option>)}
    </select></label>
    {mode === "force" && <div className="field-grid">
      <label>Fx (N)<input type="number" step="any" value={x} onChange={e => setX(e.target.value)} /></label>
      <label>Fy (N)<input type="number" step="any" value={y} onChange={e => setY(e.target.value)} /></label>
    </div>}
    <p className="card-copy">{t.hint}</p>
    <button type="button" disabled={!data || !valid} onClick={apply}>{t.apply}</button>
    {(failure || observation.error) && <p role="alert">{failure || observation.error}</p>}
  </>;
}
