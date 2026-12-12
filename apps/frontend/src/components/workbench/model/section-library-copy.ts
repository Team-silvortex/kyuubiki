type Row = [library: string, project: string, name: string, optional: string, create: string,
  link: string, update: string, detach: string, remove: string, invalid: string];

const rows: Record<string, Row> = {
  en: ["Model sections", "Copy from project", "Section name", "Name to link (optional)", "Create & link", "Link", "Update all", "Unlink", "Remove unused", "Use a unique name"],
  zh: ["模型截面库", "从项目复制", "截面名称", "命名后关联（可选）", "新建并关联", "关联", "更新全部", "解除关联", "删除未使用截面", "请填写不重复的名称"],
  "zh-tw": ["模型截面庫", "從專案複製", "截面名稱", "命名後連結（選填）", "建立並連結", "連結", "更新全部", "解除連結", "刪除未使用截面", "請輸入不重複的名稱"],
  ja: ["モデルの断面", "プロジェクトからコピー", "断面名", "名前でリンク（任意）", "作成してリンク", "リンク", "すべて更新", "リンク解除", "未使用の断面を削除", "重複しない名前を入力"],
  es: ["Secciones del modelo", "Copiar del proyecto", "Nombre de sección", "Nombre para vincular (opcional)", "Crear y vincular", "Vincular", "Actualizar todo", "Desvincular", "Eliminar sin uso", "Usa un nombre único"],
  fr: ["Sections du modèle", "Copier du projet", "Nom de section", "Nom pour lier (facultatif)", "Créer et lier", "Lier", "Tout actualiser", "Dissocier", "Supprimer si inutilisée", "Choisissez un nom unique"],
  de: ["Modellquerschnitte", "Aus Projekt kopieren", "Querschnittsname", "Name zum Verknüpfen (optional)", "Anlegen und verknüpfen", "Verknüpfen", "Alle aktualisieren", "Lösen", "Unbenutzten löschen", "Eindeutigen Namen eingeben"],
  it: ["Sezioni del modello", "Copia dal progetto", "Nome sezione", "Nome per collegare (facoltativo)", "Crea e collega", "Collega", "Aggiorna tutti", "Scollega", "Elimina se inutilizzata", "Usa un nome univoco"],
  "pt-br": ["Seções do modelo", "Copiar do projeto", "Nome da seção", "Nome para vincular (opcional)", "Criar e vincular", "Vincular", "Atualizar tudo", "Desvincular", "Excluir sem uso", "Use um nome exclusivo"],
  ru: ["Сечения модели", "Копировать из проекта", "Имя сечения", "Имя для связи (необязательно)", "Создать и связать", "Связать", "Обновить все", "Отвязать", "Удалить неиспользуемое", "Введите уникальное имя"],
  uk: ["Перерізи моделі", "Копіювати з проєкту", "Назва перерізу", "Назва для зв’язку (необов’язково)", "Створити й прив’язати", "Прив’язати", "Оновити всі", "Відв’язати", "Видалити невикористаний", "Введіть унікальну назву"],
  ko: ["모델 단면", "프로젝트에서 복사", "단면 이름", "연결할 이름 (선택)", "생성 및 연결", "연결", "전체 갱신", "연결 해제", "미사용 단면 삭제", "고유한 이름을 입력하세요"],
  ar: ["مقاطع النموذج", "نسخ من المشروع", "اسم المقطع", "اسم للربط (اختياري)", "إنشاء وربط", "ربط", "تحديث الكل", "فك الربط", "حذف غير المستخدم", "أدخل اسمًا فريدًا"],
  fa: ["مقاطع مدل", "کپی از پروژه", "نام مقطع", "نام برای پیوند (اختیاری)", "ساخت و پیوند", "پیوند", "به‌روزرسانی همه", "لغو پیوند", "حذف مقطع بی‌استفاده", "نام یکتا وارد کنید"],
  he: ["חתכי המודל", "העתקה מהפרויקט", "שם החתך", "שם לקישור (רשות)", "יצירה וקישור", "קישור", "עדכון הכל", "ניתוק", "מחיקת חתך שאינו בשימוש", "יש לבחור שם ייחודי"],
  hi: ["मॉडल के काट", "प्रोजेक्ट से कॉपी करें", "काट का नाम", "जोड़ने का नाम (वैकल्पिक)", "बनाएँ और जोड़ें", "जोड़ें", "सभी अपडेट करें", "अलग करें", "अप्रयुक्त काट हटाएँ", "अलग नाम दें"],
  bn: ["মডেলের প্রস্থচ্ছেদ", "প্রকল্প থেকে কপি", "প্রস্থচ্ছেদের নাম", "সংযোগের নাম (ঐচ্ছিক)", "তৈরি ও সংযোগ", "সংযুক্ত করুন", "সব আপডেট", "বিচ্ছিন্ন করুন", "অব্যবহৃতটি মুছুন", "স্বতন্ত্র নাম দিন"],
  ta: ["மாதிரி வெட்டுகள்", "திட்டத்திலிருந்து நகலெடு", "வெட்டின் பெயர்", "இணைப்புப் பெயர் (விருப்பம்)", "உருவாக்கி இணை", "இணை", "அனைத்தையும் புதுப்பி", "இணைப்பை நீக்கு", "பயன்படாததை நீக்கு", "தனிப்பட்ட பெயரை இடவும்"],
  ur: ["ماڈل کے مقاطع", "پروجیکٹ سے نقل کریں", "مقطع کا نام", "جوڑنے کا نام (اختیاری)", "بنائیں اور جوڑیں", "جوڑیں", "سب اپ ڈیٹ کریں", "الگ کریں", "غیر استعمال شدہ حذف کریں", "منفرد نام درج کریں"],
  id: ["Penampang model", "Salin dari proyek", "Nama penampang", "Nama tautan (opsional)", "Buat dan tautkan", "Tautkan", "Perbarui semua", "Lepas tautan", "Hapus yang tak dipakai", "Gunakan nama unik"],
  ms: ["Keratan model", "Salin dari projek", "Nama keratan", "Nama pautan (pilihan)", "Cipta dan pautkan", "Pautkan", "Kemas kini semua", "Nyahpaut", "Padam jika tidak digunakan", "Gunakan nama unik"],
  vi: ["Tiết diện mô hình", "Sao chép từ dự án", "Tên tiết diện", "Tên liên kết (tùy chọn)", "Tạo và liên kết", "Liên kết", "Cập nhật tất cả", "Bỏ liên kết", "Xóa tiết diện chưa dùng", "Nhập tên không trùng"],
  th: ["หน้าตัดของแบบจำลอง", "คัดลอกจากโครงการ", "ชื่อหน้าตัด", "ชื่อสำหรับเชื่อมโยง (ไม่บังคับ)", "สร้างและเชื่อมโยง", "เชื่อมโยง", "อัปเดตทั้งหมด", "ยกเลิกการเชื่อมโยง", "ลบหน้าตัดที่ไม่ได้ใช้", "ใช้ชื่อที่ไม่ซ้ำ"],
  tr: ["Model kesitleri", "Projeden kopyala", "Kesit adı", "Bağlantı adı (isteğe bağlı)", "Oluştur ve bağla", "Bağla", "Tümünü güncelle", "Bağı kes", "Kullanılmayanı sil", "Benzersiz bir ad girin"],
  pl: ["Przekroje modelu", "Kopiuj z projektu", "Nazwa przekroju", "Nazwa powiązania (opcjonalna)", "Utwórz i połącz", "Połącz", "Aktualizuj wszystkie", "Odłącz", "Usuń nieużywany", "Podaj unikalną nazwę"],
  cs: ["Průřezy modelu", "Kopírovat z projektu", "Název průřezu", "Název pro propojení (volitelné)", "Vytvořit a propojit", "Propojit", "Aktualizovat vše", "Odpojit", "Odstranit nepoužitý", "Zadejte jedinečný název"],
  ro: ["Secțiunile modelului", "Copiază din proiect", "Nume secțiune", "Nume pentru asociere (opțional)", "Creează și asociază", "Asociază", "Actualizează tot", "Disociază", "Șterge secțiunea nefolosită", "Folosește un nume unic"],
  nl: ["Modeldoorsneden", "Kopiëren uit project", "Doorsnedenaam", "Koppelnaam (optioneel)", "Maken en koppelen", "Koppelen", "Alles bijwerken", "Ontkoppelen", "Ongebruikte verwijderen", "Kies een unieke naam"],
  sv: ["Modelltvärsnitt", "Kopiera från projekt", "Tvärsnittsnamn", "Länknamn (valfritt)", "Skapa och länka", "Länka", "Uppdatera alla", "Koppla loss", "Ta bort oanvänt", "Ange ett unikt namn"],
  da: ["Modeltværsnit", "Kopiér fra projekt", "Tværsnitsnavn", "Linknavn (valgfrit)", "Opret og tilknyt", "Tilknyt", "Opdater alle", "Fjern link", "Slet ubrugt", "Angiv et entydigt navn"],
  no: ["Modelltverrsnitt", "Kopier fra prosjekt", "Navn på tverrsnitt", "Koblingsnavn (valgfritt)", "Opprett og koble", "Koble", "Oppdater alle", "Koble fra", "Slett ubrukt", "Skriv inn et unikt navn"],
  fi: ["Mallin poikkileikkaukset", "Kopioi projektista", "Poikkileikkauksen nimi", "Linkin nimi (valinnainen)", "Luo ja linkitä", "Linkitä", "Päivitä kaikki", "Poista linkitys", "Poista käyttämätön", "Anna yksilöllinen nimi"],
  el: ["Διατομές μοντέλου", "Αντιγραφή από έργο", "Όνομα διατομής", "Όνομα σύνδεσης (προαιρετικό)", "Δημιουργία και σύνδεση", "Σύνδεση", "Ενημέρωση όλων", "Αποσύνδεση", "Διαγραφή αχρησιμοποίητης", "Δώστε μοναδικό όνομα"],
  sw: ["Sehemu za modeli", "Nakili kutoka mradi", "Jina la sehemu", "Jina la kuunganisha (hiari)", "Unda na uunganishe", "Unganisha", "Sasisha zote", "Tenganisha", "Futa isiyotumika", "Weka jina la kipekee"],
};

export function sectionLibraryCopy(language: string) {
  const [library, project, name, optional, create, link, update, detach, remove, invalid] =
    rows[language.toLowerCase()] ?? rows.en;
  return { library, project, name, optional, create, link, update, detach, remove, invalid };
}
