export const harness = {
  path: "/research/harness?newProject=blank&study=harness",
  protocol: "kyuubiki.harness-lese/v1",
  maxSolves: 6, maxCalls: 10, maxNodes: 24, maxMembers: 48,
} as const;

export function poolMethods(raw: unknown): string[] {
  if (!Array.isArray(raw) || !raw.length || raw.length>512 || !raw.every((s,i) =>
    typeof s==="string" && /^solve_[a-z0-9_]{1,90}$/.test(s) && (!i || s>raw[i-1])))
    throw Error("harness:capabilities");
  return raw.slice();
}
