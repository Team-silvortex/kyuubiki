import type { PlaneQuad2dJobInput, PlaneTriangle2dJobInput } from "../api/fem-2d-surface";
import type { PanelDistributedLoad } from "./panel-span-load";

export type PanelKind = "plane_triangle_2d" | "plane_quad_2d";
export type PanelModel = PlaneTriangle2dJobInput | PlaneQuad2dJobInput;
export type PanelSide = "left" | "right" | "bottom" | "top";
export type PanelEdgeEdit = PanelDistributedLoad | { kind: "supports"; x: boolean; y: boolean } |
  { kind: "pointSupport"; atM: number; x: boolean; y: boolean } | { kind: "pointLoad"; atM: number; x: number; y: number };
export type PanelEdgeReceipt = {
  edge: PanelSide; nodes: number; lengthM: number; fixedX: number; fixedY: number; totalX: number; totalY: number;
};

export type PanelRule = { edge: PanelSide; edit: PanelEdgeEdit };
