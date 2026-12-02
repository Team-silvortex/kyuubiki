import type { PlaneNodeInput } from "../api/fem-2d-surface";

export const panelSupportIssues = {
  free_xy: "The plate can translate in X and Y. Declare supports that restrain both directions.",
  free_x: "The plate can translate in X. Add an X restraint.",
  free_y: "The plate can translate in Y. Add a Y restraint.",
  free_rotation: "The plate can rotate. Restrain X at different Y coordinates or Y at different X coordinates.",
} as const;
export type PanelSupportIssue = keyof typeof panelSupportIssues;

export class PanelSupportError extends Error {
  readonly issue: PanelSupportIssue;
  constructor(issue: PanelSupportIssue) {
    super(panelSupportIssues[issue]);
    this.name = "PanelSupportError";
    this.issue = issue;
  }
}

// On one connected plane mesh a rigid displacement is (a - w*y, b + w*x).
// Two X restraints at different y (or two Y at different x) eliminate w without a rank tolerance.
export function checkPanelSupports(nodes: readonly PlaneNodeInput[]) {
  let yOfX: number | undefined, xOfY: number | undefined, rotationFixed = false;
  for (const n of nodes) {
    if (n.fix_x) {
      yOfX ??= n.y;
      if (yOfX !== n.y) rotationFixed = true;
    }
    if (n.fix_y) {
      xOfY ??= n.x;
      if (xOfY !== n.x) rotationFixed = true;
    }
    if (rotationFixed && yOfX !== undefined && xOfY !== undefined) return;
  }
  if (yOfX === undefined) throw new PanelSupportError(xOfY === undefined ? "free_xy" : "free_x");
  if (xOfY === undefined) throw new PanelSupportError("free_y");
  throw new PanelSupportError("free_rotation");
}
