export function projectOperatorCopy(language: string) {
  const locale = Object.hasOwn(operatorReceiptLabelsByLocale, language) ? language
    : language.startsWith("zh") ? "zh" : language.startsWith("ja") ? "ja" : "en";
  const receiptLabels = operatorReceiptLabelsByLocale[locale];
  if (language.startsWith("zh")) return {
    title: "项目算子", intro: "安装、项目启用、Agent 执行分别确认。启用记录保存在本机，固定版本和摘要；不是商店收藏，也不会启动或重配 Agent。",
    refresh: "核验本机安装", choose: "选择算子包", enable: "在此项目启用", disable: "在此项目停用", enabled: "已启用的包", empty: "此项目尚未启用算子包。",
    ...receiptLabels,
    confirm: "确认更改当前项目的算子启用记录？不会卸载包、加载动态库或停止正在执行的任务。", project: "请先选择项目。", desktop: "需要桌面版及已更新的配套 Installer。",
    ready: "已核验，可准备任务", changed: "包缺失或内容已变化，禁止准备任务", operator: "执行算子", input: "输入 JSON", config: "配置 JSON", endpoint: "目标 Agent（host:port）",
    prepare: "核验并准备任务", run: "提交到 Agent", export: "导出 TaskIR", check: "查询原任务", ack: "确认结果并解除占位", pending: "待确认任务（当前控制通道）",
    runConfirm: "这将执行已启用包中的原生算子代码。确认已信任该包，并在指定 Agent 执行一次？断线不会自动重跑。",
    route: "此入口目前只支持直连 / Mesh 控制模式，且指定 Agent 必须已配置算子库和持久任务存储。不会借用商店账号权限或自动切换模式。",
    root: "供本机 Agent 配置的算子库根目录（不会自动修改）", recovery: "中断或结果不明时，只查询原任务。刷新页面后也可在系统的任务恢复面板找回；不得直接重跑。",
    stale: "页面、项目或控制配置已变化，未继续派发。", prepared: "任务已准备，尚未执行。", error: "操作未确认，请刷新核验或查询原任务。不要把超时当成未执行。",
  };
  if (language.startsWith("ja")) return {
    title: "プロジェクト演算子", intro: "インストール、有効化、Agent 実行は別々に確認します。固定バージョンとハッシュを本機に保存します。Agent の起動や設定変更は行いません。",
    refresh: "インストールを検証", choose: "パッケージを選択", enable: "このプロジェクトで有効化", disable: "このプロジェクトで無効化", enabled: "有効なパッケージ", empty: "有効なパッケージはありません。",
    ...receiptLabels,
    confirm: "プロジェクトの有効化記録を変更しますか？アンインストール、ライブラリ読込、実行中タスクの停止は行いません。", project: "プロジェクトを選択してください。", desktop: "更新済み Installer を備えたデスクトップ版が必要です。",
    ready: "検証済み・タスク準備可能", changed: "パッケージが不在または変更されています", operator: "演算子", input: "入力 JSON", config: "設定 JSON", endpoint: "対象 Agent（host:port）",
    prepare: "検証してタスクを準備", run: "Agent に送信", export: "TaskIR を出力", check: "元のタスクを照会", ack: "結果を確認して予約解除", pending: "未確認タスク（現在の制御経路）",
    runConfirm: "信頼したパッケージのネイティブコードを対象 Agent で一度実行しますか？切断後の自動再実行はありません。",
    route: "直結 / Mesh モード専用です。Agent に演算子ライブラリと永続タスクストアの設定が必要です。ストアの認証や自動モード切替は使いません。",
    root: "本機 Agent 用ライブラリのルート（自動変更なし）", recovery: "不明な結果は元のタスクを照会してください。再読込後はシステムの復旧パネルから確認できます。再送しないでください。",
    stale: "ページ、プロジェクト、制御設定が変わったため送信しませんでした。", prepared: "準備済み・未実行。", error: "未確認です。再検証または元のタスクを照会してください。タイムアウトは未実行を意味しません。",
  };
  return {
    title: "Project operators", intro: "Confirm installation, project enablement and Agent execution separately. Exact versions and hashes are saved on this device. Enabling never starts or reconfigures an Agent.",
    refresh: "Verify local installations", choose: "Choose a package", enable: "Enable in this project", disable: "Disable in this project", enabled: "Enabled packages", empty: "No operator package enabled in this project.",
    ...receiptLabels,
    confirm: "Change this project's enablement record? This will not uninstall, load libraries or stop running tasks.", project: "Select a project first.", desktop: "Requires the desktop app and an updated companion Installer.",
    ready: "Verified, ready to prepare", changed: "Missing or changed package; preparation blocked", operator: "Operator", input: "Input JSON", config: "Config JSON", endpoint: "Target Agent (host:port)",
    prepare: "Verify and prepare task", run: "Submit to Agent", export: "Export TaskIR", check: "Inspect original task", ack: "Acknowledge result and release reservation", pending: "Pending tasks (current control channel)",
    runConfirm: "Run native code from this trusted package once on the specified Agent? Connection loss will not trigger automatic replay.",
    route: "Direct / Mesh control mode only. The target Agent must already have its package library and durable execution store configured. No store credentials or automatic mode switching.",
    root: "Package root for local Agent configuration (not changed automatically)", recovery: "Inspect the original task when interrupted or uncertain. After reload, the System recovery panel can recover it. Do not resubmit.",
    stale: "Page, project or control settings changed; dispatch was not continued.", prepared: "Task prepared, not executed.", error: "Operation unconfirmed. Refresh verification or inspect the original task. A timeout does not mean nothing executed.",
  };
}

