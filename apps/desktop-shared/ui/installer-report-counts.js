function flags(values, keys) {
    if (!Array.isArray(values) || !values.length || values.length > 65536)
        return false;
    for (const item of values) {
        if (!item || typeof item !== "object" || keys.some(k => typeof item[k] !== "boolean"))
            return false;
    }
    return true;
}
export function doctorCounts(value) {
    const checks = value?.checks;
    if (!flags(checks, ["ok"]))
        return;
    return { scope: "environment_checks", total: checks.length, missing: checks.filter(c => !c.ok).length };
}
export function integrityCounts(value) {
    const r = value;
    if (r?.schema_version !== "kyuubiki.installation-integrity/v1" ||
        typeof r.platform !== "string" || !r.platform.trim() ||
        typeof r.current_version !== "string" || !r.current_version.trim() ||
        !flags(r.layout, ["required", "present"]) || !flags(r.version_checks, ["ok"]) ||
        !Array.isArray(r.issues) || !Array.isArray(r.residues))
        return;
    for (const issue of r.issues)
        if (typeof issue !== "string" || !issue.trim())
            return;
    for (const item of r.residues)
        if (typeof item?.removable !== "boolean")
            return;
    const missingRequired = r.layout.filter(p => p.required && !p.present).length;
    const mismatches = r.version_checks.filter(v => !v.ok).length;
    // A missing release index can legitimately report "unknown" together with
    // a diagnostic, but never turn it into a successful verification.
    if (!r.issues.length && (missingRequired || mismatches || r.residues.length ||
        r.current_version.trim().toLowerCase() === "unknown"))
        return;
    return { scope: "installation_counts", paths: r.layout.length, missingRequired,
        versions: r.version_checks.length, mismatches, issues: r.issues.length, residues: r.residues.length };
}
