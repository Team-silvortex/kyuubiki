defmodule KyuubikiWeb.Orchestra.PackagedSolverTaskTest do
  use ExUnit.Case, async: true

  alias KyuubikiWeb.Orchestra.OperatorExecutionProgram
  alias KyuubikiWeb.Orchestra.OperatorTaskExecutionSummary
  alias KyuubikiWeb.Orchestra.OperatorTaskIR

  test "external solver retains its semantic kind but uses the package ABI" do
    task = task()
    assert task["execution_program"]["program_kind"] == "solver"
    assert task["execution_program"]["abi"]["kind"] == "operator_task"
    assert task["execution_program"]["entrypoint"]["name"] == "solve.external_q9"
    assert {:ok, summary} = OperatorTaskExecutionSummary.build(task)
    assert summary["admission_report"]["accepted"]
  end

  test "an unregistered solver must pin a version instead of manufacturing an RPC" do
    descriptor = task()["operator"]

    versions = [nil, "", "  ", "library-managed", 42]
    without_version = Map.delete(descriptor["execution"], "package_version")

    for execution <- [
          without_version | Enum.map(versions, &Map.put(without_version, "package_version", &1))
        ] do
      assert {:error, :missing_operator_task_package_version} =
               OperatorTaskIR.build_from_descriptor(%{descriptor | "execution" => execution}, %{})
    end

    {:ok, registered} = OperatorTaskIR.build("solve.bar_1d", %{})
    assert {:ok, rebuilt} = OperatorTaskIR.build_from_descriptor(registered["operator"], %{})
    assert rebuilt["execution_program"] == registered["execution_program"]
  end

  test "malformed versions are rejected at authoring rather than producing unusable tasks" do
    for kind <- ~w(solver transform extract export workflow_bridge) do
      id = kind <> ".extra"

      descriptor = %{
        "id" => id,
        "family" => "extra",
        "kind" => kind,
        "execution" => %{
          "package_ref" => "orchestra://operator-package/" <> id,
          "package_version" => 42
        }
      }

      assert {:error, :missing_operator_task_package_version} =
               OperatorTaskIR.build_from_descriptor(descriptor, %{})
    end
  end

  test "a concrete descriptor version cannot silently diverge from both task mirrors" do
    for kind <- ["solver", "extract"] do
      id = if kind == "solver", do: "solve.external_q9", else: "extract.extra"

      descriptor = %{
        "id" => id,
        "family" => "external",
        "kind" => kind,
        "execution" => %{
          "package_ref" => "orchestra://operator-package/" <> id,
          "package_version" => "0.1.0"
        }
      }

      {:ok, task} = OperatorTaskIR.build_from_descriptor(descriptor, %{})

      changed =
        task
        |> put_in(["runtime_hints", "package_version"], "0.2.0")
        |> put_in(["execution_program", "package_version"], "0.2.0")

      changed =
        put_in(changed["integrity"]["task_digest"], OperatorTaskIR.compute_task_digest(changed))

      assert :ok = OperatorTaskExecutionSummary.validate_digest(changed)

      assert {:error,
              {:operator_task_mirror_mismatch,
               %{
                 source: "execution_program.package_version",
                 mirror: "operator.execution.package_version"
               }}} =
               OperatorTaskExecutionSummary.build(changed)
    end
  end

  test "external solver ABI rejects missing package identity and mismatched entrypoint" do
    task = task()

    for package_ref <- [nil, "builtin://q9", "https://example.invalid/q9", "bundle://"] do
      bad = put_in(task, ["execution_program", "package_ref"], package_ref)
      bad = put_in(bad, ["operator", "execution", "package_ref"], package_ref)
      bad = put_in(bad, ["runtime_hints", "package_ref"], package_ref)

      assert {:error, :operator_task_execution_abi_mismatch} =
               OperatorTaskExecutionSummary.build(bad)
    end

    bad = put_in(task, ["execution_program", "package_version"], nil)
    bad = put_in(bad, ["runtime_hints", "package_version"], nil)

    assert {:error, :operator_task_execution_abi_mismatch} =
             OperatorTaskExecutionSummary.build(bad)

    bad = put_in(task, ["execution_program", "entrypoint", "name"], "solve.other")
    assert {:error, :operator_task_entrypoint_mismatch} = OperatorTaskExecutionSummary.build(bad)
  end

  test "native RPC names remain reserved even without a public workflow node" do
    for suffix <- ~w(electric_conduction_plane_quad_2d composite_thermo_electric_panel
                    frame_2d_p_delta_path frame_2d_material_p_delta
                    stokes_flow_plane_triangle_2d stokes_flow_plane_quad_2d) do
      id = "solve." <> suffix
      assert :error = KyuubikiWeb.WorkflowSolverRegistry.fetch(id)

      descriptor = %{
        "id" => id,
        "kind" => "solver",
        "family" => "external",
        "execution" => %{
          "package_ref" => "orchestra://operator-package/" <> id,
          "package_version" => "0.1.0",
          "integrity" => %{"sha256" => String.duplicate("a", 64)}
        }
      }

      assert {:error, :operator_task_execution_abi_mismatch} =
               OperatorTaskIR.build_from_descriptor(descriptor, %{})

      package =
        task()
        |> put_in(["operator", "id"], id)
        |> put_in(
          ["operator", "execution", "package_ref"],
          descriptor["execution"]["package_ref"]
        )
        |> put_in(["runtime_hints", "package_ref"], descriptor["execution"]["package_ref"])
        |> put_in(["execution_program", "package_ref"], descriptor["execution"]["package_ref"])
        |> put_in(["execution_program", "program_id"], id)
        |> put_in(["execution_program", "entrypoint", "name"], id)

      {:ok, signed} =
        OperatorTaskIR.seal_task_digest(package, "kyuubiki.task-digest/typed-ieee754-v2")

      assert {:error, :operator_task_execution_abi_mismatch} =
               OperatorTaskExecutionSummary.verify_for_dispatch(signed)
    end
  end

  test "a package cannot shadow the native solver entrypoint" do
    task = task()
    bad = put_in(task, ["operator", "id"], "solve.bar_1d")
    bad = put_in(bad, ["execution_program", "program_id"], "solve.bar_1d")
    bad = put_in(bad, ["execution_program", "entrypoint", "name"], "solve.bar_1d")

    assert {:error, :operator_task_execution_abi_mismatch} =
             OperatorTaskExecutionSummary.build(bad)

    program =
      OperatorExecutionProgram.build(%{"id" => "solve.bar_1d", "kind" => "solver"}, %{
        "package_ref" => "orchestra://operator-package/solve.bar_1d",
        "package_version" => "0.1.0"
      })

    assert program["abi"]["kind"] == "solver_rpc"
  end

  test "a recomputed digest cannot substitute an unrelated RPC for a solver or package" do
    {:ok, registered} = OperatorTaskIR.build("solve.bar_1d", %{})
    {:ok, other} = OperatorTaskIR.build("solve.beam_1d", %{})
    program = other["execution_program"]

    for {source, reason} <- [
          {registered, :operator_task_entrypoint_mismatch},
          {task(), :operator_task_execution_abi_mismatch}
        ] do
      changed =
        update_in(
          source["execution_program"],
          &Map.merge(&1, Map.take(program, ~w(runtime_protocol abi entrypoint)))
        )

      changed =
        put_in(changed["integrity"]["task_digest"], OperatorTaskIR.compute_task_digest(changed))

      assert :ok = OperatorTaskExecutionSummary.validate_digest(changed)
      assert {:error, ^reason} = OperatorTaskExecutionSummary.build(changed)
    end
  end

  test "a task received without a package pin cannot invent its own solver RPC" do
    task = task()
    execution = %{"package_ref" => task["execution_program"]["package_ref"]}
    task = put_in(task, ["operator", "execution"], execution)
    task = put_in(task, ["runtime_hints", "package_version"], "library-managed")
    program = OperatorExecutionProgram.build(task["operator"], execution)
    task = put_in(task["execution_program"], program)
    task = put_in(task["integrity"]["task_digest"], OperatorTaskIR.compute_task_digest(task))

    assert :ok = OperatorTaskExecutionSummary.validate_digest(task)

    assert {:error, :operator_task_execution_abi_mismatch} =
             OperatorTaskExecutionSummary.build(task)
  end

  test "a library digest belongs to the descriptor, even when the task is resealed" do
    digest = String.duplicate("a", 64)
    descriptor = task()["operator"]
    canonical = %{"algorithm" => "sha256", "digest" => digest}

    for original <- [canonical, %{"sha256" => digest}] do
      pinned = put_in(descriptor, ["execution", "integrity"], original)
      {:ok, task} = OperatorTaskIR.build_from_descriptor(pinned, %{})
      assert {:ok, _} = OperatorTaskExecutionSummary.verify(task)

      for changed <- [nil, %{canonical | "digest" => String.duplicate("b", 64)}] do
        edited = put_in(task["execution_program"]["package_integrity"], changed)

        {:ok, edited} =
          OperatorTaskIR.seal_task_digest(edited, "kyuubiki.task-digest/typed-ieee754-v2")

        assert {:error,
                {:operator_task_mirror_mismatch, %{mirror: "operator.execution.integrity"}}} =
                 OperatorTaskExecutionSummary.verify(edited)
      end
    end
  end

  test "an artifact pin with an unresolved version must not fall back to an in-process export" do
    {:ok, task} = OperatorTaskIR.build("export.summary_json", %{"sample" => 1})

    pinned =
      put_in(task["execution_program"]["package_integrity"], %{
        "algorithm" => "sha256",
        "digest" => String.duplicate("a", 64)
      })

    {:ok, task} = OperatorTaskIR.seal_task_digest(pinned, "kyuubiki.task-digest/typed-ieee754-v2")

    assert {:error, :missing_operator_task_package_version} =
             KyuubikiWeb.Orchestra.OperatorTaskExecutor.execute(task)
  end

  test "a built-in RPC cannot satisfy an explicit library digest" do
    {:ok, native} = OperatorTaskIR.build("solve.bar_1d", %{})
    digest = %{"algorithm" => "sha256", "digest" => String.duplicate("a", 64)}

    task =
      native
      |> put_in(["execution_program", "package_version"], "0.1.0")
      |> put_in(["runtime_hints", "package_version"], "0.1.0")
      |> put_in(["execution_program", "package_integrity"], digest)

    {:ok, task} = OperatorTaskIR.seal_task_digest(task, "kyuubiki.task-digest/typed-ieee754-v2")

    assert {:error, :operator_task_execution_abi_mismatch} =
             OperatorTaskExecutionSummary.verify(task)

    descriptor =
      native["operator"]
      |> put_in(["execution", "integrity"], digest)
      |> put_in(["execution", "package_version"], "0.1.0")

    assert {:error, :operator_task_execution_abi_mismatch} =
             OperatorTaskIR.build_from_descriptor(descriptor, %{})
  end

  test "an authored digest needs a concrete version before the task is issued" do
    {:ok, task} = OperatorTaskIR.build("export.summary_json", %{})

    descriptor =
      put_in(task["operator"], ["execution", "integrity"], %{
        "sha256" => String.duplicate("a", 64)
      })

    assert {:error, :missing_operator_task_package_version} =
             OperatorTaskIR.build_from_descriptor(descriptor, %{})
  end

  test "only descriptor inputs accept the short SHA-256 spelling" do
    pin = %{"sha256" => String.duplicate("a", 64)}
    descriptor = put_in(task()["operator"], ["execution", "integrity"], pin)
    {:ok, task} = OperatorTaskIR.build_from_descriptor(descriptor, %{})

    for malformed <- [pin, %{"algorithm" => "sha256", "digest" => "abc"}] do
      changed = put_in(task["execution_program"]["package_integrity"], malformed)

      assert {:error, :invalid_operator_task_package_integrity} =
               OperatorTaskExecutionSummary.build(changed)
    end

    bad = put_in(descriptor["execution"]["integrity"], %{"sha256" => "abc"})

    assert {:error, :invalid_operator_task_package_integrity} =
             OperatorTaskIR.build_from_descriptor(bad, %{})
  end

  test "malformed task and program containers are rejected before routing" do
    {:ok, task} = OperatorTaskIR.build("export.summary_json", %{})

    for {path, value} <- [
          {~w(schema_version), "kyuubiki.operator-task-ir/v0"},
          {~w(task_id), ""},
          {~w(operator), 12},
          {~w(operator execution), "invalid"},
          {~w(runtime_hints), "invalid"},
          {~w(runtime_hints package_ref), false},
          {~w(operator execution package_version), []},
          {~w(execution_program package_version), 17},
          {~w(execution_program schema_version), "kyuubiki.operator-execution-program/v0"},
          {~w(execution_program entrypoint), false},
          {~w(execution_program abi), []}
        ] do
      changed = put_in(task, path, value)

      assert {:error, {:operator_task_digest_mismatch, _}} =
               OperatorTaskExecutionSummary.verify_for_dispatch(changed)

      {:ok, signed} =
        OperatorTaskIR.seal_task_digest(changed, "kyuubiki.task-digest/typed-ieee754-v2")

      assert {:error, reason} = OperatorTaskExecutionSummary.verify_for_dispatch(signed)
      assert reason in [:invalid_operator_task_ir, :invalid_operator_execution_program]
    end
  end

  defp task do
    operator = %{
      "id" => "solve.external_q9",
      "family" => "thermal_q9_rect",
      "kind" => "solver",
      "execution" => %{
        "package_ref" => "orchestra://operator-package/solve.external_q9",
        "package_version" => "0.1.0"
      }
    }

    {:ok, task} = OperatorTaskIR.build_from_descriptor(operator, %{}, %{})
    task
  end
end
