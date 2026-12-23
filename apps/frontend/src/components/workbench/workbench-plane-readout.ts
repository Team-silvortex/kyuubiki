"use client";

import { buildElectrostaticElementReadout, buildElectrostaticNodeReadout, type ElectromagneticReadout } from "./workbench-electromagnetic-readout.ts";
import type { PlaneElement, PlaneNode } from "@/components/workbench/workbench-viewport-core";

export type PlaneReadout = ElectromagneticReadout & { kind: "node" | "element" };

function formatPlaneMetric(value: number | undefined, digits = 3) {
  if (value === undefined || !Number.isFinite(value)) return "--";
  const abs = Math.abs(value);
  return abs >= 1.0e3 || (abs > 0 && abs < 1.0e-3) ? value.toExponential(2) : value.toFixed(digits);
}

function isElectrostaticNode(node: PlaneNode) {
  return typeof node.potential === "number" || typeof node.charge_density === "number";
}

function isElectrostaticElement(element: PlaneElement) {
  return (
    typeof element.average_potential === "number" ||
    typeof element.electric_field_magnitude === "number" ||
    typeof element.electric_flux_density_magnitude === "number"
  );
}

export function buildPlaneNodeReadout(studyKind: string, node: PlaneNode): PlaneReadout {
  if (isElectrostaticNode(node)) {
    return {
      kind: "node",
      ...buildElectrostaticNodeReadout(
        { ...node, potential: node.potential ?? 0, charge_density: node.charge_density ?? 0 },
        { title: `${node.id} · plane node` },
      ),
    };
  }

  if (studyKind.startsWith("heat_plane_")) {
    return {
      kind: "node",
      title: `${node.id} · T`,
      lines: [
        `x ${formatPlaneMetric(node.x)} · y ${formatPlaneMetric(node.y)} m`,
        `T ${formatPlaneMetric(node.temperature)} K`,
        `Q ${formatPlaneMetric(node.heat_load)} W`,
      ],
    };
  }

  return {
    kind: "node",
    title: `${node.id} · u`,
    lines: [
      `x ${formatPlaneMetric(node.x)} · y ${formatPlaneMetric(node.y)} m`,
      `ux ${formatPlaneMetric(node.ux)} · uy ${formatPlaneMetric(node.uy)} m`,
      `|u| ${formatPlaneMetric(Math.hypot(node.ux, node.uy))} m`,
    ],
  };
}

export function buildPlaneElementReadout(studyKind: string, element: PlaneElement): PlaneReadout {
  if (isElectrostaticElement(element)) {
    return {
      kind: "element",
      ...buildElectrostaticElementReadout(element, { title: `${element.id} · plane field`, dimensionality: "2d" }),
    };
  }

  if (studyKind.startsWith("heat_plane_")) {
    return {
      kind: "element",
      title: `${element.id} · T`,
      lines: [
        `Tavg ${formatPlaneMetric(element.average_temperature)} K`,
        `qx ${formatPlaneMetric(element.heat_flux_x)} W/m²`,
        `qy ${formatPlaneMetric(element.heat_flux_y)} W/m²`,
        `|q| ${formatPlaneMetric(element.heat_flux_magnitude)} W/m²`,
      ],
    };
  }

  if (studyKind.startsWith("thermal_plane_")) {
    return {
      kind: "element",
      title: `${element.id} · ΔT / σ`,
      lines: [
        `ΔTavg ${formatPlaneMetric(element.average_temperature_delta)} K`,
        `εth ${formatPlaneMetric(element.thermal_strain)}`,
        `von Mises ${formatPlaneMetric(element.von_mises)} Pa`,
        `σ₁ ${formatPlaneMetric(element.principal_stress_1)} Pa`,
      ],
    };
  }

  return {
    kind: "element",
    title: `${element.id} · plane stress`,
    lines: [
      `von Mises ${formatPlaneMetric(element.von_mises)} Pa`,
      `p1 ${formatPlaneMetric(element.principal_stress_1)} Pa`,
      `shear ${formatPlaneMetric(element.max_in_plane_shear)} Pa`,
      `strain x ${formatPlaneMetric(element.mechanical_strain_x)} · y ${formatPlaneMetric(element.mechanical_strain_y)}`,
    ],
  };
}
