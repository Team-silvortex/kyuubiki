// Only the study host sees model IDs. A planner can request a role for the
// next fresh card, never a URL, key, extra turn or a different GUI grant.
export function publicModelId(value) {
    return typeof value === "string" && !value.includes("://") && /^[\w][\w./:@+-]{0,127}$/.test(value) &&
        !/^(?:sk-|bearer|[a-f0-9]{32,}$)/i.test(value);
}
export function validModelPair(primary, partner) {
    return publicModelId(primary) && publicModelId(partner) && primary !== partner;
}
export class PlannerHandoffError extends Error {
    constructor() { super("lese:handoff"); }
}
// An optional first line of a live model reply is transport metadata. It
// never goes to Lese, a project asset, a correction prompt or a peer window.
export function splitPlannerReply(reply, allowChange) {
    const header = /^\/\/ @next-model (primary|partner)(?:\r\n|[\n\r\u2028\u2029])/.exec(reply);
    const source = header ? reply.slice(header[0].length) : reply;
    if (/^\s*\/\/\s*@next-model/im.test(source) ||
        (header && (!allowChange || !source.trim())))
        throw new PlannerHandoffError();
    return { source, requested: header?.[1] };
}
export function studyPlanners({ primary, partner, stages, verifiedJobs }) {
    if (!validModelPair(primary, partner))
        throw new PlannerHandoffError();
    const models = { primary, partner };
    const accepted = [];
    let confirmedJobs = 0;
    let role = "primary";
    let pending;
    function card(stage, remaining, correcting) {
        if (stages[accepted.length] !== stage || correcting !== !!pending)
            throw new PlannerHandoffError();
        const next = stages[accepted.length + 1] ?? null;
        const jobs = verifiedJobs();
        if (!Number.isSafeInteger(jobs) || jobs < confirmedJobs || (correcting && jobs !== confirmedJobs) ||
            !Number.isSafeInteger(remaining) || remaining < 1)
            throw new PlannerHandoffError();
        confirmedJobs = jobs;
        const checkpoint = { role, acceptedPrograms: accepted, verifiedJobs: jobs,
            current: stage, next, remainingCallsIncludingThis: remaining };
        const other = role === "primary" ? "partner" : "primary";
        const option = next
            ? "The source rules above apply to the Lese program only. Keep this role by default. " +
                "To delegate the NEXT new card after this one succeeds, optionally prepend this single line outside the program: " +
                "// @next-model " + other +
                "\nPrefer partner for difficult design decisions and primary for routine steps. The role stays until changed."
            : "Final new card. Do not request another model.";
        return "\nHub handoff (outside Lese): " + JSON.stringify(checkpoint) +
            "\nContinue only the current card. Never replay accepted programs. " + option;
    }
    function propose(program, requested) {
        if (program.stage !== stages[accepted.length] || (requested !== undefined &&
            (!stages[accepted.length + 1] || !Object.hasOwn(models, requested))))
            throw new PlannerHandoffError();
        // A correction supersedes the entire rejected proposal, including its route.
        pending = { program, requested };
        return requested && models[requested];
    }
    function accept(program) {
        if (pending?.program !== program)
            throw new PlannerHandoffError();
        accepted.push(program.stage);
        role = pending.requested ?? role;
        pending = undefined;
    }
    return { card, propose, accept, model: () => models[role] };
}
