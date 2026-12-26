// Offline suggestions, not account entitlements. Choosing a row never makes
// a network request or authorizes a provider. Keep protocol apart from brand.
export type ModelProtocol = "chat" | "responses" | "ollama";
export type ModelProvider = Readonly<{
  id: string;
  label: string;
  base: string;
  protocols: readonly ModelProtocol[];
  jsonMode?: "prompt" | "json_object";
  models: readonly string[];
}>;

const cloud: readonly ModelProvider[] = [
  { id: "anthropic", label: "Anthropic · Claude", base: "https://api.anthropic.com/v1",
    protocols: ["chat"], jsonMode: "prompt", models: ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-6"] },
  { id: "deepseek", label: "DeepSeek", base: "https://api.deepseek.com",
    protocols: ["chat"], models: ["deepseek-flash", "deepseek-v4-pro"] },
  { id: "google", label: "Google · Gemini", base: "https://generativelanguage.googleapis.com/v1beta/openai",
    protocols: ["chat"], models: ["gemini-helium", "gemini-4-neon", "gemini-4-hydrogen"] },
  { id: "mistral", label: "Mistral AI", base: "https://api.mistral.ai/v1",
    protocols: ["chat"], models: ["mistral-small-latest", "mistral-large-latest"] },
  { id: "moonshot", label: "Moonshot · Kimi", base: "https://api.moonshot.ai/v1",
    protocols: ["chat"], models: ["kimi-k3.1-pro", "kimi-k3.1-pro-highspeed"] },
  { id: "openai", label: "OpenAI", base: "https://api.openai.com/v1",
    protocols: ["chat", "responses"], models: ["gpt-4.1-mini", "gpt-4.1", "gpt-4.1-nano", "gpt-5", "gpt-6.3-astra"] },
];

export function providerDirectory(surface: "hub" | "workbench"): readonly ModelProvider[] {
  const native = surface === "hub";
  return [
    ...cloud,
    { id: "lmstudio", label: "LM Studio", base: "http://127.0.0.1:1234/v1",
      protocols: ["chat"], models: [] },
    { id: "ollama", label: "Ollama", base: "http://127.0.0.1:11434" + (native ? "" : "/v1"),
      protocols: [native ? "ollama" : "chat"], models: ["qwen2.5:0.5b", "qwen2.5:1.5b", "qwen2.5:7b"] },
  ];
}

export function providerAt(directory: readonly ModelProvider[], protocol: ModelProtocol, base: string) {
  if (!base || /[?#@\\]/.test(base)) return;
  const path = { chat: "/chat/completions", responses: "/responses", ollama: "/api/chat" }[protocol];
  let url: string;
  try { url = new URL(base).href.replace(/\/+$/u, ""); } catch { return; }
  return directory.find(p => p.protocols.includes(protocol) &&
    (url === p.base || url === p.base + path));
}

// Some chat bridges reject json_object. Use the prompt there, without a
// second billable attempt; both paths still validate the reply locally.
export function chatJsonOptions(endpoint: string) {
  return providerAt(cloud, "chat", endpoint)?.jsonMode === "prompt"
    ? {}
    : { response_format: { type: "json_object" } };
}

export function modelOptions(provider: ModelProvider | undefined, saved = ""): readonly string[] {
  if (!provider) return [];
  return saved && !provider.models.includes(saved) ? [saved, ...provider.models] : provider.models;
}

const copy: Record<string, readonly [string, string, string, string]> = {
  en: ["Provider", "Select provider", "Select model", "Custom…"],
  zh: ["模型厂商", "选择厂商", "选择模型", "自定义…"],
  "zh-tw": ["模型供應商", "選擇供應商", "選擇模型", "自訂…"],
  ja: ["プロバイダー", "提供元を選択", "モデルを選択", "カスタム…"],
  ko: ["공급자", "공급자 선택", "모델 선택", "직접 입력…"],
  es: ["Proveedor", "Elegir proveedor", "Elegir modelo", "Personalizado…"],
  fr: ["Fournisseur", "Choisir un fournisseur", "Choisir un modèle", "Personnalisé…"],
  de: ["Anbieter", "Anbieter wählen", "Modell wählen", "Benutzerdefiniert…"],
  it: ["Fornitore", "Scegli fornitore", "Scegli modello", "Personalizzato…"],
  "pt-br": ["Provedor", "Escolher provedor", "Escolher modelo", "Personalizado…"],
  nl: ["Aanbieder", "Kies aanbieder", "Kies model", "Aangepast…"],
  sv: ["Leverantör", "Välj leverantör", "Välj modell", "Anpassad…"],
  no: ["Leverandør", "Velg leverandør", "Velg modell", "Egendefinert…"],
  da: ["Udbyder", "Vælg udbyder", "Vælg model", "Brugerdefineret…"],
  fi: ["Palveluntarjoaja", "Valitse tarjoaja", "Valitse malli", "Mukautettu…"],
  cs: ["Poskytovatel", "Vybrat poskytovatele", "Vybrat model", "Vlastní…"],
  pl: ["Dostawca", "Wybierz dostawcę", "Wybierz model", "Własny…"],
  ro: ["Furnizor", "Alege furnizorul", "Alege modelul", "Personalizat…"],
  tr: ["Sağlayıcı", "Sağlayıcı seç", "Model seç", "Özel…"],
  el: ["Πάροχος", "Επιλογή παρόχου", "Επιλογή μοντέλου", "Προσαρμογή…"],
  id: ["Penyedia", "Pilih penyedia", "Pilih model", "Kustom…"],
  ms: ["Penyedia", "Pilih penyedia", "Pilih model", "Tersuai…"],
  ru: ["Поставщик", "Выберите поставщика", "Выберите модель", "Свой вариант…"],
  uk: ["Постачальник", "Виберіть постачальника", "Виберіть модель", "Власний варіант…"],
  ar: ["المزوّد", "اختر المزوّد", "اختر النموذج", "مخصّص…"],
  he: ["ספק", "בחירת ספק", "בחירת מודל", "מותאם אישית…"],
  fa: ["ارائه‌دهنده", "انتخاب ارائه‌دهنده", "انتخاب مدل", "سفارشی…"],
  ur: ["فراہم کنندہ", "فراہم کنندہ چنیں", "ماڈل چنیں", "حسبِ ضرورت…"],
  vi: ["Nhà cung cấp", "Chọn nhà cung cấp", "Chọn mô hình", "Tùy chỉnh…"],
  sw: ["Mtoa huduma", "Chagua mtoa huduma", "Chagua modeli", "Maalumu…"],
  hi: ["प्रदाता", "प्रदाता चुनें", "मॉडल चुनें", "कस्टम…"],
  bn: ["প্রদানকারী", "প্রদানকারী বাছুন", "মডেল বাছুন", "কাস্টম…"],
  ta: ["வழங்குநர்", "வழங்குநரைத் தேர்ந்தெடு", "மாதிரியைத் தேர்ந்தெடு", "தனிப்பயன்…"],
  th: ["ผู้ให้บริการ", "เลือกผู้ให้บริการ", "เลือกโมเดล", "กำหนดเอง…"],
};

export function providerCopy(language = "en") {
  const tag = language.toLowerCase().replace("_", "-");
  const locale = [tag, tag.split("-")[0]].find(key => Object.hasOwn(copy, key)) ?? "en";
  const [provider, chooseProvider, chooseModel, custom] = copy[locale];
  return { provider, chooseProvider, chooseModel, custom };
}
