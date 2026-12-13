defmodule KyuubikiWeb.WorkflowGraphFeedbackTest do
  use ExUnit.Case, async: true

  alias KyuubikiWeb.{WorkflowGraphRunner, WorkflowOperatorRuntime}

  defp example do
    Path.expand("../../../../sdks/rust/fixtures/load-ramp.workflow.json", __DIR__)
    |> File.read!()
    |> Jason.decode!()
  end

  defp run(graph, inputs, solve) do
    WorkflowGraphRunner.run(graph, inputs,
      execute_solve: solve,
      execute_transform: &WorkflowOperatorRuntime.run_transform_operator/3,
      execute_extract: &unexpected/3,
      execute_export: &unexpected/3
    )
  end

  defp unexpected(_, _, _), do: flunk("unexpected call")

  test "missing gate or model is rejected before even the first solve" do
    %{"graph" => graph, "input_artifacts" => inputs} = example()

    for id <- ~w(target__carry2.gate target__carry3.value) do
      edges = Enum.reject(graph["edges"], &(&1["id"] == id))

      assert {:error, {:invalid_workflow_graph, message}} =
               run(%{graph | "edges" => edges}, inputs, &unexpected/3)

      assert message =~ "requires value and gate"
    end
  end

  test "false gate payload is present, missing gate is not" do
    assert {:ok, 42} =
             WorkflowOperatorRuntime.run_transform_operator(
               "transform.pass_when",
               %{"gate" => false, "value" => 42},
               nil
             )

    assert {:error, :invalid_pass_when_inputs} =
             WorkflowOperatorRuntime.run_transform_operator(
               "transform.pass_when",
               %{"value" => 42},
               nil
             )
  end

  test "serial and parallel DAGs retain both control and model lineage and stop at round two" do
    %{"graph" => graph, "input_artifacts" => inputs} = example()

    for concurrency <- [1, 2] do
      graph = put_in(graph, ["defaults", "max_parallel_solves"], concurrency)

      assert {:ok, result} =
               run(graph, inputs, fn "solve.bar_1d", model, _ ->
                 tip =
                   model["tip_force"] * model["length"] /
                     (model["youngs_modulus"] * model["area"])

                 {:ok, %{"tip_displacement" => tip}}
               end)

      assert result["artifacts"]["target__carry2.forwarded"]["tip_force"] == 200
      assert result["artifacts"]["reached.pair"] == result["artifacts"]["compare__r2.pair"]
      refute Map.has_key?(result["artifacts"], "exhausted.pair")
      assert "thin__r3" in result["skipped_nodes"]
      assert "thick__r3" in result["skipped_nodes"]
      carry = Enum.find(result["node_runs"], &(&1["node_id"] == "target__carry2"))
      assert Enum.sort(carry["consumed_artifacts"]) == ["ramp.model", "target.if_false"]
    end
  end

  test "a failed solve is not a false predicate and never enables another round" do
    %{"graph" => graph, "input_artifacts" => inputs} = example()
    owner = self()

    assert {:error, {:workflow_node_error, "thin", :measurement_failed}} =
             run(graph, inputs, fn _, _, node ->
               send(owner, {:ran, node["id"]})
               {:error, :measurement_failed}
             end)

    assert_received {:ran, "thin"}
    assert_received {:ran, "thick"}
    refute_received {:ran, _}
  end
end
