defmodule KyuubikiWeb.WorkflowParallelSolvesTest do
  use ExUnit.Case, async: false
  alias KyuubikiWeb.{WorkflowGraphResponse, WorkflowGraphRunner, WorkflowOperatorRuntime}
  alias KyuubikiWeb.Orchestra.Engine
  alias KyuubikiWeb.Playground.{AgentClient, AgentExecutionGate, AgentPool}

  test "both tagged RPCs are leased before either Agent responds, then publish in graph order" do
    owner = self()
    configure_agents([endpoint("left"), endpoint("right")])
    job = "two-agent-graph"

    task =
      Task.async(fn ->
        Engine.execute_workflow_graph(
          graph(),
          inputs(),
          %{"job_id" => job},
          fn progress -> send(owner, {:progress, progress}) end,
          WorkflowGraphResponse.normalize_options(nil),
          solve_checkpoint: fn
            {:lookup, request} ->
              send(owner, {:lookup, request["node_id"]})
              :execute

            {:commit, request, result} ->
              send(owner, {:checkpoint, request["node_id"], result})
              :ok
          end
        )
      end)

    assert_receive {:request, "left", left, req_a}, 3_000
    assert_receive {:request, "right", right, req_b}, 3_000
    assert req_a["id"] != req_b["id"]
    assert req_a["method"] == req_b["method"]
    assert {:ok, targets} = AgentExecutionGate.observe_job_targets(job)
    assert Enum.sort(Enum.map(targets.endpoints, & &1.id)) == ["left", "right"]
    for id <- ~w(left right), do: assert_receive({:lookup, ^id})

    send(right, :respond)
    assert_receive {:checkpoint, "right", %{"agent" => "right"}}, 2_000
    refute_receive {:progress, %{"node_id" => "right", "status" => "completed"}}, 0
    send(left, :respond)
    assert_receive {:checkpoint, "left", %{"agent" => "left"}}, 2_000
    assert {:ok, result} = Task.await(task)
    assert result["completed_nodes"] == ~w(seed left right out)
    assert result["artifacts"]["out.left"] == %{"agent" => "left"}
    assert result["artifacts"]["out.right"] == %{"agent" => "right"}
    perf = result["performance"]
    overlap = perf["parallel_solves"]["callback_overlap_ms"]
    assert overlap > 0

    assert_in_delta perf["scheduler_overhead_ms"],
                    perf["total_elapsed_ms"] - perf["node_execution_elapsed_ms"] + overlap,
                    0.001

    assert %{active_lease_count: 0, queued_request_count: 0} = AgentExecutionGate.snapshot()
  end

  test "a recovered sibling is neither dispatched nor committed twice" do
    owner = self()
    configure_agents([endpoint("left"), endpoint("right")])

    task =
      Task.async(fn ->
        Engine.execute_workflow_graph(
          graph(),
          inputs(),
          %{"job_id" => "resume-pair"},
          nil,
          WorkflowGraphResponse.normalize_options(nil),
          solve_checkpoint: fn
            {:lookup, %{"node_id" => "left"}} -> {:ok, %{"source" => "retained"}}
            {:lookup, %{"node_id" => "right"}} -> :execute
            {:commit, %{"node_id" => "right"}, _} -> :ok
          end,
          resolve_prior_solve: fn node, payload, _context, execute ->
            send(owner, {:resolve, node["id"]})
            execute.(payload)
          end
        )
      end)

    assert_receive {:request, "right", pid, _}, 2_000
    send(pid, :respond)
    assert {:ok, result} = Task.await(task)
    assert_receive {:resolve, "right"}
    refute_receive {:resolve, "left"}, 0
    refute_receive {:request, "left", _, _}, 0
    assert result["artifacts"]["out.left"] == %{"source" => "retained"}
    assert result["artifacts"]["out.right"] == %{"agent" => "right"}
    assert result["completed_nodes"] == ~w(seed left right out)
  end

  test "losing the scheduler terminates its linked in-flight solve workers" do
    owner = self()

    {:ok, scheduler} =
      Task.start(fn ->
        run(graph(), fn _, _, node ->
          send(owner, {:held, node["id"], self()})

          receive do
            :release -> {:ok, %{}}
          after
            5_000 -> {:error, :timeout}
          end
        end)
      end)

    refs =
      for id <- ~w(left right) do
        assert_receive {:held, ^id, worker}, 2_000
        Process.monitor(worker)
      end

    Process.exit(scheduler, :kill)
    for ref <- refs, do: assert_receive({:DOWN, ^ref, :process, _, _}, 2_000)
  end

  test "default is serial, opt-in handles reversed edges and non-topological nodes deterministically" do
    owner = self()

    solve = fn _, payload, node, binding ->
      send(owner, {:invoke, node["id"], self(), binding})
      {:ok, Map.put(payload, "id", node["id"])}
    end

    assert {:ok, serial} = run(Map.delete(graph(), "defaults"), solve)
    refute Map.has_key?(serial["performance"], "parallel_solves")
    assert_receive {:invoke, "left", ^owner, hash}
    assert_receive {:invoke, "right", ^owner, ^hash}
    assert is_binary(hash)
    [seed, left, right, out] = graph()["nodes"]

    shuffled = %{
      graph()
      | "nodes" => [out, left, right, seed],
        "edges" => Enum.reverse(graph()["edges"])
    }

    assert {:ok, parallel} = run(shuffled, solve)
    assert_receive {:invoke, "left", first, ^hash}
    assert_receive {:invoke, "right", second, ^hash}
    assert first != second
    refute_receive {:invoke, _, _, _}, 0
    assert parallel["artifacts"] == serial["artifacts"]
    assert parallel["completed_nodes"] == serial["completed_nodes"]
    assert Enum.sort(parallel["artifact_lineage"]) == Enum.sort(serial["artifact_lineage"])
  end

  test "a handoff at the first sibling drains both, restoring the join without new RPCs" do
    owner = self()

    solve = fn _, payload, node ->
      send(owner, {:solved, node["id"]})
      {:ok, Map.put(payload, "id", node["id"])}
    end

    assert {:study_paused, checkpoint, rows} =
             run(graph(), solve, %{stop_after: 2, checkpoint: nil, receipts: []})

    assert Enum.map(rows, & &1["node_id"]) == ~w(seed left right)
    assert_receive {:solved, "left"}
    assert_receive {:solved, "right"}
    resume = %{stop_after: 4, checkpoint: checkpoint, receipts: rows}

    assert {:error, :invalid_study_checkpoint} =
             run(graph(), &unexpected/3, %{resume | receipts: Enum.reverse(rows)})

    saved = Jason.decode!(checkpoint)

    for damaged <- [
          update_in(saved["ordered_completed"], &Enum.reverse/1),
          put_in(saved["ordered_failed"], ["left"]),
          update_in(saved["loop_passes"], &(&1 + 1)),
          put_in(saved["parallel_solves"]["parallel_batches"], 0)
        ] do
      assert {:error, :invalid_study_checkpoint} =
               run(graph(), &unexpected/3, %{resume | checkpoint: Jason.encode!(damaged)})
    end

    assert {:ok, result} = run(graph(), &unexpected/3, resume)
    assert result["completed_nodes"] == ~w(seed left right out)
    assert result["performance"]["parallel_solves"]["parallel_batches"] == 1
    assert result["performance"]["loop_passes"] == 3
    refute_receive {:solved, _}, 0
  end

  test "draining the terminal batch completes the graph even if stop_after falls inside it" do
    g =
      graph()
      |> Map.delete("output_nodes")
      |> Map.update!("nodes", &Enum.take(&1, 3))
      |> Map.update!("edges", &Enum.take(&1, 2))

    solve = fn _, payload, _ -> {:ok, payload} end
    start = %{stop_after: 2, checkpoint: nil, receipts: []}

    assert {:ok, direct} = run(g, solve, start)
    assert direct["completed_nodes"] == ~w(seed left right)
    assert {:study_paused, json, rows} = run(g, solve, %{start | stop_after: 1})
    assert {:ok, resumed} = run(g, solve, %{start | checkpoint: json, receipts: rows})
    assert resumed["completed_nodes"] == direct["completed_nodes"]
    assert resumed["artifacts"] == direct["artifacts"]
    assert resumed["performance"]["parallel_solves"]["parallel_batches"] == 1
  end

  test "a plausible wave cursor cannot represent half of an admitted batch" do
    # A genuine receipt prefix from a single-sibling plan is not a valid
    # pause point in the two-sibling plan, even with the same configured limit.
    [seed, left, _, out] = graph()["nodes"]

    single = %{
      graph()
      | "nodes" => [seed, left, out],
        "edges" => [edge("seed", "left"), edge("left", "out", "left")]
    }

    solve = fn _, payload, _ -> {:ok, payload} end
    start = %{stop_after: 2, checkpoint: nil, receipts: []}

    assert {:study_paused, json, rows} = run(single, solve, start)
    assert Enum.map(rows, & &1["node_id"]) == ~w(seed left)
    assert Jason.decode!(json)["cursor"] == "waves"
    resume = %{stop_after: 4, checkpoint: json, receipts: rows}

    assert {:error, :invalid_study_checkpoint} = run(graph(), &unexpected/3, resume)
    assert {:ok, _} = run(single, &unexpected/3, resume)
  end

  test "two ports from one source count as two dependencies but only one queued wakeup" do
    [seed, left, _, out] = graph()["nodes"]
    second = Map.put(edge("left", "out", "right"), "id", "second")
    edges = [second, edge("left", "out", "left"), edge("seed", "left")]
    g = %{graph() | "nodes" => [out, left, seed], "edges" => edges}
    solve = fn _, payload, _ -> {:ok, payload} end

    for {limit, cursor, passes} <- [{1, %{"pending" => ["out"]}, 4}, {2, "waves", 3}] do
      g = put_in(g, ["defaults", "max_parallel_solves"], limit)
      start = %{stop_after: 2, checkpoint: nil, receipts: []}
      assert {:study_paused, json, rows} = run(g, solve, start)
      assert Jason.decode!(json)["cursor"] == cursor
      resume = %{stop_after: 3, checkpoint: json, receipts: rows}
      assert {:ok, result} = run(g, &unexpected/3, resume)
      assert result["completed_nodes"] == ~w(seed left out)
      assert result["performance"]["loop_passes"] == passes
      assert result["artifacts"]["out.left"] == inputs()["seed"]
      assert result["artifacts"]["out.right"] == inputs()["seed"]
    end
  end

  test "a damaged ordered cursor cannot omit, reorder or repeat remaining work" do
    g = graph() |> Map.delete("defaults") |> Map.update!("nodes", &Enum.reverse/1)
    owner = self()

    solve = fn _, payload, node ->
      send(owner, {:started, node["id"]})
      {:ok, payload}
    end

    start = %{stop_after: 1, checkpoint: nil, receipts: []}
    assert {:study_paused, first, seed} = run(g, solve, start)
    assert Jason.decode!(first)["cursor"] == %{"next" => 4}

    assert {:study_paused, second, rows} =
             run(g, solve, %{stop_after: 2, checkpoint: first, receipts: seed})

    assert_receive {:started, "right"}
    assert Jason.decode!(second)["cursor"] == %{"pending" => ["left", "out"]}

    for {json, receipts, cursor} <- [
          {first, seed, %{"next" => 1}},
          {first, seed, %{"next" => 4.0}},
          {first, seed, %{"pending" => ["left", "right", "out"]}},
          {second, rows, %{"pending" => ["out"]}},
          {second, rows, %{"pending" => ["out", "left"]}},
          {second, rows, %{"pending" => ["left", "left", "out"]}}
        ] do
      bad = Jason.decode!(json) |> Map.put("cursor", cursor) |> Jason.encode!()

      assert {:error, :invalid_study_checkpoint} =
               run(g, solve, %{stop_after: 4, checkpoint: bad, receipts: receipts})

      refute_receive {:started, _}, 0
    end

    assert {:ok, result} = run(g, solve, %{stop_after: 4, checkpoint: second, receipts: rows})
    assert result["completed_nodes"] == ~w(seed right left out)
    assert_receive {:started, "left"}
    refute_receive {:started, _}, 0
  end

  test "the third ready node and dependent solves cannot start before the first batch drains" do
    owner = self()
    graph = add_solve(graph(), "third", "seed") |> add_solve("next", "left")

    task =
      Task.async(fn ->
        run(graph, fn _, payload, node ->
          send(owner, {:started, node["id"], self(), payload})

          receive do
            :finish -> {:ok, %{"source" => node["id"]}}
          after
            5_000 -> {:error, :timeout}
          end
        end)
      end)

    assert_receive {:started, "left", left, _}, 2_000
    assert_receive {:started, "right", right, _}, 2_000
    refute_receive {:started, _, _, _}, 30
    send(left, :finish)
    refute_receive {:started, _, _, _}, 30
    send(right, :finish)
    assert_receive {:started, "third", third, _}, 2_000
    send(third, :finish)
    assert_receive {:started, "next", next, %{"source" => "left"}}, 2_000
    send(next, :finish)
    assert {:ok, _} = Task.await(task)
    refute_receive {:started, _, _, _}, 0
  end

  test "20 alternating solve and join layers keep every input and run exactly once" do
    seed = hd(graph()["nodes"])

    {nodes, edges, last} =
      Enum.reduce(1..10, {[seed], [], "seed"}, fn i, {nodes, edges, previous} ->
        left = "a#{i}"
        right = "b#{i}"
        join = "sum#{i}"

        merge = %{
          "id" => join,
          "kind" => "transform",
          "operator_id" => "transform.merge_summary_pair",
          "inputs" => [port("a"), port("b")],
          "outputs" => [port("value")]
        }

        links = [
          edge(previous, left),
          edge(previous, right),
          edge(left, join, "a"),
          edge(right, join, "b")
        ]

        {[merge, solve(left), solve(right) | nodes], links ++ edges, join}
      end)

    output = %{"id" => "out", "kind" => "output", "inputs" => [port("value")]}
    graph = %{graph() | "nodes" => [output | nodes], "edges" => [edge(last, "out") | edges]}

    assert {:ok, result} =
             WorkflowGraphRunner.run(graph, inputs(),
               execute_solve: fn _, payload, _ -> {:ok, payload} end,
               execute_transform: fn _, %{"a" => a, "b" => b}, _ ->
                 {:ok, %{"force" => a["force"] + b["force"]}}
               end,
               execute_extract: &unexpected/3,
               execute_export: &unexpected/3
             )

    assert result["artifacts"]["out.value"] == %{"force" => 10 * 1024}
    assert length(result["completed_nodes"]) == 32
    assert Enum.uniq(result["completed_nodes"]) == result["completed_nodes"]

    assert %{"configured_limit" => 2, "parallel_batches" => 10, "max_batch_size" => 2} =
             result["performance"]["parallel_solves"]
  end

  test "invalid or unbounded limits fail before dispatch" do
    for limit <- [0, -1, 9, 1.5, nil, "2", true] do
      assert {:error, {:invalid_workflow_graph, message}} =
               run(put_in(graph(), ["defaults", "max_parallel_solves"], limit), &unexpected/3)

      assert message =~ "max_parallel_solves"
    end
  end

  test "skip preserves a sibling and propagates missing inputs; checkpoints always fence" do
    graph = skip_right(graph()) |> add_solve("downstream", "right")

    solve = fn
      _, _, %{"id" => "right"} -> {:error, :fixture_failed}
      _, value, %{"id" => "left"} -> {:ok, value}
    end

    assert {:ok, result} = run(graph, solve)
    assert result["failed_nodes"] == ["right"]
    assert Enum.sort(result["skipped_nodes"]) == ~w(downstream out)
    assert result["artifacts"]["left.value"] == inputs()["seed"]

    blocked = {:workflow_solve_checkpoint_blocked, :conflict}

    assert {:error, {:workflow_node_error, "right", ^blocked}} =
             run(graph, fn
               _, _, %{"id" => "left"} -> {:error, :solver_failure}
               _, _, %{"id" => "right"} -> {:error, blocked}
             end)
  end

  test "cancellation is not skippable and the next batch is never dispatched" do
    graph = skip_right(graph()) |> add_solve("third", "seed")
    owner = self()

    assert {:error, {:workflow_cancelled, "right"}} =
             run(graph, fn _, payload, node ->
               send(owner, {:dispatch, node["id"]})
               if node["id"] == "right", do: throw({:workflow_cancelled, "right"})
               {:ok, payload}
             end)

    assert_receive {:dispatch, "left"}
    assert_receive {:dispatch, "right"}
    refute_receive {:dispatch, "third"}, 0
  end

  defp run(graph, callback, session \\ nil) do
    WorkflowGraphRunner.run(graph, inputs(),
      study_session: session,
      execute_solve: callback,
      execute_transform: &unexpected/3,
      execute_extract: &unexpected/3,
      execute_export: &unexpected/3,
      result_options: WorkflowGraphResponse.normalize_options(nil)
    )
  end

  defp unexpected(_, _, _), do: flunk("unexpected operator")
  defp inputs, do: %{"seed" => %{"force" => 10}}
  defp port(id), do: %{"id" => id, "artifact_type" => "artifact/json"}

  defp solve(id) do
    %{
      "id" => id,
      "kind" => "solve",
      "operator_id" => "solve.bar_1d",
      "placement_tags" => [id],
      "inputs" => [port("value")],
      "outputs" => [port("value")]
    }
  end

  defp edge(from, to, port \\ "value") do
    %{
      "id" => from <> "-" <> to,
      "artifact_type" => "artifact/json",
      "from" => %{"node" => from, "port" => "value"},
      "to" => %{"node" => to, "port" => port}
    }
  end

  defp graph do
    %{
      "schema_version" => "kyuubiki.workflow-graph/v1",
      "id" => "parallel",
      "entry_nodes" => ["seed"],
      "output_nodes" => ["out"],
      "defaults" => %{"max_parallel_solves" => 2},
      "nodes" => [
        %{"id" => "seed", "kind" => "input", "outputs" => [port("value")]},
        solve("left"),
        solve("right"),
        %{"id" => "out", "kind" => "output", "inputs" => [port("left"), port("right")]}
      ],
      "edges" => [
        edge("seed", "left"),
        edge("seed", "right"),
        edge("left", "out", "left"),
        edge("right", "out", "right")
      ]
    }
  end

  defp skip_right(graph) do
    update_in(graph["nodes"], fn nodes ->
      Enum.map(nodes, fn node ->
        if node["id"] == "right", do: Map.put(node, "config", %{"on_error" => "skip"}), else: node
      end)
    end)
  end

  defp add_solve(graph, id, from) do
    %{
      graph
      | "nodes" => graph["nodes"] ++ [solve(id)],
        "edges" => graph["edges"] ++ [edge(from, id)]
    }
  end

  defp configure_agents(endpoints) do
    original = Application.get_env(:kyuubiki_web, AgentPool, [])
    runtime = Application.get_env(:kyuubiki_web, WorkflowOperatorRuntime, [])

    on_exit(fn ->
      Application.put_env(:kyuubiki_web, AgentPool, original)
      Application.put_env(:kyuubiki_web, WorkflowOperatorRuntime, runtime)
      AgentPool.reload()
    end)

    Application.put_env(:kyuubiki_web, WorkflowOperatorRuntime, solve_runtime_client: AgentClient)
    Application.put_env(:kyuubiki_web, AgentPool, endpoints: endpoints)
    AgentPool.reload()
  end

  defp endpoint(id) do
    owner = self()

    {:ok, pid} =
      Task.start(fn ->
        {:ok, listener} =
          :gen_tcp.listen(0, [:binary, packet: 4, active: false, ip: {127, 0, 0, 1}])

        {:ok, port} = :inet.port(listener)
        send(owner, {:ready, id, port})
        {:ok, socket} = :gen_tcp.accept(listener)
        {:ok, bytes} = :gen_tcp.recv(socket, 0, 3_000)
        request = Jason.decode!(bytes)
        send(owner, {:request, id, self(), request})

        receive do
          :respond ->
            response = %{
              "rpc_version" => 1,
              "id" => request["id"],
              "ok" => true,
              "result" => %{"agent" => id}
            }

            :ok = :gen_tcp.send(socket, Jason.encode!(response))
        after
          6_000 -> :timeout
        end
      end)

    on_exit(fn -> if Process.alive?(pid), do: Process.exit(pid, :kill) end)
    assert_receive {:ready, ^id, port}, 2_000
    %{id: id, host: "127.0.0.1", port: port, tags: [id], capacity: 1}
  end
end
