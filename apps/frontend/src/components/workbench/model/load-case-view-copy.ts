type Labels = [title: string, model: string, deformation: string, axial: string, combined: string, peaks: string,
  split: string, difference: string, swap: string, range: string, bending: string];
const labels: Record<string, Labels> = {
  en: ["Case preview", "Working model", "Deformation", "Axial stress", "Max combined stress", "Peaks only", "Split", "Difference", "Swap", "Out of range", "Max bending stress"],
  zh: ["工况预览", "工作模型", "变形", "轴向应力", "最大组合应力", "仅峰值", "分屏", "差值", "交换", "超出数值范围", "最大弯曲应力"],
  "zh-tw": ["工況預覽", "工作模型", "變形", "軸向應力", "最大組合應力", "僅峰值", "分割檢視", "差值", "交換", "超出數值範圍", "最大彎曲應力"],
  ja: ["ケース表示", "編集中のモデル", "変形", "軸応力", "最大組合せ応力", "ピーク値のみ", "分割表示", "差分", "入れ替え", "範囲外", "最大曲げ応力"],
  ko: ["하중 미리보기", "작업 모델", "변형", "축 응력", "최대 조합 응력", "최댓값만", "분할 보기", "차이", "바꾸기", "범위 초과", "최대 굽힘 응력"],
  es: ["Vista del caso", "Modelo de trabajo", "Deformación", "Tensión axial", "Tensión combinada máxima", "Solo máximos", "Dividir", "Diferencia", "Intercambiar", "Fuera de rango", "Tensión máxima de flexión"],
  fr: ["Aperçu du cas", "Modèle de travail", "Déformée", "Contrainte axiale", "Contrainte combinée max.", "Maxima seuls", "Côte à côte", "Écart", "Permuter", "Hors plage", "Contrainte maximale de flexion"],
  de: ["Lastfallvorschau", "Arbeitsmodell", "Verformung", "Axialspannung", "Max. kombinierte Spannung", "Nur Spitzenwerte", "Teilen", "Differenz", "Tauschen", "Außerhalb des Bereichs", "Max. Biegespannung"],
  it: ["Anteprima caso", "Modello di lavoro", "Deformata", "Sforzo assiale", "Sforzo combinato massimo", "Solo picchi", "Affianca", "Differenza", "Scambia", "Fuori intervallo", "Tensione massima di flessione"],
  "pt-br": ["Prévia do caso", "Modelo de trabalho", "Deformação", "Tensão axial", "Tensão combinada máxima", "Só máximos", "Dividir", "Diferença", "Inverter", "Fora de faixa", "Tensão máxima de flexão"],
  ru: ["Просмотр нагрузки", "Рабочая модель", "Деформация", "Осевое напряжение", "Макс. суммарное напряжение", "Только пики", "Рядом", "Разность", "Поменять местами", "Вне диапазона", "Макс. напряжение изгиба"],
  uk: ["Перегляд навантаження", "Робоча модель", "Деформація", "Осьове напруження", "Макс. сумарне напруження", "Лише піки", "Поруч", "Різниця", "Поміняти місцями", "Поза діапазоном", "Макс. напруження згину"],
  ar: ["معاينة الحالة", "نموذج العمل", "التشوه", "الإجهاد المحوري", "أقصى إجهاد مركب", "القمم فقط", "عرض مقسّم", "الفرق", "تبديل", "خارج النطاق", "أقصى إجهاد انحناء"],
  fa: ["پیش‌نمایش حالت", "مدل کاری", "تغییر شکل", "تنش محوری", "بیشینه تنش ترکیبی", "فقط اوج‌ها", "نمای دوگانه", "اختلاف", "جابجایی", "خارج از محدوده", "بیشینه تنش خمشی"],
  he: ["תצוגת עומס", "מודל עבודה", "עיוות", "מאמץ צירי", "מאמץ משולב מרבי", "שיאים בלבד", "תצוגה מפוצלת", "הפרש", "החלפה", "מחוץ לטווח", "מאמץ כפיפה מרבי"],
  hi: ["भार पूर्वावलोकन", "कार्य मॉडल", "विरूपण", "अक्षीय प्रतिबल", "अधिकतम संयुक्त प्रतिबल", "केवल शिखर", "विभाजित दृश्य", "अंतर", "अदला-बदली", "सीमा से बाहर", "अधिकतम बंकन प्रतिबल"],
  bn: ["লোড প্রিভিউ", "কাজের মডেল", "বিকৃতি", "অক্ষীয় পীড়ন", "সর্বোচ্চ যৌথ পীড়ন", "শুধু সর্বোচ্চ মান", "পাশাপাশি", "পার্থক্য", "অদলবদল", "সীমার বাইরে", "সর্বোচ্চ বক্রণ পীড়ন"],
  ta: ["சுமை முன்னோட்டம்", "பணி மாதிரி", "உருமாற்றம்", "அச்சுத் தகைவு", "அதிகபட்ச கூட்டுத் தகைவு", "உச்சங்கள் மட்டும்", "பிரித்துக் காட்டு", "வேறுபாடு", "இடமாற்று", "வரம்புக்கு வெளியே", "அதிகபட்ச வளைவுத் தகைவு"],
  ur: ["بوجھ کا پیش منظر", "کام کا ماڈل", "تبدیلی شکل", "محوری تناؤ", "زیادہ سے زیادہ مشترکہ تناؤ", "صرف چوٹی کی قدریں", "پہلو بہ پہلو", "فرق", "تبادلہ", "حد سے باہر", "زیادہ سے زیادہ خمشی تناؤ"],
  id: ["Pratinjau beban", "Model kerja", "Deformasi", "Tegangan aksial", "Tegangan gabungan maks.", "Hanya puncak", "Berdampingan", "Selisih", "Tukar", "Di luar rentang", "Tegangan lentur maksimum"],
  ms: ["Pratonton beban", "Model kerja", "Ubah bentuk", "Tegasan paksi", "Tegasan gabungan maksimum", "Puncak sahaja", "Sebelah menyebelah", "Beza", "Tukar", "Di luar julat", "Tegasan lentur maksimum"],
  vi: ["Xem tải trọng", "Mô hình làm việc", "Biến dạng", "Ứng suất dọc trục", "Ứng suất tổ hợp lớn nhất", "Chỉ cực đại", "Chia đôi", "Chênh lệch", "Hoán đổi", "Ngoài phạm vi", "Ứng suất uốn lớn nhất"],
  th: ["ตัวอย่างกรณีโหลด", "แบบจำลองที่แก้ไข", "การเสียรูป", "ความเค้นตามแกน", "ความเค้นรวมสูงสุด", "เฉพาะค่าสูงสุด", "แบ่งจอ", "ผลต่าง", "สลับ", "เกินช่วง", "ความเค้นดัดสูงสุด"],
  tr: ["Yük önizlemesi", "Çalışma modeli", "Şekil değişimi", "Eksenel gerilme", "En büyük birleşik gerilme", "Yalnızca tepe değerler", "Böl", "Fark", "Değiştir", "Aralık dışında", "En yüksek eğilme gerilmesi"],
  pl: ["Podgląd obciążenia", "Model roboczy", "Odkształcenie", "Naprężenie osiowe", "Maks. naprężenie złożone", "Tylko maksima", "Podziel", "Różnica", "Zamień", "Poza zakresem", "Maks. naprężenie zginające"],
  cs: ["Náhled zatížení", "Pracovní model", "Deformace", "Osové napětí", "Max. kombinované napětí", "Pouze maxima", "Vedle sebe", "Rozdíl", "Prohodit", "Mimo rozsah", "Max. napětí v ohybu"],
  ro: ["Previzualizare caz", "Model de lucru", "Deformare", "Tensiune axială", "Tensiune combinată maximă", "Doar maxime", "Alăturat", "Diferență", "Inversează", "În afara intervalului", "Tensiune maximă de încovoiere"],
  nl: ["Belastingvoorbeeld", "Werkmodel", "Vervorming", "Axiale spanning", "Max. gecombineerde spanning", "Alleen pieken", "Naast elkaar", "Verschil", "Wisselen", "Buiten bereik", "Max. buigspanning"],
  sv: ["Visa lastfall", "Arbetsmodell", "Deformation", "Axialspänning", "Max. kombinerad spänning", "Endast toppvärden", "Dela vy", "Skillnad", "Växla", "Utanför intervallet", "Maximal böjspänning"],
  da: ["Vis lasttilfælde", "Arbejdsmodel", "Deformation", "Aksialspænding", "Maks. kombineret spænding", "Kun topværdier", "Del visning", "Forskel", "Byt", "Uden for området", "Maksimal bøjespænding"],
  no: ["Vis lasttilfelle", "Arbeidsmodell", "Deformasjon", "Aksialspenning", "Maks. kombinert spenning", "Kun toppverdier", "Delt visning", "Differanse", "Bytt", "Utenfor området", "Maksimal bøyespenning"],
  fi: ["Kuorman esikatselu", "Työmalli", "Muodonmuutos", "Aksiaalijännitys", "Suurin yhdistetty jännitys", "Vain huiput", "Jaa näkymä", "Erotus", "Vaihda", "Alueen ulkopuolella", "Suurin taivutusjännitys"],
  el: ["Προεπισκόπηση φόρτισης", "Μοντέλο εργασίας", "Παραμόρφωση", "Αξονική τάση", "Μέγιστη συνδυασμένη τάση", "Μόνο μέγιστα", "Διαίρεση", "Διαφορά", "Αντιστροφή", "Εκτός εύρους", "Μέγιστη τάση κάμψης"],
  sw: ["Hakiki mzigo", "Muundo wa kazi", "Mgeuko", "Mkazo wa mhimili", "Mkazo wa pamoja wa juu", "Vilele pekee", "Gawanya", "Tofauti", "Badilisha", "Nje ya masafa", "Mkazo wa juu wa kupinda"],
};

export function caseViewCopy(language: string) {
  const [title, model, deformation, axial, combined, peaks, split, difference, swap, range, bending] = labels[language.toLowerCase()] ?? labels.en;
  return { title, model, deformation, axial, combined, peaks, split, difference, swap, range, bending };
}
