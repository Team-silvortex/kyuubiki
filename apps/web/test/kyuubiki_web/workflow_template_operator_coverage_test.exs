defmodule KyuubikiWeb.WorkflowTemplateOperatorCoverageTest do
  use ExUnit.Case, async: true

  alias KyuubikiWeb.Orchestra.{OperatorTaskExecutionSummary, OperatorTaskIR}
  alias KyuubikiWeb.WorkflowCatalogSupport
  alias KyuubikiWeb.WorkflowOperatorCatalog
  alias KyuubikiWeb.WorkflowTemplateCatalog

  test "single lookup, compiled tasks and graph references agree with every published descriptor" do
    operators = WorkflowOperatorCatalog.list()
    assert operators != []
    assert Enum.uniq_by(operators, & &1["id"]) == operators

    for %{"id" => id} = operator <- operators do
      assert {:ok, %{"operator" => ^operator}} = WorkflowOperatorCatalog.fetch(id)
      node = %{"id" => "operation", "operator_id" => id}
      assert {:ok, task} = OperatorTaskIR.from_node(node, %{})
      assert {:ok, ref} = OperatorTaskIR.ref_from_node(node)
      assert ref["descriptor_digest"] == task["integrity"]["descriptor_digest"]
      assert {:ok, summary} = OperatorTaskExecutionSummary.build(task)
      assert summary["operator_id"] == id
      assert summary["operator_kind"] == operator["kind"]
      assert summary["execution_mode"] == operator["execution"]["execution_mode"]
      assert summary["package_ref"] == operator["execution"]["package_ref"]
    end

    assert {:error, {:operator_not_found, "transform.not_in_catalog"}} =
             OperatorTaskIR.build("transform.not_in_catalog", %{})
  end

  test "fetch plans contain only fetchable nodes, without losing native dependencies or overrides" do
    operators = WorkflowOperatorCatalog.list()
    native = Enum.reject(operators, & &1["execution"]["agent_fetchable"])
    assert native != []
    nodes = for op <- native, do: %{"id" => op["id"], "operator_id" => op["id"]}
    nodes = List.update_at(nodes, 0, &Map.put(&1, "required_capabilities", ["site_policy"]))
    solver = %{"id" => "solve", "operator_id" => "solve.bar_1d"}
    graph = WorkflowCatalogSupport.enrich_workflow_graph(%{"nodes" => nodes ++ [solver]})
    manifest = WorkflowCatalogSupport.build_workflow_runtime_manifest(graph)

    assert [%{"node_id" => "solve", "package_ref" => package}] = graph["operator_fetch_plan"]
    assert [%{"node_id" => "solve", "package_ref" => ^package}] = manifest["operator_fetch_plan"]
    assert package == "orchestra://operator-package/solve.bar_1d"
    assert hd(graph["nodes"])["required_capabilities"] == ["site_policy"]
    for op <- native, do: assert(op["id"] in manifest["required_operator_ids"])

    explicit = Map.put(graph, "operator_fetch_plan", [])
    assert WorkflowCatalogSupport.enrich_workflow_graph(explicit) == explicit
  end

  test "catalog workflow graphs only reference cataloged operators" do
    missing =
      WorkflowTemplateCatalog.list()
      |> Enum.flat_map(&workflow_operator_refs/1)
      |> Enum.uniq()
      |> Enum.reject(fn {_workflow_id, operator_id} ->
        match?({:ok, %{"operator" => _operator}}, WorkflowOperatorCatalog.fetch(operator_id))
      end)

    assert missing == []
  end

  defp workflow_operator_refs(%{"id" => workflow_id}) do
    case WorkflowTemplateCatalog.graph_by_id(workflow_id) do
      {:ok, %{"nodes" => nodes}} when is_list(nodes) ->
        nodes
        |> Enum.flat_map(fn
          %{"operator_id" => operator_id} when is_binary(operator_id) ->
            [{workflow_id, operator_id}]

          _node ->
            []
        end)

      _error ->
        []
    end
  end
end
