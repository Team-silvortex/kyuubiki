import type { TrussBrief, TrussFeedback, Pair } from "../../../../../desktop-shared/src/truss-study";
import { trussCopy, trussRejection } from "../../../../../desktop-shared/src/truss-study-copy";
import css from "./rack-brief.module.css";

// Coordinates are the approved mounting points, not suggested members or a
// deformed mesh. A load range represents the simultaneous cases in the brief.
export function RackBrief({brief,language,rejected}:{brief:TrussBrief; language:string; rejected?:TrussFeedback}) {
  const t=trussCopy(language);
  const points: Pair[]=[[0,0],[brief.spanMm,0],brief.loadPointMm!,...brief.otherJointsMm!];
  const x=(n:number)=>60+n*0.7, y=(n:number)=>290-n*0.7;
  const clearance=brief.clearanceMm;
  const blocked=rejected?.member ? [rejected.member] : rejected?.crossing ?? [];
  const issue=rejected && trussRejection(language,rejected.issue,rejected.crossing,rejected.member,rejected.segments);
  const force=(node:number)=>{
    const loads=node===2 ? brief.forcesN :
      (brief.additionalLoadsN??[]).flatMap(row=>row.filter(([id])=>node===id).map(([,u,v])=>[u,v]));
    if (!loads.length) return null;
    const range=(axis:number)=>{
      const values=loads.map(load=>load[axis]);
      const lo=Math.min(...values),hi=Math.max(...values);
      return lo===hi ? String(lo) : lo===-hi ? "±"+hi : lo+"…"+hi;
    };
    return (loads.some(v=>v[0]!==0) ? "("+range(0)+", "+range(1)+")" : range(1))+" N";
  };
  return <section className={css.brief} data-study-input="rack" lang={language}>
    <header><strong>{t.point} (mm)</strong><span>{t.load} × {brief.forcesN.length}</span></header>
    <svg viewBox="0 0 960 390" role="img" aria-label={t.point} direction="ltr">
      {clearance && <rect x={x(clearance[0])} y={y(clearance[3])} width={(clearance[2]-clearance[0])*0.7}
        height={(clearance[3]-clearance[1])*0.7} fill="#ffb06818" stroke="#efb375" strokeDasharray="5 4"/>}
      {issue && blocked.map(([a,b],k)=>points[a] && points[b] && (
        <line key={k} data-rejected-segment={a+"-"+b} stroke="#ff8678" strokeWidth="3" strokeDasharray="9 5"
          x1={x(points[a][0])} y1={y(points[a][1])} x2={x(points[b][0])} y2={y(points[b][1])}>
          <title>{issue.label}</title>
        </line>
      ))}
      {points.map(([u,v],i)=>{
        const label=force(i);
        return <g key={i} transform={"translate("+x(u)+","+y(v)+")"} data-mount={i}>
          <title>N{i} · {u}, {v} mm</title>
          {label && <g fill="var(--force)">
            <text y="-67">{label}</text>
            <path d="M-1.5 -54h3v24h5L0 -18l-6.5 -12h5Z"/>
          </g>}
          {i<2 && <path d={i===0 ? "M0 3l-11 17h22Z" : "M0 3l-11 17h22ZM-12 25h24"} fill="none" stroke="currentColor" strokeWidth="2"/>}
          <circle r="7" fill={label?"var(--force)":"var(--node)"} stroke="#12171e" strokeWidth="2"/>
          <text y={v===0 ? -18 : 31}>N{i}</text>
        </g>;
      })}
      <path d="M60 340v12m0 -6h840m0 -6v12" stroke="currentColor" opacity=".55"/>
      <text x="480" y="374">{brief.spanMm} mm</text>
    </svg>
    <footer dir="ltr"><span>E = {brief.modulusGPa} GPa</span>
      <span>|u| ≤ {brief.displacementMm} mm</span><span>|σ| ≤ {brief.stressMPa} MPa</span></footer>
  </section>;
}
