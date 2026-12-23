// This is a window-local UI contract, not an IPC transport or a script evaluator.
export const GUI_PROTOCOL = "kyuubiki.gui-automation/v1";
export function installGuiAutomation(binding) {
    const ids = new Set(binding.actions.map(action => action.id));
    if (ids.size !== binding.actions.length)
        throw new Error("Duplicate GUI action");
    const assertCurrent = () => {
        if (window.__kyuubikiGui !== host)
            throw new Error("GUI_CONTEXT_CHANGED");
    };
    const host = Object.freeze({
        version: GUI_PROTOCOL,
        surface: binding.surface,
        describe() {
            assertCurrent();
            return { version: GUI_PROTOCOL, surface: binding.surface, actions: structuredClone(binding.actions) };
        },
        state() {
            assertCurrent();
            return structuredClone(binding.state());
        },
        async invoke(id, payload = {}) {
            assertCurrent();
            if (!ids.has(id))
                throw new Error("Unknown GUI action: " + id);
            if (!payload || typeof payload !== "object" || Array.isArray(payload))
                throw new Error("Invalid GUI payload");
            const result = await binding.dispatch(id, structuredClone(payload));
            assertCurrent();
            return structuredClone(result ?? null);
        },
        async request(raw) {
            try {
                assertCurrent();
                if (typeof raw !== "string" || raw.length > 65536)
                    throw new Error("Invalid GUI request size");
                const req = JSON.parse(raw);
                if (req?.version !== GUI_PROTOCOL || req.surface !== binding.surface)
                    throw new Error("GUI_TARGET_MISMATCH");
                let result;
                switch (req.op) {
                    case "describe":
                        result = host.describe();
                        break;
                    case "state":
                        result = host.state();
                        break;
                    case "invoke":
                        result = await host.invoke(req.action, req.payload);
                        break;
                    default: throw new Error("Unknown GUI operation");
                }
                return JSON.stringify({ ok: true, result });
            }
            catch (error) {
                return JSON.stringify({ ok: false, error: error instanceof Error ? error.message : "GUI request failed" });
            }
        },
    });
    window.__kyuubikiGui = host;
    return { host, dispose() { if (window.__kyuubikiGui === host)
            delete window.__kyuubikiGui; } };
}
export function installShellAutomation(options) {
    const pages = new Set(options.pages);
    const commands = new Map(Object.entries(options.commands ?? {}));
    const tabs = options.tabs;
    function assertCurrent() {
        if (window.__kyuubikiGui !== installation.host)
            throw new Error("GUI_CONTEXT_CHANGED");
    }
    // Keep the mutation synchronous so a language bridge can fence it at commit.
    function openPage(page) {
        assertCurrent();
        if (!pages.has(page))
            throw new Error("Unknown or invalid GUI page");
        options.navigate(page);
        assertCurrent();
        if (options.page() !== page)
            throw new Error("GUI navigation did not settle");
    }
    function openTab(page, tab) {
        assertCurrent();
        if (!tabs || !pages.has(page) || !tabs.list(page).includes(tab))
            throw new Error("Invalid GUI tab");
        // Select the destination before hydrating the page. Reopening its old
        // tab first would e.g. fetch logs on the way to a process-count check.
        tabs.open(page, tab);
        assertCurrent();
        if (options.page() !== page)
            openPage(page);
        if (options.page() !== page || tabs.current(page) !== tab)
            throw new Error("GUI tab did not settle");
    }
    function chooseTask(task) {
        assertCurrent();
        const menu = options.taskMenu?.();
        if (!menu || typeof task !== "string" || !menu.list().includes(task))
            throw new Error("Invalid task for this GUI page");
        menu.open(task);
        assertCurrent();
        if (options.taskMenu?.()?.current() !== task)
            throw new Error("GUI task did not settle");
    }
    const installation = installGuiAutomation({
        surface: options.surface,
        actions: [
            { id: "nav/open", risk: "navigation", payloadExample: { page: options.pages[0] } },
            ...(tabs ? [{ id: "nav/openTab", risk: "navigation", payloadExample: {
                        page: options.pages[0], tab: tabs.list(options.pages[0])[0],
                    } }] : []),
            ...(options.taskMenu ? [{ id: "nav/chooseTask", risk: "navigation", payloadExample: { task: "browse" } }] : []),
            ...Array.from(commands.keys(), id => ({ id, risk: "read-only" })),
        ],
        state: () => {
            const page = options.page();
            const menu = options.taskMenu?.();
            return { page, pages: [...pages], ...(tabs ? { tab: tabs.current(page), tabs: tabs.list(page) } : {}),
                ...(menu ? { task: menu.current(), tasks: menu.list() } : {}) };
        },
        async dispatch(id, payload) {
            if (id === "nav/open") {
                if (typeof payload.page !== "string" || Object.keys(payload).length !== 1) {
                    throw new Error("Unknown or invalid GUI page");
                }
                openPage(payload.page);
            }
            else if (id === "nav/openTab" && tabs) {
                const { page, tab } = payload;
                if (typeof page !== "string" || typeof tab !== "string" ||
                    Object.keys(payload).length !== 2)
                    throw new Error("Invalid GUI tab");
                openTab(page, tab);
                return { page, tab };
            }
            else if (id === "nav/chooseTask") {
                const { task } = payload;
                if (typeof task !== "string" || Object.keys(payload).length !== 1)
                    throw new Error("Invalid task for this GUI page");
                chooseTask(task);
                return { page: options.page(), tab: tabs?.current(options.page()), task };
            }
            else {
                if (Object.keys(payload).length)
                    throw new Error("Unexpected GUI payload");
                await commands.get(id)();
            }
            return { page: options.page() };
        },
    });
    return { ...installation, openPage, openTab, chooseTask };
}
