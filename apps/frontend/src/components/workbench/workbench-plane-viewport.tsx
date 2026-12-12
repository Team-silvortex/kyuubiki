"use client";

import { useMemo, useState } from "react";
import {
  planeStressFill,
  pointInsideViewport,
  polygonInsideViewport,
  toSvgPoint,
  type Bounds,
  type PlaneElement,
  type PlaneNode,
  type PlaneResultField,
} from "@/components/workbench/workbench-viewport-core";
import { buildPlaneElementReadout, buildPlaneNodeReadout, type PlaneReadout } from "@/components/workbench/workbench-plane-readout";
import { buildPlaneNodeIndex, findPlaneItemByIndex, resolvePlaneElementNodes } from "@/components/workbench/workbench-plane-topology";

import { renderLoadGlyph, renderSupportGlyph, Viewport2dClip } from "./workbench-viewport-glyphs";

function planeFieldValue(element: PlaneElement, field: PlaneResultField) {
  switch (field) {
    case "average_temperature":
      return Math.abs(element.average_temperature ?? 0);
    case "average_temperature_delta":
      return Math.abs(element.average_temperature_delta ?? 0);
    case "temperature_gradient_x":
      return Math.abs(element.temperature_gradient_x ?? 0);
    case "temperature_gradient_y":
      return Math.abs(element.temperature_gradient_y ?? 0);
    case "heat_flux_x":
      return Math.abs(element.heat_flux_x ?? 0);
    case "heat_flux_y":
      return Math.abs(element.heat_flux_y ?? 0);
    case "heat_flux_magnitude":
      return Math.abs(element.heat_flux_magnitude ?? 0);
    case "thermal_strain":
      return Math.abs(element.thermal_strain ?? 0);
    case "mechanical_strain":
      return Math.max(Math.abs(element.mechanical_strain_x ?? 0), Math.abs(element.mechanical_strain_y ?? 0));
    case "principal_stress_1":
      return Math.abs(element.principal_stress_1 ?? 0);
    case "max_in_plane_shear":
      return Math.abs(element.max_in_plane_shear ?? 0);
    default:
      return Math.abs(element.von_mises ?? 0);
  }
}

type WorkbenchPlaneViewportProps = {
  focusedPlaneElement: number | null;
  hiddenPlaneMaterialIds: string[];
  isModelMode: boolean;
  onSelectPlaneElement: (index: number) => void;
  onSelectPlaneNode: (index: number) => void;
  planeBounds: Bounds;
  planeDeformedStep: number;
  planeElementColors: string[];
  planeElements: PlaneElement[];
  planeLegend: string;
  planeNodeLabelStep: number;
  planeNodeMarkerStep: number;
  planeNodes: PlaneNode[];
  planeResult: boolean;
  planeResultField: PlaneResultField;
  planeResultFieldMax: number;
  planeTitle: string;
  selectedNodeSet?: ReadonlySet<number>;
  selectedMemberSet?: ReadonlySet<number>;
  selectedElement: number | null;
  selectedPlaneNodeId: string | null;
  studyKind: string;
  svgStyle?: { width: string; minWidth: string };
  visiblePlaneElements: PlaneElement[];
  visiblePlaneNodes: PlaneNode[];
};

