"use client";

import { createContext, useContext, useLayoutEffect, type RefObject } from "react";
import {
  cameraForPreset, projectTruss3dPoint, TRUSS3D_PROJECTION,
  type CameraState, type DisplayTruss3dNode, type ProjectionMode,
  type buildProjectedBounds,
} from "./workbench-viewport-core";

import type { SpatialObservation } from "@/lib/workbench/spatial-observation";
export type { SpatialObservation } from "@/lib/workbench/spatial-observation";

export const SpatialObserver = createContext<RefObject<SpatialObservation | null> | null>(null);
export const SpatialResultInspection = createContext(false);

type Scene = {
  camera: CameraState;
  projection: ProjectionMode;
  selected: readonly number[];
  focusRevision: number;
  resetRevision: number;
  bounds: ReturnType<typeof buildProjectedBounds>;
  nodeAt: (i:number)=>DisplayTruss3dNode | undefined | null;
};

// Publish only committed, single-view geometry. No camera subscription,
// extra state updates or projection of the whole mesh on a render.
export function useSpatialObservation(scene:Scene|null) {
  const observation=useContext(SpatialObserver);
  useLayoutEffect(()=>{
    if (!scene || !observation) return;
    const {camera,projection,bounds,nodeAt,selected,focusRevision,resetRevision}=scene;
    const orientation=(["iso","front","right","top"] as const).find(p=>{
      const preset=cameraForPreset(p);
      return camera.yaw===preset.yaw && camera.pitch===preset.pitch;
    }) ?? null;
    const frame:SpatialObservation={
      camera,projection,orientation,selected,focusRevision,resetRevision,
      centered(indices) {
        if (!indices.length) return false;
        let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
        for (const index of indices) {
          const node=nodeAt(index);
          if (!node) return false;
          const point=projectTruss3dPoint(node,bounds,camera,projection);
          x0=Math.min(x0,point.x); x1=Math.max(x1,point.x);
          y0=Math.min(y0,point.y); y1=Math.max(y1,point.y);
        }
        const {centerX,centerY,width,height}=TRUSS3D_PROJECTION;
        return Math.abs((x0+x1)/2-centerX)<0.5 && Math.abs((y0+y1)/2-centerY)<0.5 &&
          x1-x0<=width && y1-y0<=height;
      },
    };
    observation.current=frame;
    return ()=>{ if (observation.current===frame) observation.current=null; };
  });
}
