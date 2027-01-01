defmodule KyuubikiWeb.WorkflowNativeOperatorSpec do
  @moduledoc "Static routing and task identity shared by the catalog, recovery and native execution."

  @operators %{
    "bridge.solid_tetra_face_loads" => "transform",
    "extract.transport_result_diagnostics" => "extract",
    "extract.thermal_result_diagnostics" => "extract",
    "extract.electrostatic_result_diagnostics" => "extract",
    "extract.magnetostatic_result_diagnostics" => "extract",
    "extract.thermo_result_diagnostics" => "extract",
    "extract.stokes_flow_result_diagnostics" => "extract",
    "transform.score_transport_quality" => "transform",
    "transform.score_thermal_quality" => "transform",
    "transform.score_electrostatic_quality" => "transform",
    "transform.score_magnetostatic_quality" => "transform",
    "transform.score_cfd_quality" => "transform"
  }

  def supports?(kind, id), do: Map.get(@operators, id) == kind and is_binary(kind)

  def task_id(context, node, id), do: "#{context["job_id"] || "workflow"}:#{node["id"]}:#{id}"

  def execution(id) when is_map_key(@operators, id) do
    %{
      "authority_mode" => "agent_local",
      "execution_mode" => "agent_native",
      "source_ref" => "builtin://engine/#{id}",
      "package_ref" => nil,
      "package_version" => "built-in",
      "integrity" => nil,
      "placement_tags" => [],
      "required_capabilities" => [],
      "cache_scope" => "none",
      "agent_fetchable" => false
    }
  end

  def execution(_id), do: nil
end
