import test from "node:test";
import assert from "node:assert/strict";
import { defaultWorkbenchHeadlessWorkflowBackendService } from "@/lib/workbench/headless-workflow-backend-service";
import {
  readInMemoryWorkbenchSecrets,
  scrubPersistedWorkbenchSecrets,
  WORKBENCH_SECRETS_KEY,
  writeInMemoryWorkbenchSecrets,
} from "@/lib/workbench/workbench-secrets";
import {
  persistWorkbenchSettings,
  safeStorageGetResult,
  sanitizeWorkbenchSettings,
  type WorkbenchSettingsInput,
} from "@/lib/workbench/helpers";

function buildSettingsInput(overrides: Partial<WorkbenchSettingsInput> = {}): WorkbenchSettingsInput {
  return {
    theme: "graphite",
    language: "en",
    showShortcutHints: true,
    immersiveGuardrails: true,
    frontendRuntimeMode: "orchestrated_gui",
    directMeshEndpointsText: "solver-a:5001",
    directMeshSelectionMode: "healthiest",
    controlPlaneApiToken: "control-token",
    clusterApiToken: "cluster-token",
    directMeshApiToken: "mesh-token",
    assistantMode: "llm",
    assistantApiBaseUrl: "https://assistant.example.test",
    assistantApiKey: "assistant-key",
    assistantModel: "model-a",
    ...overrides,
  };
}

test("workbench in-memory secrets trim tokens and avoid persisted residue", () => {
  writeInMemoryWorkbenchSecrets({
    controlPlaneApiToken: " control ",
    clusterApiToken: "",
    directMeshApiToken: " mesh ",
    assistantApiKey: " assistant ",
  });

  assert.deepEqual(readInMemoryWorkbenchSecrets(), {
    controlPlaneApiToken: "control",
    directMeshApiToken: "mesh",
    assistantApiKey: "assistant",
  });

  writeInMemoryWorkbenchSecrets({});
  assert.deepEqual(readInMemoryWorkbenchSecrets(), {});
});

test("scrubPersistedWorkbenchSecrets removes legacy session storage secrets", () => {
  const storage = new Map<string, string>([[WORKBENCH_SECRETS_KEY, "{\"controlPlaneApiToken\":\"legacy\"}"]]);
  const previousWindow = globalThis.window;

  globalThis.window = {
    sessionStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
  } as unknown as Window & typeof globalThis;

  try {
    scrubPersistedWorkbenchSecrets();
    assert.equal(storage.has(WORKBENCH_SECRETS_KEY), false);
  } finally {
    globalThis.window = previousWindow;
  }
});

for (const writable of [true, false]) {
  test("stored fields cannot replace a live session, cleanup writable=" + writable, () => {
    const previous = globalThis.window;
    const live = { directMeshApiToken: "current" };
    const retired = { controlPlaneApiToken: "old", clusterApiToken: "old", directMeshApiToken: "old", assistantApiKey: "old" };
    let settings = JSON.stringify({ language: "zh", assistantApiBaseUrl: "https://model.example.test/v1", ...retired });
    let reads = 0, removed = false;
    writeInMemoryWorkbenchSecrets(live);
    globalThis.window = {
      localStorage: {
        getItem: () => settings,
        setItem(_key: string, value: string) {
          if (!writable) throw Error("read-only");
          settings = value;
        },
      },
      sessionStorage: {
        getItem() { ++reads; return JSON.stringify(retired); },
        removeItem(key: string) { removed = key === WORKBENCH_SECRETS_KEY; },
      },
    } as unknown as Window & typeof globalThis;
    try {
      const result = safeStorageGetResult();
      assert.equal(reads, 0);
      assert.equal(removed, true);
      assert.equal(result.readable, writable);
      assert.equal(result.settings.language, "zh");
      assert.equal(result.settings.directMeshApiToken, live.directMeshApiToken);
      assert.equal(result.settings.assistantApiKey, undefined);
      assert.deepEqual(readInMemoryWorkbenchSecrets(), live);
      for (const key of Object.keys(retired)) assert.equal(key in JSON.parse(settings), !writable);
    } finally {
      writeInMemoryWorkbenchSecrets({});
      globalThis.window = previous;
    }
  });
}

