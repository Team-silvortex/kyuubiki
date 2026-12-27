defmodule KyuubikiSdk.SolverCatalog do
  @moduledoc false

  @bindings for {names, method, path} <- KyuubikiSdk.SolverBindings.all(),
                name <- names,
                into: %{},
                do: {name, %{method: method, path: path}}

  def lookup(kind) when is_atom(kind), do: lookup(Atom.to_string(kind))
  def lookup(kind) when is_binary(kind), do: Map.fetch(@bindings, String.downcase(kind))
end
