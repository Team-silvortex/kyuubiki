type Row = [string, string, string, string, string, string, string, string, string, string];
const rows: Record<string, Row> = {
  en: ["Selection sets", "New set", "Set name", "Save selection", "Select & frame", "Rename", "Replace with selection", "Delete set", "Confirm", "Missing"],
  zh: ["选择集", "新建选择集", "集合名称", "保存选区", "选中并定位", "重命名", "替换为选区", "删除集合", "确认", "缺失"],
  "zh-tw": ["選取集", "新增選取集", "集合名稱", "儲存選取範圍", "選取並定位", "重新命名", "取代為選取範圍", "刪除集合", "確認", "缺少"],
  ja: ["選択セット", "新規セット", "セット名", "選択を保存", "選択して表示", "名前を変更", "選択内容で置換", "セットを削除", "確認", "欠落"],
  ko: ["선택 세트", "새 세트", "세트 이름", "선택 저장", "선택 및 보기", "이름 변경", "현재 선택으로 교체", "세트 삭제", "확인", "누락"],
  es: ["Conjuntos de selección", "Nuevo conjunto", "Nombre del conjunto", "Guardar selección", "Seleccionar y enfocar", "Renombrar", "Sustituir por selección", "Eliminar conjunto", "Confirmar", "Faltan"],
  fr: ["Jeux de sélection", "Nouveau jeu", "Nom du jeu", "Enregistrer la sélection", "Sélectionner et cadrer", "Renommer", "Remplacer par la sélection", "Supprimer le jeu", "Confirmer", "Manquants"],
  de: ["Auswahlsätze", "Neuer Satz", "Satzname", "Auswahl speichern", "Auswählen und zentrieren", "Umbenennen", "Durch Auswahl ersetzen", "Satz löschen", "Bestätigen", "Fehlend"],
  it: ["Gruppi di selezione", "Nuovo gruppo", "Nome gruppo", "Salva selezione", "Seleziona e inquadra", "Rinomina", "Sostituisci con selezione", "Elimina gruppo", "Conferma", "Mancanti"],
  "pt-br": ["Conjuntos de seleção", "Novo conjunto", "Nome do conjunto", "Salvar seleção", "Selecionar e enquadrar", "Renomear", "Substituir pela seleção", "Excluir conjunto", "Confirmar", "Ausentes"],
  ru: ["Наборы выбора", "Новый набор", "Имя набора", "Сохранить выбор", "Выбрать и показать", "Переименовать", "Заменить выделением", "Удалить набор", "Подтвердить", "Отсутствуют"],
  uk: ["Набори вибору", "Новий набір", "Назва набору", "Зберегти вибір", "Вибрати й показати", "Перейменувати", "Замінити вибором", "Видалити набір", "Підтвердити", "Відсутні"],
  ar: ["مجموعات التحديد", "مجموعة جديدة", "اسم المجموعة", "حفظ التحديد", "تحديد وتركيز", "إعادة التسمية", "استبدال بالتحديد", "حذف المجموعة", "تأكيد", "مفقود"],
  fa: ["مجموعه‌های انتخاب", "مجموعه جدید", "نام مجموعه", "ذخیره انتخاب", "انتخاب و نمایش", "تغییر نام", "جایگزینی با انتخاب", "حذف مجموعه", "تأیید", "ناپیدا"],
  he: ["קבוצות בחירה", "קבוצה חדשה", "שם קבוצה", "שמירת בחירה", "בחירה ומיקוד", "שינוי שם", "החלפה בבחירה", "מחיקת קבוצה", "אישור", "חסרים"],
  hi: ["चयन समूह", "नया समूह", "समूह का नाम", "चयन सहेजें", "चुनें और दिखाएँ", "नाम बदलें", "चयन से बदलें", "समूह हटाएँ", "पुष्टि करें", "गायब"],
  bn: ["নির্বাচন সেট", "নতুন সেট", "সেটের নাম", "নির্বাচন সংরক্ষণ", "নির্বাচন ও প্রদর্শন", "নাম বদলান", "নির্বাচন দিয়ে বদলান", "সেট মুছুন", "নিশ্চিত করুন", "অনুপস্থিত"],
  ta: ["தேர்வுத் தொகுதிகள்", "புதிய தொகுதி", "தொகுதிப் பெயர்", "தேர்வைச் சேமி", "தேர்ந்தெடுத்துக் காட்டு", "மறுபெயரிடு", "தேர்வால் மாற்று", "தொகுதியை நீக்கு", "உறுதிசெய்", "காணவில்லை"],
  ur: ["انتخابی مجموعے", "نیا مجموعہ", "مجموعے کا نام", "انتخاب محفوظ کریں", "منتخب کریں اور دکھائیں", "نام بدلیں", "انتخاب سے بدلیں", "مجموعہ حذف کریں", "تصدیق کریں", "غائب"],
  id: ["Grup pilihan", "Grup baru", "Nama grup", "Simpan pilihan", "Pilih dan fokuskan", "Ubah nama", "Ganti dengan pilihan", "Hapus grup", "Konfirmasi", "Hilang"],
  ms: ["Set pilihan", "Set baharu", "Nama set", "Simpan pilihan", "Pilih dan fokus", "Namakan semula", "Ganti dengan pilihan", "Padam set", "Sahkan", "Hilang"],
  vi: ["Nhóm lựa chọn", "Nhóm mới", "Tên nhóm", "Lưu lựa chọn", "Chọn và căn khung", "Đổi tên", "Thay bằng lựa chọn", "Xóa nhóm", "Xác nhận", "Thiếu"],
  th: ["ชุดการเลือก", "ชุดใหม่", "ชื่อชุด", "บันทึกการเลือก", "เลือกและโฟกัส", "เปลี่ยนชื่อ", "แทนที่ด้วยการเลือก", "ลบชุด", "ยืนยัน", "ขาดหาย"],
  tr: ["Seçim kümeleri", "Yeni küme", "Küme adı", "Seçimi kaydet", "Seç ve odakla", "Yeniden adlandır", "Seçimle değiştir", "Kümeyi sil", "Onayla", "Eksik"],
  pl: ["Zestawy wyboru", "Nowy zestaw", "Nazwa zestawu", "Zapisz wybór", "Wybierz i przybliż", "Zmień nazwę", "Zastąp wyborem", "Usuń zestaw", "Potwierdź", "Brakuje"],
  cs: ["Sady výběru", "Nová sada", "Název sady", "Uložit výběr", "Vybrat a zobrazit", "Přejmenovat", "Nahradit výběrem", "Smazat sadu", "Potvrdit", "Chybí"],
  ro: ["Seturi de selecție", "Set nou", "Numele setului", "Salvează selecția", "Selectează și încadrează", "Redenumește", "Înlocuiește cu selecția", "Șterge setul", "Confirmă", "Lipsă"],
  nl: ["Selectiesets", "Nieuwe set", "Setnaam", "Selectie opslaan", "Selecteren en tonen", "Hernoemen", "Vervangen door selectie", "Set verwijderen", "Bevestigen", "Ontbrekend"],
  sv: ["Urvalsgrupper", "Ny grupp", "Gruppnamn", "Spara urval", "Välj och visa", "Byt namn", "Ersätt med urval", "Ta bort grupp", "Bekräfta", "Saknas"],
  da: ["Udvalgssæt", "Nyt sæt", "Sætnavn", "Gem udvalg", "Vælg og fokusér", "Omdøb", "Erstat med udvalg", "Slet sæt", "Bekræft", "Mangler"],
  no: ["Utvalgssett", "Nytt sett", "Settnavn", "Lagre utvalg", "Velg og vis", "Gi nytt navn", "Erstatt med utvalg", "Slett sett", "Bekreft", "Mangler"],
  fi: ["Valintajoukot", "Uusi joukko", "Joukon nimi", "Tallenna valinta", "Valitse ja kohdista", "Nimeä uudelleen", "Korvaa valinnalla", "Poista joukko", "Vahvista", "Puuttuu"],
  el: ["Σύνολα επιλογής", "Νέο σύνολο", "Όνομα συνόλου", "Αποθήκευση επιλογής", "Επιλογή και εστίαση", "Μετονομασία", "Αντικατάσταση με επιλογή", "Διαγραφή συνόλου", "Επιβεβαίωση", "Λείπουν"],
  sw: ["Vikundi vya uteuzi", "Kikundi kipya", "Jina la kikundi", "Hifadhi uteuzi", "Chagua na uonyeshe", "Badili jina", "Badili kwa uteuzi", "Futa kikundi", "Thibitisha", "Hazipo"],
};

export function selectionSetCopy(language: string) {
  const [title, create, name, save, recall, rename, replace, remove, confirm, missing] =
    rows[language.toLowerCase()] ?? rows.en;
  return { title, create, name, save, recall, rename, replace, remove, confirm, missing };
}
