import { instrumentStand, standBounds, standForceMinimum, standGoal, standLimit } from "./shared/stand-mission.js";

const en={
  title:"Geometry & loads",sample:"Example",custom:"Custom",cases:"load cases",stock:"Available areas (mm², increasing)",
  widthMm:"Width X (mm)",depthMm:"Depth Y (mm)",heightMm:"Height Z (mm)",modulusGPa:"Modulus E (GPa)",
  limitMm:"Max |u| (mm)",limitMPa:"Max |σ| (MPa)",forces:"Apex forces · independent cases (N)",
  reset:"Reset example",add:"+ Add case",remove:"Remove case",load:"Case",hint:"Z points up. One vector per solve; loads are not added.",
  areas:"Enter 2–12 increasing whole areas (1–1000 mm²), separated by commas.",
  zero:"Force magnitude must be at least 1 N.",duplicate:"This load duplicates case",range:"Expected range",
};
const zh={
  title:"尺寸与工况",sample:"示例",custom:"自定义",cases:"个工况",stock:"可选截面面积（mm²，从小到大）",
  widthMm:"宽 X（mm）",depthMm:"深 Y（mm）",heightMm:"高 Z（mm）",modulusGPa:"弹性模量 E（GPa）",
  limitMm:"位移上限（mm）",limitMPa:"应力上限（MPa）",forces:"顶点力 · 独立工况（N）",
  reset:"恢复示例",add:"＋ 添加工况",remove:"移除工况",load:"工况",hint:"Z 轴朝上。每行单独求解，不叠加。",
  areas:"用逗号分隔 2 到 12 个递增整数，面积范围 1 到 1000 mm²。",
  zero:"力的大小至少为 1 N。",duplicate:"载荷与此工况重复：",range:"允许范围",
};
const axes=["Fx","Fy","Fz"];

function numberInput(id,min,max) {
  const field=document.createElement("input");
  Object.assign(field,{id:"mission-stand-"+id,dir:"ltr",type:"number",min,max,step:"any",required:true});
  return field;
}

