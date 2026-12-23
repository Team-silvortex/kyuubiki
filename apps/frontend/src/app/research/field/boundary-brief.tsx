import type { FieldProgress } from "@/lib/scripting/lese-field-run";
import css from "./boundary-brief.module.css";

// A projection of the checked Workbench entry receipt. No candidate is
// selected here; the editor appears on confirmation or manual takeover.
export function BoundaryBrief({progress,zh}:{progress?:FieldProgress;zh:boolean}) {
  const choices=progress?.choices;
  const free=progress?.goal==="free_potential";
  const goal=free ? (zh ? "至少一个节点的电势未知" : "At least one unknown potential") :
    (zh ? "每个节点的电势均已给定" : "All nodal potentials prescribed");
  return <section className={css.desk} data-boundary-brief="">
    <div className={css.sheet}>
      <div className={css.path}>{zh ? "电场 → 热场 → 检查热弹性条件" : "Electric → Heat → Check thermal response"}</div>
      <h2>{progress ? goal : (zh ? "检查场传递条件" : "Preparing field transfer")}</h2>
      {choices ? <table>
        <thead><tr><th>{zh ? "候选单元" : "Candidate"}</th><th>{zh ? "给定电势" : "Prescribed"}</th>
          <th>{zh ? "未知电势" : "Unknown"}</th></tr></thead>
        <tbody>{choices.map(({shape,fixed,free})=><tr key={shape}>
          <th scope="row"><span data-shape={shape} aria-hidden="true"/>
            {shape==="triangle" ? (zh ? "三角形" : "Triangle") : (zh ? "四边形" : "Quadrilateral")}</th>
          <td>{fixed}</td><td>{free}</td>
        </tr>)}</tbody>
      </table> : <p>{zh ? "等待 Workbench 核对边界条件…" : "Waiting for Workbench to verify the boundaries…"}</p>}
      <p>{zh ? "选择确认后将显示单元。此时还没有创建项目。" :
        "The editor will show the confirmed cell. No project has been created yet."}</p>
    </div>
  </section>;
}
