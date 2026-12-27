defmodule KyuubikiWeb.SolverVersionBinding do
  @moduledoc false

  alias KyuubikiWeb.{ModelArtifactStore, WorkflowSolverRegistry}

  @context ~w(project_id model_version_id simulation_case_id job_id control_mode orch_id
              orch_session_id cluster_id requested_agent_id requested_capability tags)
  @editor ~w(kind name model_schema_version analysis_metadata section_library load_cases
             selection_sets panel_edge_conditions)
  @element_only ~w(heat_bar_1d thermal_bar_1d spring_1d spring_2d spring_3d torsion_1d)
  @lines ~w(beam_1d thermal_beam_1d truss_2d thermal_truss_2d truss_3d thermal_truss_3d
            frame_2d thermal_frame_2d)
  @planes ~w(plane_triangle_2d plane_quad_2d thermal_plane_triangle_2d thermal_plane_quad_2d)
  @fields ~w(heat_plane_triangle_2d heat_plane_quad_2d electrostatic_plane_triangle_2d
             electrostatic_plane_quad_2d)
  @mismatch {:error, :model_version_input_mismatch}

  # Compare the normalized request that will actually be dispatched. Never replace the
  # requested physics with a saved value just to make an inconsistent request pass.
  def verify(%{"payload" => payload, "kind" => kind}, method, submitted, normalize)
      when is_map(payload) and is_binary(kind) do
    with true <- solver_method(kind) == method,
         true <- Map.get(payload, "kind", kind) == kind,
         true <- Map.get(submitted, "kind", kind) == kind,
         {:ok, saved} <- normalize_saved(payload, normalize),
         {:ok, expected} <- effective_input(saved, kind, :saved),
         {:ok, actual} <- effective_input(submitted, kind, :submitted),
         true <- expected == actual do
      :ok
    else
      _ -> @mismatch
    end
  end

  def verify(_, _, _, _), do: @mismatch

  defp solver_method("axial_bar_1d"), do: "solve_bar_1d"

  defp solver_method(kind),
    do: WorkflowSolverRegistry.rpc_method("solve." <> kind) || "solve_" <> kind

  defp normalize_saved(payload, normalize) do
    case ModelArtifactStore.prepare_agent_params(payload) do
      {:inline, params} -> normalize.(params)
      other -> other
    end
  end

  defp effective_input(params, kind, side) do
    input = Map.drop(params, @context ++ @editor)

    cond do
      kind in @element_only -> {:ok, Map.delete(input, "material")}
      kind in @lines or kind in @planes or kind in @fields -> project_mesh(input, kind, side)
      true -> {:ok, input}
    end
  end

  # Artifact references have already been resolved to content-addressed descriptors.
  defp project_mesh(%{"model_artifact_ref" => _} = input, _, _), do: {:ok, input}

  defp project_mesh(%{"nodes" => nodes, "elements" => elements} = input, kind, side) do
    with {:ok, materials} <- material_index(Map.get(input, "materials", [])) do
      fields = material_fields(kind)

      mesh =
        input
        |> Map.drop(~w(material material_id materials youngs_modulus_gpa))
        |> Map.put("nodes", node_defaults(nodes, kind))
        |> Map.put("elements", Enum.map(elements, &resolve_element(&1, materials, fields, side)))

      {:ok, mesh}
    end
  end

  defp material_index(materials) when is_list(materials) do
    Enum.reduce_while(materials, {:ok, %{}}, fn
      %{"id" => id} = material, {:ok, index} when is_binary(id) and not is_map_key(index, id) ->
        {:cont, {:ok, Map.put(index, id, material)}}

      _, _ ->
        {:halt, @mismatch}
    end)
  end

  defp material_index(_), do: @mismatch

  defp material_fields(kind) when kind in @lines, do: ["youngs_modulus"]
  defp material_fields(kind) when kind in @planes, do: ["youngs_modulus", "poisson_ratio"]
  defp material_fields(_), do: []

  # Workbench expands material references when it builds the wire payload.
  # Only expand the checkpoint: the Agent uses the submitted element coefficients.
  defp resolve_element(element, materials, fields, side) do
    {id, element} = Map.pop(element, "material_id")

    case side == :saved && Map.get(materials, id) do
      material when is_map(material) ->
        Enum.reduce(fields, element, fn field, acc ->
          case Map.get(material, field) do
            nil -> acc
            value -> Map.put(acc, field, value)
          end
        end)

      _ ->
        element
    end
  end

  defp node_defaults(nodes, "thermal_plane_" <> _), do: defaults(nodes, ["temperature_delta"])
  defp node_defaults(nodes, "heat_plane_" <> _), do: defaults(nodes, ["temperature", "heat_load"])

  defp node_defaults(nodes, "electrostatic_plane_" <> _),
    do: defaults(nodes, ["potential", "charge_density"])

  defp node_defaults(nodes, _), do: nodes

  defp defaults(nodes, fields) do
    Enum.map(nodes, fn node ->
      Enum.reduce(fields, node, fn field, acc ->
        if is_nil(acc[field]), do: Map.put(acc, field, 0), else: acc
      end)
    end)
  end
end
