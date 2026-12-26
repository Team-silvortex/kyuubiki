"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Labels } from "../../subgraph/copy";
import { prepareSurface, type SolidItem, type Surface } from "./solid";
import { drawAxes, home, rasterize, stops } from "./render";
import { compact } from "./quantities";

type Props = { item: SolidItem; labels: Labels };
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

function Viewport({ surface, labels, item }: Props & { surface: Surface }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const camera = useRef({ ...home });
  const schedule = useRef(() => {});
  const drag = useRef<{ x: number; y: number; id: number } | null>(null);
  const [fault, setFault] = useState<"gateContract" | "limit" | null>(null);
  const { min, max } = surface;
  useLayoutEffect(() => {
    const el = canvas.current!;
    const ctx = el.getContext("2d");
    if (!ctx) { setFault("gateContract"); return; }
    let frame = 0, pixels: ImageData, depth: Float32Array;
    function paint() {
      frame = 0;
      const { clientWidth: w, clientHeight: h } = el;
      if (!w || !h) return;
      const ratio = Math.min(2, 1024 / w, 640 / h);
      const width = Math.max(1, Math.round(w * ratio)), height = Math.max(1, Math.round(h * ratio));
      if (!pixels || width !== pixels.width || height !== pixels.height) {
        el.width = width;
        el.height = height;
        pixels = ctx!.createImageData(width, height);
        depth = new Float32Array(width * height);
      }
      if (!rasterize(surface, camera.current, width, height, pixels.data, depth)) {
        ctx!.clearRect(0, 0, width, height);
        setFault("limit");
        return;
      }
      ctx!.putImageData(pixels, 0, 0);
      drawAxes(ctx!, camera.current, ratio);
      setFault(null);
    }
    schedule.current = () => { if (!frame) frame = requestAnimationFrame(paint); };
    const observer = new ResizeObserver(schedule.current);
    observer.observe(el);
    // A reopened dialog becomes visible in the parent's layout effect.
    if (el.clientWidth && el.clientHeight) paint();
    else schedule.current();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      schedule.current = () => {};
    };
  }, [surface]);

  function move(dx: number, dy: number, zoom = 1) {
    const view = camera.current;
    view.yaw += dx;
    view.pitch = clamp(view.pitch + dy, -1.55, 1.55);
    view.zoom = clamp(view.zoom * zoom, 0.5, 4);
    schedule.current();
  }
  function fit() {
    camera.current = { ...home };
    schedule.current();
  }
  const field = surface.nodal ? labels.viewMotion : labels.viewStress;
  return <>
    <div className="wr-viewport" dir="ltr">
      <canvas ref={canvas} tabIndex={0} role="img" data-wr-surface={item.field} data-faces={surface.faces.length}
        aria-label={[item.title, field, compact(min), compact(max), item.unit, labels.viewOrbit].join(" · ")}
        title={labels.viewOrbit} onDoubleClick={fit}
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
        }}
        onLostPointerCapture={() => { drag.current = null; }}
        onPointerMove={event => {
          const last = drag.current;
          if (!last || last.id !== event.pointerId) return;
          move((event.clientX - last.x) * 0.012, (event.clientY - last.y) * 0.012);
          last.x = event.clientX; last.y = event.clientY;
        }}
        onKeyDown={event => {
          if (event.metaKey || event.ctrlKey || event.altKey) return;
          switch (event.key) {
            case "ArrowUp": move(0, -0.14); break;
            case "ArrowDown": move(0, 0.14); break;
            case "ArrowLeft": move(-0.14, 0); break;
            case "ArrowRight": move(0.14, 0); break;
            case "+": move(0, 0, 1.25); break;
            case "-": move(0, 0, 0.8); break;
            case "Home": fit(); break;
            default: return;
          }
          event.preventDefault();
        }} />
      {fault && <span role="alert">{labels[fault]}</span>}
      <div className="wr-camera">
        <button type="button" onClick={() => move(0, 0, 0.8)}>−</button>
        <button type="button" onClick={fit}>{labels.fit}</button>
        <button type="button" onClick={() => move(0, 0, 1.25)}>+</button>
      </div>
    </div>
    <div className="wr-legend" dir="ltr">
      <span dir="auto">{field}</span>
      <data value={min}>{compact(min)}</data>
      <i aria-hidden="true" style={{ background: min === max ? stops[2] :
        "linear-gradient(to right," + stops.join(",") + ")" }} />
      <data value={max}>{compact(max)}</data><bdi>{item.unit}</bdi>
    </div>
  </>;
}

export default function SolidField({ item, labels, payload }: Props & { payload: unknown }) {
  const { unit, field, deformation_scale } = item;
  const data = useMemo(() => prepareSurface(payload, item), [payload, unit, field, deformation_scale]);
  return <figure data-wr-widget="solid3d">
    <figcaption><bdi>{item.title}</bdi><small>
      {labels.viewScale} <bdi dir="ltr" title={String(deformation_scale)}>× {deformation_scale >= 1e6
        ? deformation_scale.toExponential() : deformation_scale}</bdi>
    </small></figcaption>
    {"surface" in data ? <Viewport labels={labels} item={item} surface={data.surface} /> :
      <p className="wr-warning" role="status">{labels.gateContract} · {data.error === "viewScale" ? labels.viewScale :
        data.error === "limit" ? labels.limit : "P1"}</p>}
  </figure>;
}
