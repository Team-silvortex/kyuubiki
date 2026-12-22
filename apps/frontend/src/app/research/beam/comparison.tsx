import type { BeamMissionRecord, MissionProgress } from "@/lib/workbench/beam-mission-run";
import { beamDesignCopy } from "@/components/workbench/model/beam-design-copy";
import type { MissionLabels } from "./copy";
import css from "./view.module.css";
import { explanation, sampledDimensions } from "./report";

function Explain({ record, t }: { record: BeamMissionRecord; t: MissionLabels }) {
  const { notes, caution } = explanation(record, t);
  if (!notes.length) return null;
  return <div className={css.explain}>
    {notes.map((note, i) => <p key={i} data-mission-comparison={i === 1 ? "" : undefined}>{note}</p>)}
    {caution && <p className={css.caution}>{caution}</p>}
  </div>;
}

export function Comparison({ p, record, t, language }: {
  p?: MissionProgress; record?: BeamMissionRecord; t: MissionLabels; language: string;
}) {
  const labels = beamDesignCopy(language);
  const group = p?.candidates ?? [], count = group.filter(row => row.passed).length;
  return <>
    <section className={css.candidates}>
      <h2>{group.length ? t.counts(count, group.length) : t.question}</h2>
      {record && <Explain record={record} t={t}/>}
      {!record?.winners.length && <p>{t.rule}</p>}
      {p?.reason === "repeated" && <p>{t.repeated}</p>}
      {p?.reason === "budget" && <p>{t.budget}</p>}
      {p?.reason === "finish" && <p>{t.finish}</p>}
    </section>
    {group.length > 0 && <details>
      <summary>{t.compare}
        {p?.phase === "done" && <small data-mission-sampling=""> · {sampledDimensions(group, t)}</small>}
      </summary>
      <div className={css.rows}>
        <table><thead><tr><th>{t.id}</th><th>{labels.materials}</th>
          <th>{t.size} (mm)</th><th>{t.mass} (g)</th>
          <th>{t.tip} (mm)</th><th>{t.stress} (MPa)</th><th>{labels.results}</th></tr></thead>
          <tbody>{group.map(d => <tr key={d.round + d.id} data-ok={d.passed}
            data-recommended={record?.winners.some(w => w.round === d.round && w.id === d.id) || undefined}>
            <td>{d.round} · {d.id}</td><td>{d.material}</td><td>{d.widthMm} × {d.thicknessMm}</td>
            <td>{d.massG.toFixed(6)}</td><td>{d.displacementMm.toFixed(6)}</td><td>{d.stressMPa.toFixed(3)}</td>
            <td>{d.passed ? labels.feasible : t.exceeded}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </details>}
  </>;
}
