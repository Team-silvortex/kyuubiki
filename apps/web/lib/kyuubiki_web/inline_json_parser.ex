defmodule KyuubikiWeb.InlineJsonParser do
  @moduledoc false
  @behaviour Plug.Parsers

  alias Plug.Parsers.JSON

  # The 500k-value artifact boundary needs about 6M words to decode with
  # Jason. Keep the extra headroom local to the two graph submission routes.
  @graph_heap_words 8_000_000

  @impl true
  def init(opts) do
    %{
      default: JSON.init(opts),
      graph: JSON.init(Keyword.put(opts, :max_parse_heap_size, @graph_heap_words))
    }
  end

  @impl true
  def parse(conn, type, subtype, params, parsers) do
    parser =
      case conn do
        %{method: "POST", path_info: ["api", "v1", "workflows", "graph", action]}
        when action in ["run", "jobs"] ->
          parsers.graph

        _ ->
          parsers.default
      end

    JSON.parse(conn, type, subtype, params, parser)
  end
end