export function WorkbenchPlaneViewport(props: WorkbenchPlaneViewportProps) {
  const [hoverReadout, setHoverReadout] = useState<PlaneReadout | null>(null);
  const nodeIndex = useMemo(() => buildPlaneNodeIndex(props.planeNodes), [props.planeNodes]);

  const selectedNodeData = useMemo(
    () => (props.selectedPlaneNodeId ? props.planeNodes.find((node) => node.id === props.selectedPlaneNodeId) ?? null : null),
    [props.planeNodes, props.selectedPlaneNodeId],
  );
  const selectedElementData = findPlaneItemByIndex(props.planeElements, props.selectedElement);
  const persistentReadout =
    selectedElementData ? buildPlaneElementReadout(props.studyKind, selectedElementData) : selectedNodeData ? buildPlaneNodeReadout(props.studyKind, selectedNodeData) : null;
  const activeReadout = persistentReadout ?? hoverReadout;

  return (
    <svg
      viewBox="0 0 980 460"
      className="viewport-svg"
      style={props.svgStyle}
      aria-label="2d plane triangle response"
      onPointerLeave={() => setHoverReadout(null)}
    >
      <defs><Viewport2dClip id="viewportClipPlane" /></defs>
      <rect x="16" y="16" width="948" height="428" rx="26" className="viewport-frame" />
      <text x="48" y="38" className="svg-title">{props.planeTitle}</text>
      {props.planeResult ? <text x="760" y="38" className="svg-copy svg-copy--muted">{props.planeLegend}</text> : null}
      <g clipPath="url(#viewportClipPlane)">
        {props.visiblePlaneElements.map((element) => {
          if (element.material_id && props.hiddenPlaneMaterialIds.includes(element.material_id)) return null;
          const nodes = resolvePlaneElementNodes(element, nodeIndex);
          if (!nodes) return null;
          const points = nodes.map((node) => toSvgPoint(node, props.planeBounds));
          if (!polygonInsideViewport(points)) return null;
          return (
            <polygon
              key={`plane-${element.id}`}
              points={points.map((point) => `${point.x},${point.y}`).join(" ")}
              className={`plane-triangle${props.selectedElement === element.index || props.selectedMemberSet?.has(element.index) ? " plane-triangle--active" : ""}${props.focusedPlaneElement === element.index ? " plane-triangle--focused" : ""}`}
              style={{ fill: props.planeResult ? planeStressFill(planeFieldValue(element, props.planeResultField), props.planeResultFieldMax) : props.planeElementColors[element.index] }}
              onPointerDown={() => {
                if (props.isModelMode) props.onSelectPlaneElement(element.index);
              }}
              onPointerEnter={() => setHoverReadout(buildPlaneElementReadout(props.studyKind, element))}
              onPointerLeave={() => setHoverReadout((current) => (current?.kind === "element" ? null : current))}
            />
          );
        })}
        {props.planeResult
          ? props.visiblePlaneElements.flatMap((element, index) => {
              if (element.material_id && props.hiddenPlaneMaterialIds.includes(element.material_id)) return [];
              if (index % props.planeDeformedStep !== 0) return [];
              const nodes = resolvePlaneElementNodes(element, nodeIndex);
              if (!nodes || nodes.some((node) => !Number.isFinite(node.ux) || !Number.isFinite(node.uy))) return [];
              const points = nodes.map((node) =>
                toSvgPoint({ x: node.x + node.ux * 5000, y: node.y + node.uy * 5000 }, props.planeBounds),
              );
              if (!polygonInsideViewport(points, 70)) return [];
              return <polygon key={`plane-def-${element.id}`} points={points.map((point) => `${point.x},${point.y}`).join(" ")} className="plane-triangle plane-triangle--deformed" />;
            })
          : null}
        {props.visiblePlaneNodes.flatMap((node, index) => {
          if (nodeIndex.get(node.index) !== node) return [];
          const point = toSvgPoint(node, props.planeBounds);
          if (!pointInsideViewport(point, 18)) return [];
          const active = props.selectedPlaneNodeId === node.id || props.selectedNodeSet?.has(node.index);
          const showLabel = index % props.planeNodeLabelStep === 0 || props.selectedPlaneNodeId === node.id;
          const showMarker = index % props.planeNodeMarkerStep === 0 || showLabel || active;
          if (!showMarker) return [];
          return (
            <g key={node.id}>
              {renderSupportGlyph(point, node, `plane-support-${node.id}`)}
              {renderLoadGlyph(point, node, `plane-load-${node.id}`)}
              <circle
                cx={point.x}
                cy={point.y}
                r={active ? 8 : 6}
                className={`node-base${active ? " node-base--active" : ""}`}
                onPointerDown={() => {
                  if (props.isModelMode) props.onSelectPlaneNode(node.index);
                }}
                onPointerEnter={() => setHoverReadout(buildPlaneNodeReadout(props.studyKind, node))}
                onPointerLeave={() => setHoverReadout((current) => (current?.kind === "node" ? null : current))}
              />
              {showLabel ? <text x={point.x + 10} y={point.y - 10} className="node-label">{node.id}</text> : null}
            </g>
          );
        })}
        {activeReadout ? (
          <g transform="translate(734 308)">
            <rect width="222" height={20 + activeReadout.lines.length * 14} rx="12" fill={persistentReadout ? "rgba(8, 20, 30, 0.94)" : "rgba(11, 16, 24, 0.88)"} stroke={persistentReadout ? "rgba(93, 217, 255, 0.34)" : "rgba(148, 163, 184, 0.24)"} />
            <text x="12" y="18" className="svg-copy">{activeReadout.title}</text>
            {activeReadout.lines.map((line, index) => (
              <text key={`${activeReadout.title}-${index}`} x="12" y={34 + index * 14} className="svg-copy svg-copy--muted">{line}</text>
            ))}
          </g>
        ) : null}
      </g>
    </svg>
  );
}
