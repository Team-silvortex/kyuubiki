// Feature namespaces come from the already selected pack, never a second locale loader.
export function resolveModuleCopy<T extends Record<string, string>>(
  base: T,
  overrides: unknown,
): T {
  if (!overrides || typeof overrides !== "object" || Array.isArray(overrides)) return base;
  const result = { ...base };
  for (const key of Object.keys(base) as Array<keyof T & string>) {
    if (!Object.hasOwn(overrides, key)) continue;
    const value = (overrides as Record<string, unknown>)[key];
    if (typeof value === "string" && value.replace(/[\p{Cf}\s]/gu, "")) {
      result[key] = value as T[typeof key];
    }
  }
  return result;
}