export function projectDeploymentCopy(language: string) {
  if (language.startsWith("zh")) return {
    inspect: "核验目标 Agent", deploy: "部署 / 继续上传", abort: "清理未完成上传",
    confirm: "将已启用的原生包发送到指定 Agent？不会覆盖冲突版本、重启 Agent 或自动执行。",
    abortConfirm: "清理目标 Agent 上这个包的未完成上传？已安装的包、其他上传和研究任务不会删除。",
    missing: "目标缺包", uploading: "上传中", installed_restart_required: "已安装，待受管重启后重新核验",
    ready: "目标已加载匹配版本，可执行",
    activation_failed: "包已安装，但外部算子宿主加载失败。请查看 Agent 本机日志，通过 Installer 停服修复后重启核验；不要重复上传或执行。",
    version_conflict: "版本或内容冲突：保留目标原包。请通过 Installer 明确停服更换，不会自动覆盖。",
  };
  if (language.startsWith("ja")) return {
    inspect: "Agent を検証", deploy: "配備 / 転送再開", abort: "未完了転送を削除",
    confirm: "対象 Agent に送信しますか？競合の上書き、再起動、自動実行は行いません。",
    abortConfirm: "このパッケージの未完了転送だけを削除しますか？インストール済みのコード、他の転送、研究タスクは保持します。",
    missing: "パッケージなし", uploading: "転送中", installed_restart_required: "インストール済み。管理された再起動後に再検証",
    ready: "一致するバージョンを読込済み",
    activation_failed: "インストール済みですが、外部演算子ホストの読込に失敗しました。Agent のローカルログを確認し、Installer で停止・修復・再起動後に再検証してください。再送・実行しないでください。",
    version_conflict: "バージョンまたは内容が競合しています。既存のパッケージを保持します。Installer で明示的に停止・交換してください。",
  };
  return {
    inspect: "Verify target Agent", deploy: "Deploy / resume upload", abort: "Clean incomplete upload",
    confirm: "Send this enabled native package to the target Agent? No conflict replacement, restart or automatic execution.",
    abortConfirm: "Remove only this package's incomplete upload on the target Agent? Installed packages, other uploads and research tasks will be retained.",
    missing: "Package missing", uploading: "Uploading", installed_restart_required: "Installed; managed restart and verification required",
    ready: "Matching version loaded, ready to execute",
    activation_failed: "Installed, but the external operator host failed to load. Check local Agent logs; stop and repair through Installer, restart, then verify. Do not reupload or execute.",
    version_conflict: "Version or content conflict. Existing package retained. Use Installer for an explicit stopped replacement; never overwrite automatically.",
  };
}