export function standForm(byId,changed) {
  const root=byId("stand-form"), grid=root.querySelector(".stand-dimensions");
  const stock=byId("stand-stock"),loads=byId("stand-loads"),add=byId("stand-add"),reset=byId("stand-reset");
  const note=byId("stand-note"),summary=byId("stand-summary");
  const defaults=instrumentStand(), fields={},labels={};
  let rows=[], t=en, manual, proposed;
  for (const [key,[lo,hi]] of Object.entries(standBounds)) {
    const label=document.createElement("label");
    labels[key]=document.createElement("span");
    fields[key]=numberInput(key,lo,hi);
    label.append(labels[key],fields[key]);
    grid.append(label);
  }
  function row(values) {
    return axes.map((axis,i)=>{
      const field=numberInput(axis,-standLimit.component,standLimit.component);
      field.value=values[i];
      return field;
    });
  }
  function layout() {
    loads.replaceChildren();
    for (const name of ["#",...axes,""]) {
      const label=document.createElement("span");
      label.textContent=name;
      loads.append(label);
    }
    rows.forEach((inputs,i)=>{
      const ordinal=document.createElement("span"),remove=document.createElement("button");
      ordinal.textContent=String(i+1);
      inputs.forEach((input,j)=>{
        input.id="mission-stand-"+(i+1)+"-"+axes[j];
        input.setAttribute("aria-label",t.load+" "+(i+1)+" · "+axes[j]+" (N)");
      });
      remove.type="button";
      remove.textContent="−";
      remove.title=t.remove+" "+(i+1);
      remove.setAttribute("aria-label",remove.title);
      remove.disabled=rows.length<=1;
      remove.addEventListener("click",()=>{
        if (rows.length<=1) return;
        rows.splice(i,1);
        layout();
        changed();
        rows[Math.min(i,rows.length-1)][0].focus();
      });
      loads.append(ordinal,...inputs,remove);
    });
    add.disabled=rows.length>=standLimit.cases;
  }
  function restore(brief=defaults) {
    for (const [key,field] of Object.entries(fields)) field.value=brief[key];
    stock.value=brief.stockMm2.join(", ");
    rows=brief.loadsN.map(row);
    layout();
  }
  // Keep the unvalidated text too: a manual form may have a partially typed
  // load or stock list when its owner tries a request from Home.
  function capture() {
    return {
      values:Object.fromEntries(Object.entries(fields).map(([k,f])=>[k,f.value])),
      stock:stock.value, loads:rows.map(inputs=>inputs.map(input=>input.value)), open:root.open,
    };
  }
  function leavePreview() {
    if (!manual) return;
    for (const [k,f] of Object.entries(fields)) f.value=manual.values[k];
    stock.value=manual.stock;
    rows=manual.loads.map(row);
    root.open=manual.open;
    layout();
    manual=proposed=undefined;
  }
  function explain(brief) {
    const symbols={widthMm:"X",depthMm:"Y",heightMm:"Z",modulusGPa:"E",limitMm:"|u|",limitMPa:"|σ|"};
    for (const [k,[min,max]] of Object.entries(standBounds)) {
      if (!(brief[k]>=min && brief[k]<=max)) {
        const unit=k==="modulusGPa"?"GPa":k==="limitMPa"?"MPa":"mm";
        return symbols[k]+" ∈ ["+min+", "+max+"] "+unit;
      }
    }
    if (brief.loadsN.length>standLimit.cases) return "[Fx, Fy, Fz] N × 1–"+standLimit.cases;
    for (const [i,v] of brief.loadsN.entries()) {
      const j=brief.loadsN.findIndex(prev=>prev.every((x,k)=>x===v[k]));
      if (j<i) return "#"+(i+1)+" = #"+(j+1)+" · ["+v.join(", ")+"] N";
      if (!standForceMinimum(v)) return "#"+(i+1)+" · |F| ≥ 1 N";
      const axis=v.findIndex(x=>Math.abs(x)>standLimit.component);
      if (axis>=0) return "#"+(i+1)+" · |"+axes[axis]+"| ≤ "+standLimit.component+" N";
    }
    return "[Fx, Fy, Fz] N";
  }
  function prefill(hint) {
    if (!hint) return "X × Y × Z mm · [Fx, Fy, Fz] N";
    const brief={...defaults,...hint};
    try { standGoal(brief); } catch { return explain(brief); }
    if (!manual) {
      manual=capture();
      restore(brief);
    } else {
      // Rewording a request is not a reset. Replace only changed declarations,
      // comparing them with the previous text, not the current edited form.
      for (const [key,field] of Object.entries(fields)) {
        if (hint[key]!==proposed[key]) field.value=brief[key];
      }
      if (JSON.stringify(hint.loadsN)!==JSON.stringify(proposed.loadsN)) {
        rows=brief.loadsN.map(row);
        layout();
      }
    }
    proposed=hint;
    root.open=true;
    return "";
  }
  restore();
  add.addEventListener("click",()=>{
    if (rows.length>=standLimit.cases) return;
    rows.push(row([0,0,""]));
    layout();
    changed();
    rows.at(-1)[2].focus();
  });
  reset.addEventListener("click",()=>{ restore(); changed(); });
  root.addEventListener("input",changed);

  function snapshot() {
    return JSON.stringify([stock.value,...Object.values(fields).map(f=>f.value),...rows.map(r=>r.map(f=>f.value))]);
  }
  function read() {
    const brief={designs:defaults.designs};
    const range=(field,name)=>({field,error:name+" · "+t.range+": "+field.min+" … "+field.max});
    for (const [key,field] of Object.entries(fields)) {
      if (!field.validity.valid || !Number.isFinite(field.valueAsNumber)) return range(field,t[key]);
      brief[key]=field.valueAsNumber;
    }
    const areas=stock.value.split(/[,，]/).map(v=>v.trim());
    brief.stockMm2=areas.map(Number);
    if (areas.length<2 || areas.length>standLimit.stock || areas.some(v=>!/^\d+$/.test(v)) ||
        brief.stockMm2.some((n,i,a)=>n<1 || n>standLimit.area || (i>0 && n<=a[i-1])))
      return {field:stock,error:t.areas};
    brief.loadsN=[];
    for (const [i,row] of rows.entries()) {
      const prefix=t.load+" "+(i+1)+" · ";
      for (const [j,input] of row.entries()) {
        if (!input.validity.valid || !Number.isFinite(input.valueAsNumber)) return range(input,prefix+axes[j]+" (N)");
      }
      const v=row.map(input=>input.valueAsNumber);
      if (!standForceMinimum(v)) return {field:row[2],error:prefix+t.zero};
      const other=brief.loadsN.findIndex(prev=>prev.every((x,j)=>x===v[j]));
      if (other>=0) return {field:row[0],error:prefix+t.duplicate+" "+(other+1)};
      brief.loadsN.push(v);
    }
    const approved=snapshot();
    return {brief,goal:standGoal(brief),unchanged:()=>snapshot()===approved};
  }
  function render(language) {
    const next=language.startsWith("zh")?zh:en;
    if (next!==t) { t=next; layout(); }
    for (const [key,label] of Object.entries(labels)) label.textContent=t[key];
    byId("stand-stock-label").textContent=t.stock;
    byId("stand-loads-label").textContent=t.forces;
    add.textContent=t.add;
    reset.textContent=t.reset;
    const result=read(), b=result.brief;
    summary.textContent=b?[t.title,result.goal==="minimum_volume"?t.sample:t.custom,
      b.widthMm+" × "+b.depthMm+" × "+b.heightMm+" mm",rows.length+" "+t.cases].join(" · "):t.title;
    for (const input of root.querySelectorAll("[aria-invalid]")) input.removeAttribute("aria-invalid");
    result.field?.setAttribute("aria-invalid","true");
    note.textContent=result.error??t.hint;
    note.toggleAttribute("data-invalid",!!result.error);
    return result;
  }
  return {render,prefill,leavePreview,focus(field){root.open=true;field.focus();}};
}
