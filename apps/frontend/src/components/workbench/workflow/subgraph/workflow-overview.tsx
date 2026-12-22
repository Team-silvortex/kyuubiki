import { useEffect, useRef, type RefObject } from "react";
import type { layout } from "./canvas-layout";
import type { Change } from "./revision-diff";

type OverviewMarks = ReadonlyMap<string, { tone: Change }>;

export function WorkflowOverview({ scene, review, viewport, zoom, label }: {
  scene: ReturnType<typeof layout>; review: { node: OverviewMarks; wire: OverviewMarks }; viewport: RefObject<HTMLDivElement | null>;
  zoom: number; label: string;
}) {
  const frame = useRef<SVGRectElement>(null);
  useEffect(() => {
    const el = viewport.current!, rect = frame.current!;
    function sync() {
      rect.setAttribute("x", String(el.scrollLeft / zoom));
      rect.setAttribute("y", String(el.scrollTop / zoom));
      rect.setAttribute("width", String(Math.min(scene.width, el.clientWidth / zoom)));
      rect.setAttribute("height", String(Math.min(scene.height, el.clientHeight / zoom)));
    }
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    el.addEventListener("scroll", sync, { passive: true });
    sync();
    return () => { observer.disconnect(); el.removeEventListener("scroll", sync); };
  }, [viewport, scene, zoom]);
  return <svg className="sg-overview" viewBox={`0 0 ${scene.width} ${scene.height}`}
    role="img" aria-label={label} onClick={(event) => {
      const el = viewport.current, transform = event.currentTarget.getScreenCTM();
      if (!el || !transform) return;
      const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(transform.inverse());
      el.scrollTo({ left: point.x * zoom - el.clientWidth / 2, top: point.y * zoom - el.clientHeight / 2 });
    }}>
    <title>{label}</title>
    {scene.wires.map((wire) => <path key={wire.id} d={wire.path} data-diff={review.wire.get(wire.id)?.tone} />)}
    {scene.tiles.map(({ id, x, y, width, height }) => <rect key={id} data-diff={review.node.get(id)?.tone}
      x={x} y={y} width={width} height={height} rx="6" />)}
    <rect className="sg-overview-frame" ref={frame} />
  </svg>;
}
