import type { CantileverReview } from "@/lib/projects/cantilever-review";
import { reviewCopy } from "./archive-review-copy";
import styles from "./cantilever-review.module.css";

type Props = { review: CantileverReview; language: string; jobId: string; select: (id: string) => void };
function mm(m: number) {
  if (Math.abs(m) < 1e3) return (m * 1000).toFixed(6);
  const [value, exponent] = m.toExponential(3).split("e");
  return value + "e" + (Number(exponent) + 3);
}

export function CantileverReviewPanel({ review, language, jobId, select }: Props) {
  const c = reviewCopy(language);
  if (review.state === "unavailable") {
    return <p role="alert" data-workbench-review="unavailable">{c.unavailable}</p>;
  }
  const verified = review.passed === 6;
  const last = review.pairs[review.pairs.length - 1];
  return <section className={styles.panel} data-workbench-review={verified ? "matched" : "mismatch"}>
    <strong>{c.tip} <bdi>u<sub>y</sub> (mm)</bdi></strong>
    <small>{c.pair}</small>
    <table dir="ltr" aria-label={c.tip}>
      <thead><tr><th scope="col">F (N)</th><th scope="col">3 mm</th><th scope="col">4 mm</th></tr></thead>
      <tbody>{review.pairs.map(({ force, thin, thick }) =>
        <tr key={force}>
          <th scope="row">{force}</th>
          {[thin, thick].map((reading, i) => <td key={reading.jobId}>
            <button type="button" aria-pressed={jobId === reading.jobId}
              data-case={reading.jobId} data-matched={reading.passed}
              aria-label={`${3 + i} mm · ${force} N · ${c.pair}: ${mm(reading.actual)} / ${mm(reading.reference)} mm`}
              onClick={() => select(reading.jobId)}>
              <span>{!reading.passed && "! "}{mm(reading.actual)}</span>
              <small>{mm(reading.reference)}</small>
            </button>
          </td>)}
        </tr>)}</tbody>
    </table>
    <div className={styles.checks}>
      <span>{c.checks} <b data-matched={verified}>{review.passed}/6</b></span>
      <bdi dir="ltr">max |Δu<sub>y</sub>| = {review.maxError.toExponential(2)} m</bdi>
    </div>
    {verified && <div className={styles.target} data-workbench-review="target">
      <span>{c.target} <bdi dir="ltr">({last.force} N) · |u<sub>y</sub>| ≤ 1 mm</bdi></span>
      {[last.thin, last.thick].map((r, i) => <bdi key={r.jobId} className={styles.bar} dir="ltr"
        data-over={Math.abs(r.actual) > 0.001}>
        <span>{i + 3} mm</span>
        <i aria-hidden="true"><i style={{ width: Math.abs(r.actual) / 0.002 * 100 + "%" }} /></i>
        <span>{Math.abs(r.actual) > 0.001 ? ">" : "≤"} 1 mm</span>
      </bdi>)}
    </div>}
    <small>Agent · <bdi>{review.worker}</bdi></small>
  </section>;
}
