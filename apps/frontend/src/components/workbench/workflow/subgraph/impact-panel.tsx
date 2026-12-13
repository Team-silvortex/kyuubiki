import type { PublicationReview } from "./asset-storage";
import { errorLabel, type Labels } from "./copy";
import type { UpgradeIssue } from "./upgrade-contract";
import "./impact-panel.css";

type Report = NonNullable<PublicationReview["canvas"]>;

function Issue({ issue, labels }: { issue: UpgradeIssue; labels: Labels }) {
  if (issue.kind === "blocked") return <li>{errorLabel(Error(issue.code), labels)}</li>;
  if (issue.kind === "parameter") return <li>
    <b>{issue.name}</b> · {issue.before} → {issue.after ?? labels.removed}
  </li>;
  const change = issue.reason === "artifact" ? labels.artifact : issue.reason === "dataset" ? labels.binding : "";
  return <li>{labels[issue.direction]} · <b>{issue.name}</b><br />
    {change ? <>{change}: {issue.before ?? "∅"} → {issue.after ?? "∅"}</>
      : <>{issue.reason === "added" ? labels.added : labels.removed} · {issue.after ?? issue.before}</>}
    {issue.external && <small>{issue.direction === "inputs" ? labels.source : labels.destination}: {issue.external.join(", ")}</small>}
  </li>;
}

function Target({ report, title, id, to, labels }: {
  report: Report; title: string; id?: string; to: number; labels: Labels;
}) {
  const issues = report.instances.flatMap((instance) => instance.issues);
  const ports = issues.some((item) => item.kind === "port");
  const parameters = issues.some((item) => item.kind === "parameter");
  const blocked = report.error || issues.some((item) => item.kind === "blocked");
  const versions = [...new Set(report.instances.map((instance) => "v" + instance.from))];
  return <details data-impact-target={id ?? "canvas"} data-compatible={report.compatible} open={!report.compatible}>
    <summary>
      <b>{title}</b>
      <small>{versions.join(", ")} → v{to} · {report.instances.length} {labels.linked}</small>
      <span className="sg-impact-state">
        {report.compatible && <span>{labels.compatible}</span>}
        {ports && <span data-conflict="port">{labels.ports}</span>}
        {parameters && <span data-conflict="parameter">{labels.conflict}</span>}
        {blocked && <span data-conflict="other">{labels.blocked}</span>}
      </span>
    </summary>
    {id && <small>{id}</small>}
    {report.error && <p>{errorLabel(Error(report.error), labels)}</p>}
    {report.instances.map((ref) => <div key={ref.id} className="sg-impact-instance">
      <b>{ref.name}</b> · {ref.id} · v{ref.from}
      {!!ref.issues.length && <ul>{ref.issues.map((issue, i) =>
        <Issue key={i} issue={issue} labels={labels} />)}</ul>}
      {!!ref.retained.length && <p>{labels.retained}: {ref.retained.join(", ")}</p>}
      {!!ref.defaults.length && <p>{labels.follows}: {ref.defaults.join(", ")}</p>}
    </div>)}
    {ports && <p>{labels.resolvePort}</p>}
    {parameters && <p>{labels.resolveField}</p>}
  </details>;
}

export function ImpactPanel({ proposal, labels }: { proposal: PublicationReview; labels: Labels }) {
  const { canvas, workflows, to } = proposal;
  const ready = workflows.filter((report) => report.compatible).length;
  return <div className="sg-impact" data-upgrade-impact="">
    {!!workflows.length && <>
      <strong>{labels.saved} · {workflows.length}</strong>
      <div className="sg-impact-counts">
        <span>{labels.compatible} {ready}</span>
        <span>{labels.needsWork} {workflows.length - ready}</span>
      </div>
    </>}
    <div className="sg-impact-list">
      {!canvas && !workflows.length && <p>{labels.noReferences}</p>}
      {workflows.map((report) => <Target key={report.id} report={report} title={report.name}
        id={report.id} to={to} labels={labels} />)}
      {canvas && <Target report={canvas} title={labels.draft} to={to} labels={labels} />}
      <p>{labels.scopeNote}</p>
      <p>{labels.losslessNote}</p>
    </div>
  </div>;
}
