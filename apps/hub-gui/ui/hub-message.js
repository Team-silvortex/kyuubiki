export function hubMessage(template, replacements = {}) {
  // Insert each user-supplied value once, even if it contains another token or "$&".
  return String(template ?? "").replace(/\{([A-Za-z0-9_]+)\}/g, (token, key) =>
    Object.hasOwn(replacements, key) ? String(replacements[key]) : token);
}
