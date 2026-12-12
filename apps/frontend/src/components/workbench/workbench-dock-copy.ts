// The two side labels refer to physical sides; the layout itself follows the reading direction.
const layoutCopy: Record<string, [string, string, string, string, string, string]> = {
  en: ["Layout", "Separate", "Swap sides", "Group left", "Group right", "Task presets"],
  zh: ["布局", "两侧分开", "左右交换", "合并到左侧", "合并到右侧", "任务预设"],
  "zh-tw": ["版面配置", "兩側分開", "左右交換", "合併至左側", "合併至右側", "工作預設"],
  ja: ["レイアウト", "左右に分割", "左右を入れ替え", "左にまとめる", "右にまとめる", "作業プリセット"],
  es: ["Diseño", "Separar", "Intercambiar", "Agrupar a la izquierda", "Agrupar a la derecha", "Por tarea"],
  ar: ["التخطيط", "فصل", "تبديل الجانبين", "تجميع يسارًا", "تجميع يمينًا", "إعدادات المهام"],
  bn: ["বিন্যাস", "আলাদা করুন", "পাশ বদলান", "বামে একসাথে", "ডানে একসাথে", "কাজের প্রিসেট"],
  cs: ["Rozložení", "Oddělit", "Prohodit strany", "Seskupit vlevo", "Seskupit vpravo", "Předvolby úloh"],
  da: ["Layout", "Adskil", "Byt side", "Saml til venstre", "Saml til højre", "Opgaveprofiler"],
  de: ["Layout", "Trennen", "Seiten tauschen", "Links gruppieren", "Rechts gruppieren", "Aufgabenprofile"],
  el: ["Διάταξη", "Διαχωρισμός", "Αλλαγή πλευρών", "Ομαδοποίηση αριστερά", "Ομαδοποίηση δεξιά", "Προεπιλογές εργασιών"],
  fa: ["چیدمان", "جداسازی", "تعویض طرفین", "گروه در چپ", "گروه در راست", "پیش‌تنظیم‌های کار"],
  fi: ["Asettelu", "Erota", "Vaihda puolia", "Ryhmitä vasemmalle", "Ryhmitä oikealle", "Tehtäväprofiilit"],
  fr: ["Disposition", "Séparer", "Inverser", "Grouper à gauche", "Grouper à droite", "Par tâche"],
  he: ["פריסה", "הפרדה", "החלפת צדדים", "קיבוץ משמאל", "קיבוץ מימין", "הגדרות למשימות"],
  hi: ["लेआउट", "अलग करें", "किनारे बदलें", "बाएँ समूह बनाएँ", "दाएँ समूह बनाएँ", "कार्य प्रीसेट"],
  id: ["Tata letak", "Pisahkan", "Tukar sisi", "Gabung di kiri", "Gabung di kanan", "Prasetel tugas"],
  it: ["Disposizione", "Separa", "Scambia lati", "Raggruppa a sinistra", "Raggruppa a destra", "Profili attività"],
  ko: ["레이아웃", "분리", "좌우 전환", "왼쪽에 모으기", "오른쪽에 모으기", "작업 프리셋"],
  ms: ["Susun atur", "Pisahkan", "Tukar sisi", "Kumpul di kiri", "Kumpul di kanan", "Pratetap tugas"],
  nl: ["Indeling", "Scheiden", "Wisselen", "Links groeperen", "Rechts groeperen", "Taakprofielen"],
  no: ["Oppsett", "Skill", "Bytt side", "Samle til venstre", "Samle til høyre", "Oppgaveprofiler"],
  pl: ["Układ", "Rozdziel", "Zamień strony", "Grupuj z lewej", "Grupuj z prawej", "Profile zadań"],
  "pt-br": ["Layout", "Separar", "Inverter lados", "Agrupar à esquerda", "Agrupar à direita", "Perfis de tarefa"],
  ro: ["Aspect", "Separă", "Inversează", "Grupează la stânga", "Grupează la dreapta", "Profiluri de lucru"],
  ru: ["Компоновка", "Разделить", "Поменять местами", "Собрать слева", "Собрать справа", "Профили задач"],
  sv: ["Layout", "Separera", "Byt sida", "Samla till vänster", "Samla till höger", "Uppgiftsprofiler"],
  sw: ["Mpangilio", "Tenganisha", "Badili pande", "Panga kushoto", "Panga kulia", "Mipangilio ya kazi"],
  ta: ["தளவமைப்பு", "பிரிக்கவும்", "பக்கங்களை மாற்று", "இடப்புறம் ஒன்றாக்கு", "வலப்புறம் ஒன்றாக்கு", "பணி முன்னமைவுகள்"],
  th: ["เค้าโครง", "แยก", "สลับด้าน", "รวมทางซ้าย", "รวมทางขวา", "รูปแบบตามงาน"],
  tr: ["Düzen", "Ayır", "Tarafları değiştir", "Solda grupla", "Sağda grupla", "Görev düzenleri"],
  uk: ["Розкладка", "Розділити", "Поміняти місцями", "Згрупувати ліворуч", "Згрупувати праворуч", "Профілі завдань"],
  ur: ["ترتیب", "الگ کریں", "اطراف بدلیں", "بائیں یکجا کریں", "دائیں یکجا کریں", "کام کی ترتیبات"],
  vi: ["Bố cục", "Tách", "Đổi bên", "Nhóm bên trái", "Nhóm bên phải", "Mẫu công việc"],
};

export function dockLayoutCopy(language: string, rtl: boolean) {
  const [title, split, reverse, left, right, tasks] = layoutCopy[language.toLowerCase()] ?? layoutCopy.en;
  return { title, tasks, split, reverse, start: rtl ? right : left, end: rtl ? left : right };
}
