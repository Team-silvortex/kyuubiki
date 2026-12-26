"use client";

import { useMemo, useState } from "react";
import type { Labels } from "../../subgraph/copy";
import { fraction, nearest, readSeries, type ProfileItem, type Series } from "./curve";
import { compact } from "./quantities";

function Curve({ series, item }: { series: Series; item: ProfileItem }) {
  const { points, min, max, left, right } = series;
  const coords = useMemo(() => points.map(p => [
    5 + 310 * fraction(p.x, left, right), 106 - 100 * fraction(p.y, min, max),
  ]), [points, min, max, left, right]);
  const polyline = useMemo(() => coords.map(pair => pair.join(",")).join(" "), [coords]);
  const [selected, select] = useState<number>();
  const index = Math.min(selected ?? points.length - 1, points.length - 1);
  const [cx, cy] = coords[index];
  const point = points[index];
  return <div className="wr-profile" dir="ltr">
    <div className="wr-plot">
      <div><span>{compact(max)}</span><span>{compact(min)}</span></div>
      <svg viewBox="0 0 320 112" preserveAspectRatio="none" aria-hidden="true"
        onPointerMove={event => {
          const rect = event.currentTarget.getBoundingClientRect();
          const t = Math.max(0, Math.min(1, ((event.clientX - rect.left) / rect.width * 320 - 5) / 310));
          select(nearest(points, left * (1 - t) + right * t));
        }}>
        <path d="M5 6H315 M5 56H315 M5 106H315" stroke="#414a55" strokeDasharray="4 3" />
        {min < 0 && max > 0 &&
          <path d={"M5 " + (106 - 100 * fraction(0, min, max)) + "H315"} stroke="#9eaab8" />}
        <polyline points={polyline} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        {coords.length <= 48 && coords.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="2.6" fill="currentColor" />)}
        <path d={"M" + cx + " 0 V112"} stroke="#79d7ba" strokeDasharray="2 3" />
        <circle cx={cx} cy={cy} r="3.5" fill="#1b2026" stroke="#79d7ba" strokeWidth="2" />
      </svg>
      <div><span>{compact(left)}</span><bdi>{item.x_title} · {item.x_unit}</bdi><span>{compact(right)}</span></div>
    </div>
    <div className="wr-sample">
      <input type="range" min={0} max={points.length - 1} value={index} aria-label={item.x_title}
        aria-valuetext={point.x + " " + item.x_unit + " · " + point.y + " " + item.unit}
        onChange={event => select(event.currentTarget.valueAsNumber)} />
      <span>{index + 1}/{points.length}</span>
      <data value={point.x} title={point.rawX + " " + item.x_source_unit}>{compact(point.x)} {item.x_unit}</data>
      <data value={point.y} title={point.rawY + " " + item.source_unit}>{compact(point.y)} {item.unit}</data>
    </div>
  </div>;
}

export default function Profile({ item, payload, labels }: { item: ProfileItem; payload: unknown; labels: Labels }) {
  const result = useMemo(() => readSeries(item, payload), [item, payload]);
  return <figure data-wr-widget={"series" in result ? "xy" : "missing"}>
    <figcaption><bdi>{item.title}</bdi><small dir="ltr">{item.unit}</small></figcaption>
    {"series" in result ? <Curve series={result.series} item={item} /> :
      <p className="wr-warning" role="status">{labels.gateMissing} · <bdi dir="ltr">{item.output}{result.missing}</bdi>
        <br />{labels.viewAscending}</p>}
  </figure>;
}
