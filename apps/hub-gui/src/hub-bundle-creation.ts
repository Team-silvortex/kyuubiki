import { bundleCreationCopy, type BundleCreationCopy } from "./hub-bundle-creation-copy.js";
import type { HubActionOutcome } from "./hub-action-runner.js";
import { firstStudyGuidance } from "./shared/first-study-guidance.js";

const studyCopy: Record<string, [string, string]> = {
  en: ["First study", "Workbench did not confirm the study page."],
  zh: ["首次研究", "工作台未确认打开研究页。"],
  ja: ["初めての解析", "Workbench で解析画面を確認できませんでした。"],
  es: ["Primer estudio", "Workbench no confirmó la apertura del estudio."],
  ar: ["الدراسة الأولى", "لم يؤكد Workbench فتح الدراسة."],
  bn: ["প্রথম গবেষণা", "Workbench গবেষণা পৃষ্ঠা খোলার নিশ্চয়তা দেয়নি।"],
  cs: ["První studie", "Workbench nepotvrdil otevření studie."],
  da: ["Første studie", "Workbench bekræftede ikke åbningen af studiet."],
  de: ["Erste Studie", "Workbench hat die Studienansicht nicht bestätigt."],
  el: ["Πρώτη μελέτη", "Το Workbench δεν επιβεβαίωσε το άνοιγμα της μελέτης."],
  fa: ["اولین مطالعه", "Workbench باز شدن صفحه مطالعه را تأیید نکرد."],
  fi: ["Ensimmäinen tutkimus", "Workbench ei vahvistanut tutkimuksen avaamista."],
  fr: ["Première étude", "Workbench n’a pas confirmé l’ouverture de l’étude."],
  he: ["מחקר ראשון", "Workbench לא אישר את פתיחת המחקר."],
  hi: ["पहला अध्ययन", "Workbench ने अध्ययन खुलने की पुष्टि नहीं की।"],
  id: ["Studi pertama", "Workbench belum mengonfirmasi pembukaan studi."],
  it: ["Primo studio", "Workbench non ha confermato l’apertura dello studio."],
  ko: ["첫 연구", "Workbench에서 연구 화면 열기를 확인하지 못했습니다."],
  ms: ["Kajian pertama", "Workbench tidak mengesahkan pembukaan kajian."],
  nl: ["Eerste studie", "Workbench heeft het openen van de studie niet bevestigd."],
  no: ["Første studie", "Workbench bekreftet ikke åpningen av studien."],
  pl: ["Pierwsze badanie", "Workbench nie potwierdził otwarcia badania."],
  "pt-BR": ["Primeiro estudo", "O Workbench não confirmou a abertura do estudo."],
  ro: ["Primul studiu", "Workbench nu a confirmat deschiderea studiului."],
  ru: ["Первое исследование", "Workbench не подтвердил открытие исследования."],
  sv: ["Första studien", "Workbench bekräftade inte att studien öppnades."],
  sw: ["Utafiti wa kwanza", "Workbench haijathibitisha kufungua utafiti."],
  ta: ["முதல் ஆய்வு", "ஆய்வு திறந்ததை Workbench உறுதிசெய்யவில்லை."],
  th: ["การศึกษาแรก", "Workbench ไม่ได้ยืนยันการเปิดหน้าการศึกษา"],
  tr: ["İlk çalışma", "Workbench çalışmanın açıldığını doğrulamadı."],
  uk: ["Перше дослідження", "Workbench не підтвердив відкриття дослідження."],
  ur: ["پہلی تحقیق", "Workbench نے تحقیق کھلنے کی تصدیق نہیں کی۔"],
  vi: ["Nghiên cứu đầu tiên", "Workbench không xác nhận đã mở nghiên cứu."],
  "zh-TW": ["首次研究", "工作台未確認開啟研究頁。"],
};