type OperatorReceiptLabels = {
  unchecked: string; nonePending: string; receipt: string; raw: string; invalidDraft: string;
};

const operatorReceiptLabelsByLocale: Record<string, OperatorReceiptLabels> = {
  en: {
    unchecked: "Project bindings have not been checked for this platform.",
    nonePending: "No pending operator tasks on this channel.",
    receipt: "Execution receipt", raw: "Receipt details",
    invalidDraft: "Enter a valid JSON object with straight double quotes and finite numbers. This draft has not been submitted.",
  },
  zh: {
    unchecked: "尚未核验此平台的项目绑定。",
    nonePending: "当前通道没有待确认算子任务。",
    receipt: "执行回执", raw: "回执详情",
    invalidDraft: "请输入有效的 JSON 对象，使用英文双引号和有限数值。此草稿尚未提交。",
  },
  "zh-TW": {
    unchecked: "尚未驗證此平台的專案綁定。",
    nonePending: "此通道沒有待確認的算子工作。",
    receipt: "執行回條", raw: "回條詳情",
    invalidDraft: "請輸入有效的 JSON 物件，使用半形雙引號與有限數值。尚未送出草稿。",
  },
  ja: {
    unchecked: "この対象のプロジェクト設定は未確認です。",
    nonePending: "この経路に確認待ちのタスクはありません。",
    receipt: "実行結果", raw: "結果の詳細",
    invalidDraft: "半角の二重引用符と有限の数値を使って、有効な JSON オブジェクトを入力してください。この下書きは未送信です。",
  },
  es: {
    unchecked: "Aún no se han verificado los vínculos del proyecto en esta plataforma.",
    nonePending: "No hay tareas de operadores pendientes en este canal.",
    receipt: "Comprobante de ejecución", raw: "Detalles del comprobante",
    invalidDraft: "Introduce un objeto JSON válido con comillas dobles rectas y números finitos. El borrador no se ha enviado.",
  },
  ar: {
    unchecked: "لم يتم التحقق من ارتباطات المشروع على هذه المنصة بعد.",
    nonePending: "لا توجد مهام مشغلات بانتظار التأكيد على هذه القناة.",
    receipt: "إيصال التنفيذ", raw: "تفاصيل الإيصال",
    invalidDraft: "أدخل كائن JSON صالحًا بعلامات اقتباس مزدوجة مستقيمة وأعداد منتهية. لم تُرسل المسودة.",
  },
  bn: {
    unchecked: "এই প্ল্যাটফর্মে প্রকল্পের সংযোগ এখনও যাচাই করা হয়নি।",
    nonePending: "এই চ্যানেলে নিশ্চিত করার মতো কোনো অপারেটর কাজ নেই।",
    receipt: "নির্বাহের রসিদ", raw: "রসিদের বিবরণ",
    invalidDraft: "সোজা দ্বৈত উদ্ধৃতি চিহ্ন ও সসীম সংখ্যা দিয়ে বৈধ JSON অবজেক্ট লিখুন। খসড়া পাঠানো হয়নি।",
  },
  cs: {
    unchecked: "Vazby projektu pro tuto platformu ještě nebyly ověřeny.",
    nonePending: "Na tomto kanálu nečekají žádné úlohy operátorů na potvrzení.",
    receipt: "Potvrzení o provedení", raw: "Podrobnosti potvrzení",
    invalidDraft: "Zadejte platný objekt JSON s rovnými dvojitými uvozovkami a konečnými čísly. Koncept nebyl odeslán.",
  },
  da: {
    unchecked: "Projektets tilknytninger er ikke kontrolleret for denne platform endnu.",
    nonePending: "Ingen operatoropgaver afventer bekræftelse på denne kanal.",
    receipt: "Kørselskvittering", raw: "Kvitteringsoplysninger",
    invalidDraft: "Angiv et gyldigt JSON-objekt med lige dobbelte anførselstegn og endelige tal. Kladden er ikke sendt.",
  },
  de: {
    unchecked: "Die Projektbindungen für diese Plattform wurden noch nicht geprüft.",
    nonePending: "Auf diesem Kanal warten keine Operatoraufgaben auf Bestätigung.",
    receipt: "Ausführungsbeleg", raw: "Belegdetails",
    invalidDraft: "Ein gültiges JSON-Objekt mit geraden doppelten Anführungszeichen und endlichen Zahlen eingeben. Der Entwurf wurde nicht gesendet.",
  },
  el: {
    unchecked: "Οι συνδέσεις του έργου δεν έχουν ελεγχθεί για αυτή την πλατφόρμα.",
    nonePending: "Δεν εκκρεμούν εργασίες τελεστών σε αυτό το κανάλι.",
    receipt: "Απόδειξη εκτέλεσης", raw: "Στοιχεία απόδειξης",
    invalidDraft: "Εισαγάγετε έγκυρο αντικείμενο JSON με ίσια διπλά εισαγωγικά και πεπερασμένους αριθμούς. Το πρόχειρο δεν στάλθηκε.",
  },
  fa: {
    unchecked: "اتصال‌های پروژه در این سکو هنوز بررسی نشده‌اند.",
    nonePending: "هیچ کار عملگری در این کانال منتظر تأیید نیست.",
    receipt: "رسید اجرا", raw: "جزئیات رسید",
    invalidDraft: "یک شیء JSON معتبر با نقل‌قول دوتایی مستقیم و عددهای متناهی وارد کنید. پیش‌نویس ارسال نشده است.",
  },
  fi: {
    unchecked: "Projektin sidoksia ei ole vielä tarkistettu tällä alustalla.",
    nonePending: "Tällä kanavalla ei ole vahvistusta odottavia operaattoritehtäviä.",
    receipt: "Suorituskuittaus", raw: "Kuittauksen tiedot",
    invalidDraft: "Anna kelvollinen JSON-objekti, jossa on suorat lainausmerkit ja äärelliset luvut. Luonnosta ei lähetetty.",
  },
  fr: {
    unchecked: "Les liaisons du projet n’ont pas encore été vérifiées pour cette plateforme.",
    nonePending: "Aucune tâche d’opérateur en attente sur ce canal.",
    receipt: "Reçu d’exécution", raw: "Détails du reçu",
    invalidDraft: "Saisissez un objet JSON valide avec des guillemets doubles droits et des nombres finis. Le brouillon n’a pas été envoyé.",
  },
  he: {
    unchecked: "קישורי הפרויקט טרם נבדקו עבור פלטפורמה זו.",
    nonePending: "אין בערוץ זה משימות אופרטור הממתינות לאישור.",
    receipt: "אישור ביצוע", raw: "פרטי האישור",
    invalidDraft: "יש להזין אובייקט JSON תקין עם מירכאות כפולות ישרות ומספרים סופיים. הטיוטה לא נשלחה.",
  },
  hi: {
    unchecked: "इस प्लेटफ़ॉर्म पर प्रोजेक्ट के बंधनों की अभी जाँच नहीं हुई है।",
    nonePending: "इस चैनल में किसी ऑपरेटर कार्य की पुष्टि बाकी नहीं है।",
    receipt: "निष्पादन रसीद", raw: "रसीद का विवरण",
    invalidDraft: "सीधे दोहरे उद्धरण चिह्न और परिमित संख्याओं वाला वैध JSON ऑब्जेक्ट दें। मसौदा नहीं भेजा गया।",
  },
  id: {
    unchecked: "Ikatan proyek untuk platform ini belum diperiksa.",
    nonePending: "Tidak ada tugas operator yang menunggu konfirmasi di kanal ini.",
    receipt: "Bukti eksekusi", raw: "Detail bukti",
    invalidDraft: "Masukkan objek JSON yang valid dengan tanda petik ganda lurus dan angka berhingga. Draf belum dikirim.",
  },
  it: {
    unchecked: "I collegamenti del progetto non sono ancora stati verificati per questa piattaforma.",
    nonePending: "Nessuna attività degli operatori in attesa su questo canale.",
    receipt: "Ricevuta di esecuzione", raw: "Dettagli della ricevuta",
    invalidDraft: "Inserisci un oggetto JSON valido con virgolette doppie dritte e numeri finiti. La bozza non è stata inviata.",
  },
  ko: {
    unchecked: "이 플랫폼의 프로젝트 연결을 아직 확인하지 않았습니다.",
    nonePending: "이 채널에 확인 대기 중인 연산자 작업이 없습니다.",
    receipt: "실행 확인서", raw: "확인서 세부 정보",
    invalidDraft: "곧은 큰따옴표와 유한한 숫자를 사용해 올바른 JSON 객체를 입력하세요. 초안은 전송되지 않았습니다.",
  },
  ms: {
    unchecked: "Pautan projek untuk platform ini belum disemak.",
    nonePending: "Tiada tugas operator yang menunggu pengesahan pada saluran ini.",
    receipt: "Resit pelaksanaan", raw: "Butiran resit",
    invalidDraft: "Masukkan objek JSON yang sah dengan tanda petik dua lurus dan nombor terhingga. Draf belum dihantar.",
  },
  nl: {
    unchecked: "De projectkoppelingen zijn nog niet gecontroleerd voor dit platform.",
    nonePending: "Op dit kanaal wachten geen operatortaken op bevestiging.",
    receipt: "Uitvoeringsbewijs", raw: "Gegevens van het bewijs",
    invalidDraft: "Voer een geldig JSON-object in met rechte dubbele aanhalingstekens en eindige getallen. Het concept is niet verzonden.",
  },
  no: {
    unchecked: "Prosjektkoblingene er ikke kontrollert for denne plattformen ennå.",
    nonePending: "Ingen operatøroppgaver venter på bekreftelse i denne kanalen.",
    receipt: "Kjøringskvittering", raw: "Kvitteringsdetaljer",
    invalidDraft: "Angi et gyldig JSON-objekt med rette doble anførselstegn og endelige tall. Utkastet er ikke sendt.",
  },
  pl: {
    unchecked: "Nie sprawdzono jeszcze powiązań projektu dla tej platformy.",
    nonePending: "W tym kanale nie ma zadań operatorów oczekujących na potwierdzenie.",
    receipt: "Potwierdzenie wykonania", raw: "Szczegóły potwierdzenia",
    invalidDraft: "Wpisz prawidłowy obiekt JSON z prostymi podwójnymi cudzysłowami i liczbami skończonymi. Nie wysłano wersji roboczej.",
  },
  "pt-BR": {
    unchecked: "Os vínculos do projeto ainda não foram verificados nesta plataforma.",
    nonePending: "Não há tarefas de operadores pendentes neste canal.",
    receipt: "Comprovante de execução", raw: "Detalhes do comprovante",
    invalidDraft: "Insira um objeto JSON válido com aspas duplas retas e números finitos. O rascunho não foi enviado.",
  },
  ro: {
    unchecked: "Legăturile proiectului nu au fost încă verificate pentru această platformă.",
    nonePending: "Nu există sarcini de operator în așteptare pe acest canal.",
    receipt: "Confirmare de execuție", raw: "Detaliile confirmării",
    invalidDraft: "Introduceți un obiect JSON valid cu ghilimele duble drepte și numere finite. Schița nu a fost trimisă.",
  },
  ru: {
    unchecked: "Привязки проекта для этой платформы ещё не проверены.",
    nonePending: "В этом канале нет задач операторов, ожидающих подтверждения.",
    receipt: "Квитанция выполнения", raw: "Данные квитанции",
    invalidDraft: "Введите корректный объект JSON с прямыми двойными кавычками и конечными числами. Черновик не отправлен.",
  },
  sv: {
    unchecked: "Projektets kopplingar har inte kontrollerats för den här plattformen än.",
    nonePending: "Inga operatörsuppgifter väntar på bekräftelse i den här kanalen.",
    receipt: "Körningskvitto", raw: "Kvittouppgifter",
    invalidDraft: "Ange ett giltigt JSON-objekt med raka dubbla citattecken och ändliga tal. Utkastet har inte skickats.",
  },
  sw: {
    unchecked: "Viunganishi vya mradi bado havijakaguliwa kwa jukwaa hili.",
    nonePending: "Hakuna kazi za viendeshaji zinazosubiri uthibitisho kwenye kituo hiki.",
    receipt: "Risiti ya utekelezaji", raw: "Maelezo ya risiti",
    invalidDraft: "Weka kitu halali cha JSON chenye alama mbili za kunukuu zilizonyooka na nambari zenye kikomo. Rasimu haijatumwa.",
  },
  ta: {
    unchecked: "இந்தத் தளத்திற்கான திட்ட இணைப்புகள் இன்னும் சரிபார்க்கப்படவில்லை.",
    nonePending: "இந்தச் சேனலில் உறுதிப்படுத்தக் காத்திருக்கும் செயலிப் பணிகள் இல்லை.",
    receipt: "இயக்க ரசீது", raw: "ரசீது விவரங்கள்",
    invalidDraft: "நேரான இரட்டை மேற்கோள்களையும் முடிவுறு எண்களையும் கொண்ட செல்லுபடியான JSON பொருளை உள்ளிடவும். வரைவு அனுப்பப்படவில்லை.",
  },
  th: {
    unchecked: "ยังไม่ได้ตรวจสอบการผูกโครงการกับแพลตฟอร์มนี้",
    nonePending: "ไม่มีงานตัวดำเนินการรอยืนยันในช่องนี้",
    receipt: "ใบรับรองการดำเนินงาน", raw: "รายละเอียดใบรับรอง",
    invalidDraft: "ป้อนออบเจ็กต์ JSON ที่ถูกต้องโดยใช้อัญประกาศคู่แบบตรงและจำนวนที่มีค่าจำกัด ยังไม่ได้ส่งฉบับร่าง",
  },
  tr: {
    unchecked: "Bu platform için proje bağlantıları henüz doğrulanmadı.",
    nonePending: "Bu kanalda onay bekleyen işleç görevi yok.",
    receipt: "Yürütme makbuzu", raw: "Makbuz ayrıntıları",
    invalidDraft: "Düz çift tırnak ve sonlu sayı içeren geçerli bir JSON nesnesi girin. Taslak gönderilmedi.",
  },
  uk: {
    unchecked: "Прив’язки проєкту для цієї платформи ще не перевірено.",
    nonePending: "У цьому каналі немає завдань операторів, що очікують підтвердження.",
    receipt: "Квитанція виконання", raw: "Деталі квитанції",
    invalidDraft: "Введіть коректний об’єкт JSON із прямими подвійними лапками та скінченними числами. Чернетку не надіслано.",
  },
  ur: {
    unchecked: "اس پلیٹ فارم پر پروجیکٹ کے روابط ابھی جانچے نہیں گئے۔",
    nonePending: "اس چینل پر کوئی آپریٹر کام تصدیق کا منتظر نہیں۔",
    receipt: "عمل درآمد کی رسید", raw: "رسید کی تفصیل",
    invalidDraft: "درست JSON آبجیکٹ میں سیدھے دوہرے واوین اور محدود اعداد درج کریں۔ مسودہ نہیں بھیجا گیا۔",
  },
  vi: {
    unchecked: "Chưa kiểm tra các liên kết dự án cho nền tảng này.",
    nonePending: "Không có tác vụ toán tử chờ xác nhận trên kênh này.",
    receipt: "Biên nhận thực thi", raw: "Chi tiết biên nhận",
    invalidDraft: "Nhập đối tượng JSON hợp lệ với dấu nháy kép thẳng và số hữu hạn. Chưa gửi bản nháp.",
  },
};
