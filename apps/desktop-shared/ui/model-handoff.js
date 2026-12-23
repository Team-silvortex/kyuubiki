const copy = {
    en: ["Model control", "Stop plan", "Stop requested. The current action may still finish; no further steps will start."],
    zh: ["模型控制", "停止计划", "已请求停止。当前动作仍可能完成，不会继续下一步。"],
    ja: ["モデル操作", "計画を停止", "停止を要求しました。進行中の操作は完了する場合があります。次の手順は開始しません。"],
    es: ["Control por modelo", "Detener plan", "Se ha solicitado la parada. La acción actual puede terminar; no se iniciarán más pasos."],
};
export function showModelHandoff(ticket) {
    const [index, total] = ticket.modelStep;
    if (!Number.isInteger(index) || !Number.isInteger(total) || index < 1 || index > total || total > 16) {
        throw new Error("Invalid model step");
    }
    const language = document.documentElement.lang.split("-")[0];
    const [label, stop, warning] = copy[language] ?? copy.en;
    const strip = document.createElement("div");
    strip.className = "desktop-model-step";
    const status = document.createElement("span");
    status.setAttribute("role", "status");
    status.textContent = `${label} · ${index}/${total}`;
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = stop;
    strip.append(status, button);
    document.body.append(strip);
    const controller = new AbortController();
    let pending = true;
    button.onclick = () => {
        button.disabled = true;
        controller.abort();
        if (pending)
            window.alert(warning);
    };
    return {
        signal: controller.signal,
        detail(text) { status.textContent = `${label} · ${index}/${total} · ${text}`; },
        async beforeReceipt() {
            pending = false;
            if (index === total || controller.signal.aborted)
                return;
            if (ticket.expires - Date.now() < 2500) {
                controller.abort();
                return;
            }
            await new Promise(resolve => {
                const timer = setTimeout(resolve, 2000);
                controller.signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
            });
        },
        remove() { strip.remove(); },
    };
}
