use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TrussNodeInput {
    pub id: String,
    pub x: f64,
    pub y: f64,
    pub fix_x: bool,
    pub fix_y: bool,
    pub load_x: f64,
    pub load_y: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TrussElementInput {
    pub id: String,
    pub node_i: usize,
    pub node_j: usize,
    pub area: f64,
    pub youngs_modulus: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SolveTruss2dRequest {
    pub nodes: Vec<TrussNodeInput>,
    pub elements: Vec<TrussElementInput>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TrussNodeResult {
    pub index: usize,
    pub id: String,
    pub x: f64,
    pub y: f64,
    pub ux: f64,
    pub uy: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TrussElementResult {
    pub index: usize,
    pub id: String,
    pub node_i: usize,
    pub node_j: usize,
    pub length: f64,
    pub strain: f64,
    pub stress: f64,
    pub axial_force: f64,
    pub strain_energy_density: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SolveTruss2dResult {
    pub input: SolveTruss2dRequest,
    pub nodes: Vec<TrussNodeResult>,
    pub elements: Vec<TrussElementResult>,
    pub max_displacement: f64,
    pub max_stress: f64,
    pub total_strain_energy: f64,
    pub max_strain_energy_density: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Truss3dNodeInput {
    pub id: String,
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub fix_x: bool,
    pub fix_y: bool,
    pub fix_z: bool,
    pub load_x: f64,
    pub load_y: f64,
    pub load_z: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Truss3dElementInput {
    pub id: String,
    pub node_i: usize,
    pub node_j: usize,
    pub area: f64,
    pub youngs_modulus: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SolveTruss3dRequest {
    pub nodes: Vec<Truss3dNodeInput>,
    pub elements: Vec<Truss3dElementInput>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Truss3dNodeResult {
    pub index: usize,
    pub id: String,
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub ux: f64,
    pub uy: f64,
    pub uz: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Truss3dElementResult {
    pub index: usize,
    pub id: String,
    pub node_i: usize,
    pub node_j: usize,
    pub length: f64,
    pub strain: f64,
    pub stress: f64,
    pub axial_force: f64,
    pub strain_energy_density: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SolveTruss3dResult {
    pub input: SolveTruss3dRequest,
    pub nodes: Vec<Truss3dNodeResult>,
    pub elements: Vec<Truss3dElementResult>,
    pub max_displacement: f64,
    pub max_stress: f64,
    pub total_strain_energy: f64,
    pub max_strain_energy_density: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Frame3dNodeInput {
    pub id: String,
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub fix_x: bool,
    pub fix_y: bool,
    pub fix_z: bool,
    pub fix_rx: bool,
    pub fix_ry: bool,
    pub fix_rz: bool,
    pub load_x: f64,
    pub load_y: f64,
    pub load_z: f64,
    pub moment_x: f64,
    pub moment_y: f64,
    pub moment_z: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Frame3dElementInput {
    pub id: String,
    pub node_i: usize,
    pub node_j: usize,
    /// Optional global-space vector defining local section +Y.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local_y_axis: Option<[f64; 3]>,
    pub area: f64,
    pub youngs_modulus: f64,
    pub shear_modulus: f64,
    pub torsion_constant: f64,
    pub moment_of_inertia_y: f64,
    pub moment_of_inertia_z: f64,
    pub section_modulus_y: f64,
    pub section_modulus_z: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SolveFrame3dRequest {
    pub nodes: Vec<Frame3dNodeInput>,
    pub elements: Vec<Frame3dElementInput>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Frame3dNodeResult {
    pub index: usize,
    pub id: String,
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub ux: f64,
    pub uy: f64,
    pub uz: f64,
    pub rx: f64,
    pub ry: f64,
    pub rz: f64,
    pub displacement_magnitude: f64,
    pub rotation_magnitude: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Frame3dElementResult {
    pub index: usize,
    pub id: String,
    pub node_i: usize,
    pub node_j: usize,
    pub length: f64,
    pub axial_force_i: f64,
    pub shear_force_y_i: f64,
    pub shear_force_z_i: f64,
    pub torsion_i: f64,
    pub moment_y_i: f64,
    pub moment_z_i: f64,
    pub axial_force_j: f64,
    pub shear_force_y_j: f64,
    pub shear_force_z_j: f64,
    pub torsion_j: f64,
    pub moment_y_j: f64,
    pub moment_z_j: f64,
    pub axial_stress: f64,
    pub max_bending_stress: f64,
    pub max_combined_stress: f64,
    pub strain_energy: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SolveFrame3dResult {
    pub input: SolveFrame3dRequest,
    pub nodes: Vec<Frame3dNodeResult>,
    pub elements: Vec<Frame3dElementResult>,
    pub max_displacement: f64,
    pub max_rotation: f64,
    pub max_moment: f64,
    pub max_stress: f64,
    pub total_strain_energy: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SolidTetra3dNodeInput {
    pub id: String,
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub fix_x: bool,
    pub fix_y: bool,
    pub fix_z: bool,
    pub load_x: f64,
    pub load_y: f64,
    pub load_z: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SolidTetra3dElementInput {
    pub id: String,
    pub node_a: usize,
    pub node_b: usize,
    pub node_c: usize,
    pub node_d: usize,
    pub youngs_modulus: f64,
    pub poisson_ratio: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(from = "LinearTetraInput")]
pub struct SolveSolidTetra3dRequest {
    pub nodes: Vec<SolidTetra3dNodeInput>,
    pub elements: Vec<SolidTetra3dElementInput>,
}

// Preserve the legacy untagged input, but never interpret an explicitly
// quadratic corner mesh as a linear model with its face loads missing.
#[derive(Deserialize)]
struct LinearTetraInput {
    #[serde(default, rename = "element_order")]
    _order: LinearTetraOrder,
    nodes: Vec<SolidTetra3dNodeInput>,
    elements: Vec<SolidTetra3dElementInput>,
}

impl From<LinearTetraInput> for SolveSolidTetra3dRequest {
    fn from(input: LinearTetraInput) -> Self {
        Self {
            nodes: input.nodes,
            elements: input.elements,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SolidTetra3dNodeResult {
    pub index: usize,
    pub id: String,
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub ux: f64,
    pub uy: f64,
    pub uz: f64,
    pub displacement_magnitude: f64,
    #[serde(default)]
    pub reaction_x: f64,
    #[serde(default)]
    pub reaction_y: f64,
    #[serde(default)]
    pub reaction_z: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SolidTetra3dElementResult {
    pub index: usize,
    pub id: String,
    pub node_a: usize,
    pub node_b: usize,
    pub node_c: usize,
    pub node_d: usize,
    pub volume: f64,
    pub strain_x: f64,
    pub strain_y: f64,
    pub strain_z: f64,
    pub gamma_xy: f64,
    pub gamma_yz: f64,
    pub gamma_zx: f64,
    pub stress_x: f64,
    pub stress_y: f64,
    pub stress_z: f64,
    pub shear_xy: f64,
    pub shear_yz: f64,
    pub shear_zx: f64,
    pub von_mises_stress: f64,
    pub strain_energy_density: f64,
    #[serde(default)]
    pub mean_ratio_quality: f64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct SolidTetra3dEquilibriumResult {
    pub applied_force: [f64; 3],
    pub reaction_force: [f64; 3],
    pub balance_error: [f64; 3],
    pub applied_force_scale: f64,
    pub max_free_residual_force: f64,
    pub free_residual_relative_error: f64,
    pub force_balance_relative_error: f64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct SolidTetra3dQualityResult {
    pub connected_component_count: usize,
    pub minimum_mean_ratio_quality: f64,
    pub distortion_watch_threshold: f64,
    pub severe_distortion_threshold: f64,
    pub near_incompressible_poisson_threshold: f64,
    pub distorted_element_count: usize,
    pub severely_distorted_element_count: usize,
    pub near_incompressible_element_count: usize,
    pub watch_terms: Vec<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub enum LinearTetraOrder {
    #[default]
    P1,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SolveSolidTetra3dResult {
    #[serde(default)]
    pub element_order: LinearTetraOrder,
    pub input: SolveSolidTetra3dRequest,
    pub nodes: Vec<SolidTetra3dNodeResult>,
    pub elements: Vec<SolidTetra3dElementResult>,
    pub total_volume: f64,
    pub max_displacement: f64,
    pub max_von_mises_stress: f64,
    pub total_strain_energy: f64,
    pub max_strain_energy_density: f64,
    #[serde(default)]
    pub equilibrium: SolidTetra3dEquilibriumResult,
    #[serde(default)]
    pub quality: SolidTetra3dQualityResult,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ModalFrame3dElementInput {
    pub id: String,
    pub node_i: usize,
    pub node_j: usize,
    pub area: f64,
    pub youngs_modulus: f64,
    pub shear_modulus: f64,
    pub torsion_constant: f64,
    pub moment_of_inertia_y: f64,
    pub moment_of_inertia_z: f64,
    pub density: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SolveModalFrame3dRequest {
    pub nodes: Vec<Frame3dNodeInput>,
    pub elements: Vec<ModalFrame3dElementInput>,
    pub mode_count: Option<usize>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ModalFrame3dModeResult {
    pub index: usize,
    pub eigenvalue_rad_s_squared: f64,
    pub natural_frequency_rad_s: f64,
    pub natural_frequency_hz: f64,
    pub period_s: f64,
    pub participation_norm: f64,
    pub shape: Vec<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SolveModalFrame3dResult {
    pub input: SolveModalFrame3dRequest,
    pub modes: Vec<ModalFrame3dModeResult>,
    pub free_dofs: Vec<usize>,
    pub total_mass: f64,
    pub min_frequency_hz: f64,
    pub max_frequency_hz: f64,
}
