// Native result payloads, not display names, define these units. The field
// catalog is presentation metadata only; an operator never supplies code.
// See protocol/types/{linear_results,space_structural}.rs.
type Unit = string | readonly string[];
type Fields = Readonly<Record<string, Unit>>;
type Artifact = {
  values: Fields;
  nodes: Fields;
  elements: Fields;
  profile?: string;
  surface?: "tetra4";
  vector?: string;
};

const structural = { max_displacement: "m", total_strain_energy: "J", max_strain_energy_density: "J/m³" };
const member = { strain: "1", stress: "Pa", axial_force: "N", strain_energy_density: "J/m³" };
const truss = {
  values: { ...structural, max_stress: "Pa" },
  nodes: { x: "m", y: "m", ux: "m", uy: "m" },
  elements: { length: "m", ...member },
};
// The steady heat operator preserves the input temperature scale. It cannot
// infer the zero point of the author's boundary conditions.
const temperature = ["°C", "K"] as const;
const forces = Object.fromEntries(["applied_force", "reaction_force", "balance_error"]
  .flatMap(key => [0, 1, 2].map(i => [`equilibrium/${key}/${i}`, "N"])));

const catalog = new Map<string, Artifact>([
  ["result/bar_1d", {
    values: { tip_displacement: "m", ...structural, reaction_force: "N", max_stress: "Pa" },
    nodes: { x: "m", displacement: "m" },
    elements: { x1: "m", x2: "m", ...member },
    profile: "displacement",
  }],
  ["result/beam_1d", {
    values: { max_displacement: "m", max_stress: "Pa", max_moment: "N·m", total_strain_energy: "J",
      max_rotation: "rad" },
    nodes: { x: "m", uy: "m", rz: "rad", displacement_magnitude: "m" },
    elements: { length: "m", shear_force_i: "N", shear_force_j: "N", moment_i: "N·m", moment_j: "N·m",
      max_bending_stress: "Pa", strain_energy: "J" },
    profile: "uy",
  }],
  ["result/truss_2d", truss],
  ["result/truss_3d", { ...truss, nodes: { ...truss.nodes, z: "m", uz: "m" } }],
  ["result/heat_bar_1d", {
    values: { max_heat_flux: "W/m²", max_temperature: temperature },
    nodes: { x: "m", temperature, heat_load: "W" },
    elements: { length: "m", heat_flux: "W/m²", average_temperature: temperature, temperature_gradient: "K/m" },
    profile: "temperature",
  }],
  ["result/solid_tetra_3d", {
    values: { ...structural, max_von_mises_stress: "Pa", total_volume: "m³", ...forces,
      "equilibrium/applied_force_scale": "N", "equilibrium/max_free_residual_force": "N",
      "equilibrium/free_residual_relative_error": "1", "equilibrium/force_balance_relative_error": "1" },
    nodes: { ...truss.nodes, z: "m", uz: "m", displacement_magnitude: "m",
      reaction_x: "N", reaction_y: "N", reaction_z: "N" },
    elements: { volume: "m³", von_mises_stress: "Pa", stress_x: "Pa", stress_y: "Pa", stress_z: "Pa",
      shear_xy: "Pa", shear_yz: "Pa", shear_zx: "Pa", strain_energy_density: "J/m³",
      strain_x: "1", strain_y: "1", strain_z: "1", gamma_xy: "1", gamma_yz: "1", gamma_zx: "1",
      mean_ratio_quality: "1" },
    surface: "tetra4", vector: "/equilibrium/applied_force",
  }],
]);

function field(artifact: string | undefined, path: string, rows = "") {
  const spec = artifact && catalog.get(artifact);
  if (!spec || !path.startsWith("/")) return;
  const key = path.slice(1);
  if (!rows && Object.hasOwn(spec.values, key)) return spec.values[key];
  const match = /^(nodes|elements)\/(?:0|[1-9]\d*)\/([^/]+)$/.exec(rows ? rows.slice(1) + "/0/" + key : key);
  if (!match || (rows && !rows.startsWith("/"))) return;
  const fields = match[1] === "nodes" ? spec.nodes : spec.elements;
  if (Object.hasOwn(fields, match[2])) return fields[match[2]];
}

export function knownSource(artifact: string | undefined, path: string, rows = "") {
  const unit = field(artifact, path, rows);
  return typeof unit === "string" ? unit : undefined;
}

export function sourceChoices(artifact: string | undefined, path: string, rows = "") {
  const unit = field(artifact, path, rows);
  return typeof unit === "string" ? [unit] : unit;
}

export function hasSolidView(artifact?: string) {
  return !!artifact && catalog.get(artifact)?.surface === "tetra4";
}

const paths = (fields: Fields) => Object.keys(fields).map(key => "/" + key);

// Suggestions exist even before a solve. They are not result data.
export function resultHints(artifact?: string) {
  const spec = artifact && catalog.get(artifact);
  if (!spec) return;
  return {
    paths: paths(spec.values),
    rows: new Map([["/nodes", paths(spec.nodes)], ["/elements", paths(spec.elements)]]),
    profile: spec.profile && "/" + spec.profile,
    vector: spec.vector,
  };
}
