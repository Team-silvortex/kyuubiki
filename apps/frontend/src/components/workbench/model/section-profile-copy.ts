type Row = [section: string, rectangle: string, round: string, tube: string, i: string,
  width: string, height: string, diameter: string, wall: string, web: string, flange: string, apply: string];

const rows: Record<string, Row> = {
  en: ["Section", "Rectangle", "Solid round", "Round tube", "I-section", "Width", "Height", "Outer diameter", "Wall", "Web", "Flange", "Apply section"],
  zh: ["截面", "矩形", "实心圆", "圆管", "工字形", "宽度", "高度", "外径", "壁厚", "腹板厚", "翼缘厚", "应用截面"],
  "zh-tw": ["截面", "矩形", "實心圓", "圓管", "工字形", "寬度", "高度", "外徑", "壁厚", "腹板厚", "翼板厚", "套用截面"],
  ja: ["断面", "長方形", "丸棒", "円管", "I形", "幅", "高さ", "外径", "肉厚", "ウェブ厚", "フランジ厚", "断面を適用"],
  es: ["Sección", "Rectángulo", "Círculo macizo", "Tubo circular", "Perfil en I", "Ancho", "Altura", "Diámetro exterior", "Pared", "Alma", "Ala", "Aplicar sección"],
  fr: ["Section", "Rectangle", "Rond plein", "Tube rond", "Profilé en I", "Largeur", "Hauteur", "Diamètre extérieur", "Paroi", "Âme", "Semelle", "Appliquer la section"],
  de: ["Querschnitt", "Rechteck", "Vollkreis", "Rundrohr", "I-Profil", "Breite", "Höhe", "Außendurchmesser", "Wanddicke", "Stegdicke", "Flanschdicke", "Querschnitt anwenden"],
  it: ["Sezione", "Rettangolo", "Tondo pieno", "Tubo circolare", "Profilo a I", "Larghezza", "Altezza", "Diametro esterno", "Parete", "Anima", "Ala", "Applica sezione"],
  "pt-br": ["Seção", "Retângulo", "Círculo maciço", "Tubo circular", "Perfil I", "Largura", "Altura", "Diâmetro externo", "Parede", "Alma", "Mesa", "Aplicar seção"],
  ru: ["Сечение", "Прямоугольник", "Круг", "Круглая труба", "Двутавр", "Ширина", "Высота", "Наружный диаметр", "Стенка трубы", "Стенка", "Полка", "Применить сечение"],
  uk: ["Переріз", "Прямокутник", "Круг", "Кругла труба", "Двотавр", "Ширина", "Висота", "Зовнішній діаметр", "Стінка труби", "Стінка", "Полиця", "Застосувати переріз"],
  ko: ["단면", "직사각형", "원형 봉", "원형 관", "I형", "폭", "높이", "외경", "벽 두께", "웨브 두께", "플랜지 두께", "단면 적용"],
  ar: ["المقطع", "مستطيل", "دائري مصمت", "أنبوب دائري", "مقطع I", "العرض", "الارتفاع", "القطر الخارجي", "سمك الجدار", "سمك الجذع", "سمك الجناح", "تطبيق المقطع"],
  fa: ["مقطع", "مستطیل", "دایره توپر", "لوله گرد", "مقطع I", "عرض", "ارتفاع", "قطر خارجی", "ضخامت دیواره", "ضخامت جان", "ضخامت بال", "اعمال مقطع"],
  he: ["חתך", "מלבן", "עיגול מלא", "צינור עגול", "חתך I", "רוחב", "גובה", "קוטר חיצוני", "עובי דופן", "עובי גוף", "עובי כנף", "החלת חתך"],
  hi: ["अनुप्रस्थ काट", "आयत", "ठोस वृत्त", "गोल नली", "I आकार", "चौड़ाई", "ऊँचाई", "बाहरी व्यास", "दीवार", "वेब", "फ्लैंज", "काट लागू करें"],
  bn: ["প্রস্থচ্ছেদ", "আয়তক্ষেত্র", "নিরেট বৃত্ত", "গোল নল", "I আকৃতি", "প্রস্থ", "উচ্চতা", "বাইরের ব্যাস", "দেয়াল", "ওয়েব", "ফ্ল্যাঞ্জ", "প্রস্থচ্ছেদ প্রয়োগ করুন"],
  ta: ["குறுக்குவெட்டு", "செவ்வகம்", "திட வட்டம்", "வட்டக் குழாய்", "I வடிவம்", "அகலம்", "உயரம்", "வெளி விட்டம்", "சுவர்", "நடுத் தகடு", "விளிம்பு", "குறுக்குவெட்டைப் பயன்படுத்து"],
  ur: ["مقطع", "مستطیل", "ٹھوس دائرہ", "گول پائپ", "I شکل", "چوڑائی", "اونچائی", "بیرونی قطر", "دیوار", "ویب", "فلینج", "مقطع لاگو کریں"],
  id: ["Penampang", "Persegi panjang", "Lingkaran pejal", "Pipa bundar", "Profil I", "Lebar", "Tinggi", "Diameter luar", "Dinding", "Badan", "Sayap", "Terapkan penampang"],
  ms: ["Keratan", "Segi empat tepat", "Bulatan padu", "Tiub bulat", "Profil I", "Lebar", "Tinggi", "Diameter luar", "Dinding", "Badan", "Bebibir", "Gunakan keratan"],
  vi: ["Tiết diện", "Chữ nhật", "Tròn đặc", "Ống tròn", "Chữ I", "Rộng", "Cao", "Đường kính ngoài", "Thành ống", "Bụng", "Cánh", "Áp dụng tiết diện"],
  th: ["หน้าตัด", "สี่เหลี่ยมผืนผ้า", "วงกลมตัน", "ท่อกลม", "รูปตัว I", "กว้าง", "สูง", "เส้นผ่านศูนย์กลางนอก", "ผนัง", "เอว", "ปีก", "ใช้หน้าตัด"],
  tr: ["Kesit", "Dikdörtgen", "Dolu daire", "Dairesel boru", "I profili", "Genişlik", "Yükseklik", "Dış çap", "Et kalınlığı", "Gövde", "Başlık", "Kesiti uygula"],
  pl: ["Przekrój", "Prostokąt", "Koło pełne", "Rura okrągła", "Dwuteownik", "Szerokość", "Wysokość", "Średnica zewnętrzna", "Ścianka", "Środnik", "Półka", "Zastosuj przekrój"],
  cs: ["Průřez", "Obdélník", "Plný kruh", "Kruhová trubka", "Profil I", "Šířka", "Výška", "Vnější průměr", "Stěna", "Stojina", "Pásnice", "Použít průřez"],
  ro: ["Secțiune", "Dreptunghi", "Cerc plin", "Tub circular", "Profil I", "Lățime", "Înălțime", "Diametru exterior", "Perete", "Inimă", "Talpă", "Aplică secțiunea"],
  nl: ["Doorsnede", "Rechthoek", "Volle cirkel", "Ronde buis", "I-profiel", "Breedte", "Hoogte", "Buitendiameter", "Wand", "Lijf", "Flens", "Doorsnede toepassen"],
  sv: ["Tvärsnitt", "Rektangel", "Massiv cirkel", "Runt rör", "I-profil", "Bredd", "Höjd", "Ytterdiameter", "Vägg", "Liv", "Fläns", "Använd tvärsnitt"],
  da: ["Tværsnit", "Rektangel", "Massiv cirkel", "Rundt rør", "I-profil", "Bredde", "Højde", "Udvendig diameter", "Væg", "Krop", "Flange", "Anvend tværsnit"],
  no: ["Tverrsnitt", "Rektangel", "Massiv sirkel", "Rundt rør", "I-profil", "Bredde", "Høyde", "Ytre diameter", "Vegg", "Steg", "Flens", "Bruk tverrsnitt"],
  fi: ["Poikkileikkaus", "Suorakulmio", "Umpiympyrä", "Pyöreä putki", "I-profiili", "Leveys", "Korkeus", "Ulkohalkaisija", "Seinämä", "Uuma", "Laippa", "Käytä poikkileikkausta"],
  el: ["Διατομή", "Ορθογώνιο", "Συμπαγής κύκλος", "Κυκλικός σωλήνας", "Διατομή I", "Πλάτος", "Ύψος", "Εξωτερική διάμετρος", "Τοίχωμα", "Κορμός", "Πέλμα", "Εφαρμογή διατομής"],
  sw: ["Sehemu", "Mstatili", "Duara thabiti", "Bomba la duara", "Umbo la I", "Upana", "Urefu", "Kipenyo cha nje", "Ukuta", "Kiini", "Bawa", "Tumia sehemu"],
};

export function sectionCopy(language: string) {
  const [section, rectangle, round, tube, i, width, height, diameter, wall, web, flange, apply] =
    rows[language.toLowerCase()] ?? rows.en;
  return { section, rectangle, round, tube, i, width, height, diameter, wall, web, flange, apply };
}
