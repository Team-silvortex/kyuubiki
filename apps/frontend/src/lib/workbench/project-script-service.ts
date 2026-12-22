import {
  parseProjectLese, PROJECT_LESE_VERSION, type ProjectLese,
} from "../projects/project-lese.ts";

export type ScriptSnapshot = {
  project_id: string;
  revision: number;
  lese: ProjectLese;
};

export type ProjectScriptSession = {
  read(): Promise<ScriptSnapshot>;
  save(base: number, assets: ProjectLese): Promise<ScriptSnapshot>;
};

export type ProjectScriptService = {
  checkImport(): Promise<void>;
  open(projectId: string, modelIds: string[], current?: () => boolean): ProjectScriptSession;
};

export class ScriptSessionError extends Error {
  constructor(readonly issue: "authority" | "receipt" | "unsupported") {
    super("Project scripts: " + issue);
  }
}

type Request = (url: string, init?: RequestInit) => Promise<unknown>;

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function createProjectScriptService(request: Request, capture: (url: string) => () => boolean): ProjectScriptService {
  return {
    async checkImport() {
      const url = "/api/v1/project-asset-formats";
      const current = capture(url);
      const formats = await request(url, { method: "GET", cache: "no-store" });
      if (!current()) throw new ScriptSessionError("authority");
      if (!record(formats) || formats.lese !== PROJECT_LESE_VERSION) throw new ScriptSessionError("unsupported");
    },
    open(projectId, ids, current = () => true) {
      if (!projectId.trim() || projectId === "." || projectId === "..") throw new ScriptSessionError("authority");
      const modelIds = [...ids];
      const url = "/api/v1/projects/" + encodeURIComponent(projectId) + "/lese";
      const sameHost = capture(url);
      const guard = () => {
        if (!sameHost() || !current()) throw new ScriptSessionError("authority");
      };
      const exchange = async (init: RequestInit): Promise<ScriptSnapshot> => {
        guard();
        const response = await request(url, { cache: "no-store", ...init }).finally(guard);
        const result = record(response) ? response.script_set : null;
        if (!record(result) || result.project_id !== projectId ||
            typeof result.revision !== "number" || !Number.isSafeInteger(result.revision) || result.revision < 0) {
          throw new ScriptSessionError("receipt");
        }
        try {
          return { project_id: projectId, revision: result.revision, lese: parseProjectLese(result.lese, modelIds) };
        } catch {
          // A malformed acknowledgement is not a correctable local input error.
          throw new ScriptSessionError("receipt");
        }
      };
      let known: { revision: number; content: string } | undefined;
      function remember(snapshot: ScriptSnapshot) {
        const content = JSON.stringify(snapshot.lese);
        if (known && (snapshot.revision < known.revision ||
            (snapshot.revision === known.revision && content !== known.content))) {
          throw new ScriptSessionError("receipt");
        }
        known = { revision: snapshot.revision, content };
        return snapshot;
      }
      return {
        read: () => exchange({ method: "GET" }).then(remember),
        async save(base, assets) {
          if (!Number.isSafeInteger(base) || base < 0) throw new ScriptSessionError("receipt");
          const lese = parseProjectLese(assets, modelIds);
          const content = JSON.stringify(lese);
          const unchanged = known?.revision === base && known.content === content;
          const snapshot = await exchange({
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ base_revision: base, lese }),
          });
          if ((snapshot.revision !== base + 1 && !(unchanged && snapshot.revision === base)) ||
              JSON.stringify(snapshot.lese) !== content) throw new ScriptSessionError("receipt");
          return remember(snapshot);
        },
      };
    },
  };
}