test("sanitizeWorkbenchSettings never persists secret-shaped fields", () => {
  const sanitized = sanitizeWorkbenchSettings(buildSettingsInput());

  assert.equal("controlPlaneApiToken" in sanitized, false);
  assert.equal("clusterApiToken" in sanitized, false);
  assert.equal("directMeshApiToken" in sanitized, false);
  assert.equal("assistantApiKey" in sanitized, false);
});

test("model URL credentials and query strings cannot enter saved preferences", () => {
  for (const assistantApiBaseUrl of ["https://user:model-secret@example.test/v1", "https://example.test/v1?key=model-secret", "https://example.test/v1#model-secret"]) {
    const settings = sanitizeWorkbenchSettings(buildSettingsInput({ assistantApiBaseUrl }));
    assert.equal(settings.assistantApiBaseUrl, "");
    assert.ok(!JSON.stringify(settings).includes("model-secret"));
  }
});

test("legacy model URL secrets are scrubbed even without a separate key field", () => {
  const previousWindow = globalThis.window;
  const storage = new Map([["kyuubiki-workbench-settings", JSON.stringify({ assistantApiBaseUrl:"https://example.test/v1?key=legacy-model-secret" })]]);
  globalThis.window = {
    localStorage:{ getItem:(key:string) => storage.get(key) ?? null, setItem:(key:string, value:string) => storage.set(key, value) },
    sessionStorage:{ getItem:() => null, removeItem:() => {} },
  } as unknown as Window & typeof globalThis;
  try {
    assert.equal(safeStorageGetResult().settings.assistantApiBaseUrl, "");
    assert.ok(!storage.get("kyuubiki-workbench-settings")?.includes("legacy-model-secret"));
  } finally { globalThis.window = previousWindow; }
});

test("invalid legacy model endpoints cannot rebind keys to the default provider", () => {
  const previousWindow = globalThis.window;
  const storage = new Map([["kyuubiki-workbench-settings", JSON.stringify({
    assistantApiBaseUrl:"https://example.test/v1?key=legacy-url-secret", assistantApiKey:"legacy-model-key",
  })]]);
  writeInMemoryWorkbenchSecrets({ controlPlaneApiToken:"control-token" });
  globalThis.window = {
    localStorage:{ getItem:(key:string) => storage.get(key) ?? null, setItem:(key:string, value:string) => storage.set(key, value) },
    sessionStorage:{ getItem:() => JSON.stringify({ assistantApiKey:"legacy-session-key" }), removeItem:() => {} },
  } as unknown as Window & typeof globalThis;
  try {
    const result = safeStorageGetResult();
    assert.equal(result.settings.assistantApiBaseUrl, "");
    assert.equal(result.settings.assistantApiKey, undefined);
    assert.equal(readInMemoryWorkbenchSecrets().assistantApiKey, undefined);
  } finally { writeInMemoryWorkbenchSecrets({}); globalThis.window = previousWindow; }
});

test("persistWorkbenchSettings stores preferences but keeps secrets memory-only", () => {
  const localStorage = new Map<string, string>();
  const sessionStorage = new Map<string, string>([[WORKBENCH_SECRETS_KEY, "{\"assistantApiKey\":\"legacy\"}"]]);
  const previousWindow = globalThis.window;

  globalThis.window = {
    localStorage: {
      getItem: (key: string) => localStorage.get(key) ?? null,
      setItem: (key: string, value: string) => localStorage.set(key, value),
      removeItem: (key: string) => localStorage.delete(key),
    },
    sessionStorage: {
      getItem: (key: string) => sessionStorage.get(key) ?? null,
      setItem: (key: string, value: string) => sessionStorage.set(key, value),
      removeItem: (key: string) => sessionStorage.delete(key),
    },
  } as unknown as Window & typeof globalThis;

  try {
    assert.equal(persistWorkbenchSettings(buildSettingsInput()), true);
    const persisted = JSON.parse(localStorage.get("kyuubiki-workbench-settings") ?? "{}") as Record<string, unknown>;

    assert.equal("controlPlaneApiToken" in persisted, false);
    assert.equal("clusterApiToken" in persisted, false);
    assert.equal("directMeshApiToken" in persisted, false);
    assert.equal("assistantApiKey" in persisted, false);
    assert.deepEqual(readInMemoryWorkbenchSecrets(), {
      controlPlaneApiToken: "control-token",
      clusterApiToken: "cluster-token",
      directMeshApiToken: "mesh-token",
      assistantApiKey: "assistant-key",
    });
    assert.equal(sessionStorage.has(WORKBENCH_SECRETS_KEY), false);
  } finally {
    writeInMemoryWorkbenchSecrets({});
    globalThis.window = previousWindow;
  }
});

