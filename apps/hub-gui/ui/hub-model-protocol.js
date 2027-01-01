import { studyProviderCode, studyRequestId } from "./shared/study-model-evidence.js";
import { chatJsonOptions, providerAt, providerDirectory } from "./shared/model-providers.js";

// Only this adapter needs to know the provider's request and response envelopes.
const paths = { chat: "/chat/completions", ollama: "/api/chat", responses: "/responses" };
export const providers = providerDirectory("hub");
export function modelProvider(protocol, address) {
  try { return providerAt(providers, protocol, modelRequestUrl(protocol, address).href); }
  catch { return undefined; }
}

// Lese prepares a draft, never credentials or authority. Exactly one address
// source: a preset (no overrides), or a separately validated custom endpoint.
export function studyConnection(profile, validate) {
  const invalid = () => { throw Error("Invalid non-secret model profile"); };
  if (!profile || typeof profile !== "object" || Array.isArray(profile)) return invalid();
  const keys = Object.keys(profile).sort().join(",");
  const { model } = profile;
  if (typeof model !== "string" || model.includes("://") || !/^[a-zA-Z0-9][a-zA-Z0-9_./:@+-]{0,255}$/.test(model) ||
      /^(?:sk-|bearer|[a-f0-9]{32,}$)/i.test(model)) return invalid();
  if (keys === "model,provider" || keys === "model,protocol,provider") {
    const preset = providers.find(item => item.id === profile.provider);
    if (!preset) return invalid();
    const protocol = Object.hasOwn(profile,"protocol") ? profile.protocol : preset.protocols[0];
    if (!preset.protocols.includes(protocol)) return invalid();
    return { protocol, baseUrl: preset.base, model };
  }
  const { protocol, baseUrl } = profile;
  if (keys !== "baseUrl,model,protocol" || !modelProtocol(protocol) ||
      typeof baseUrl !== "string" || baseUrl.length > 512 ||
      /[\s?#@\\]/.test(baseUrl) || !validate(baseUrl).ok) return invalid();
  try { modelRequestUrl(protocol, baseUrl); } catch { return invalid(); }
  return { protocol, baseUrl, model };
}

export const modelProtocol = name => typeof name === "string" && Object.hasOwn(paths, name);
const storageErrors = new Map([
  ["credential_invalid", "invalid"], ["credential_unavailable", "unavailable"],
  ["credential_changed", "missing"], ["credential_denied", "denied"],
  ["credential_interaction", "interaction"], ["credential_inaccessible", "inaccessible"],
  ["credential_record", "record"], ["credential_no_store", "noStore"],
]);
export const credentialIssue = error => storageErrors.get(error);
export function modelRoutePreview(protocol, baseUrl) {
  const { pathname } = modelRequestUrl(protocol, baseUrl);
  const path = paths[protocol];
  // A custom gateway may carry private routing information in its prefix.
  return pathname === path || pathname === "/v1" + path ? pathname : "…" + path;
}

// Only bounded, client-defined categories cross into an assistant or study.
// Never attach the fetch exception, status text, response body or credentials.
export class ModelRequestError extends Error {
  constructor(code, message = "Invalid model response", providerCode) {
    super(message);
    this.code = code;
    if (providerCode) this.providerCode = providerCode;
  }
}

// A copied endpoint and the provider's base address should reach the same
// service. A conflicting explicit protocol is a local setup error, not a retry.
export function modelRequestUrl(protocol, baseUrl) {
  if (!modelProtocol(protocol)) throw new Error("Unsupported model protocol");
  const url = new URL(baseUrl);
  const preset = url.pathname === "/" && providers.find(p =>
    p.protocols.includes(protocol) && p.base === url.origin + "/v1");
  const base = url.pathname.replace(/\/+$/u, "") || (preset ? "/v1" : "");
  const supplied = Object.entries(paths).find(([, suffix]) => base.endsWith(suffix));
  if (supplied && supplied[0] !== protocol) throw new Error("Model protocol and endpoint differ");
  if (supplied) url.pathname = base;
  else if (protocol === "ollama" && base.endsWith("/api")) url.pathname = base + "/chat";
  else url.pathname = base + paths[protocol];
  return url;
}

function requestBody(protocol, model, messages, responseSchema, output, endpoint) {
  if (output === "lese") {
    if (responseSchema) throw new Error("Source and JSON schema are mutually exclusive");
    if (protocol === "ollama") {
      // Reasoning tokens and source share the output budget on GPT-OSS.
      const reasoning=/^(?:[^/]+\/)*gpt-oss(?::|$)/i.test(model);
      return {model,messages,stream:false,...(reasoning && {think:"low"}),
        options:{temperature:0,num_predict:reasoning ? 2048 : 1536}};
    }
    if (protocol === "responses") return { model, input:messages, store:false, max_output_tokens:8192 };
    return { model, messages };
  }
  if (output !== "json") throw new Error("Unsupported model output");
  if (protocol === "ollama") return {
    model, messages, stream: false, format: responseSchema ?? "json",
    ...(responseSchema && { options: { temperature: 0 } }),
  };
  if (protocol === "responses") {
    return { model, input: messages, store: false, max_output_tokens: 8192, text: { format: { type: "json_object" } } };
  }
  return { model, messages, ...chatJsonOptions(endpoint) };
}

function readMessage(protocol, result) {
  const invalid = (code = "envelope") => { throw new ModelRequestError(code); };
  if (!result || typeof result !== "object") return invalid();
  if (result.error || result.status === "failed") return invalid("api_error");
  if (protocol === "responses") {
    if (result.status === "incomplete") {
      return invalid(result.incomplete_details?.reason === "content_filter" ? "refused" : "incomplete");
    }
    if (result.status !== "completed" || !Array.isArray(result.output)) return invalid();
    const messages = result.output.filter(item => item?.type !== "reasoning");
    const [reply] = messages;
    if (reply?.status === "incomplete") return invalid("incomplete");
    if (reply?.content?.[0]?.type === "refusal") return invalid("refused");
    if (messages.length !== 1 || reply?.type !== "message" || reply.role !== "assistant" ||
        (reply.status !== undefined && reply.status !== "completed") ||
        !Array.isArray(reply.content) || reply.content.length !== 1 || reply.content[0]?.type !== "output_text") return invalid();
    return reply.content[0].text;
  }
  const native = protocol === "ollama";
  const reason = native ? result.done_reason : result.choices?.[0]?.finish_reason;
  if (reason === "length" || (native && result.done === false)) return invalid("incomplete");
  if (reason === "content_filter") return invalid("refused");
  if (native ? result.done === false || (result.done_reason !== undefined && result.done_reason !== "stop") :
    !Array.isArray(result.choices) || result.choices.length !== 1 ||
    (result.choices[0]?.finish_reason !== undefined && result.choices[0].finish_reason !== "stop")) return invalid();
  const message = native ? result.message : result.choices[0]?.message;
  if (message?.refusal) return invalid("refused");
  if (message?.tool_calls?.length || message?.function_call ||
      (message?.role !== undefined && message.role !== "assistant")) return invalid();
  return message?.content;
}

// A saved binding never has a JS "get token" operation. Stopping an already
// dispatched native request discards its reply; never try a second transport.
async function savedCompletion({ completeSaved, protocol, endpoint, revision, body, signal, onResponse, onProgress }) {
  const stopped = () => new ModelRequestError("interrupted", "Model request stopped");
  if (signal?.aborted) throw stopped();
  let waiting = true, headersSeen = false;
  const progress = onProgress && (async step => {
    if (!waiting || signal?.aborted) return;
    // Native reports headers before returning the status and ID in the final IPC reply.
    if (step === "response") headersSeen = true;
    try { await onProgress(step); }
    catch { /* A progress observer cannot invalidate a potentially billable turn. */ }
  });
  let cancel;
  const stop = new Promise((_, reject) => { cancel = () => reject(stopped()); });
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    const result = await Promise.race([completeSaved({
      binding: { protocol, endpoint: endpoint.href }, revision, body,
    }, progress), stop]);
    waiting = false;
    if (signal?.aborted) throw stopped();
    const { status, requestId } = result;
    if (!Number.isInteger(status) || status < 200 || status > 599) throw new ModelRequestError("envelope");
    onResponse?.(status, studyRequestId(requestId));
    if (status >= 300) throw new ModelRequestError("http", "Model request failed (HTTP " + status + ")",
      studyProviderCode(status, result.body?.error?.code));
    return result.body;
  } catch (error) {
    if (error instanceof ModelRequestError) throw error;
    if (credentialIssue(error))
      throw new ModelRequestError("credential", "Saved key unavailable or changed. Check it before retrying.");
    const fallback = waiting && headersSeen ? "interrupted" : "transport";
    throw new ModelRequestError(["empty", "envelope", "interrupted", "response_size", "timeout"].includes(error)
      ? error : fallback, "No usable model response");
  } finally {
    waiting = false;
    signal?.removeEventListener("abort", cancel);
  }
}

export async function requestModelContent({ protocol, baseUrl, model, apiKey, savedRevision, completeSaved,
  messages, signal, onUsage, onResponse, onProgress, responseSchema, output:outputKind = "json" }) {
  const endpoint = modelRequestUrl(protocol, baseUrl);
  if (apiKey && /[^\x21-\x7e]/u.test(apiKey)) throw new ModelRequestError("key_format", "Invalid API key format");
  if (savedRevision && (typeof completeSaved !== "function" || apiKey || endpoint.protocol !== "https:")) throw new ModelRequestError("credential");
  const body = JSON.stringify(requestBody(protocol, model, messages, responseSchema, outputKind, endpoint.href));
  const result = savedRevision
    ? await savedCompletion({ completeSaved, protocol, endpoint, revision: savedRevision, body, signal, onResponse, onProgress })
    : await fetchCompletion({ apiKey, endpoint, body, signal, onResponse });
  const input = result?.usage?.input_tokens ?? result?.usage?.prompt_tokens ?? result?.prompt_eval_count;
  const output = result?.usage?.output_tokens ?? result?.usage?.completion_tokens ?? result?.eval_count;
  if ([input, output].every(n => Number.isSafeInteger(n) && n >= 0)) onUsage?.({ input, output });
  const content = readMessage(protocol, result);
  if (typeof content !== "string" || !content.trim()) throw new ModelRequestError("empty", "Missing model message");
  // A successful reply is not an accepted design. A failed preference write
  // must never turn a completed, potentially billable request into a retry.
  if (savedRevision && !signal?.aborted) {
    try { completeSaved.recordReply?.({ protocol, endpoint: endpoint.href }, savedRevision, model); }
    catch { /* optional local history */ }
  }
  return content;
}

async function fetchCompletion({ apiKey, endpoint, body, signal, onResponse }) {
  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", cache: "no-store",
      signal, headers: { "Content-Type": "application/json", ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
      body,
    });
  } catch {
    throw new ModelRequestError("transport", "No readable model response");
  }
  const id = studyRequestId(response.headers.get("x-request-id"));
  onResponse?.(response.status, apiKey && id?.includes(apiKey) ? undefined : id);
  if (!response.ok) {
    const providerCode = await httpDetail(response, signal);
    throw new ModelRequestError("http", `Model request failed (HTTP ${response.status})`, providerCode);
  }
  const reader = response.body?.getReader();
  if (!reader) throw new ModelRequestError("empty", "Empty model response");
  return readJson(reader, 1024 * 1024);
}

