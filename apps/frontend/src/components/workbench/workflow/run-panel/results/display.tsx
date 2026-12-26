"use client";

import { Fragment, lazy, Suspense } from "react";
import type { WorkflowResultItem as Item, WorkflowResultPanel as Panel } from "@/lib/api/workflow-types";
import type { Labels } from "../../subgraph/copy";
import type { ConfirmedOutput } from "../model";
import { chartAxis, compact, readPoints, resultSources, type Reading } from "./quantities";
import "./display.css";

const SolidField = lazy(() => import("./solid-field"));
const Profile = lazy(() => import("./profile"));
type ScalarItem = Exclude<Item, { kind: "solid3d" | "xy" }>;

function NumberValue({ value, item }: { value: Reading; item: ScalarItem }) {
  return <data dir="ltr" value={value.value} data-wr-path={value.path} data-wr-output={value.output} data-native={value.raw}
    title={value.output + value.path + " · " + value.raw + " " + value.source_unit + " → " + value.value + " " + item.unit}>
    {compact(value.value)}
  </data>;
}

function Bars({ item, readings }: { item: ScalarItem; readings: Reading[] }) {
  const axis = chartAxis(readings);
  const zero = axis.zero;
  return <ol className="wr-bars" dir="ltr">
    {readings.map((point, i) => <li key={point.label}>
      <bdi>{point.label}</bdi>
      <span aria-hidden="true">
        <i style={{ left: Math.min(zero, axis.positions[i]) * 100 + "%",
          width: Math.abs(zero - axis.positions[i]) * 100 + "%" }} data-negative={point.value < 0} />
        <u style={{ left: zero * 100 + "%" }} />
      </span>
      <NumberValue value={point} item={item} />
    </li>)}
  </ol>;
}

function Line({ item, readings }: { item: ScalarItem; readings: Reading[] }) {
  const axis = chartAxis(readings);
  const coords = axis.positions.map((p, i) => [8 + 364 * i / (readings.length - 1), 91 - p * 82]);
  return <div className="wr-line" dir="ltr">
    <svg viewBox="0 0 380 100" aria-hidden="true">
      <path d={"M 8 " + (91 - axis.zero * 82) + " h 364"} stroke="currentColor" strokeDasharray="4 4" opacity=".42" />
      <polyline points={coords.map(p => p.join(",")).join(" ")} fill="none" stroke="currentColor" strokeWidth="2" />
      {coords.map(([x, y], i) => <circle key={i} cx={x} cy={y} r={3.6}>
        <title>{readings[i].label + " · " + readings[i].value + " " + item.unit}</title>
      </circle>)}
    </svg>
    <ol>{readings.map(point => <li key={point.label}>
      <bdi>{point.label}</bdi> <NumberValue value={point} item={item} />
    </li>)}</ol>
  </div>;
}

function Widget({ item, lookup, labels }: { item: Item; lookup: (id: string) => unknown; labels: Labels }) {
  const payload = lookup(item.output);
  if (item.kind === "solid3d") return <Suspense fallback={<p role="status">{labels.viewSolid}…</p>}>
    <SolidField item={item} payload={payload} labels={labels} />
  </Suspense>;
  if (item.kind === "xy") return <Suspense fallback={<p role="status">{labels.viewXY}…</p>}>
    <Profile item={item} payload={payload} labels={labels} />
  </Suspense>;
  const result = readPoints(item, payload, lookup);
  if (!result.readings) return <figure data-wr-widget="missing">
    <figcaption><bdi>{item.title}</bdi></figcaption>
    <p role="status" className="wr-warning">{labels.gateMissing} · <bdi dir="ltr">{result.output ?? item.output}{result.missing}</bdi></p>
  </figure>;
  if (item.kind === "metric") return <figure data-wr-widget="metric">
    <figcaption dir="auto">{item.title}</figcaption>
    <div dir="ltr"><NumberValue value={result.readings[0]} item={item} /> <small>{item.unit}</small></div>
  </figure>;
  return <figure data-wr-widget={item.kind}>
    <figcaption><bdi>{item.title}</bdi><small dir="ltr">{item.unit}</small></figcaption>
    {item.kind === "bars" ? <Bars readings={result.readings} item={item} /> :
      <Line readings={result.readings} item={item} />}
  </figure>;
}

// Preserve author ordering. Skipped outlets never acquire data from the other branch.
export function ResultDisplay({ panel, sections, labels }: {
  panel: Panel; sections: ConfirmedOutput[]; labels: Labels;
}) {
  const active = new Map(sections.map(s => [s.name, s]));
  const items = panel.items.filter(item => active.has(item.output));
  const lookup = (id: string) => active.get(id)?.payload;
  const sources = items.map(item => resultSources(item).join(" · "));
  return <div className="wr-results">
    {items.map((item, index) => <Fragment key={index + ":" + item.output}>
      {active.size > 1 && sources[index] !== sources[index - 1] && <code className="wr-outlet" dir="ltr">{sources[index]}</code>}
      <Widget item={item} labels={labels} lookup={lookup} />
    </Fragment>)}
  </div>;
}
