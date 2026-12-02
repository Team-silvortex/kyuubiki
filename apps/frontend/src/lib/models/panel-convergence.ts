import { generateRectangularPanelMesh, generateRectangularQuadPanelMesh, MAX_PANEL_DIVISIONS } from "./modeler-generators.ts";
import type { ParametricPanelConfig } from "./modeler-types";
import type { PanelEdgeReceipt, PanelModel } from "./panel-edge";
import { editorPanelFamily } from "./panel-editor-refinement.ts";
import type { PanelForceBalance } from "./panel-force-balance";

export type PanelKind = "plane_triangle_2d" | "plane_quad_2d";
export type PanelMesh = ReturnType<typeof generateRectangularPanelMesh> | ReturnType<typeof generateRectangularQuadPanelMesh>;
export const REFERENCE_PANEL: Readonly<ParametricPanelConfig> = Object.freeze({
  width: 0.04023, height: 0.01537, thickness: 0.00035, youngsModulusGpa: 0.045,
  poissonRatio: -0.22, loadY: -0.001, divisionsX: 4, divisionsY: 3,
});
export const DISPLACEMENT_TOLERANCE = 0.02;
export const MAX_CHECK_NODES = 1024;

export type MeshLevel = {
  nx: number; ny: number; nodes: number; elements: number; displacement: number; change: number | null; jobId: string;
  boundaries?: PanelEdgeReceipt[];
  forceBalance?: PanelForceBalance | null;
};
export type PanelCheck = (parameters: ParametricPanelConfig | null, signal: AbortSignal) => ReturnType<typeof createPanelMeshSeries>;

export function createPanelMeshSeries(options: {
  kind: PanelKind; isCurrent: () => boolean;
  solve: (mesh: PanelMesh) => Promise<{ displacement: number; jobId: string; forceBalance?: PanelForceBalance | null }>;
} & ({ parameters: ParametricPanelConfig; editor?: never } | { editor: PanelModel; parameters?: never })) {
  const base = options.parameters && { ...options.parameters };
  const editor = options.editor && editorPanelFamily(options.editor, options.kind, MAX_CHECK_NODES);
  const generate = options.kind === "plane_quad_2d" ? generateRectangularQuadPanelMesh : generateRectangularPanelMesh;
  let factor = 1;
  let previous: number | undefined;
  let passes = 0;
  let busy = false, failed = false;

  function grid(multiplier: number) {
    const nx = (editor?.nx ?? base!.divisionsX) * multiplier, ny = (editor?.ny ?? base!.divisionsY) * multiplier;
    const nodes = (nx + 1) * (ny + 1);
    return { nx, ny, nodes, allowed: nx <= MAX_PANEL_DIVISIONS && ny <= MAX_PANEL_DIVISIONS && nodes <= MAX_CHECK_NODES };
  }
  function generatorMesh(factor: number) {
    if (!base) throw new Error("Missing generator inputs.");
    const edgeLoad = base.loadY / (base.divisionsY + 1);
    if (!Number.isFinite(edgeLoad) || edgeLoad === 0) throw new RangeError("Expected a finite, nonzero right-edge load.");
    const { nx, ny } = grid(factor);
    const mesh = generate({ ...base, divisionsX: nx, divisionsY: ny, loadY: 0 });
    // Refinement must not move/smear the original nodal forces along the loaded edge.
    for (let row = 0; row <= ny; row += factor) mesh.nodes[row * (nx + 1) + nx].load_y = edgeLoad;
    return mesh;
  }
  async function solveLevel(onLevel: (row: MeshLevel) => void, prepared?: PanelMesh) {
    if (!options.isCurrent()) throw new Error("Mesh check superseded.");
    const { nx, ny } = grid(factor);
    const mesh = prepared ?? (editor ? editor.mesh(factor) : generatorMesh(factor));
    const boundaries = editor?.boundaries(mesh);
    const { displacement, jobId, forceBalance } = await options.solve(mesh);
    if (!options.isCurrent()) throw new Error("Mesh check superseded.");
    if (!Number.isFinite(displacement) || displacement <= 0) throw new Error("Expected positive finite maximum displacement for the loaded panel.");
    const change = previous === undefined ? null : Math.abs(displacement - previous) / displacement;
    passes = change !== null && change <= DISPLACEMENT_TOLERANCE ? passes + 1 : 0;
    previous = displacement;
    factor *= 2;
    onLevel({ nx, ny, nodes: mesh.nodes.length, elements: mesh.elements.length, displacement, change, jobId,
      ...(boundaries ? { boundaries, forceBalance: forceBalance ?? null } : {}) });
  }
  return {
    get nextGrid() { return grid(factor); },
    async advance(onLevel: (row: MeshLevel) => void): Promise<"stable" | "unstable"> {
      if (busy || failed || passes >= 2) throw new Error("This mesh check cannot be advanced.");
      const initial = factor === 1;
      if (!grid(initial ? 4 : factor).allowed) {
        throw new RangeError(`Finest mesh exceeds the interactive check budget (${MAX_CHECK_NODES} nodes, ${MAX_PANEL_DIVISIONS} divisions per axis).`);
      }
      busy = true;
      try {
        // Reject unrepresentable coordinates or loads on a requested refinement before dispatching any of its jobs.
        const prepared = editor && initial ? [1, 2, 4].map(f => editor.mesh(f)) : undefined;
        for (let i = 0; i < (initial ? 3 : 1); i++) await solveLevel(onLevel, prepared?.[i]);
        return passes >= 2 ? "stable" : "unstable";
      } catch (error) {
        // An interrupted job may still be running remotely. Never replay it implicitly.
        failed = true;
        throw error;
      } finally {
        busy = false;
      }
    },
  };
}
