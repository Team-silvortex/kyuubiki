defmodule KyuubikiWeb.WorkflowCaseMapTest do
  use ExUnit.Case, async: true

  alias KyuubikiWeb.{
    WorkflowCaseMap,
    WorkflowGraphPreflight,
    WorkflowGraphProvenance,
    WorkflowGraphRunner
  }

  alias KyuubikiWeb.Orchestra.WorkflowRecoveryEnvelope, as: Envelope
  alias KyuubikiWeb.Orchestra.WorkflowSolveCheckpoint, as: Checkpoint

  @settings %{"max_cases" => 4, "fields" => ["tip_displacement"]}
  @context %{"job_id" => "parent"}
  @tip %{"tip_displacement" => 0.001}

  test "preflights the complete list before dispatching even the first batch" do
    [a, b, c] = cases = cases()

    for invalid <- [
          %{payload() | "cases" => [a, b, a]},
          %{payload() | "cases" => [a, b, Map.delete(c, "id")]},
          %{payload() | "cases" => [a, b, Map.put(c, "model", nil)]},
          %{payload() | "case_count" => 2},
          Map.put(payload(), "expansion_enabled", false),
          Map.put(payload(), "sweep_budget", %{"case_budget_exceeded" => true}),
          Map.put(payload(), "sweep_budget", %{"max_cases" => 2}),
          %{payload() | "cases" => [a, b, Map.put(c, "result_status", "rejected")]},
          Map.put(payload(), "join_complete", false),
          %{"case_count" => 0, "cases" => []},
          %{"case_count" => 5, "cases" => cases ++ [a, b]}
        ] do
      assert {:error, {:workflow_node_error, "mapped", _}} =
               run(graph(), invalid, &unexpected/3)
    end
  end

  test "bad template parameters, missing gates and excessive declared work fail preflight" do
    for bad <- [
          nil,
          %{},
          Map.put(@settings, "extra", 1),
          %{@settings | "fields" => ["id"]},
          %{@settings | "fields" => ["a", "a"]},
          %{@settings | "fields" => [nil]},
          %{@settings | "max_cases" => 33}
        ] do
      assert {:error, {:invalid_workflow_graph, _}} = run(graph(bad), payload(), &unexpected/3)
    end

    [_input, mapped] = graph()["nodes"]

    assert {:error, {:invalid_workflow_graph, _}} =
             WorkflowGraphPreflight.validate(%{graph() | "nodes" => [mapped], "edges" => []}, %{})

    nodes = for i <- 1..513, do: %{mapped | "id" => "s#{i}"}

    assert {:error, {:invalid_workflow_graph, "map_cases: expanded workflow exceeds 2048 nodes"}} =
             WorkflowGraphPreflight.validate(%{graph() | "nodes" => nodes, "edges" => []}, %{})

    gated = %{
      "id" => "expand",
      "kind" => "transform",
      "operator_id" => "transform.expand_parameter_sweep",
      "inputs" => [port("gate"), port("plan")]
    }

    assert {:error, {:invalid_workflow_graph, "gated sweep " <> _}} =
             WorkflowGraphPreflight.validate(%{graph() | "nodes" => [gated], "edges" => []}, %{})
  end

  test "out-of-order replies join by case, discard stale fields, and inherit only declared placement" do
    owner = self()

    task =
      Task.async(fn ->
        run(graph(), payload(), fn "solve.bar_1d", model, node, binding ->
          send(owner, {:start, node["id"], self(), node["placement_tags"], binding})

          receive do
            :reply -> {:ok, %{"tip_displacement" => model["value"], "unselected" => 123}}
          after
            3_000 -> {:error, :timeout}
          end
        end)
      end)

    assert_receive {:start, "mapped~0", a, ["cpu"], digest}, 2_000
    assert_receive {:start, "mapped~1", b, ["cpu"], ^digest}, 2_000
    send(b, :reply)
    refute_receive {:start, "mapped~2", _, _, _}, 20
    send(a, :reply)
    assert_receive {:start, "mapped~2", c, ["cpu"], ^digest}, 2_000
    send(c, :reply)
    assert {:ok, result} = Task.await(task)
    assert result["completed_nodes"] == ["input", "mapped"]
    joined = result["artifacts"]["mapped.result"]
    assert joined["matching_mode"] == "case_id"
    assert joined["join_complete"]
    refute Map.has_key?(joined, "case_execution")
    stats = result["performance"]["parallel_solves"]
    assert stats["case_maps"]["mapped"]["batch_count"] == 2
    assert stats["parallel_batches"] == 1
    assert stats["max_batch_size"] == 2
    assert stats["callback_overlap_ms"] > 0
    assert Enum.map(joined["cases"], & &1["id"]) == ~w(z a b)
    expected = for i <- 1..3, do: %{"tip_displacement" => i}
    assert Enum.map(joined["cases"], & &1["summary"]) == expected
    refute Enum.any?(joined["cases"], &Map.has_key?(&1, "placement_tags"))
  end

  test "a resumed map takes its batch limit from the graph, not saved metrics" do
    owner = self()

    for limit <- [1, 2] do
      g = put_in(graph(), ["defaults", "max_parallel_solves"], limit)
      start = %{stop_after: 1, checkpoint: nil, receipts: []}
      assert {:study_paused, json, rows} = run(g, payload(), &unexpected/3, start)
      next = %{stop_after: 2, checkpoint: json, receipts: rows}

      solve = fn _, model, node ->
        send(owner, {:called, node["id"]})
        {:ok, %{"tip_displacement" => model["value"]}}
      end

      assert {:ok, result} = run(g, payload(), solve, next)
      stats = result["performance"]["parallel_solves"]
      assert stats["configured_limit"] == limit
      assert stats["max_batch_size"] == limit
      for id <- ~w(mapped~0 mapped~1 mapped~2), do: assert_receive({:called, ^id})

      # A stale or malformed metric must never grant extra worker slots.
      forged = %{
        "configured_limit" => 3,
        "parallel_batches" => 0,
        "max_batch_size" => 0,
        "callback_overlap_ms" => 0.0
      }

      for invalid <- [forged, stats, %{}, nil] do
        bad = Jason.decode!(json) |> Map.put("parallel_solves", invalid) |> Jason.encode!()

        assert {:error, :invalid_study_checkpoint} =
                 run(g, payload(), solve, %{next | checkpoint: bad})

        refute_receive {:called, _}, 0
      end
    end
  end

  test "a mapped solve and ordinary siblings share a limit, not calls or measurements" do
    [input, template] = graph()["nodes"]
    [edge] = graph()["edges"]
    output = %{"id" => "out", "kind" => "output", "inputs" => [port("result")]}

    final = %{
      "id" => "result",
      "artifact_type" => "artifact/json",
      "from" => %{"node" => "mapped", "port" => "result"},
      "to" => %{"node" => "out", "port" => "result"}
    }

    ids = ~w(left right)
    siblings = for id <- ids, do: %{template | "id" => id, "config" => %{}}
    inputs = for id <- ids, do: %{edge | "id" => id, "to" => %{"node" => id, "port" => "cases"}}

    g = %{
      graph()
      | "nodes" => [input, template] ++ siblings ++ [output],
        "edges" => [edge, final | inputs]
    }

    for limit <- [1, 2] do
      g = put_in(g, ["defaults", "max_parallel_solves"], limit)
      start = %{stop_after: 2, checkpoint: nil, receipts: []}
      solve = fn _, %{"value" => value}, _ -> {:ok, %{"tip_displacement" => value}} end
      assert {:study_paused, first, rows} = run(g, payload(), solve, start)
      assert Enum.map(rows, & &1["node_id"]) == ~w(input mapped)
      resume = %{stop_after: 4, checkpoint: first, receipts: rows}
      plain = fn _, %{"cases" => _}, %{"id" => id} when id in ["left", "right"] -> {:ok, @tip} end
      assert {:study_paused, json, rows} = run(g, payload(), plain, resume)
      finish = %{stop_after: 5, checkpoint: json, receipts: rows}
      assert {:ok, result} = run(g, payload(), &unexpected/3, finish)
      stats = result["performance"]["parallel_solves"]
      assert result["completed_nodes"] == ~w(input mapped left right out)
      assert stats["case_maps"] == Jason.decode!(first)["parallel_solves"]["case_maps"]
      assert stats["max_batch_size"] == limit
      assert stats["case_maps"]["mapped"]["case_count"] == 3
      assert stats["parallel_batches"] == if(limit == 2, do: 2, else: 0)

      saved = Jason.decode!(json)

      for bad <- [
            update_in(saved["parallel_solves"], &Map.delete(&1, "case_maps")),
            put_in(saved["parallel_solves"]["case_maps"]["mapped"]["case_count"], 2),
            put_in(saved["parallel_solves"]["parallel_batches"], 1),
            put_in(saved["parallel_solves"]["callback_overlap_ms"], -1)
          ] do
        assert {:error, :invalid_study_checkpoint} =
                 run(g, payload(), &unexpected/3, %{finish | checkpoint: Jason.encode!(bad)})
      end
    end
  end

  test "nonconvergence, failed responses and missing fields cannot become a partial ranking" do
    for response <- [
          {:ok, %{}},
          {:ok, Map.put(@tip, "converged", false)},
          {:ok, Map.put(@tip, "status", "failed")},
          {:ok, %{"tip_displacement" => "1"}},
          {:error, :agent_down},
          :malformed
        ] do
      assert {:error, {:workflow_node_error, "mapped", {:workflow_case_failed, "a", _}}} =
               run(graph(), payload(), fn
                 _, _, %{"id" => "mapped~0"} -> {:ok, @tip}
                 _, _, %{"id" => "mapped~1"} -> response
               end)
    end
  end

  test "a later checkpoint barrier wins even over skipped failures and stops the next batch" do
    [input, mapped] = graph()["nodes"]
    g = %{graph() | "nodes" => [input, put_in(mapped, ["config", "on_error"], "skip")]}
    blocked = {:workflow_solve_checkpoint_blocked, :input_changed}

    assert {:error, {:workflow_node_error, "mapped~1", ^blocked}} =
             run(g, payload(), fn
               _, _, %{"id" => "mapped~0"} -> {:error, :offline}
               _, _, %{"id" => "mapped~1"} -> {:error, blocked}
             end)
  end

  test "a restarted claim reuses only the completed slot and rejects a changed case order" do
    g = Map.delete(graph(), "defaults")
    {:ok, initial} = Envelope.new(g, %{"input" => payload()}, @context, %{})
    {:ok, running, claim} = Envelope.claim(initial, "first", :initial)
    owner = self()

    assert {:error, {:workflow_cancelled, "mapped~1"}} =
             run(g, payload(), fn
               _, model, %{"id" => "mapped~0"} = node, binding ->
                 request =
                   Checkpoint.request(
                     node,
                     model,
                     WorkflowGraphProvenance.bind_context(@context, binding)
                   )

                 {:ok, saved, :retained} = Checkpoint.put(running, request, @tip, claim)
                 send(owner, {:saved, saved})
                 {:ok, @tip}

               _, _, %{"id" => "mapped~1"}, _ ->
                 throw({:workflow_cancelled, "mapped~1"})
             end)

    assert_receive {:saved, saved}
    assert :ok = Checkpoint.verify(saved, "parent")
    {:ok, replay, next} = Envelope.claim(saved, "second", :process_restart)

    callback = fn _, model, node, binding ->
      request =
        Checkpoint.request(node, model, WorkflowGraphProvenance.bind_context(@context, binding))

      case Checkpoint.lookup(replay, request, next) do
        :execute ->
          send(owner, {:dispatched, node["id"]})
          {:ok, @tip}

        {:error, reason} ->
          {:error, {:workflow_solve_checkpoint_blocked, reason}}

        hit ->
          hit
      end
    end

    assert {:ok, _} = run(g, payload(), callback)
    assert_receive {:dispatched, "mapped~1"}
    assert_receive {:dispatched, "mapped~2"}
    refute_receive {:dispatched, _}, 0
    # Same first model, same upstream port, but two later cases exchanged.
    [one, two, three] = cases()
    changed = %{payload() | "cases" => [one, three, two]}

    assert {:error,
            {:workflow_node_error, _, {:workflow_solve_checkpoint_blocked, :input_changed}}} =
             run(g, changed, callback)

    refute_receive {:dispatched, _}, 0

    for id <- ~w(mapped mapped~4 mapped~00 mapped~-1 mapped~0~0 input~0) do
      assert WorkflowCaseMap.checkpoint_node(g["nodes"], id) == nil
    end
  end

  defp port(id), do: %{"id" => id, "artifact_type" => "artifact/json"}

  defp graph(settings \\ @settings) do
    %{
      "schema_version" => "kyuubiki.workflow-graph/v1",
      "id" => "case-map",
      "defaults" => %{"max_parallel_solves" => 2},
      "nodes" => [
        %{"id" => "input", "kind" => "input", "outputs" => [port("cases")]},
        %{
          "id" => "mapped",
          "kind" => "solve",
          "operator_id" => "solve.bar_1d",
          "placement_tags" => ["cpu"],
          "config" => %{"map_cases" => settings},
          "inputs" => [port("cases")],
          "outputs" => [port("result")]
        }
      ],
      "edges" => [
        %{
          "id" => "e",
          "from" => %{"node" => "input", "port" => "cases"},
          "to" => %{"node" => "mapped", "port" => "cases"},
          "artifact_type" => "artifact/json"
        }
      ]
    }
  end

  defp cases do
    for {id, i} <- Enum.with_index(~w(z a b), 1) do
      %{
        "id" => id,
        "model" => %{"value" => i},
        "placement_tags" => ["other"],
        "summary" => %{"tip_displacement" => 999}
      }
    end
  end

  defp payload, do: %{"cases" => cases(), "case_count" => 3}
  defp unexpected(_, _, _), do: flunk("unexpected dispatch")

  defp run(graph, input, solve, session \\ nil) do
    WorkflowGraphRunner.run(graph, %{"input" => input},
      study_session: session,
      execute_solve: solve,
      execute_transform: &unexpected/3,
      execute_extract: &unexpected/3,
      execute_export: &unexpected/3
    )
  end
end
