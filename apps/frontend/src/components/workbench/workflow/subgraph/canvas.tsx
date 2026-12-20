import { Fragment, useEffect, useRef, useState, type PointerEvent } from "react";
import type { WorkflowGraphDefinition as Graph, WorkflowGroupPort as Port } from "@/lib/api/workflow-types";
import type { Labels } from "./copy";
import { boxSelection, selectionRect, type Point, type layout } from "./canvas-layout";
import { directions, portKey, type Index } from "./model";
import type { Change } from "./revision-diff";
import { WorkflowOverview } from "./workflow-overview";

export type Annotation = { tone: Change; mark: string; caption: string; selected: boolean; pick: () => void };
export type Annotations = { node: Map<string, Annotation>; wire: Map<string, Annotation> };

type Props = {
  locked: boolean;
  review?: Annotations;
  overview?: boolean;
  graph: Graph; index: Index; scene: ReturnType<typeof layout>; labels: Labels;
  selected: string[]; armed: Port | null; zoom: number; focus?: string; focusWire?: string;
  onSelect: (ids: string[]) => void; onEnter: (id: string) => void;
  onOutput: (port: Port | null) => void; onInput: (port: Port) => void;
};

export function Canvas({ graph, index, scene, labels, selected, armed, zoom, focus, focusWire, locked: readOnly, review, overview,
  onSelect, onEnter, onOutput, onInput }: Props) {
  const viewport = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ start: Point; end: Point; keep: string[] } | null>(null);
  const box = drag && selectionRect(drag.start, drag.end);
  const active = new Set(box && drag ? [...drag.keep, ...boxSelection(scene.tiles, box)] : selected);
  const wired = new Set(graph.edges?.map((edge) => portKey(edge.to)));
  const boundaryInputs = new Set(scene.tiles.find((tile) => tile.boundary === "inputs")?.outputs.map(portKey));
  function position(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / zoom, y: (event.clientY - rect.top) / zoom };
  }
  useEffect(() => {
    if (!focus && !focusWire) return;
    const tile = scene.tiles.find((item) => item.id === focus);
    const center = tile ? { x: tile.x + tile.width / 2, y: tile.y + tile.height / 2 }
      : scene.wires.find((wire) => wire.id === focusWire)?.midpoint;
    const view = viewport.current;
    if (!view || !center) return;
    const locate = () => view.scrollTo({
      left: center.x * zoom - view.clientWidth / 2,
      top: center.y * zoom - view.clientHeight / 2,
    });
    locate();
    if (!overview) return;
    const observer = new ResizeObserver(locate);
    observer.observe(view);
    return () => observer.disconnect();
  }, [focus, focusWire, scene, zoom, overview]);

  return <>
  <div className="sg-viewport" ref={viewport} dir="ltr">
    <div className="sg-sheet" style={{ width: scene.width * zoom, height: scene.height * zoom }}>
      <div className="sg-grid" data-subgraph-grid=""
        style={{ width: 100 / zoom + "%", height: 100 / zoom + "%", transform: "scale(" + zoom + ")" }}
        onPointerDown={(event) => {
          if (review || event.target !== event.currentTarget || event.button !== 0 || !event.isPrimary) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          const start = position(event);
          setDrag({ start, end: start, keep: event.shiftKey || event.metaKey || event.ctrlKey ? selected : [] });
        }}
        onPointerMove={(event) => {
          if (drag && event.isPrimary) setDrag({ ...drag, end: position(event) });
        }}
        onPointerUp={(event) => {
          if (!drag || !event.isPrimary) return;
          const rect = selectionRect(drag.start, position(event));
          const ids = rect.width > 2 && rect.height > 2 ? boxSelection(scene.tiles, rect) : [];
          onSelect([...new Set([...drag.keep, ...ids])]);
          setDrag(null);
        }}
        onPointerCancel={() => setDrag(null)} onLostPointerCapture={() => setDrag(null)}>
        <svg width="100%" height="100%" aria-hidden="true">
          {scene.wires.map((wire) => {
            const note = review?.wire.get(wire.id);
            if (!note) return <path key={wire.id} d={wire.path} data-active={active.has(wire.a) || active.has(wire.b)} />;
            return <Fragment key={wire.id}>
              <path d={wire.path} data-diff={note.tone} data-active={note.selected} />
              <g className="sg-wire-tag" data-diff={note.tone} onClick={note.pick}>
                <title>{note.caption}</title>
                <path d={wire.path} />
                <g transform={`translate(${wire.midpoint.x} ${wire.midpoint.y}) scale(${Math.min(2, 1 / zoom)})`}>
                  <circle r="9" />
                  <text y="4" textAnchor="middle">{note.mark}</text>
                </g>
              </g>
            </Fragment>;
          })}
        </svg>
        {scene.tiles.map((tile) => {
          const fixed = tile.kind === "input" || tile.kind === "output";
          const operator = index.nodes.get(tile.id)?.operator_id;
          const name = tile.boundary ? labels[tile.boundary] : tile.label;
          const ref = index.groups.get(tile.id)?.reference;
          const note = review?.node.get(tile.id);
          return <div className="sg-tile" key={tile.id} data-id={tile.id} data-kind={tile.kind}
            data-active={note?.selected ?? active.has(tile.id)} data-diff={note?.tone}
            style={{ left: tile.x, top: tile.y, width: tile.width, height: tile.height }}>
            <button type="button" className="sg-node" disabled={review ? !note : fixed}
              aria-pressed={note?.selected ?? active.has(tile.id)} title={[name, operator ?? tile.id, note?.caption].filter(Boolean).join(" · ")}
              onDoubleClick={() => { if (tile.kind === "subgraph") onEnter(tile.id); }}
              onClick={(event) => {
                if (review) { note?.pick(); return; }
                if (!event.shiftKey && !event.metaKey && !event.ctrlKey) onSelect([tile.id]);
                else onSelect(active.has(tile.id) ? selected.filter((id) => id !== tile.id) : [...selected, tile.id]);
              }}>
              <small>{review && !tile.boundary ? tile.id + " · " + tile.kind
                : ref ? labels.linked + " · v" + ref.revision : tile.boundary || tile.kind === "subgraph" ? labels.title : operator ?? tile.kind}</small>
              <strong>{review && operator ? operator.split(".").at(-1) : name}</strong>
            </button>
            <div className="sg-sockets">
              {directions.map((direction) => <div key={direction}>
                {tile[direction].map((port) => {
                  const output = direction === "outputs", key = portKey(port);
                  const locked = !!tile.boundary || (!output && boundaryInputs.has(key));
                  const pinned = locked || (output ? !!armed && portKey(armed) === key : wired.has(key));
                  const type = index.nodes.get(port.node)?.[tile.boundary ?? direction]?.find((p) => p.id === port.port)?.artifact_type;
                  return <button type="button" key={key} data-pin={direction} data-connected={pinned}
                    title={[port.name, port.node + "." + port.port, type, !readOnly && !locked && !output && pinned && !armed ? labels.disconnect : ""].filter(Boolean).join(" · ")}
                    aria-pressed={output ? pinned : undefined} disabled={readOnly || locked || (!output && !armed && !pinned)}
                    onClick={() => output ? onOutput(pinned ? null : port) : onInput(port)}>
                    <span>{port.name}</span>
                  </button>;
                })}
              </div>)}
            </div>
            {note && <button type="button" className="sg-annotation" onClick={note.pick} title={note.caption}>{note.caption}</button>}
          </div>;
        })}
        {box && <div className="sg-marquee" style={{ left: box.x, top: box.y, width: box.width, height: box.height }} />}
      </div>
    </div>
  </div>
  {overview && review && <WorkflowOverview scene={scene} review={review} viewport={viewport} zoom={zoom} label={labels.mapFull} />}
  </>;
}
