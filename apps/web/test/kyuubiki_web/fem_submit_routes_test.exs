defmodule KyuubikiWeb.FemSubmitRoutesTest do
  use ExUnit.Case, async: true

  test "every shared SDK solver has an explicit matching project job route" do
    routes = Map.new(KyuubikiWeb.FemSubmitRoutes.routes())

    solvers =
      Path.expand("../../../../sdks/fem-solvers.json", __DIR__)
      |> File.read!()
      |> Jason.decode!()

    for %{"kind" => kind} = solver <- solvers do
      "solve_" <> suffix = Map.get(solver, "method", "solve_" <> kind)
      slug = Map.get(solver, "slug", String.replace(suffix, "_", "-"))
      path = "/api/v1/fem/#{slug}/jobs"
      assert {:ok, action} = Map.fetch(routes, path), "missing #{kind} route #{path}"
      assert Atom.to_string(action) == "submit_" <> String.replace(slug, "-", "_")

      # Method identity is part of the saved model contract, not just the URL.
      for name <- [kind | List.wrap(solver["alias"])] do
        input = %{"nodes" => [], "elements" => [], "sample" => 1}
        version = %{"kind" => name, "payload" => input}
        verify = &KyuubikiWeb.SolverVersionBinding.verify(version, &1, &2, fn v -> {:ok, v} end)
        method = "solve_" <> suffix
        assert :ok == verify.(method, input), "#{name} not bound to #{method}"
        assert {:error, :model_version_input_mismatch} = verify.(method, %{input | "sample" => 2})
        assert {:error, :model_version_input_mismatch} = verify.("solve_other", input)
      end
    end
  end
end