type CreatePayload = { path: string; parentPath: string; name: string };
type Target = { valid: true; payload: CreatePayload } | { valid: false; field: "name" | "directory" };
type CreationContext = {
  invokeTauri: (command: string, payload?: Record<string, unknown>) => Promise<unknown>;
  runActionWithOptions: (action: string, options: { skipConfirmation: boolean; bundleCreate: CreatePayload }) => Promise<HubActionOutcome>;
  setProjectBundlePath: (path: string) => void;
  showBundleTools: () => void;
  showLocalRuntime: (restart: boolean) => void;
  showStudyHome: () => void;
  language: () => string;
  isBusy: () => boolean;
};

export function bundleCreationTarget(directory: string, inputName: string): Target {
  const name = inputName.trim().replace(/\.kyuubiki$/iu, "");
  const stem = name.split(".")[0];
  if (!name || new TextEncoder().encode(name).length > 200 || /[. ]$/u.test(name)
    || /[\x00-\x1f\x7f-\x9f/\\:*?"<>|]/u.test(name) || /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/iu.test(stem)) {
    return { valid: false, field: "name" };
  }
  const parentPath = directory;
  const absolute = parentPath.startsWith("/") || /^[a-z]:[\\/]/iu.test(parentPath)
    || /^\\\\[^\\/]+[\\/][^\\/]+/u.test(parentPath);
  if (!absolute || /[\x00-\x1f\x7f-\x9f]/u.test(parentPath)) return { valid: false, field: "directory" };
  const windowsPath = !parentPath.startsWith("/");
  const separator = windowsPath && parentPath.includes("\\") ? "\\" : "/";
  const parent = parentPath.replace(windowsPath ? /[\\/]+$/u : /\/+$/u, "");
  const path = `${parent}${separator}${name}.kyuubiki`;
  return { valid: true, payload: { path, parentPath, name } };
}

export function renderBundleCreationCopy(language: string): void {
  const study = document.getElementById("home-first-research");
  if (study) {
    study.textContent = (studyCopy[language] ?? studyCopy.en)[0];
    study.title = firstStudyGuidance(language).local;
    const again = document.getElementById("runtime-first-study");
    if (again) again.textContent = study.textContent + " →";
    const message = document.querySelector<HTMLElement>("#home-project-feedback [data-study]");
    if (message) renderStudyFeedback(message, language);
  }
  const copy = bundleCreationCopy(language);
  document.querySelectorAll<HTMLElement>("[data-bundle-copy]").forEach((element) => {
    const value = copy[element.dataset.bundleCopy as keyof BundleCreationCopy];
    if (value) element.textContent = value;
  });
}

function renderStudyFeedback(message: HTMLElement, language: string) {
  const t = firstStudyGuidance(language);
  const [title, failed] = studyCopy[language] ?? studyCopy.en;
  const restart = message.dataset.study === "study:identity";
  const section = document.getElementById(restart ? "nav-deploy" : "nav-runtimes")?.textContent?.trim();
  const action = document.getElementById(restart ? "deploy-action-restart" : "hero-start-local")?.textContent?.trim();
  const link = message.parentElement?.querySelector("button");
  if (link) {
    link.hidden = !restart && message.dataset.study !== "study:unreachable";
    link.textContent = link.hidden ? "" : section || "Hub";
  }
  switch (message.dataset.study) {
    case "checking": message.textContent = t.local + " · " + t.pending; break;
    case "ready": message.textContent = "Workbench → " + title + " → " + t.run; break;
    case "study:unreachable":
    case "study:identity":
      message.textContent = (restart ? t.identity : t.offline) + " " +
        ["Hub", section, action, title].filter(Boolean).join(" → ");
      break;
    case "study:busy": message.textContent = t.busy; break;
    case "study:capability":
    case "study:configuration": message.textContent = t.repair; break;
    case "study:blocked":
    case "study:unverified": message.textContent = t.blocked; break;
    default: message.textContent = failed;
  }
}

export function bindHubBundleCreation(context: CreationContext) {
  const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const dialog = get<HTMLDialogElement>("bundle-create-dialog");
  const form = get<HTMLFormElement>("bundle-create-form");
  const name = get<HTMLInputElement>("bundle-create-name");
  const directory = get<HTMLInputElement>("bundle-create-directory");
  const target = get<HTMLOutputElement>("bundle-create-target");
  const targetDetails = get<HTMLDetailsElement>("bundle-target-details");
  const error = get<HTMLParagraphElement>("bundle-create-error");
  const submitButton = get<HTMLButtonElement>("bundle-create-submit");
  const browse = get<HTMLButtonElement>("bundle-create-browse");
  const openButton = get<HTMLButtonElement>("bundles-action-browse");
  const newButton = get<HTMLButtonElement>("bundles-action-create");
  const homeCreate = get<HTMLButtonElement>("home-project-create");
  const homeOpen = get<HTMLButtonElement>("home-project-open");
  const homeFeedback = get<HTMLParagraphElement>("home-project-feedback");
  const cancel = get<HTMLButtonElement>("bundle-create-cancel");
  const feedback = get<HTMLParagraphElement>("bundle-feedback");
  let pending = false;
  let choosing = false;
  let opener = newButton;
  const copy = () => bundleCreationCopy(context.language());

  function showError(message: string) {
    error.textContent = message;
    error.hidden = !message;
  }

  function update() {
    const next = bundleCreationTarget(directory.value, name.value);
    target.textContent = next.valid ? next.payload.path : "";
    targetDetails.hidden = !next.valid;
    submitButton.disabled = pending || choosing || context.isBusy() || !next.valid;
    name.disabled = directory.disabled = cancel.disabled = pending || choosing;
    browse.disabled = pending || choosing;
    name.setAttribute("aria-invalid", String(!next.valid && next.field === "name" && Boolean(name.value)));
    directory.setAttribute("aria-invalid", String(!next.valid && next.field === "directory" && Boolean(directory.value)));
    return next;
  }

  function edit() {
    const next = update();
    const invalidInput = !next.valid && (next.field === "name" ? name.value : directory.value);
    showError(invalidInput ? copy().invalid : "");
  }

  function open(button: HTMLButtonElement) {
    if (context.isBusy() || pending || choosing) return;
    opener = button;
    targetDetails.open = false;
    homeFeedback.textContent = "";
    if (!directory.value) {
      const active = get<HTMLInputElement>("project-bundle-path").value;
      const slash = active.startsWith("/") ? active.lastIndexOf("/")
        : Math.max(active.lastIndexOf("/"), active.lastIndexOf("\\"));
      if (slash >= 0) directory.value = active.slice(0, slash + 1);
    }
    showError("");
    update();
    dialog.showModal();
    name.focus();
  }

  function close() {
    if (!pending && !choosing) {
      dialog.close();
      opener.focus();
    }
  }

  function selectBundle(path: string, fromHome: boolean) {
    context.setProjectBundlePath(path);
    if (fromHome) context.showBundleTools();
    feedback.dataset.bundleCopy = "ready";
    feedback.textContent = copy().ready;
    if (fromHome) get<HTMLButtonElement>("bundles-action-inspect").focus();
  }

  function selectRecent(path: string) {
    if (pending || choosing || context.isBusy() || !path.trim()) return;
    homeFeedback.textContent = "";
    selectBundle(path, true);
  }

  async function pick(kind: "directory" | "bundle", fromHome = false) {
    if (pending || choosing || context.isBusy()) return;
    choosing = true;
    openButton.disabled = homeOpen.disabled = true;
    if (fromHome) homeFeedback.textContent = "";
    update();
    let navigated = false;
    try {
      const path = await context.invokeTauri("project_bundle_pick_path", {
        payload: { kind, initialPath: kind === "directory" ? directory.value : get<HTMLInputElement>("project-bundle-path").value },
      });
      if (path === null || path === undefined) return;
      if (typeof path !== "string" || !path.trim()) throw new Error("Invalid native path chooser response");
      if (kind === "directory") {
        directory.value = path;
        showError("");
      } else {
        selectBundle(path, fromHome);
        navigated = fromHome;
      }
    } catch (failure) {
      const message = String(failure);
      if (kind === "directory") showError(message);
      else if (fromHome) homeFeedback.textContent = message;
      else {
        delete feedback.dataset.bundleCopy;
        feedback.textContent = message;
      }
    } finally {
      choosing = false;
      openButton.disabled = homeOpen.disabled = false;
      update();
      if (!navigated) (kind === "directory" ? browse : fromHome ? homeOpen : openButton).focus();
    }
  }

  async function submit() {
    if (!dialog.open || pending || choosing) return;
    const next = update();
    if (!next.valid) {
      showError(copy().invalid);
      (next.field === "name" ? name : directory).focus();
      return;
    }
    if (context.isBusy()) return;
    pending = true;
    showError("");
    update();
    try {
      // This explicit form submission confirms the previewed target once. The
      // same guarded, audited action remains available to PWDT with a raw path.
      const outcome = await context.runActionWithOptions("project-create", {
        skipConfirmation: true, bundleCreate: next.payload,
      });
      if (outcome.status !== "completed") {
        showError(get<HTMLElement>("project-bundle-output").textContent || outcome.status);
        return;
      }
      feedback.dataset.bundleCopy = "ready";
      feedback.textContent = copy().ready;
      get<HTMLDetailsElement>("bundle-result-details").open = false;
      dialog.close();
      name.value = "";
      if (opener === homeCreate) context.showBundleTools();
      get<HTMLButtonElement>("bundles-action-inspect").focus();
    } catch (failure) {
      showError(String(failure));
    } finally {
      pending = false;
      update();
    }
  }

  name.addEventListener("input", edit);
  const study = get<HTMLButtonElement>("home-first-research");
  const again = get<HTMLButtonElement>("runtime-first-study");
  async function launchStudy() {
    if (context.isBusy() || pending || choosing || study.disabled) return;
    if (again) again.hidden = true;
    study.disabled = true;
    study.setAttribute("aria-busy", "true");
    const message = document.createElement("span");
    const services = document.createElement("button");
    services.type = "button";
    services.addEventListener("click", () => {
      if (services.hidden || study.disabled) return;
      context.showLocalRuntime(message.dataset.study === "study:identity");
    });
    homeFeedback.replaceChildren(message, services);
    const announce = (code: string) => {
      if (message.parentElement !== homeFeedback) return;
      message.dataset.study = code;
      renderStudyFeedback(message, context.language());
    };
    announce("checking");
    try {
      const receipt = await context.invokeTauri("launch_workbench_gui", { view: "first-research" });
      if (receipt !== "first-research") throw new Error("handoff:unconfirmed");
      announce("ready");
    } catch (error) {
      const code = error instanceof Error ? error.message : String(error);
      announce(/^study:[a-z]{1,24}$/.test(code) ? code : "unconfirmed");
    } finally {
      study.disabled = false;
      study.removeAttribute("aria-busy");
    }
  }
  study?.addEventListener("click", launchStudy);
  again?.addEventListener("click", () => {
    if (context.isBusy() || pending || choosing || study.disabled) return;
    context.showStudyHome();
    void launchStudy();
  });
  directory.addEventListener("input", edit);
  newButton.addEventListener("click", () => open(newButton));
  homeCreate.addEventListener("click", () => open(homeCreate));
  homeOpen.addEventListener("click", () => void pick("bundle", true));
  cancel.addEventListener("click", close);
  browse.addEventListener("click", () => void pick("directory"));
  openButton.addEventListener("click", () => void pick("bundle"));
  dialog.addEventListener("cancel", (event) => { event.preventDefault(); close(); });
  form.addEventListener("submit", (event) => { event.preventDefault(); void submit(); });
  return { submit, selectRecent };
}
