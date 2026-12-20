import test from "node:test";
import assert from "node:assert/strict";

import {
  HUB_COPY_OVERRIDE_STORAGE_KEY,
  bundledHubCopy,
  clearHubCopyOverrideRegistry,
  importHubCopyPayload,
  resolveHubCopy,
} from "../ui/hub-copy-registry.js";

class MemoryStorage {
  values = new Map();

  getItem(key) {
    return this.values.get(key) ?? null;
  }

  setItem(key, value) {
    this.values.set(key, value);
  }

  removeItem(key) {
    this.values.delete(key);
  }
}

test("Hub ships a read-only base below imported overrides, including after a language round trip", () => {
  const storage = new MemoryStorage();
  const en = { nav: { projects: "Projects" }, library: { ready: "Ready", register: "Register" } };
  const pack = {
    schema_version: "kyuubiki.language-pack/v1", language: "fr", targetSurface: "hub", name: "Français",
    overrides: { nav: { projects: "Projets" }, library: { ready: "Prêt" } },
  };
  const dictionaries = { en, fr: bundledHubCopy(en, "fr", pack) };
  assert.equal(resolveHubCopy(dictionaries, "fr", { storage }).library.ready, "Prêt");
  assert.equal(storage.values.size, 0);
  importHubCopyPayload({ ...pack, id: "lab", overrides: { library: { ready: "Labo prêt" } } }, storage);
  const saved = [...storage.values];
  assert.equal(resolveHubCopy(dictionaries, "en", { storage }).library.ready, "Ready");
  dictionaries.fr = bundledHubCopy(en, "fr", pack);
  const custom = resolveHubCopy(dictionaries, "fr", { storage });
  assert.deepEqual(custom, { nav: { projects: "Projets" }, library: { ready: "Labo prêt", register: "Register" } });
  assert.deepEqual([...storage.values], saved);
  clearHubCopyOverrideRegistry(storage);
  assert.equal(resolveHubCopy(dictionaries, "fr", { storage }).library.ready, "Prêt");
  assert.throws(() => bundledHubCopy(en, "de", pack), /invalid-hub-copy-pack/);
  assert.throws(() => bundledHubCopy(en, "fr", { ...pack, targetSurface: "workbench" }), /invalid-hub-copy-pack/);
  assert.throws(() => bundledHubCopy(en, "fr", { ...pack, overrides: { nav: "<markup>" } }), /unsafe-hub-copy-text/);
});

test("hub language-pack overrides cannot flatten required copy branches", () => {
  const storage = new MemoryStorage();
  importHubCopyPayload(
    {
      schema_version: "kyuubiki.language-pack/v1",
      id: "zh-broken-shape",
      language: "zh",
      targetSurface: "hub",
      name: "Broken shape pack",
      version: "2.0.0",
      source: "imported",
      updatedAt: "2026-06-24T00:00:00.000Z",
      overrides: {
        shell: "broken shell",
        nav: {
          projects: "项目",
        },
        custom: {
          label: "future extension",
        },
      },
    },
    storage,
  );

  const copy = resolveHubCopy(
    {
      en: { shell: { language: "Language" }, nav: { projects: "Projects" } },
      zh: { shell: { language: "语言" }, nav: { projects: "项目旧" } },
    },
    "zh",
    { storage },
  );

  assert.deepEqual(copy.shell, { language: "语言" });
  assert.equal(copy.nav.projects, "项目");
  assert.deepEqual(copy.custom, { label: "future extension" });
});

test("hub registry import recovers from malformed stored override JSON", () => {
  const storage = new MemoryStorage();
  storage.setItem(HUB_COPY_OVERRIDE_STORAGE_KEY, "{not-json");

  const copy = resolveHubCopy(
    {
      en: { shell: { language: "Language" } },
    },
    "en",
    { storage },
  );

  assert.equal(copy.shell.language, "Language");
});

test("hub language-pack import rejects packs targeted at another surface", () => {
  const storage = new MemoryStorage();

  assert.throws(
    () =>
      importHubCopyPayload(
        {
          schema_version: "kyuubiki.language-pack/v1",
          id: "zh-workbench-pack",
          language: "zh",
          targetSurface: "workbench",
          name: "Workbench pack",
          version: "2.0.0",
          source: "imported",
          updatedAt: "2026-06-24T00:00:00.000Z",
          overrides: {
            nav: {
              projects: "项目",
            },
          },
        },
        storage,
      ),
    /invalid-hub-copy-pack/,
  );
});

test("hub language-pack import rejects unsafe UI text before storage write", () => {
  for (const payload of [
    { overrides: { nav: { projects: "<script>alert(1)</script>" } } },
    { overrides: { nav: { projects: "javascript:alert(1)" } } },
    { overrides: { nav: { projects: "onclick=steal()" } } },
    { overrides: { nav: { projects: "localStorage.token" } } },
  ]) {
    const storage = new MemoryStorage();
    assert.throws(
      () =>
        importHubCopyPayload(
          {
            schema_version: "kyuubiki.language-pack/v1",
            id: "unsafe-hub-pack",
            language: "en",
            targetSurface: "hub",
            name: "Unsafe hub pack",
            version: "2.0.0",
            source: "imported",
            updatedAt: "2026-06-24T00:00:00.000Z",
            ...payload,
          },
          storage,
        ),
      /unsafe-hub-copy-text/,
    );
    assert.equal(storage.getItem(HUB_COPY_OVERRIDE_STORAGE_KEY), null);
  }
});

test("hub registry import rejects unsafe UI text before storage write", () => {
  const storage = new MemoryStorage();

  assert.throws(
    () =>
      importHubCopyPayload(
        {
          defaults: {
            guides: {
              localizationTitle: "data:text/html,<script>alert(1)</script>",
            },
          },
          languages: {
            en: {
              nav: {
                projects: "Projects",
              },
            },
          },
        },
        storage,
      ),
    /unsafe-hub-copy-text/,
  );
  assert.equal(storage.getItem(HUB_COPY_OVERRIDE_STORAGE_KEY), null);
});

test("hub pack-only languages use fallback structure with requested language overrides", () => {
  const storage = new MemoryStorage();
  importHubCopyPayload(
    {
      schema_version: "kyuubiki.language-pack/v1",
      id: "fr-hub-pack",
      language: "fr",
      targetSurface: "hub",
      name: "French hub pack",
      version: "2.0.0",
      source: "imported",
      updatedAt: "2026-06-24T00:00:00.000Z",
      overrides: {
        shell: {
          language: "Langue",
        },
      },
    },
    storage,
  );

  const copy = resolveHubCopy(
    {
      en: { shell: { language: "Language", idle: "idle" } },
    },
    "fr",
    { storage },
  );

  assert.deepEqual(copy.shell, { language: "Langue", idle: "idle" });
});
