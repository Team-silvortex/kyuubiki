"use client";

import { useMemo, useState } from "react";
import type { createPanelEdgeBinding, PanelEdgeEdit, PanelSide } from "@/lib/models/panel-edge";
import { WorkbenchPanelSpanList } from "./workbench-panel-span-list";

type Props = { language: string; binding: ReturnType<typeof createPanelEdgeBinding>;
  action: (id: string, payload: Record<string, unknown>) => unknown };
const en = {
  title: "Boundary conditions · editor mesh", edge: "Straight edge", left: "Left", right: "Right", top: "Top", bottom: "Bottom",
  nodes: "nodes", fixed: "Fixed X / Y", resultant: "Nodal sum (includes shared corners)", kind: "Replace", force: "Total force (N)",
  legacy: "This file uses ordered corner loads. Reapplying a distributed force switches all shared corners to additive loads; review before refining.",
  xy: "Fix X and Y", x: "Fix X only", y: "Fix Y only", free: "Release X and Y", apply: "Apply to this edge",
  point: "Single vertex support", position: "Vertex location", first: "Start", last: "End", custom: "Coordinate",
  at: "Coordinate (m)", axes: "Point restraints", applyPoint: "Apply to this vertex",
  noVertex: "Use the exact coordinate of an existing vertex on this edge.",
  pointLoad: "Concentrated force at a vertex", nodal: "Net nodal force",
  spanLoad: "Uniform force over an interval", from: "From (m)", to: "To (m)", applySpan: "Apply to this interval",
  spanLoads: "Multiple uniform load intervals",
  interval: "Loaded interval", spanHint: "Enter the total force in N, not N/m. Replaces this edge's distributed load only. Endpoints need not be vertices.",
  pointHint: "Adds to the distributed force at this vertex. Reapplying replaces only the concentrated force; enter zero in both axes to remove it.",
  hint: "Includes both corners. The distributed force is allocated by segment length. Declared concentrated forces are retained.",
};
const zh: typeof en = {
  title: "边界条件 · 当前编辑网格", edge: "直边", left: "左边", right: "右边", top: "上边", bottom: "下边",
  nodes: "个节点", fixed: "约束数 X / Y", resultant: "边上节点合力（含共用角点）", kind: "替换", force: "总力 (N)",
  legacy: "此文件仍按声明顺序覆盖角点载荷。重新应用分布力后，所有共用角点将按叠加计算；请核对后再加密。",
  xy: "固定 X、Y", x: "仅固定 X", y: "仅固定 Y", free: "释放 X、Y", apply: "应用到此边",
  point: "单节点支承", position: "节点位置", first: "起点", last: "终点", custom: "指定坐标",
  at: "坐标 (m)", axes: "点支承方向", applyPoint: "应用到此节点", noVertex: "请输入这条边上已有节点的精确坐标。",
  pointLoad: "节点集中力", nodal: "节点合力",
  spanLoad: "局部均布力", from: "起始坐标 (m)", to: "终止坐标 (m)", applySpan: "应用到此区间",
  spanLoads: "多段局部均布力",
  interval: "加载区间", spanHint: "输入区间内的总力（N），不是线载荷强度（N/m）。只替换这条边的分布力，端点不必落在节点上。",
  pointHint: "集中力与此处的分布力叠加。再次应用只替换集中力；两个方向都填零即可移除。",
  hint: "包含两端角点。分布力按边段长度分配；已声明的集中力会保留。",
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
  const [anchor, setAnchor] = useState("first"), [coord, setCoord] = useState(""), [axes, setAxes] = useState("xy");
  const [x, setX] = useState("0"), [y, setY] = useState("");
  const [from, setFrom] = useState(""), [to, setTo] = useState("");
  const [failure, setFailure] = useState("");
  const observation = useMemo(() => {
    try { return { data: binding.inspect(edge) }; }
    catch (err) { return { error: String(err) }; }
  }, [binding, edge]);
  const data = observation.data;
  const savedSpan = data?.declarations.find(r => r.kind === "spanLoad");
  const savedList = data?.declarations.find(r => r.kind === "spanLoads");
  const spans = savedList?.kind === "spanLoads" ? savedList.spans : savedSpan?.kind === "spanLoad" ?
    [{fromM:savedSpan.fromM,toM:savedSpan.toM,x:savedSpan.x,y:savedSpan.y}] : [];
  const isSpan = mode === "spanLoad", isPoint = mode === "point" || mode === "pointLoad";
  const isForce = isSpan || mode === "force" || mode === "pointLoad";
  const atM = anchor === "custom" ? (coord.trim() ? Number(coord) : NaN) : data?.rangeM[anchor === "first" ? 0 : 1];
  const point = useMemo(() => {
    if (!isPoint || typeof atM !== "number" || !Number.isFinite(atM) || !data) return;
    try { return binding.inspect(edge, atM).point; } catch { return; }
  }, [binding, edge, data, atM, isPoint]);
  const valid = (!isPoint || !!point) && (!isForce || [x, y].every(s => s.trim() && Number.isFinite(Number(s)))) &&
    (!isSpan || (data && from.trim() && to.trim() && Number(from) >= data.rangeM[0] && Number(from) < Number(to) && Number(to) <= data.rangeM[1]));
  function apply() {
    if (!data || !valid) return;
    const edit: PanelEdgeEdit = mode === "point" && atM !== undefined ? { kind: "pointSupport", atM, x: axes.includes("x"), y: axes.includes("y") } :
      mode === "pointLoad" && atM !== undefined ? { kind: "pointLoad", atM, x: Number(x), y: Number(y) } :
      isSpan ? { kind: "spanLoad", fromM: Number(from), toM: Number(to), x: Number(x), y: Number(y) } :
      mode === "force" ? { kind: "totalLoad", x: Number(x), y: Number(y) } :
      { kind: "supports", x: mode.includes("x"), y: mode.includes("y") };
    commit(edit);
  }
  function commit(edit: PanelEdgeEdit) {
    if (!data) return;
    try { action("model/applyPanelEdge", { edge, edgeToken: data.edgeToken, edit }); setFailure(""); }
    catch (error) { setFailure(String(error)); }
  }
  return <>
    <label>{t.edge}<select value={edge} onChange={e => { setEdge(e.target.value as PanelSide); setFailure(""); }}>
      {(["left", "right", "bottom", "top"] as const).map(v => <option value={v} key={v}>{t[v]}</option>)}
    </select></label>
    {data && <p className="card-copy" role="status">{data.nodes} {t.nodes} · {t.fixed} {data.fixedX} / {data.fixedY}<br/>
      {t.resultant} (X, Y): ({Number(data.totalX.toPrecision(6))}, {Number(data.totalY.toPrecision(6))}) N
      {savedSpan?.kind === "spanLoad" && <><br/>{t.interval}: [{savedSpan.fromM}, {savedSpan.toM}] m · ({savedSpan.x}, {savedSpan.y}) N</>}
      {savedList?.kind === "spanLoads" && <><br/>{t.spanLoads}: {spans.length}</>}</p>}
    {data?.legacyCorners && <p role="alert">{t.legacy}</p>}
    <label>{t.kind}<select value={mode} onChange={e => { setMode(e.target.value); setFailure(""); }}>
      {(["force", "spanLoad", "spanLoads", "pointLoad", "xy", "x", "y", "free", "point"] as const).map(v => <option value={v} key={v}>{t[v]}</option>)}
    </select></label>
    {mode === "spanLoads" ? data && <WorkbenchPanelSpanList key={binding.id+edge} zh={t === zh} spans={spans}
      range={data.rangeM} axis={edge === "top" || edge === "bottom" ? "X" : "Y"} apply={commit}/> : <>
    {isForce && <div className="field-grid">
      <label>Fx (N)<input type="number" step="any" value={x} onChange={e => setX(e.target.value)} /></label>
      <label>Fy (N)<input type="number" step="any" value={y} onChange={e => setY(e.target.value)} /></label>
    </div>}
    {isSpan && data && <div className="field-grid">
      <label>{t.from}<input type="number" step="any" value={from} onChange={e => { setFrom(e.target.value); setFailure(""); }}/></label>
      <label>{t.to}<input type="number" step="any" value={to} onChange={e => { setTo(e.target.value); setFailure(""); }}/></label>
    </div>}
    {isPoint ? <>
      <label>{t.position}<select value={anchor} onChange={e => { setAnchor(e.target.value); setFailure(""); }}>
        {(["first", "last", "custom"] as const).map(v => <option value={v} key={v}>{t[v]}</option>)}
      </select></label>
      {anchor === "custom" && <label>{edge === "left" || edge === "right" ? "Y" : "X"} · {t.at}
        <input type="number" step="any" value={coord} onChange={e => { setCoord(e.target.value); setFailure(""); }}/></label>}
      {mode === "point" && <label>{t.axes}<select value={axes} onChange={e => setAxes(e.target.value)}>
        {(["xy", "x", "y", "free"] as const).map(v => <option value={v} key={v}>{t[v]}</option>)}
      </select></label>}
      <p className="card-copy" role="status">{point ? `${point.nodeId} · (${point.xM}, ${point.yM}) m · ` +
        (mode === "point" ? `${t.fixed}: ${Number(point.fixedX)} / ${Number(point.fixedY)}` :
          `${t.nodal}: (${Number(point.loadX.toPrecision(6))}, ${Number(point.loadY.toPrecision(6))}) N`) : t.noVertex}</p>
      {mode === "pointLoad" && <p className="card-copy">{t.pointHint}</p>}
    </> : <p className="card-copy">{isSpan && data ? t.spanHint + " " + (edge === "top" || edge === "bottom" ? "X" : "Y") +
      ": [" + data.rangeM.join(", ") + "] m" : t.hint}</p>}
    <button type="button" disabled={!data || !valid} onClick={apply}>{isPoint ? t.applyPoint : isSpan ? t.applySpan : t.apply}</button>
    </>}
    {(failure || observation.error) && <p role="alert">{failure || observation.error}</p>}
  </>;
}
