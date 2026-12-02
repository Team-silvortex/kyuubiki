"use client";

import { useId, useState } from "react";
import type { PanelEdgeEdit } from "@/lib/models/panel-edge";
import { MAX_PANEL_SPANS, validPanelSpans, type PanelSpan } from "@/lib/models/panel-span-load";

type Props = { zh: boolean; spans: PanelSpan[]; range: readonly number[]; axis: string; apply: (edit: PanelEdgeEdit) => void };
const blank = {fromM:"",toM:"",x:"0",y:""};
export function WorkbenchPanelSpanList({zh, spans, range, axis, apply}: Props) {
  const selectId = useId();
  const [selected,setSelected] = useState(-1), [fields,setFields] = useState(blank);
  function select(index: number) {
    const s = spans[index];
    setSelected(index); setFields(s ? {fromM:String(s.fromM),toM:String(s.toM),x:String(s.x),y:String(s.y)} : blank);
  }
  const next = {fromM:Number(fields.fromM),toM:Number(fields.toM),x:Number(fields.x),y:Number(fields.y)};
  const list = selected < 0 ? [...spans,next] : spans.map((s,i) => i === selected ? next : s);
  const valid = Object.values(fields).every(v => v.trim()) && next.fromM >= range[0] && next.toM <= range[1] && validPanelSpans(list);
  function submit(rows: PanelSpan[]) {
    apply(rows.length ? {kind:"spanLoads",spans:rows} : {kind:"totalLoad",x:0,y:0});
  }
  return <>
    <div><label htmlFor={selectId}>{zh ? "载荷段" : "Load interval"}</label>
    <select id={selectId} value={selected} onChange={e => select(Number(e.target.value))}>
      <option value={-1}>{zh ? "添加一段" : "Add an interval"}</option>
      {spans.map((s,i) => <option key={i} value={i}>#{i+1} · [{s.fromM}, {s.toM}] m · ({s.x}, {s.y}) N</option>)}
    </select></div>
    <p className="card-copy">{axis}: [{range.join(", ")}] m · {spans.length}/{MAX_PANEL_SPANS}.{" "}
      {zh ? "每段输入总力（N）。重叠部分的力叠加；同一范围请编辑已有段。整边均布力将被替换。" :
        "Use total N per interval. Overlaps add; edit the existing interval for identical bounds. Replaces a whole-edge distribution."}</p>
    <div className="field-grid">{(["fromM","toM","x","y"] as const).map((key,i) =>
      <label key={key}>{[zh ? "起始坐标 (m)" : "From (m)",zh ? "终止坐标 (m)" : "To (m)","Fx (N)","Fy (N)"][i]}
        <input type="number" step="any" value={fields[key]} onChange={e => setFields({...fields,[key]:e.target.value})}/></label>)}</div>
    <button type="button" disabled={!valid} onClick={() => submit(list)}>
      {selected < 0 ? (zh ? "添加此段" : "Add interval") : (zh ? "更新此段" : "Update interval")}</button>
    {selected >= 0 && <button type="button" onClick={() => submit(spans.filter((_,i) => i !== selected))}>
      {zh ? "移除此段" : "Remove interval"}</button>}
  </>;
}
