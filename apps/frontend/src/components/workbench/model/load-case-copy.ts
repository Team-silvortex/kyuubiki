type Row = [string, string, string, string, string, string, string, string, string];
const rows: Record<string, Row> = {
  en: ["Load cases", "New case", "Save current", "Apply", "Overwrite", "Delete", "Solve & compare", "Stop after current", "Stopped"],
  zh: ["载荷工况", "新建工况", "保存当前工况", "套用", "覆盖", "删除", "求解并对比", "本项完成后停止", "已停止"],
  "zh-tw": ["載荷工況", "新增工況", "儲存目前工況", "套用", "覆寫", "刪除", "求解並比較", "本項完成後停止", "已停止"],
  ja: ["荷重ケース", "新規ケース", "現在の状態を保存", "適用", "上書き", "削除", "解析して比較", "現在の解析後に停止", "停止済み"],
  ko: ["하중 케이스", "새 케이스", "현재 상태 저장", "적용", "덮어쓰기", "삭제", "해석 및 비교", "현재 해석 후 중지", "중지됨"],
  es: ["Casos de carga", "Nuevo caso", "Guardar actual", "Aplicar", "Sobrescribir", "Eliminar", "Resolver y comparar", "Parar tras el actual", "Detenido"],
  fr: ["Cas de charge", "Nouveau cas", "Enregistrer le cas actuel", "Appliquer", "Écraser", "Supprimer", "Calculer et comparer", "Arrêter après ce cas", "Arrêté"],
  de: ["Lastfälle", "Neuer Lastfall", "Aktuellen speichern", "Anwenden", "Ersetzen", "Löschen", "Berechnen und vergleichen", "Nach diesem Fall stoppen", "Gestoppt"],
  it: ["Casi di carico", "Nuovo caso", "Salva attuale", "Applica", "Sovrascrivi", "Elimina", "Risolvi e confronta", "Ferma dopo questo caso", "Fermato"],
  "pt-br": ["Casos de carga", "Novo caso", "Salvar atual", "Aplicar", "Substituir", "Excluir", "Calcular e comparar", "Parar após o atual", "Parado"],
  ru: ["Нагружения", "Новое нагружение", "Сохранить текущее", "Применить", "Заменить", "Удалить", "Рассчитать и сравнить", "Остановить после текущего", "Остановлено"],
  uk: ["Навантаження", "Нове навантаження", "Зберегти поточне", "Застосувати", "Замінити", "Видалити", "Розрахувати й порівняти", "Зупинити після поточного", "Зупинено"],
  ar: ["حالات التحميل", "حالة جديدة", "حفظ الحالية", "تطبيق", "استبدال", "حذف", "حل ومقارنة", "إيقاف بعد الحالية", "متوقف"],
  fa: ["حالت‌های بارگذاری", "حالت جدید", "ذخیره وضعیت فعلی", "اعمال", "جایگزینی", "حذف", "حل و مقایسه", "توقف پس از این حالت", "متوقف شد"],
  he: ["מצבי עומס", "מצב חדש", "שמירת המצב הנוכחי", "החלה", "החלפה", "מחיקה", "פתרון והשוואה", "עצירה אחרי הנוכחי", "נעצר"],
  hi: ["भार स्थितियाँ", "नई स्थिति", "वर्तमान सहेजें", "लागू करें", "बदलें", "हटाएँ", "हल और तुलना करें", "इसके बाद रोकें", "रुका"],
  bn: ["লোড কেস", "নতুন কেস", "বর্তমানটি সংরক্ষণ", "প্রয়োগ", "প্রতিস্থাপন", "মুছুন", "সমাধান ও তুলনা", "এই কেসের পরে থামান", "থেমেছে"],
  ta: ["சுமை நிலைகள்", "புதிய நிலை", "தற்போதையதைச் சேமி", "பயன்படுத்து", "மாற்று", "நீக்கு", "தீர்த்து ஒப்பிடு", "இதன் பின் நிறுத்து", "நிறுத்தப்பட்டது"],
  ur: ["بوجھ کی حالتیں", "نئی حالت", "موجودہ محفوظ کریں", "لاگو کریں", "بدلیں", "حذف کریں", "حل اور موازنہ", "اس کے بعد روکیں", "رک گیا"],
  id: ["Kasus beban", "Kasus baru", "Simpan saat ini", "Terapkan", "Timpa", "Hapus", "Hitung dan bandingkan", "Berhenti setelah ini", "Dihentikan"],
  ms: ["Kes beban", "Kes baharu", "Simpan semasa", "Gunakan", "Ganti", "Padam", "Kira dan bandingkan", "Henti selepas kes ini", "Dihentikan"],
  vi: ["Trường hợp tải", "Tạo mới", "Lưu hiện tại", "Áp dụng", "Ghi đè", "Xóa", "Giải và so sánh", "Dừng sau lần này", "Đã dừng"],
  th: ["กรณีแรงกระทำ", "กรณีใหม่", "บันทึกปัจจุบัน", "ใช้", "เขียนทับ", "ลบ", "คำนวณและเปรียบเทียบ", "หยุดหลังจบกรณีนี้", "หยุดแล้ว"],
  tr: ["Yük durumları", "Yeni durum", "Geçerliyi kaydet", "Uygula", "Üzerine yaz", "Sil", "Çöz ve karşılaştır", "Bu durumdan sonra dur", "Durdu"],
  pl: ["Przypadki obciążeń", "Nowy przypadek", "Zapisz bieżący", "Zastosuj", "Nadpisz", "Usuń", "Oblicz i porównaj", "Zatrzymaj po bieżącym", "Zatrzymano"],
  cs: ["Zatěžovací stavy", "Nový stav", "Uložit aktuální", "Použít", "Přepsat", "Smazat", "Vypočítat a porovnat", "Zastavit po aktuálním", "Zastaveno"],
  ro: ["Cazuri de încărcare", "Caz nou", "Salvează cazul curent", "Aplică", "Înlocuiește", "Șterge", "Calculează și compară", "Oprește după cel curent", "Oprit"],
  nl: ["Belastinggevallen", "Nieuw geval", "Huidige opslaan", "Toepassen", "Overschrijven", "Verwijderen", "Bereken en vergelijk", "Stop na dit geval", "Gestopt"],
  sv: ["Lastfall", "Nytt lastfall", "Spara aktuellt", "Använd", "Ersätt", "Ta bort", "Beräkna och jämför", "Stoppa efter aktuellt fall", "Stoppad"],
  da: ["Lasttilfælde", "Nyt tilfælde", "Gem aktuelt", "Anvend", "Erstat", "Slet", "Beregn og sammenlign", "Stop efter dette", "Stoppet"],
  no: ["Lasttilfeller", "Nytt tilfelle", "Lagre gjeldende", "Bruk", "Erstatt", "Slett", "Beregn og sammenlign", "Stopp etter dette", "Stoppet"],
  fi: ["Kuormitustapaukset", "Uusi tapaus", "Tallenna nykyinen", "Käytä", "Korvaa", "Poista", "Laske ja vertaa", "Pysäytä nykyisen jälkeen", "Pysäytetty"],
  el: ["Περιπτώσεις φόρτισης", "Νέα περίπτωση", "Αποθήκευση τρέχουσας", "Εφαρμογή", "Αντικατάσταση", "Διαγραφή", "Επίλυση και σύγκριση", "Διακοπή μετά την τρέχουσα", "Διακόπηκε"],
  sw: ["Hali za mzigo", "Hali mpya", "Hifadhi ya sasa", "Tumia", "Badilisha", "Futa", "Kokotoa na ulinganishe", "Simamisha baada ya hii", "Imesimama"],
};

export function loadCaseCopy(language: string) {
  const [title, create, save, apply, replace, remove, compare, stop, stopped] = rows[language.toLowerCase()] ?? rows.en;
  return { title, create, save, apply, replace, remove, compare, stop, stopped };
}
