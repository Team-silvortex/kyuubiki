defmodule KyuubikiWeb.Api.SolverVersionBindingTest do
  use KyuubikiWeb.TestSupport.ApiRouterCase

  import KyuubikiWeb.TestSupport.ProjectExecutionApi, only: [request: 4, completed: 1]

  alias KyuubikiWeb.{FemModelNormalizer, SolverVersionBinding}

  @path "/api/v1/fem/beam-1d/jobs"

  test "a changed load, support, section, material or solver cannot borrow a checkpoint" do
    input = beam()
    context = save("beam_1d", saved_beam(input))
    before_jobs = Store.list()

    for {path, modified} <- [
          {@path, Map.put(input, "kind", "frame_2d")},
          {@path, put_in(input, ["nodes", Access.at(2), "load_y"], -1)},
          {@path, put_in(input, ["nodes", Access.at(0), "fix_rz"], false)},
          {@path, put_in(input, ["elements", Access.at(0), "moment_of_inertia"], 1.0e-9)},
          {@path, put_in(input, ["elements", Access.at(1), "youngs_modulus"], 70.0e9)},
          {"/api/v1/fem/thermal-beam-1d/jobs", input}
        ] do
      assert %{"error" => ":model_version_input_mismatch"} =
               request(:post, path, Map.merge(modified, context), 422)

      assert Store.list() == before_jobs
    end
  end

  test "the selected version's effective material wins over the editor element fallback" do
    accept_one_job()
    input = beam()
    saved = put_in(saved_beam(input), ["elements", Access.at(0), "youngs_modulus"], 70.0e9)
    context = save("beam_1d", saved)
    version = context["model_version_id"]

    # The Agent reads the element, not the material table. Echoing that table must not
    # make an unexpanded 70 GPa element match the 69 GPa checkpoint.
    assert %{"error" => ":model_version_input_mismatch"} =
             request(:post, @path, Map.merge(saved, context), 422)

    assert %{"job" => %{"model_version_id" => ^version, "simulation_case_id" => ^version}} =
             request(:post, @path, Map.put(input, "model_version_id", version), 202)
             |> completed()
  end

  test "an older checkpoint remains runnable with its own inputs, not with the latest load" do
    accept_one_job()
    input = beam()
    first = put_in(input, ["nodes", Access.at(2), "load_y"], -1)
    context = save("beam_1d", saved_beam(first))
    id = context["model_version_id"]
    {:ok, original} = Library.get_version(id)

    {:ok, next} =
      Library.create_version(original["model_id"], %{
        "kind" => "beam_1d",
        "payload" => saved_beam(input)
      })

    assert %{"error" => ":model_version_input_mismatch"} =
             request(:post, @path, Map.merge(input, context), 422)

    assert %{"job" => %{"model_version_id" => ^id}} =
             request(:post, @path, Map.merge(first, context), 202) |> completed()

    {:ok, model} = Library.get_model(original["model_id"])
    assert model["latest_version_id"] == next["version_id"]
  end

  test "the material picker is not a solver field for bars, springs or torsion" do
    for {kind, field, normalize} <- [
          {"heat_bar_1d", "conductivity", &FemModelNormalizer.normalize_heat_bar_1d/1},
          {"thermal_bar_1d", "thermal_expansion", &FemModelNormalizer.normalize_thermal_bar_1d/1},
          {"spring_1d", "stiffness", &FemModelNormalizer.normalize_spring_1d/1},
          {"spring_2d", "stiffness", &FemModelNormalizer.normalize_spring_2d/1},
          {"spring_3d", "stiffness", &FemModelNormalizer.normalize_spring_3d/1},
          {"torsion_1d", "shear_modulus", &FemModelNormalizer.normalize_torsion_1d/1}
        ] do
      input = %{
        "nodes" => [%{"id" => "n0"}, %{"id" => "n1"}],
        "elements" => [%{"id" => "e0", "node_i" => 0, "node_j" => 1, field => 45}]
      }

      version = %{"kind" => kind, "payload" => Map.put(input, "material", "210")}
      method = "solve_" <> kind
      assert :ok = SolverVersionBinding.verify(version, method, input, normalize)
      modified = put_in(input, ["elements", Access.at(0), field], 46)

      assert {:error, :model_version_input_mismatch} =
               SolverVersionBinding.verify(version, method, modified, normalize)
    end
  end

  test "bar checkpoint units are normalized, not used as permission to change forces" do
    payload = %{
      "length" => 1,
      "area" => 0.01,
      "elements" => 8,
      "tip_force" => 20,
      "youngs_modulus_gpa" => 69
    }

    version = %{"kind" => "axial_bar_1d", "payload" => payload}
    normalize = &FemModelNormalizer.normalize_axial_bar/1
    input = payload |> Map.delete("youngs_modulus_gpa") |> Map.put("youngs_modulus", 69.0e9)
    {:ok, normalized} = normalize.(input)

    assert :ok = SolverVersionBinding.verify(version, "solve_bar_1d", normalized, normalize)

    assert {:error, :model_version_input_mismatch} =
             SolverVersionBinding.verify(
               version,
               "solve_bar_1d",
               %{normalized | "tip_force" => 40},
               normalize
             )
  end

  defp accept_one_job do
    frame = %{"ok" => true, "result" => %{"nodes" => [], "elements" => []}}
    {:ok, pid} = start_fake_agent_sessions([[frame]])
    configure_fake_agent_pool(await_fake_agent_port())
    on_exit(fn -> if Process.alive?(pid), do: Process.exit(pid, :kill) end)
  end

  defp save(kind, payload) do
    {:ok, project} = Library.create_project(%{"name" => "Versioned analysis"})

    {:ok, model} =
      Library.create_model(project["project_id"], %{
        "name" => "Measurement",
        "kind" => kind,
        "model_schema_version" => "kyuubiki.model/v1",
        "payload" => payload
      })

    %{"project_id" => project["project_id"], "model_version_id" => model["latest_version_id"]}
  end

  defp saved_beam(input) do
    input
    |> Map.put("kind", "beam_1d")
    |> Map.put("name", "4 mm cantilever")
    |> Map.put("materials", [%{"id" => "al-69", "youngs_modulus" => 69.0e9}])
    |> update_in(["elements", Access.all()], &Map.put(&1, "material_id", "al-69"))
  end

  defp beam do
    %{
      "nodes" =>
        for {id, x, force} <- [{"clamp", 0, 0}, {"mid", 0.1, 0}, {"tip", 0.2, -2}] do
          %{
            "id" => id,
            "x" => x,
            "load_y" => force,
            "moment_z" => 0,
            "fix_y" => x == 0,
            "fix_rz" => x == 0
          }
        end,
      "elements" =>
        for i <- 0..1 do
          %{
            "id" => "e#{i}",
            "node_i" => i,
            "node_j" => i + 1,
            "youngs_modulus" => 69.0e9,
            "moment_of_inertia" => 1.0666666666666667e-10,
            "section_modulus" => 5.3333333333333334e-8,
            "distributed_load_y" => 0
          }
        end
    }
  end
end
