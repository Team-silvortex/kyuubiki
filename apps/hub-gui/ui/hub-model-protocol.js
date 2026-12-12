// Only this adapter needs to know the provider's request and response envelopes.
export async function requestModelContent({ protocol, baseUrl, model, apiKey, messages, signal }) {
  if (!["chat", "ollama"].includes(protocol)) throw new Error("Unsupported model protocol");
  const native = protocol === "ollama";
  const endpoint = new URL(baseUrl);
  endpoint.pathname = endpoint.pathname.replace(/\/+$/u, "") + (native ? "/api/chat" : "/chat/completions");
  const response = await fetch(endpoint, {
    method: "POST", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", cache: "no-store",
    signal, headers: { "Content-Type": "application/json", ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
    body: JSON.stringify(native ? { model, messages, stream: false, format: "json" }
      : { model, messages, response_format: { type: "json_object" } }),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Model request failed (HTTP ${response.status})`);
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Empty model response");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let length = 0, text = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > 1024 * 1024) { await reader.cancel(); throw new Error("Model response exceeds 1 MiB"); }
      text += decoder.decode(value, { stream: true });
    }
    let result;
    try { result = JSON.parse(text + decoder.decode()); }
    catch { throw new Error("Invalid model response"); }
    const content = native ? result?.message?.content : result?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) throw new Error("Missing model message");
    return content;
  } finally { reader.releaseLock(); }
}
