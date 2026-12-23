export function rackProgramStages(designs) {
    if (!Number.isSafeInteger(designs) || designs < 1 || designs > 8)
        throw Error("study:design_count");
    return ["inspect", "build", "read", ...Array(designs - 1).fill("revise"), "select"];
}
export function sameStudyHead(value, head) {
    const candidate = value;
    return !!candidate && ["projectId", "modelId", "versionId"].every(key => typeof head[key] === "string" && /^[a-zA-Z0-9_-]{1,160}$/.test(head[key]) && head[key] === candidate[key]);
}
export function studyScripts(value, stages, scope = "model") {
    if (!Array.isArray(value) || !stages.length || value.length !== stages.length)
        throw Error("study:programs");
    const encode = new TextEncoder();
    let previous = 0;
    return Array.from(value, (item, i) => {
        if (!item || Object.keys(item).length !== 3 || item.stage !== stages[i] ||
            !/^[a-z][a-z0-9_]{0,40}$/.test(item.stage) || !Number.isSafeInteger(item.round) ||
            item.round <= previous || item.round > stages.length + 3 || typeof item.source !== "string" ||
            !item.source.trim() || item.source.length > 8192)
            throw Error("study:program");
        previous = item.round;
        const bytes = encode.encode(item.source).length;
        if (bytes > 8192)
            throw Error("study:program");
        const name = String(item.round).padStart(2, "0") + "-" + item.stage + ".lese";
        return { name, bytes, source: item.source, project: scope === "project" || item.stage === "inspect" };
    });
}
