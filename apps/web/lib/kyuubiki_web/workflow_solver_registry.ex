defmodule KyuubikiWeb.WorkflowSolverRegistry do
  @moduledoc false

  @solver_specs [
    {"solve.frame_3d", :solve_frame_3d, "mechanical", "frame_3d",
     "Solve a 3D frame model with six-DOF nodes and verified baseline coverage.",
     ["verified", "mechanical", "frame", "3d"]},
    {"solve.solid_tetra_3d", :solve_solid_tetra_3d, "mechanical", "solid_tetra_3d",
     "Solve a 3D solid tetrahedral model with displacement, strain, stress, and von Mises outputs.",
     ["verified", "mechanical", "solid", "tetra", "3d"]},
    {"solve.solid_tetra_p2", :solve_solid_tetra_p2, "mechanical", "solid_tetra_p2",
     "Straight-sided quadratic tetrahedra with face pressure, resultant and support declarations.",
     ["screening", "mechanical", "solid", "tetra", "3d"]},
    {"solve.thermal_frame_3d", :solve_thermal_frame_3d, "thermo_mechanical", "thermal_frame_3d",
     "Solve a thermal 3D frame model with restrained expansion and temperature gradients.",
     ["verified", "thermo_mechanical", "frame", "3d"]},
    {"solve.electrostatic_bar_1d", :solve_electrostatic_bar_1d, "electromagnetic",
     "electrostatic_bar_1d",
     "Solve a 1D electrostatic bar model and expose potential, field, and flux results.",
     ["verified", "electromagnetic", "electrostatic", "bar", "1d"]},
    {"solve.magnetostatic_bar_1d", :solve_magnetostatic_bar_1d, "electromagnetic",
     "magnetostatic_bar_1d",
     "Solve a 1D magnetostatic bar model and expose magnetic potential, H-field, and B-field results.",
     ["verified", "electromagnetic", "magnetostatic", "bar", "1d"]},
    {"solve.advection_diffusion_bar_1d", :solve_advection_diffusion_bar_1d, "transport",
     "advection_diffusion_bar_1d",
     "Solve steady 1D advection-diffusion with concentration, signed flux, and Peclet diagnostics.",
     ["verified", "transport", "advection", "diffusion", "bar", "1d"]},
    {"solve.magnetostatic_plane_triangle_2d", :solve_magnetostatic_plane_triangle_2d,
     "electromagnetic", "magnetostatic_plane_triangle_2d",
     "Solve a 2D magnetostatic triangle model with vector potential, H-field, B-field, and stored magnetic energy outputs.",
     ["verified", "electromagnetic", "magnetostatic", "plane", "triangle", "2d"]},
    {"solve.magnetostatic_plane_quad_2d", :solve_magnetostatic_plane_quad_2d, "electromagnetic",
     "magnetostatic_plane_quad_2d",
     "Solve a 2D magnetostatic quad model with vector potential, H-field, B-field, and stored magnetic energy outputs.",
     ["verified", "electromagnetic", "magnetostatic", "plane", "quad", "2d"]},
    {"solve.electrostatic_plane_triangle_2d", :solve_electrostatic_plane_triangle_2d,
     "electromagnetic", "electrostatic_plane_triangle_2d",
     "Solve a 2D electrostatic triangle model and expose potential, field, and flux results.",
     ["verified", "electromagnetic", "electrostatic", "plane", "triangle", "2d"]},
    {"solve.electrostatic_plane_quad_2d", :solve_electrostatic_plane_quad_2d, "electromagnetic",
     "electrostatic_plane_quad_2d",
     "Solve a 2D electrostatic quad model and expose potential, field, and flux results.",
     ["verified", "electromagnetic", "electrostatic", "plane", "quad", "2d"]},
    {"solve.heat_plane_quad_2d", :solve_heat_plane_quad_2d, "thermal", "heat_plane_quad_2d",
     "Solve 2D steady heat conduction on quads, optionally joining matching boundary edges through finite thermal contact resistance.",
     [
       "verified",
       "thermal",
       "heat",
       "plane",
       "quad",
       "2d",
       "thermal-contact-resistance",
       "matching-edges"
     ]},
    {"solve.stokes_flow_quad_2d", :solve_stokes_flow_plane_quad_2d, "fluid",
     "stokes_flow_quad_2d",
     "Solve a low-Reynolds steady 2D Stokes flow quad model and expose velocity, pressure, divergence, and Reynolds diagnostics.",
     ["verified", "fluid", "cfd", "stokes", "flow", "quad", "2d"]},
    {"solve.stokes_flow_triangle_2d", :solve_stokes_flow_plane_triangle_2d, "fluid",
     "stokes_flow_triangle_2d",
     "Solve a low-Reynolds steady 2D Stokes flow triangle model and expose velocity, pressure, divergence, and Reynolds diagnostics.",
     ["verified", "fluid", "cfd", "stokes", "flow", "triangle", "2d"]},
    {"solve.thermal_truss_3d", :solve_thermal_truss_3d, "thermo_mechanical", "thermal_truss_3d",
     "Solve a thermal 3D truss model with expansion-driven axial response.",
     ["verified", "thermo_mechanical", "truss", "3d"]},
    {"solve.bar_1d", :solve_bar_1d, "mechanical", "bar_1d",
     "Solve a 1D axial bar model with nodal displacement and stress output.",
     ["verified", "mechanical", "bar", "1d"]},
    {"solve.acoustic_bar_1d", :solve_acoustic_bar_1d, "acoustic", "acoustic_bar_1d",
     "Solve a frequency-domain 1D acoustic duct model with pressure, SPL, particle velocity, and intensity outputs.",
     ["verified", "acoustic", "wave", "frequency_domain", "bar", "1d"]},
    {"solve.thermal_bar_1d", :solve_thermal_bar_1d, "thermo_mechanical", "thermal_bar_1d",
     "Solve a 1D thermal bar model with coupled displacement and stress response.",
     ["verified", "thermo_mechanical", "bar", "1d"]},
    {"solve.heat_bar_1d", :solve_heat_bar_1d, "thermal", "heat_bar_1d",
     "Solve a 1D heat-conduction bar model with nodal temperature and flux output.",
     ["verified", "thermal", "heat", "bar", "1d"]},
    {"solve.transient_heat_bar_1d", :solve_transient_heat_bar_1d, "thermal",
     "transient_heat_bar_1d",
     "Solve a transient 1D heat-conduction bar model with implicit time stepping.",
     ["verified", "thermal", "heat", "transient", "bar", "1d"]},
    {"solve.heat_plane_triangle_2d", :solve_heat_plane_triangle_2d, "thermal",
     "heat_plane_triangle_2d",
     "Solve 2D steady heat conduction on triangles, optionally joining matching boundary edges through finite thermal contact resistance.",
     [
       "verified",
       "thermal",
       "heat",
       "plane",
       "triangle",
       "2d",
       "thermal-contact-resistance",
       "matching-edges"
     ]},
    {"solve.thermal_truss_2d", :solve_thermal_truss_2d, "thermo_mechanical", "thermal_truss_2d",
     "Solve a thermal 2D truss model with expansion-driven axial response.",
     ["verified", "thermo_mechanical", "truss", "2d"]},
    {"solve.beam_1d", :solve_beam_1d, "mechanical", "beam_1d",
     "Solve a 1D beam bending model with displacement and moment response.",
     ["verified", "mechanical", "beam", "1d"]},
    {"solve.thermal_beam_1d", :solve_thermal_beam_1d, "thermo_mechanical", "thermal_beam_1d",
     "Solve a 1D thermal beam model with gradient-driven deformation.",
     ["verified", "thermo_mechanical", "beam", "1d"]},
    {"solve.torsion_1d", :solve_torsion_1d, "mechanical", "torsion_1d",
     "Solve a 1D torsion model with twist and torque distribution output.",
     ["verified", "mechanical", "torsion", "1d"]},
    {"solve.spring_1d", :solve_spring_1d, "mechanical", "spring_1d",
     "Solve a 1D spring chain model with support reaction response.",
     ["verified", "mechanical", "spring", "1d"]},
    {"solve.transient_spring_1d", :solve_transient_spring_1d, "mechanical", "transient_spring_1d",
     "Solve a transient 1D mass-spring chain with Newmark time integration.",
     ["verified", "mechanical", "spring", "transient", "dynamics", "1d"]},
    {"solve.harmonic_spring_1d", :solve_harmonic_spring_1d, "mechanical", "harmonic_spring_1d",
     "Solve a damped 1D spring-chain frequency response sweep.",
     ["verified", "mechanical", "spring", "harmonic", "frequency", "1d"]},
    {"solve.spring_2d", :solve_spring_2d, "mechanical", "spring_2d",
     "Solve a 2D spring network model with planar support response.",
     ["verified", "mechanical", "spring", "2d"]},
    {"solve.spring_3d", :solve_spring_3d, "mechanical", "spring_3d",
     "Solve a 3D spring network model with spatial support response.",
     ["verified", "mechanical", "spring", "3d"]},
    {"solve.truss_2d", :solve_truss_2d, "mechanical", "truss_2d",
     "Solve a 2D truss model with nodal displacement and axial force output.",
     ["verified", "mechanical", "truss", "2d"]},
    {"solve.truss_3d", :solve_truss_3d, "mechanical", "truss_3d",
     "Solve a 3D truss model with nodal displacement and axial force output.",
     ["verified", "mechanical", "truss", "3d"]},
    {"solve.plane_triangle_2d", :solve_plane_triangle_2d, "mechanical", "plane_triangle_2d",
     "Solve a 2D plane-stress triangle model with stress field output.",
     ["verified", "mechanical", "plane", "triangle", "2d"]},
    {"solve.thermal_plane_triangle_2d", :solve_thermal_plane_triangle_2d, "thermo_mechanical",
     "thermal_plane_triangle_2d",
     "Solve a 2D thermal plane triangle model with thermo-mechanical stress output.",
     ["verified", "thermo_mechanical", "plane", "triangle", "2d"]},
    {"solve.plane_quad_2d", :solve_plane_quad_2d, "mechanical", "plane_quad_2d",
     "Solve a 2D plane-stress quad model with stress field output.",
     ["verified", "mechanical", "plane", "quad", "2d"]},
    {"solve.thermal_plane_quad_2d", :solve_thermal_plane_quad_2d, "thermo_mechanical",
     "thermal_plane_quad_2d",
     "Solve a 2D thermal plane quad model with thermo-mechanical stress output.",
     ["verified", "thermo_mechanical", "plane", "quad", "2d"]},
    {"solve.frame_2d", :solve_frame_2d, "mechanical", "frame_2d",
     "Solve a 2D frame model with bending, axial, and rotational response.",
     ["verified", "mechanical", "frame", "2d"]},
    {"solve.thermal_frame_2d", :solve_thermal_frame_2d, "thermo_mechanical", "thermal_frame_2d",
     "Solve a thermal 2D frame model with restrained expansion and gradients.",
     ["verified", "thermo_mechanical", "frame", "2d"]},
    {"solve.modal_frame_2d", :solve_modal_frame_2d, "mechanical", "modal_frame_2d",
     "Solve a 2D frame modal model and emit natural frequencies with normalized mode-shape vectors.",
     ["verified", "mechanical", "modal", "vibration", "frame", "2d"]},
    {"solve.buckling_beam_1d", :solve_buckling_beam_1d, "mechanical", "buckling_beam_1d",
     "Solve linear eigenvalue buckling for a beam-column and emit critical load factors and mode shapes.",
     ["screening", "mechanical", "buckling", "stability", "beam", "1d"]},
    {"solve.buckling_frame_2d", :solve_buckling_frame_2d, "mechanical", "buckling_frame_2d",
     "Solve linear eigenvalue buckling for a statically preloaded 2D frame.",
     ["screening", "mechanical", "buckling", "stability", "frame", "2d"]},
    {"solve.frame_2d_p_delta", :solve_frame_2d_p_delta, "mechanical", "frame_2d_p_delta",
     "Solve a precritical P-Delta path for a mode-imperfect 2D frame.",
     ["screening", "mechanical", "stability", "frame", "p_delta", "imperfection", "2d"]},
    {"solve.modal_frame_3d", :solve_modal_frame_3d, "mechanical", "modal_frame_3d",
     "Solve a 3D frame modal model and emit natural frequencies with six-DOF mode-shape vectors.",
     ["verified", "mechanical", "modal", "vibration", "frame", "3d"]},
    {"solve.nonlinear_spring_1d", :solve_nonlinear_spring_1d, "mechanical", "nonlinear_spring_1d",
     "Solve a nonlinear 1D spring chain with load stepping, tangent stiffness, and Newton convergence diagnostics.",
     ["verified", "mechanical", "nonlinear", "spring", "1d"]},
    {"solve.contact_gap_1d", :solve_contact_gap_1d, "mechanical", "contact_gap_1d",
     "Solve a 1D gap-contact model with active-set contact state, penetration checks, and reaction output.",
     ["verified", "mechanical", "contact", "gap", "1d"]},
    {"solve.cohesive_interface_1d", :solve_cohesive_interface_1d, "mechanical",
     "cohesive_interface_1d",
     "Evaluate a bilinear cohesive interface history with damage, unloading, failure, and compressive closure.",
     ["screening", "mechanical", "interface", "cohesive-zone", "damage", "delamination", "1d"]},
    {"solve.cohesive_interface_2d", :solve_cohesive_interface_2d, "mechanical",
     "cohesive_interface_2d",
     "Evaluate a four-node zero-thickness interface with local jumps, directional damage, and balanced nodal forces.",
     ["screening", "mechanical", "interface", "cohesive-zone", "zero-thickness", "damage", "2d"]},
    {"solve.cohesive_interface_mesh_2d", :solve_cohesive_interface_mesh_2d, "mechanical",
     "cohesive_interface_mesh_2d",
     "Solve a constrained cohesive interface mesh with incremental Newton equilibrium and committed damage history.",
     ["screening", "mechanical", "interface", "cohesive-zone", "mesh", "newton", "damage", "2d"]},
    {"solve.cohesive_interface_mesh_3d", :solve_cohesive_interface_mesh_3d, "mechanical",
     "cohesive_interface_mesh_3d",
     "Solve a six-node triangular 3D cohesive mesh with sparse Newton equilibrium and tetrahedral host co-assembly.",
     [
       "screening",
       "mechanical",
       "interface",
       "cohesive-zone",
       "mesh",
       "newton",
       "damage",
       "solid",
       "3d"
     ]}
  ]

  @solvers Enum.map(@solver_specs, fn {id, method, domain, family, summary, capability_tags} ->
             %{
               id: id,
               method: method,
               domain: domain,
               family: family,
               summary: summary,
               capability_tags: capability_tags
             }
           end)

  @solver_by_id Map.new(@solvers, &{&1.id, &1})

  # The wire namespace is larger than the public workflow catalog. Reserving
  # a method here neither lists a node nor enables it in the Agent task router.
  @rpc_only ~w(solve_electric_conduction_plane_quad_2d solve_composite_thermo_electric_panel
               solve_frame_2d_p_delta_path solve_frame_2d_material_p_delta)
  @public_rpc Map.new(@solvers, &{&1.id, Atom.to_string(&1.method)})
  @wire_rpc Map.new(@rpc_only ++ Map.values(@public_rpc), fn "solve_" <> suffix = method ->
              {"solve." <> suffix, method}
            end)
  @rpc_by_id Map.merge(@wire_rpc, @public_rpc)

  def list, do: @solvers

  def fetch(operator_id) when is_binary(operator_id), do: Map.fetch(@solver_by_id, operator_id)
  def fetch(_operator_id), do: :error

  # The public solver family and the Agent wire name need not be identical.
  def rpc_method(operator_id), do: Map.get(@rpc_by_id, operator_id)

  def descriptor(%{
        id: id,
        domain: domain,
        family: family,
        summary: summary,
        capability_tags: tags
      }) do
    %{
      "id" => id,
      "version" => "1.0.0",
      "domain" => domain,
      "family" => family,
      "kind" => "solver",
      "summary" => summary,
      "capability_tags" => tags,
      "origin" => "built_in",
      "input_schema" => %{"schema" => "kyuubiki.operator.#{family}.input", "version" => "1"},
      "output_schema" => %{"schema" => "kyuubiki.operator.#{family}.output", "version" => "1"},
      "inputs" => [
        port_descriptor(
          "model",
          "model/#{family}",
          "Primary operator model input",
          "model",
          "kyuubiki.operator.#{family}.input"
        )
      ],
      "outputs" => [
        port_descriptor(
          "result",
          "result/#{family}",
          "Primary operator result output",
          "result",
          "kyuubiki.operator.#{family}.output"
        )
      ],
      "validation" => %{
        "baseline_status" => validation_status(tags),
        "baseline_cases" => baseline_cases(family, tags),
        "smoke_paths" => ["workflow_graph", "orchestrated_api"]
      }
    }
  end

  defp validation_status(tags) do
    cond do
      "unverified" in tags -> "unverified"
      "partial" in tags or "roadmap" in tags -> "partial"
      true -> "verified"
    end
  end

  defp baseline_cases(family, tags) do
    if validation_status(tags) == "verified", do: ["#{family}_baseline"], else: []
  end

  defp port_descriptor(id, artifact_type, description, dataset_value, schema_ref) do
    %{
      "id" => id,
      "artifact_type" => artifact_type,
      "description" => description,
      "dataset_value" => dataset_value,
      "schema_ref" => %{"schema" => schema_ref, "version" => "1"}
    }
  end
end