test("workbench settings reads distinguish missing, malformed, and unavailable storage", () => {
  const localStorage = new Map<string, string>();
  const sessionStorage = new Map<string, string>();
  const previousWindow = globalThis.window;
  let failReads = false;

  globalThis.window = {
    localStorage: {
      getItem: (key: string) => {
        if (failReads) throw new Error("storage read failed");
        return localStorage.get(key) ?? null;
      },
      setItem: (key: string, value: string) => localStorage.set(key, value),
      removeItem: (key: string) => localStorage.delete(key),
    },
    sessionStorage: {
      getItem: (key: string) => sessionStorage.get(key) ?? null,
      setItem: (key: string, value: string) => sessionStorage.set(key, value),
      removeItem: (key: string) => sessionStorage.delete(key),
    },
  } as unknown as Window & typeof globalThis;

  try {
    assert.equal(safeStorageGetResult().readable, true);

    localStorage.set("kyuubiki-workbench-settings", "");
    assert.equal(safeStorageGetResult().readable, false);

    localStorage.set("kyuubiki-workbench-settings", "[]");
    assert.equal(safeStorageGetResult().readable, false);

    failReads = true;
    assert.equal(safeStorageGetResult().readable, false);
  } finally {
    globalThis.window = previousWindow;
  }
});

test("failed settings persistence does not publish new in-memory secrets", () => {
  const previousWindow = globalThis.window;
  writeInMemoryWorkbenchSecrets({});
  globalThis.window = {
    localStorage: {
      getItem: () => null,
      setItem: () => {
        throw new Error("storage write failed");
      },
      removeItem: () => undefined,
    },
    sessionStorage: {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
    },
  } as unknown as Window & typeof globalThis;

  try {
    assert.equal(persistWorkbenchSettings(buildSettingsInput()), false);
    assert.deepEqual(readInMemoryWorkbenchSecrets(), {});
  } finally {
    writeInMemoryWorkbenchSecrets({});
    globalThis.window = previousWindow;
  }
});

test("headless handoff keeps only presence flags and preserves in-memory credentials with corrupt preferences", () => {
  const previousWindow = globalThis.window;
  writeInMemoryWorkbenchSecrets({
    controlPlaneApiToken: "control-token",
    clusterApiToken: "cluster-token",
    directMeshApiToken: "mesh-token",
  });
  globalThis.window = {
    localStorage: {
      getItem: () => "",
      setItem: () => undefined,
      removeItem: () => undefined,
    },
    sessionStorage: {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
    },
  } as unknown as Window & typeof globalThis;

  try {
    assert.deepEqual(defaultWorkbenchHeadlessWorkflowBackendService.readControl(), {
      frontendRuntimeMode: "orchestrated_gui",
      directMeshEndpointsText: "",
      credentials: { controlPlaneTokenConfigured: true, clusterTokenConfigured: true, directMeshTokenConfigured: true },
    });
    assert.deepEqual(readInMemoryWorkbenchSecrets(), {
      controlPlaneApiToken: "control-token",
      clusterApiToken: "cluster-token",
      directMeshApiToken: "mesh-token",
    });
  } finally {
    writeInMemoryWorkbenchSecrets({});
    globalThis.window = previousWindow;
  }
});