// The status is authoritative even if a gateway streams an endless error page.
// Keep only a recognized error.code, never a message or an arbitrary body.
async function httpDetail(response, signal) {
  const limit = 16 * 1024;
  const mime = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (![404, 429].includes(response.status) || !["application/json", "application/problem+json"].includes(mime) ||
      Number(response.headers.get("content-length")) > limit || signal?.aborted) {
    void response.body?.cancel().catch(() => {});
    return;
  }
  const reader = response.body?.getReader();
  if (!reader) return;
  let abandoned = false;
  const cancel = () => { abandoned = true; void reader.cancel().catch(() => {}); };
  const timer = setTimeout(cancel, 750);
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    const data = await readJson(reader, limit);
    if (!abandoned) return studyProviderCode(response.status, data?.error?.code);
  } catch {
    return;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}

async function readJson(reader, limit) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let length = 0, text = "";
  try {
    for (;;) {
      const { value, done } = await reader.read().catch(() => { throw new ModelRequestError("interrupted"); });
      if (done) break;
      length += value.length;
      if (length > limit) {
        void reader.cancel().catch(() => {});
        throw new ModelRequestError("response_size", limit === 1024 * 1024
          ? "Model response exceeds 1 MiB" : "Error detail too large");
      }
      try { text += decoder.decode(value, { stream: true }); }
      catch {
        void reader.cancel().catch(() => {});
        throw new ModelRequestError("envelope");
      }
    }
    if (!length) throw new ModelRequestError("empty", "Empty model response");
    try { return JSON.parse(text + decoder.decode()); }
    catch { throw new ModelRequestError("envelope"); }
  } finally { reader.releaseLock(); }
}
