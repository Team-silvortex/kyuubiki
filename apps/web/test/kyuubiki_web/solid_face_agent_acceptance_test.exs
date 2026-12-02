defmodule KyuubikiWeb.SolidFaceAgentAcceptanceTest do
  use ExUnit.Case, async: true
  alias KyuubikiWeb.WorkflowNativeOperatorRuntime
  @fixtures Path.expand("../../../../sdks/rust/fixtures", __DIR__)
  unless System.get_env("KYUUBIKI_SOLID_FACE_RPC_PORT"),
    do: @moduletag(skip: "requires a loopback development Agent")

  defmodule Loopback do
    alias KyuubikiWeb.Orchestra.OperatorTaskIR
    alias KyuubikiWeb.Playground.AgentRpcTransport

    def run_operator_task_ir(task, opts, progress) do
      rpc(
        OperatorTaskIR.agent_rpc_method(),
        OperatorTaskIR.agent_rpc_params(task, opts),
        progress
      )
    end

    def rpc(method, params, progress \\ fn _ -> :ok end) do
      port = System.fetch_env!("KYUUBIKI_SOLID_FACE_RPC_PORT") |> String.to_integer()
      id = "solid-faces-#{System.unique_integer([:positive])}"
      frame = %{"rpc_version" => 1, "id" => id, "method" => method, "params" => params}
      AgentRpcTransport.request(%{host: "127.0.0.1", port: port}, id, frame, progress, [])
    end
  end

  test "reopen the saved declarations, assemble on the Agent, and solve the resulting solid" do
    read = fn name -> Path.join(@fixtures, name) |> File.read!() |> Jason.decode!() end
    graph = read.("solid-tetra-adjacent-faces.workflow.json")
    node = Enum.find(graph["nodes"], &(&1["id"] == "faces"))
    mesh = read.("solid-tetra-unloaded-box.json")

    assert {:ok, loaded} =
             WorkflowNativeOperatorRuntime.run(
               "transform",
               node["operator_id"],
               mesh,
               node["config"],
               node,
               %{},
               client: Loopback
             )

    assert {:ok, result} = Loopback.rpc("solve_solid_tetra_3d", loaded)

    Enum.zip(result["equilibrium"]["applied_force"], [8, -3, 1])
    |> Enum.each(fn {actual, expected} -> assert_in_delta actual, expected, 1.0e-10 end)

    [a] = Enum.filter(result["nodes"], &(&1["id"] == "A"))
    assert_in_delta a["reaction_x"], -8, 1.0e-8
    assert_in_delta a["reaction_y"], -2.5, 1.0e-8
    assert_in_delta a["reaction_z"], 0.25, 1.0e-8
  end
end
