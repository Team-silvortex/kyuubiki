"use client";

import { memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from "react";
import {
  buildProjectedBounds,
  buildTruss3dGrid,
  cameraForPreset,

  pointerToViewport,
  pointInsideViewport,
  projectTruss3dPoint,
  stepForDensity,
  truss3dDragDelta,
  type CameraState,
  type ProjectionMode,
  type WorkbenchViewportProps,
} from "@/components/workbench/workbench-viewport-core";
import {
  renderAxialViewport,
  renderLineViewport,
} from "@/components/workbench/workbench-viewport-renderers";
import { WorkbenchPlaneViewport } from "@/components/workbench/workbench-plane-viewport";
import { WorkbenchTruss3dWebglViewport } from "@/components/workbench/workbench-truss3d-webgl-viewport";
import {
  buildViewportRenderDiagnostics,
  viewportRenderMode,
  strategyInitialRenderBudget,
  strategyRenderBatchSize,
} from "@/components/workbench/workbench-render-diagnostics";
import { buildTruss3dLodIndex, pinSelectedNodes, queryTruss3dLod, spatialResultFrame, truss3dLodBudget } from "./workbench-truss3d-lod";
import { focusTruss3d, zoomTruss3dAt } from "./workbench-truss3d-camera";

import { isSpatialStudy } from "@/lib/workbench/study-flags";
import { fitLineViewport, type Bounds } from "@/lib/workbench/viewport-space";
import { SpatialResultInspection, useSpatialObservation } from "./workbench-spatial-observation";
import { findPlaneItemByIndex } from "./workbench-plane-topology";
import { useHierarchyRange, useFrameCommand, type ViewTarget } from "./model/workbench-model-inspection";
import { frameBounds, targetNodes } from "./model/hierarchy-frame";
import { CasePane } from "./model/workbench-case-pane";

type CameraControl = {
  camera: CameraState;
  setCamera: React.Dispatch<React.SetStateAction<CameraState>>;
  peer?: boolean;
};

function WorkbenchViewportInner(props: WorkbenchViewportProps & CameraControl) {
  const {
    activeViewPreset,
    axialLength,
    axialNodes,
    axialScale,
    axialTitle,
    boxSelectMode,
    displayTruss3dElements,
    displayTruss3dNodes: pageNodes,
    displayTrussElements,
    displayTrussNodes,
    focusRequestVersion,
    focusedFrameElement,
    focusedPlaneElement,
    frameResultField,
    frameResultFieldMax,
    hiddenPlaneMaterialIds,
    hiddenTruss3dMaterialIds,
    hiddenTrussMaterialIds,
    immersiveViewport,
    memberDraftNodes,
    onBeginTruss3dNodeDrag,
    onBoxSelectModeChange,
    onEndTruss3dNodeDrag,
    onProjectionModeChange,
    onSelectPlaneElement,
    onSelectPlaneNode,
    onSelectTruss3dElement,
    onSelectTruss3dNode,
    onSelectTruss3dNodes,
    onSelectTrussElement,
    onShowGridChange,
    onShowLabelsChange,
    onShowNodesChange,
    onStartTrussNodeDrag,
    onStopDraggingNode,
    onTrussPointerMove,
    onUpdateTruss3dNodePosition,
    planeBounds,
    planeElementColors,
    planeElements,
    planeLegend,
    planeNodes,
    planeResult,
    planeResultField,
    planeResultFieldMax,
    planeTitle,
    projectionMode,
    resetRequestVersion,
    selectedElement,
    selectedNode,
    selectedPlaneNodeId,
    selectedTruss3dElement,
    selectedTruss3dNode,
    selectedTruss3dNodeIndices,
    shortcutLegendRows,
    shortcutLegendTitle,
    showGrid,
    showLabels,
    showNodes,
    showShortcutHints,
    sidebarSection,
    studyKind,
    title,
    truss3dElementColors,
    truss3dLinkMode,
    truss3dTitle,
    trussBounds: baseBounds,
    trussElementColors,
    trussHotspotNodes,
    trussLegend,
    truss3dLegend,
    trussNodeIssues,
    trussResult,
    trussTitle,
    viewportPixelWidth,
    workspaceBadge,
    onRenderDiagnosticsChange,
    renderStrategy = "auto",
  } = props;

  const svgStyle = viewportPixelWidth ? { width: `${viewportPixelWidth}px`, minWidth: `${viewportPixelWidth}px` } : undefined;
  const preview = props.caseScale !== undefined;
  // A comparison owns its common frame. A single model keeps the same fit before and after a solve.
  const lineFit = useMemo(
    () => preview ? null : fitLineViewport(studyKind, displayTrussNodes, props.beamPeak),
    [preview, studyKind, displayTrussNodes, props.beamPeak],
  );
  const trussBounds = lineFit?.bounds ?? baseBounds;
  const inspecting = useContext(SpatialResultInspection);
  const isModelMode = !preview && sidebarSection === "model" && !(inspecting && studyKind === "truss_3d" && trussResult);
  const [trussElementRenderLimit, setTrussElementRenderLimit] = useState(displayTrussElements.length);
  const [trussNodeRenderLimit, setTrussNodeRenderLimit] = useState(displayTrussNodes.length);
  const [planeElementRenderLimit, setPlaneElementRenderLimit] = useState(planeElements.length);
  const [planeNodeRenderLimit, setPlaneNodeRenderLimit] = useState(planeNodes.length);
  const progressiveRenderFrameRef = useRef<number | null>(null);
  const { camera, setCamera, peer, caseSplit } = props;
  const surface = (scene: React.ReactNode) => caseSplit
    ? <CasePane side={peer ? "B" : "A"} name={peer ? caseSplit.b : caseSplit.a}>{scene}</CasePane>
    : scene;
  const dragModeRef = useRef<"orbit" | "pan" | null>(null);
  const dragNode3dRef = useRef<number | null>(null);
  const dragAxisRef = useRef<"x" | "y" | "z" | null>(null);
  const pointerRef = useRef<{ x: number; y: number } | null>(null);
  const selectionAppendRef = useRef(false);
  const [hoveredTruss3dNode, setHoveredTruss3dNode] = useState<number | null>(null);
  const [selectionRect, setSelectionRect] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const selectionStartRef = useRef<{ x: number; y: number } | null>(null);

  const lodBudget = useMemo(() => truss3dLodBudget(renderStrategy), [renderStrategy]);
  const frame = useMemo(() => props.spatialResultNodes ? spatialResultFrame(props.spatialResultNodes) : undefined,
    [props.spatialResultNodes]);
  const displayTruss3dNodes = useMemo(() => pinSelectedNodes(pageNodes, frame, selectedTruss3dNodeIndices, lodBudget.nodes),
    [pageNodes, frame, selectedTruss3dNodeIndices, lodBudget.nodes]);
  const lodIndex = useMemo(() => buildTruss3dLodIndex(displayTruss3dNodes, displayTruss3dElements, hiddenTruss3dMaterialIds,
    !isModelMode && props.caseScale !== 0, props.caseScale, frame),
    [displayTruss3dNodes, displayTruss3dElements, hiddenTruss3dMaterialIds, isModelMode, props.caseScale, frame]);
  // Camera changes fit eight cached corners, never rescan the full mesh.
  const projected3d = useMemo(() => buildProjectedBounds(lodIndex.corners, camera),
    [lodIndex, camera.yaw, camera.pitch]);
  const hierarchyRange = useHierarchyRange();
  const range = preview ? null : hierarchyRange;
  const command = useFrameCommand();
  const selectedNodeSet = range?.kind === "node" ? range.selected : undefined;
  const selectedMemberSet = range?.kind === "member" ? range.selected : undefined;
  const memberIndices = range?.kind === "member" ? range.indices : undefined;
  useSpatialObservation(studyKind==="truss_3d" && !peer && !caseSplit && !preview && !range ? {
    camera,projection:projectionMode,bounds:projected3d,nodeAt:lodIndex.nodeAt,
    selected:selectedTruss3dNodeIndices,focusRevision:focusRequestVersion,resetRevision:resetRequestVersion,
  } : null);
  const lod = useMemo(() => queryTruss3dLod(lodIndex, { camera, projected3d, projectionMode }, lodBudget, {
    node: selectedTruss3dNode, element: selectedTruss3dElement, nodes: selectedTruss3dNodeIndices, elements: memberIndices, draft: memberDraftNodes,
  }), [lodIndex, camera, projected3d, projectionMode, lodBudget, selectedTruss3dNode, selectedTruss3dElement, selectedTruss3dNodeIndices, memberIndices, memberDraftNodes]);
  const selected3dNodeData = selectedTruss3dNode !== null ? lodIndex.nodeAt(selectedTruss3dNode) ?? null : null;
  const draftStartNodeIndex = memberDraftNodes[0] ?? null;
  const draftStartNode = truss3dLinkMode && draftStartNodeIndex !== null ? lodIndex.nodeAt(draftStartNodeIndex) ?? null : null;
  const visibleTrussElements = displayTrussElements.slice(0, trussElementRenderLimit);
  const visibleTrussNodes = displayTrussNodes.slice(0, trussNodeRenderLimit);
  const nodeLodKey = lod.nodes.map((node) => node.index).join(",");
  const elementLodKey = lod.elements.map((element) => element.index).join(",");
  // Stable membership reuses GPU buffers even while camera uniforms change.
  const visibleTruss3dElements = useMemo(() => lod.elements, [lodIndex, elementLodKey]);
  const visibleTruss3dNodes = useMemo(() => lod.nodes, [lodIndex, nodeLodKey]);
  const { extent: gridExtent, step: gridStep } = useMemo(() => buildTruss3dGrid(displayTruss3dNodes), [displayTruss3dNodes]);
  const visiblePlaneElements = planeElements.slice(0, planeElementRenderLimit);
  const visiblePlaneNodes = planeNodes.slice(0, planeNodeRenderLimit);
  const trussLabelStep = stepForDensity(visibleTrussNodes.length, isModelMode ? 22 : 12);
  const trussMarkerStep = stepForDensity(visibleTrussNodes.length, isModelMode ? 160 : 84);
  const trussDeformedStep = studyKind === "beam_1d" || studyKind === "thermal_beam_1d"
    ? 1 : stepForDensity(visibleTrussElements.length, 180);
  const truss3dLabelStep = stepForDensity(visibleTruss3dNodes.length, 12);
  const planeNodeLabelStep = stepForDensity(visiblePlaneNodes.length, isModelMode ? 18 : 10);
  const planeNodeMarkerStep = stepForDensity(visiblePlaneNodes.length, isModelMode ? 128 : 72);
  const planeDeformedStep = stepForDensity(visiblePlaneElements.length, 120);

  useEffect(() => {
    const targets = {
      trussElements: displayTrussElements.length,
      trussNodes: displayTrussNodes.length,
      planeElements: planeElements.length,
      planeNodes: planeNodes.length,
    };

    setTrussElementRenderLimit(strategyInitialRenderBudget(targets.trussElements, renderStrategy));
    setTrussNodeRenderLimit(strategyInitialRenderBudget(targets.trussNodes, renderStrategy));
    setPlaneElementRenderLimit(strategyInitialRenderBudget(targets.planeElements, renderStrategy));
    setPlaneNodeRenderLimit(strategyInitialRenderBudget(targets.planeNodes, renderStrategy));

    if (progressiveRenderFrameRef.current !== null) {
      window.cancelAnimationFrame(progressiveRenderFrameRef.current);
    }

    const advance = () => {
      let complete = true;
      setTrussElementRenderLimit((current) => {
        const next = Math.min(targets.trussElements, current + strategyRenderBatchSize(targets.trussElements, renderStrategy));
        complete &&= next >= targets.trussElements;
        return next;
      });
      setTrussNodeRenderLimit((current) => {
        const next = Math.min(targets.trussNodes, current + strategyRenderBatchSize(targets.trussNodes, renderStrategy));
        complete &&= next >= targets.trussNodes;
        return next;
      });
      setPlaneElementRenderLimit((current) => {
        const next = Math.min(targets.planeElements, current + strategyRenderBatchSize(targets.planeElements, renderStrategy));
        complete &&= next >= targets.planeElements;
        return next;
      });
      setPlaneNodeRenderLimit((current) => {
        const next = Math.min(targets.planeNodes, current + strategyRenderBatchSize(targets.planeNodes, renderStrategy));
        complete &&= next >= targets.planeNodes;
        return next;
      });

      if (!complete) {
        progressiveRenderFrameRef.current = window.requestAnimationFrame(advance);
      } else {
        progressiveRenderFrameRef.current = null;
      }
    };

    const needsProgressive =
      targets.trussElements > strategyInitialRenderBudget(targets.trussElements, renderStrategy) ||
      targets.trussNodes > strategyInitialRenderBudget(targets.trussNodes, renderStrategy) ||
      targets.planeElements > strategyInitialRenderBudget(targets.planeElements, renderStrategy) ||
      targets.planeNodes > strategyInitialRenderBudget(targets.planeNodes, renderStrategy);

    if (needsProgressive) {
      progressiveRenderFrameRef.current = window.requestAnimationFrame(advance);
    }

    return () => {
      if (progressiveRenderFrameRef.current !== null) {
        window.cancelAnimationFrame(progressiveRenderFrameRef.current);
        progressiveRenderFrameRef.current = null;
      }
    };
  }, [
    displayTrussElements.length,
    displayTrussNodes.length,
    planeElements.length,
    planeNodes.length,
    renderStrategy,
  ]);
  useEffect(() => {
    if (!peer) setCamera((current) => ({ ...cameraForPreset(activeViewPreset), zoom: current.zoom }));
  }, [activeViewPreset]);

  useEffect(() => {
    if (!onRenderDiagnosticsChange) return;
    onRenderDiagnosticsChange(
      buildViewportRenderDiagnostics({
        studyKind,
        strategy: renderStrategy,
        axialNodeCount: axialNodes.length,
        lineNodeCount: displayTrussNodes.length,
        lineElementCount: displayTrussElements.length,
        lineVisibleNodeCount: visibleTrussNodes.length,
        lineVisibleElementCount: visibleTrussElements.length,
        lineProgressiveActive: trussNodeRenderLimit < displayTrussNodes.length || trussElementRenderLimit < displayTrussElements.length,
        spaceNodeCount: displayTruss3dNodes.length,
        spaceElementCount: displayTruss3dElements.length,
        spaceVisibleNodeCount: visibleTruss3dNodes.length,
        spaceVisibleElementCount: visibleTruss3dElements.length,
        spaceProgressiveActive: false,
        spaceLod: { active: lod.limited, nodeBudget: lodBudget.nodes, elementBudget: lodBudget.elements },
        planeNodeCount: planeNodes.length,
        planeElementCount: planeElements.length,
        planeVisibleNodeCount: visiblePlaneNodes.length,
        planeVisibleElementCount: visiblePlaneElements.length,
        planeProgressiveActive: planeNodeRenderLimit < planeNodes.length || planeElementRenderLimit < planeElements.length,
      }),
    );
  }, [
    axialNodes.length,
    displayTruss3dElements.length,
    displayTruss3dNodes.length,
    displayTrussElements.length,
    displayTrussNodes.length,
    onRenderDiagnosticsChange,
    planeElements.length,
    planeNodes.length,
    planeElementRenderLimit,
    planeNodeRenderLimit,
    renderStrategy,
    studyKind,
    lod.limited,
    lodBudget,
    trussElementRenderLimit,
    trussNodeRenderLimit,
    visiblePlaneElements.length,
    visiblePlaneNodes.length,
    visibleTruss3dElements.length,
    visibleTruss3dNodes.length,
    visibleTrussElements.length,
    visibleTrussNodes.length,
  ]);

  const handle3dPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (boxSelectMode) {
      event.currentTarget.setPointerCapture(event.pointerId);
      const point = pointerToViewport(event);
      selectionAppendRef.current = event.shiftKey || event.metaKey || event.ctrlKey;
      selectionStartRef.current = point;
      setSelectionRect({ x: point.x, y: point.y, width: 0, height: 0 });
      return;
    }
    dragModeRef.current = event.altKey ? "orbit" : "pan";
    pointerRef.current = { x: event.clientX, y: event.clientY };
  };

  const handle3dPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (selectionStartRef.current) {
      const start = selectionStartRef.current;
      const current = pointerToViewport(event);
      setSelectionRect({
        x: Math.min(start.x, current.x),
        y: Math.min(start.y, current.y),
        width: Math.abs(current.x - start.x),
        height: Math.abs(current.y - start.y),
      });
      return;
    }
    if (!pointerRef.current) return;

    const dx = event.clientX - pointerRef.current.x;
    const dy = event.clientY - pointerRef.current.y;
    const rect = event.currentTarget.getBoundingClientRect();
    const viewDx = dx * 980 / Math.max(rect.width, 1), viewDy = dy * 460 / Math.max(rect.height, 1);
    pointerRef.current = { x: event.clientX, y: event.clientY };

    if (dragNode3dRef.current !== null) {
      const targetIndex = dragNode3dRef.current;
      const target = lodIndex.nodeAt(targetIndex);
      if (!target) return;
      onBeginTruss3dNodeDrag();
      const deltaWorld = truss3dDragDelta(target, projected3d, camera, projectionMode, viewDx, viewDy);
      onUpdateTruss3dNodePosition(targetIndex, { x: target.x + deltaWorld.x, y: target.y + deltaWorld.y, z: target.z + deltaWorld.z });
      return;
    }

    if (dragAxisRef.current !== null && selectedTruss3dNode !== null) {
      const target = lodIndex.nodeAt(selectedTruss3dNode);
      if (!target) return;
      onBeginTruss3dNodeDrag();
      const axis = dragAxisRef.current;
      const origin = projectTruss3dPoint(target, projected3d, camera, projectionMode);
      const axisTarget = projectTruss3dPoint({ ...target, [axis]: target[axis] + 1 }, projected3d, camera, projectionMode);
      const vectorX = axisTarget.x - origin.x;
      const vectorY = axisTarget.y - origin.y;
      const lengthSquared = vectorX * vectorX + vectorY * vectorY;
      if (lengthSquared <= 1.0e-9) return;
      const delta = (viewDx * vectorX + viewDy * vectorY) / lengthSquared;
      onUpdateTruss3dNodePosition(selectedTruss3dNode, {
        x: target.x + (axis === "x" ? delta : 0),
        y: target.y + (axis === "y" ? delta : 0),
        z: target.z + (axis === "z" ? delta : 0),
      });
      return;
    }

    if (!dragModeRef.current) return;
    setCamera((current) =>
      dragModeRef.current === "pan"
        ? { ...current, panX: current.panX + viewDx, panY: current.panY + viewDy }
        : { ...current, yaw: current.yaw + dx * 0.008, pitch: Math.max(-1.35, Math.min(1.35, current.pitch - dy * 0.008)) },
    );
  };

  const stop3dPointer = (event?: ReactPointerEvent<SVGSVGElement>) => {
    dragModeRef.current = null;
    if (dragNode3dRef.current !== null || dragAxisRef.current !== null) {
      onEndTruss3dNodeDrag();
    }
    if (selectionStartRef.current && selectionRect) {
      const minX = selectionRect.x;
      const maxX = selectionRect.x + selectionRect.width;
      const minY = selectionRect.y;
      const maxY = selectionRect.y + selectionRect.height;
      const selectedIndices = visibleTruss3dNodes.flatMap((node) => {
        const point = projectTruss3dPoint(node, projected3d, camera, projectionMode);
        return pointInsideViewport(point, 0) && point.x >= minX && point.x <= maxX && point.y >= minY && point.y <= maxY ? [node.index] : [];
      });
      onSelectTruss3dNodes(selectedIndices, selectionAppendRef.current);
    }
    if (event && event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragNode3dRef.current = null;
    dragAxisRef.current = null;
    pointerRef.current = null;
    selectionStartRef.current = null;
    selectionAppendRef.current = false;
    setSelectionRect(null);
  };

  const handle3dWheel = (event: ReactWheelEvent<SVGSVGElement>) => {
    event.preventDefault();
    if (event.shiftKey) {
      setCamera((current) => ({ ...current, panX: current.panX - event.deltaY * 0.45 }));
      return;
    }
    const anchor = pointerToViewport(event);
    setCamera((current) => zoomTruss3dAt(current, anchor, event.deltaY, event.deltaMode));
  };

  const focusSpace = (target: ViewTarget | null) => {
    const nodes = target ? targetNodes(target, frame?.nodeAt ?? lodIndex.nodeAt, lodIndex.elementAt) : [];
    setCamera((current) => focusTruss3d(current, projected3d, projectionMode, nodes, lodIndex.nodes));
  };
  const focusSelected3dNode = () => {
    if (memberIndices) focusSpace({ kind: "member", indices: memberIndices });
    else if (selectedTruss3dNodeIndices.length) focusSpace({ kind: "node", indices: selectedTruss3dNodeIndices });
    else if (selectedTruss3dNode !== null) focusSpace({ kind: "node", indices: [selectedTruss3dNode] });
    else if (selectedTruss3dElement !== null) focusSpace({ kind: "member", indices: [selectedTruss3dElement] });
    else focusSpace(null);
  };

  const [framedBounds, setFramedBounds] = useState<Bounds | null>(null);
  const [dragBounds, setDragBounds] = useState<Bounds | null>(null);
  useEffect(() => { setDragBounds(null); }, [studyKind, isModelMode]);
  // Take a snapshot only on an explicit request. Dragging must not move the camera with the node.
  useEffect(() => {
    if (peer) return;
    if (!command || command.study !== studyKind) {
      setFramedBounds(null);
      return;
    }
    const target = command.target;
    if (isSpatialStudy(studyKind)) focusSpace(target);
    else if (!target) setFramedBounds(null);
    else if (studyKind === "axial_bar_1d") {
      const bounds = { minX: 0, maxX: axialLength, width: axialLength, minY: 0, maxY: 1, height: 1 };
      const points = axialNodes.map(node => ({ ...node, y: 0 }));
      setFramedBounds(frameBounds(bounds, targetNodes(target, i => findPlaneItemByIndex(points, i),
        i => ({ node_i: i, node_j: i + 1 }))));
    } else if (studyKind.includes("plane")) {
      setFramedBounds(frameBounds(planeBounds, targetNodes(target,
        i => findPlaneItemByIndex(planeNodes, i), i => findPlaneItemByIndex(planeElements, i))));
    } else {
      setFramedBounds(frameBounds(trussBounds, targetNodes(target,
        i => findPlaneItemByIndex(displayTrussNodes, i), i => findPlaneItemByIndex(displayTrussElements, i))));
    }
  }, [command]);

  const resetCamera = () => {
    setCamera(cameraForPreset("iso"));
  };

  useEffect(() => {
    if (!peer && focusRequestVersion > 0) focusSelected3dNode();
  }, [focusRequestVersion]);

  useLayoutEffect(() => {
    if (!peer && resetRequestVersion > 0) resetCamera();
  }, [resetRequestVersion]);

  const handle3dKeyDown = (event: ReactKeyboardEvent<SVGSVGElement>) => {
    const step = event.shiftKey ? 32 : 18;
    if (event.key === "1") setCamera((current) => ({ ...cameraForPreset("iso"), zoom: current.zoom }));
    if (event.key === "2") setCamera((current) => ({ ...cameraForPreset("front"), zoom: current.zoom }));
    if (event.key === "3") setCamera((current) => ({ ...cameraForPreset("right"), zoom: current.zoom }));
    if (event.key === "4") setCamera((current) => ({ ...cameraForPreset("top"), zoom: current.zoom }));
    if (event.key.toLowerCase() === "g") onShowGridChange(!showGrid);
    if (event.key.toLowerCase() === "l") onShowLabelsChange(!showLabels);
    if (event.key.toLowerCase() === "n") onShowNodesChange(!showNodes);
    if (event.key.toLowerCase() === "p") onProjectionModeChange(projectionMode === "ortho" ? "persp" : "ortho");
    if (event.key.toLowerCase() === "f") focusSelected3dNode();
    if (event.key.toLowerCase() === "r") resetCamera();
    if (event.key === "ArrowLeft" || event.key.toLowerCase() === "a") setCamera((current) => ({ ...current, panX: current.panX + step }));
    if (event.key === "ArrowRight" || event.key.toLowerCase() === "d") setCamera((current) => ({ ...current, panX: current.panX - step }));
    if (event.key === "ArrowUp" || event.key.toLowerCase() === "w") setCamera((current) => ({ ...current, panY: current.panY + step }));
    if (event.key === "ArrowDown" || event.key.toLowerCase() === "s") setCamera((current) => ({ ...current, panY: current.panY - step }));
  };

  const mode = viewportRenderMode(studyKind);
  if (mode === "axial") {
    return renderAxialViewport({ axialLength, axialNodes, axialScale, axialTitle, framedBounds,
      selectedNode, selectedElement, selectedNodeSet, selectedMemberSet });
  }

  if (mode === "line") {
    const bounds = preview ? trussBounds : dragBounds ?? framedBounds ?? trussBounds;
    return surface(renderLineViewport({
      peer,
      caseDifference: props.caseDifference,
      casePeak: props.casePeak,
      caseScale: props.caseScale,
      lineScale: studyKind === "heat_bar_1d" ? undefined : lineFit?.scale,
      displayTrussElements,
      displayTrussNodes,
      focusedFrameElement,
      frameResultField,
      frameResultFieldMax,
      hiddenTrussMaterialIds,
      isModelMode,
      memberDraftNodes,
      onSelectTrussElement,
      onStartTrussNodeDrag: index => {
        setDragBounds(bounds);
        onStartTrussNodeDrag(index);
      },
      onStopDraggingNode: () => {
        setDragBounds(null);
        onStopDraggingNode();
      },
      onTrussPointerMove: event => onTrussPointerMove(event, bounds),
      selectedElement,
      selectedNode,
      studyKind,
      trussBounds: bounds,
      selectedNodeSet,
      selectedMemberSet,
      trussDeformedStep,
      trussElementColors,
      trussHotspotNodes,
      trussLabelStep,
      trussLegend,
      trussMarkerStep,
      trussNodeIssues,
      trussResult,
      trussTitle,
      title,
      visibleTrussElements,
      visibleTrussNodes,
      svgStyle,
    }));
  }

  if (isSpatialStudy(studyKind)) {
    const inspectOnly = !isModelMode && (preview || trussResult);
    return surface(
      <WorkbenchTruss3dWebglViewport
        peer={peer}
        caseDifference={props.caseDifference}
        casePeak={props.casePeak}
        casePreview={preview}
        hasResult={preview || trussResult}
        activeViewPreset={activeViewPreset}
        boxSelectMode={boxSelectMode}
        camera={camera}
        displayTruss3dNodes={displayTruss3dNodes}
        displayTruss3dElements={displayTruss3dElements}
        sceneBounds={lodIndex.bounds}
        nodeByIndex={frame?.nodeAt ?? lodIndex.nodeAt}
        elementByIndex={lodIndex.elementAt}
        elementOffsetByIndex={lodIndex.elementPosition}
        deformationScale={lodIndex.deformationScale}
        lod={lod}
        draftStartNode={draftStartNode}
        draftStartNodeIndex={draftStartNodeIndex}
        gridExtent={gridExtent}
        gridStep={gridStep}
        handle3dKeyDown={handle3dKeyDown}
        handle3dPointerDown={handle3dPointerDown}
        handle3dPointerMove={handle3dPointerMove}
        handle3dWheel={handle3dWheel}
        hiddenTruss3dMaterialIds={hiddenTruss3dMaterialIds}
        hoveredTruss3dNode={hoveredTruss3dNode}
        immersiveViewport={immersiveViewport}
        isModelMode={isModelMode}
        memberDraftNodes={memberDraftNodes}
        onSelectTruss3dElement={(index) => onSelectTruss3dElement(index, inspectOnly)}
        onSelectTruss3dNode={(index) => onSelectTruss3dNode(index, inspectOnly)}
        projected3d={projected3d}
        projectionMode={projectionMode}
        selected3dNodeData={selected3dNodeData}
        selectedMemberSet={selectedMemberSet}
        selectedTruss3dElement={selectedTruss3dElement}
        selectedTruss3dNode={selectedTruss3dNode}
        selectedTruss3dNodeIndices={selectedTruss3dNodeIndices}
        studyKind={studyKind}
        selectionRect={selectionRect}
        setHoveredTruss3dNode={setHoveredTruss3dNode}
        showGrid={showGrid}
        showLabels={showLabels}
        showNodes={showNodes}
        stop3dPointer={stop3dPointer}
        svgStyle={svgStyle}
        truss3dElementColors={truss3dElementColors}
        truss3dLabelStep={truss3dLabelStep}
        truss3dLinkMode={truss3dLinkMode}
        truss3dTitle={truss3dTitle}
        truss3dLegend={truss3dLegend}
        visibleTruss3dElements={visibleTruss3dElements}
        visibleTruss3dNodes={visibleTruss3dNodes}
        workspaceBadge={workspaceBadge}
        startAxisDrag={(axis, event) => {
          dragAxisRef.current = axis;
          pointerRef.current = { x: event.clientX, y: event.clientY };
        }}
        startNodeDrag={(index, event) => {
          dragNode3dRef.current = index;
          pointerRef.current = { x: event.clientX, y: event.clientY };
        }}
      />
    );
  }

  return (
    <WorkbenchPlaneViewport
      focusedPlaneElement={focusedPlaneElement}
      hiddenPlaneMaterialIds={hiddenPlaneMaterialIds}
      isModelMode={isModelMode}
      onSelectPlaneElement={onSelectPlaneElement}
      onSelectPlaneNode={onSelectPlaneNode}
      planeBounds={framedBounds ?? planeBounds}
      selectedNodeSet={selectedNodeSet}
      selectedMemberSet={selectedMemberSet}
      planeDeformedStep={planeDeformedStep}
      planeElementColors={planeElementColors}
      planeElements={planeElements}
      planeLegend={planeLegend}
      planeNodeLabelStep={planeNodeLabelStep}
      planeNodeMarkerStep={planeNodeMarkerStep}
      planeNodes={planeNodes}
      planeResult={planeResult}
      planeResultField={planeResultField}
      planeResultFieldMax={planeResultFieldMax}
      planeTitle={planeTitle}
      selectedElement={selectedElement}
      selectedPlaneNodeId={selectedPlaneNodeId}
      studyKind={studyKind}
      svgStyle={svgStyle}
      visiblePlaneElements={visiblePlaneElements}
      visiblePlaneNodes={visiblePlaneNodes}
    />
  );
}

export const WorkbenchViewport = memo(function WorkbenchViewport(props: WorkbenchViewportProps) {
  // Keep A mounted so entering/leaving split view never resets the camera.
  const [camera, setCamera] = useState<CameraState>(() => cameraForPreset("iso"));
  return <>
    <WorkbenchViewportInner {...props} camera={camera} setCamera={setCamera} />
    {props.caseSplit && <WorkbenchViewportInner {...props} {...props.caseSplit.peer}
      camera={camera} setCamera={setCamera} peer onRenderDiagnosticsChange={undefined} />}
  </>;
});
