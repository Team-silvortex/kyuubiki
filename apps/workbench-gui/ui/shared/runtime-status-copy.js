const keys = ["services", "configuration", "raw", "unavailable", "pending", "running", "stopped",
    "blocked", "starting", "disabled", "unknown"];
export const ASSISTANT_RUNTIME_TRANSLATIONS = {
    en: ["Services", "Configuration & paths", "Raw diagnostics", "Status unavailable", "Not checked yet",
        "Running", "Stopped", "Blocked", "Starting", "Disabled", "Unknown"],
    zh: ["服务", "配置与路径", "原始诊断", "无法读取状态", "尚未检查",
        "运行中", "已停止", "已阻止", "启动中", "已禁用", "未知"],
    ja: ["サービス", "設定とパス", "診断の原文", "状態を取得できません", "未確認",
        "実行中", "停止", "ブロック", "起動中", "無効", "不明"],
    es: ["Servicios", "Configuración y rutas", "Diagnóstico original", "Estado no disponible", "Sin comprobar",
        "En ejecución", "Detenido", "Bloqueado", "Iniciando", "Desactivado", "Desconocido"],
    ar: ["الخدمات", "الإعدادات والمسارات", "بيانات التشخيص الأصلية", "الحالة غير متاحة", "لم يتم التحقق بعد",
        "قيد التشغيل", "متوقف", "محظور", "جارٍ البدء", "معطّل", "غير معروف"],
    bn: ["পরিষেবা", "কনফিগারেশন ও পথ", "মূল ডায়াগনস্টিক তথ্য", "অবস্থা পাওয়া যাচ্ছে না", "এখনও পরীক্ষা করা হয়নি",
        "চলছে", "বন্ধ", "অবরুদ্ধ", "চালু হচ্ছে", "নিষ্ক্রিয়", "অজানা"],
    cs: ["Služby", "Konfigurace a cesty", "Původní diagnostika", "Stav není dostupný", "Dosud nezkontrolováno",
        "Běží", "Zastaveno", "Blokováno", "Spouští se", "Zakázáno", "Neznámý"],
    da: ["Tjenester", "Konfiguration og stier", "Rå diagnostik", "Status utilgængelig", "Ikke kontrolleret endnu",
        "Kører", "Stoppet", "Blokeret", "Starter", "Deaktiveret", "Ukendt"],
    de: ["Dienste", "Konfiguration und Pfade", "Rohe Diagnosedaten", "Status nicht verfügbar", "Noch nicht geprüft",
        "Läuft", "Gestoppt", "Blockiert", "Wird gestartet", "Deaktiviert", "Unbekannt"],
    el: ["Υπηρεσίες", "Ρυθμίσεις και διαδρομές", "Αρχικά διαγνωστικά", "Μη διαθέσιμη κατάσταση", "Δεν έχει ελεγχθεί ακόμη",
        "Σε λειτουργία", "Σταματημένο", "Αποκλεισμένο", "Εκκίνηση", "Απενεργοποιημένο", "Άγνωστο"],
    fa: ["سرویس‌ها", "پیکربندی و مسیرها", "داده‌های تشخیصی خام", "وضعیت در دسترس نیست", "هنوز بررسی نشده",
        "در حال اجرا", "متوقف", "مسدود", "در حال شروع", "غیرفعال", "نامشخص"],
    fi: ["Palvelut", "Asetukset ja polut", "Alkuperäiset diagnostiikkatiedot", "Tila ei saatavilla", "Ei vielä tarkistettu",
        "Käynnissä", "Pysäytetty", "Estetty", "Käynnistyy", "Pois käytöstä", "Tuntematon"],
    fr: ["Services", "Configuration et chemins", "Diagnostic brut", "État indisponible", "Pas encore vérifié",
        "En cours", "Arrêté", "Bloqué", "Démarrage", "Désactivé", "Inconnu"],
    he: ["שירותים", "תצורה ונתיבים", "נתוני אבחון גולמיים", "המצב אינו זמין", "טרם נבדק",
        "פועל", "נעצר", "חסום", "מתחיל", "מושבת", "לא ידוע"],
    hi: ["सेवाएँ", "कॉन्फ़िगरेशन और पथ", "मूल निदान", "स्थिति उपलब्ध नहीं है", "अभी जाँच नहीं हुई",
        "चल रहा है", "रुका हुआ", "अवरुद्ध", "शुरू हो रहा है", "अक्षम", "अज्ञात"],
    id: ["Layanan", "Konfigurasi dan jalur", "Diagnostik mentah", "Status tidak tersedia", "Belum diperiksa",
        "Berjalan", "Berhenti", "Diblokir", "Memulai", "Dinonaktifkan", "Tidak diketahui"],
    it: ["Servizi", "Configurazione e percorsi", "Diagnostica originale", "Stato non disponibile", "Non ancora verificato",
        "In esecuzione", "Arrestato", "Bloccato", "Avvio", "Disattivato", "Sconosciuto"],
    ko: ["서비스", "설정 및 경로", "원본 진단", "상태를 확인할 수 없음", "아직 확인하지 않음",
        "실행 중", "중지됨", "차단됨", "시작 중", "비활성화됨", "알 수 없음"],
    ms: ["Perkhidmatan", "Konfigurasi dan laluan", "Diagnostik asal", "Status tidak tersedia", "Belum diperiksa",
        "Berjalan", "Dihentikan", "Disekat", "Sedang bermula", "Dinyahdayakan", "Tidak diketahui"],
    nl: ["Diensten", "Configuratie en paden", "Ruwe diagnostiek", "Status niet beschikbaar", "Nog niet gecontroleerd",
        "Actief", "Gestopt", "Geblokkeerd", "Wordt gestart", "Uitgeschakeld", "Onbekend"],
    no: ["Tjenester", "Konfigurasjon og stier", "Rå diagnostikk", "Status utilgjengelig", "Ikke kontrollert ennå",
        "Kjører", "Stoppet", "Blokkert", "Starter", "Deaktivert", "Ukjent"],
    pl: ["Usługi", "Konfiguracja i ścieżki", "Surowa diagnostyka", "Stan niedostępny", "Jeszcze nie sprawdzono",
        "Uruchomiono", "Zatrzymano", "Zablokowano", "Uruchamianie", "Wyłączono", "Nieznany"],
    "pt-BR": ["Serviços", "Configuração e caminhos", "Diagnóstico bruto", "Status indisponível", "Ainda não verificado",
        "Em execução", "Parado", "Bloqueado", "Iniciando", "Desativado", "Desconhecido"],
    ro: ["Servicii", "Configurare și căi", "Diagnostic brut", "Stare indisponibilă", "Neverificat încă",
        "Rulează", "Oprit", "Blocat", "Pornire", "Dezactivat", "Necunoscut"],
    ru: ["Службы", "Настройки и пути", "Исходная диагностика", "Статус недоступен", "Ещё не проверено",
        "Работает", "Остановлено", "Заблокировано", "Запускается", "Отключено", "Неизвестно"],
    sv: ["Tjänster", "Konfiguration och sökvägar", "Rå diagnostik", "Status ej tillgänglig", "Inte kontrollerat ännu",
        "Körs", "Stoppad", "Blockerad", "Startar", "Inaktiverad", "Okänd"],
    sw: ["Huduma", "Mipangilio na njia", "Uchunguzi asili", "Hali haipatikani", "Bado haijakaguliwa",
        "Inaendeshwa", "Imesimamishwa", "Imezuiwa", "Inaanza", "Imezimwa", "Haijulikani"],
    ta: ["சேவைகள்", "அமைப்புகள் மற்றும் பாதைகள்", "மூலக் கண்டறிதல்", "நிலை கிடைக்கவில்லை", "இன்னும் சரிபார்க்கப்படவில்லை",
        "இயங்குகிறது", "நிறுத்தப்பட்டது", "தடுக்கப்பட்டது", "தொடங்குகிறது", "முடக்கப்பட்டது", "தெரியவில்லை"],
    th: ["บริการ", "การตั้งค่าและเส้นทาง", "ข้อมูลวินิจฉัยดิบ", "ไม่สามารถอ่านสถานะได้", "ยังไม่ได้ตรวจสอบ",
        "กำลังทำงาน", "หยุดแล้ว", "ถูกบล็อก", "กำลังเริ่ม", "ปิดใช้งาน", "ไม่ทราบ"],
    tr: ["Hizmetler", "Yapılandırma ve yollar", "Ham tanılama", "Durum kullanılamıyor", "Henüz denetlenmedi",
        "Çalışıyor", "Durduruldu", "Engellendi", "Başlatılıyor", "Devre dışı", "Bilinmiyor"],
    uk: ["Служби", "Налаштування та шляхи", "Початкова діагностика", "Стан недоступний", "Ще не перевірено",
        "Працює", "Зупинено", "Заблоковано", "Запускається", "Вимкнено", "Невідомо"],
    ur: ["خدمات", "ترتیبات اور راستے", "اصل تشخیصی معلومات", "حیثیت دستیاب نہیں", "ابھی جانچ نہیں ہوئی",
        "چل رہا ہے", "رکا ہوا", "مسدود", "شروع ہو رہا ہے", "غیر فعال", "نامعلوم"],
    vi: ["Dịch vụ", "Cấu hình và đường dẫn", "Chẩn đoán gốc", "Không đọc được trạng thái", "Chưa kiểm tra",
        "Đang chạy", "Đã dừng", "Bị chặn", "Đang khởi động", "Đã tắt", "Không xác định"],
    "zh-TW": ["服務", "設定與路徑", "原始診斷", "無法讀取狀態", "尚未檢查",
        "執行中", "已停止", "已阻止", "啟動中", "已停用", "未知"],
};
export function assistantRuntimeCopy(language) {
    const row = Object.hasOwn(ASSISTANT_RUNTIME_TRANSLATIONS, language)
        ? ASSISTANT_RUNTIME_TRANSLATIONS[language] : ASSISTANT_RUNTIME_TRANSLATIONS.en;
    return Object.fromEntries(keys.map((key, index) => [key, row[index]]));
}
// The two smaller shells ship only the labels used by the status cards.
// The localization contract compares this projection to all Hub language packs.
const cardKeys = ["control", "authority", "standalone", "selfDirected", "endpoint", "session", "region", "zone", "cooldown", "failures", "lastFailure",
    "title", "frontend", "controlPlane", "status", "agents", "deployment", "health",
    "local", "cloud", "distributed", "degraded", "remote", "managed", "mesh", "all"];
const cardRows = {
    "en": ["Control", "Authority", "Standalone", "Self-directed", "Endpoint", "Session", "Region", "Zone", "Cooldown", "Failures", "Last failure",
        "Local runtime", "Frontend", "Control plane", "Status", "Agents (running / total)", "Deploy", "Health", "Local",
        "Cloud", "Distributed", "Degraded", "Remote agents", "Orchestra-managed", "Offline mesh", "All"],
    "zh": ["控制模式", "控制权归属", "独立运行", "自主控制", "服务地址", "会话", "区域", "可用区", "冷却时间", "连续失败次数", "上次失败原因",
        "本机运行时", "前端", "控制面", "状态", "Agent（运行中 / 总数）", "部署", "健康状态", "本机",
        "云端", "分布式", "性能下降", "远端 Agent", "Orchestra 托管", "离线 Mesh", "全部"],
    "ja": ["制御モード", "制御権", "スタンドアロン", "自律制御", "接続先", "セッション", "リージョン", "ゾーン", "待機時間", "連続失敗回数", "直近の失敗原因",
        "ローカル環境", "フロントエンド", "制御プレーン", "状態", "エージェント（稼働中 / 合計）", "デプロイ", "稼働状況", "ローカル",
        "クラウド", "分散", "機能低下", "リモートエージェント", "Orchestra 管理下", "オフラインメッシュ", "すべて"],
    "es": ["Modo de control", "Autoridad", "Independiente", "Autogestión", "Punto de conexión", "Sesión", "Región", "Zona", "Espera", "Fallos consecutivos", "Último fallo",
        "Entorno local", "Interfaz", "Plano de control", "Estado", "Agentes (activos / total)", "Despliegue", "Estado del sistema", "Local",
        "Nube", "Distribuido", "Degradado", "Agentes remotos", "Gestionados por Orchestra", "Malla sin conexión", "Todo"],
    "ar": ["وضع التحكم", "جهة التحكم", "مستقل", "تحكم ذاتي", "نقطة الاتصال", "الجلسة", "المنطقة", "النطاق", "وقت الانتظار", "إخفاقات متتالية", "سبب الإخفاق الأخير",
        "بيئة التشغيل المحلية", "الواجهة", "طبقة التحكم", "الحالة", "الوكلاء (نشط / الإجمالي)", "النشر", "سلامة النظام", "محلي",
        "سحابي", "موزّع", "أداء متراجع", "الوكلاء البعيدون", "بإدارة Orchestra", "شبكة مستقلة", "الكل"],
    "bn": ["নিয়ন্ত্রণ পদ্ধতি", "নিয়ন্ত্রণকারী", "স্বতন্ত্র", "স্বনিয়ন্ত্রিত", "সংযোগ ঠিকানা", "সেশন", "অঞ্চল", "জোন", "অপেক্ষার সময়", "পরপর ব্যর্থতা", "শেষ ব্যর্থতার কারণ",
        "স্থানীয় রানটাইম", "ইন্টারফেস", "নিয়ন্ত্রণ স্তর", "অবস্থা", "এজেন্ট (সক্রিয় / মোট)", "ডেপ্লয়", "সিস্টেমের অবস্থা", "স্থানীয়",
        "ক্লাউড", "বিতরণকৃত", "কর্মক্ষমতা কমেছে", "দূরবর্তী এজেন্ট", "Orchestra পরিচালিত", "অফলাইন মেশ", "সব"],
    "cs": ["Režim řízení", "Řídicí autorita", "Samostatný", "Vlastní řízení", "Koncový bod", "Relace", "Oblast", "Zóna", "Doba čekání", "Následná selhání", "Poslední chyba",
        "Místní prostředí", "Rozhraní", "Řídicí vrstva", "Stav", "Agenti (aktivní / celkem)", "Nasadit", "Stav systému", "Místní",
        "Cloud", "Distribuovaný", "Omezený provoz", "Vzdálení agenti", "Spravuje Orchestra", "Síť mesh offline", "Vše"],
    "da": ["Styringstilstand", "Styringsansvar", "Selvstændig", "Selvstyret", "Slutpunkt", "Session", "Område", "Zone", "Ventetid", "Fejl i træk", "Seneste fejl",
        "Lokalt miljø", "Brugerflade", "Kontrolplan", "Tilstand", "Agenter (aktive / i alt)", "Udrul", "Systemtilstand", "Lokal",
        "Sky", "Distribueret", "Nedsat drift", "Fjernagenter", "Styret af Orchestra", "Offline meshnetværk", "Alle"],
    "de": ["Steuerungsmodus", "Zuständigkeit", "Eigenständig", "Selbstgesteuert", "Endpunkt", "Sitzung", "Region", "Zone", "Wartezeit", "Fehler in Folge", "Letzter Fehler",
        "Lokale Laufzeit", "Oberfläche", "Steuerungsebene", "Status", "Agenten (aktiv / gesamt)", "Bereitstellen", "Systemzustand", "Lokal",
        "Cloud", "Verteilt", "Eingeschränkt", "Remote-Agenten", "Von Orchestra verwaltet", "Offline-Mesh", "Alle"],
    "el": ["Τρόπος ελέγχου", "Αρμόδιος ελέγχου", "Ανεξάρτητη λειτουργία", "Αυτοδιαχείριση", "Σημείο σύνδεσης", "Συνεδρία", "Περιοχή", "Ζώνη", "Χρόνος αναμονής", "Διαδοχικές αποτυχίες", "Τελευταία αποτυχία",
        "Τοπικό περιβάλλον", "Διεπαφή", "Επίπεδο ελέγχου", "Κατάσταση", "Πράκτορες (ενεργοί / σύνολο)", "Ανάπτυξη", "Υγεία συστήματος", "Τοπικά",
        "Νέφος", "Κατανεμημένη", "Περιορισμένη λειτουργία", "Απομακρυσμένοι πράκτορες", "Υπό το Orchestra", "Αυτόνομο mesh", "Όλα"],
    "fa": ["حالت کنترل", "مرجع کنترل", "مستقل", "خودگردان", "نشانی اتصال", "نشست", "منطقه", "ناحیه", "زمان انتظار", "خطاهای پیاپی", "آخرین خطا",
        "محیط اجرای محلی", "رابط کاربری", "لایه کنترل", "وضعیت", "عامل‌ها (فعال / کل)", "استقرار", "سلامت سامانه", "محلی",
        "ابری", "توزیع‌شده", "افت کارایی", "عامل‌های راه دور", "زیر نظر Orchestra", "شبکه مش آفلاین", "همه"],
    "fi": ["Ohjaustila", "Ohjausvastuu", "Itsenäinen", "Itseohjautuva", "Päätepiste", "Istunto", "Alue", "Vyöhyke", "Odotusaika", "Peräkkäiset virheet", "Viimeisin virhe",
        "Paikallinen ajoympäristö", "Käyttöliittymä", "Ohjaustaso", "Tila", "Agentit (käynnissä / yhteensä)", "Julkaise", "Järjestelmän tila", "Paikallinen",
        "Pilvi", "Hajautettu", "Heikentynyt", "Etäagentit", "Orchestran hallinnassa", "Erillinen mesh-verkko", "Kaikki"],
    "fr": ["Mode de contrôle", "Autorité", "Autonome", "Autogéré", "Point de terminaison", "Session", "Région", "Zone", "Délai d’attente", "Échecs consécutifs", "Dernier échec",
        "Exécution locale", "Interface", "Plan de contrôle", "État", "Agents (actifs / total)", "Déployer", "État du système", "Local",
        "Cloud", "Distribué", "Dégradé", "Agents distants", "Gérés par Orchestra", "Maillage hors ligne", "Tout"],
    "he": ["מצב בקרה", "סמכות בקרה", "עצמאי", "בקרה עצמית", "נקודת קצה", "הפעלה", "אזור", "תחום", "זמן המתנה", "כשלים רצופים", "כשל אחרון",
        "סביבת ריצה מקומית", "ממשק", "מישור הבקרה", "מצב", "סוכנים (פעילים / סה״כ)", "פריסה", "תקינות", "מקומי",
        "ענן", "מבוזר", "תפקוד מוגבל", "סוכנים מרוחקים", "בניהול Orchestra", "רשת עצמאית", "הכול"],
    "hi": ["नियंत्रण मोड", "नियंत्रण प्राधिकारी", "स्वतंत्र", "स्वनियंत्रित", "कनेक्शन पता", "सत्र", "क्षेत्र", "ज़ोन", "प्रतीक्षा समय", "लगातार विफलताएँ", "पिछली विफलता",
        "स्थानीय रनटाइम", "इंटरफ़ेस", "नियंत्रण तल", "स्थिति", "एजेंट (सक्रिय / कुल)", "तैनात करें", "सिस्टम की स्थिति", "स्थानीय",
        "क्लाउड", "वितरित", "क्षमता घटी", "दूरस्थ एजेंट", "Orchestra से प्रबंधित", "ऑफ़लाइन मेश", "सभी"],
    "id": ["Mode kendali", "Pemegang kendali", "Mandiri", "Dikendalikan sendiri", "Titik akhir", "Sesi", "Wilayah", "Zona", "Waktu tunggu", "Kegagalan beruntun", "Kegagalan terakhir",
        "Lingkungan lokal", "Antarmuka", "Bidang kendali", "Status", "Agen (aktif / total)", "Terapkan", "Kesehatan sistem", "Lokal",
        "Awan", "Terdistribusi", "Menurun", "Agen jarak jauh", "Dikelola Orchestra", "Mesh luring", "Semua"],
    "it": ["Modalità di controllo", "Autorità", "Indipendente", "Autogestito", "Punto di connessione", "Sessione", "Regione", "Zona", "Tempo di attesa", "Errori consecutivi", "Ultimo errore",
        "Ambiente locale", "Interfaccia", "Piano di controllo", "Stato", "Agenti (attivi / totali)", "Distribuisci", "Integrità", "Locale",
        "Cloud", "Distribuita", "Limitato", "Agenti remoti", "Gestiti da Orchestra", "Rete mesh offline", "Tutti"],
    "ko": ["제어 모드", "제어 주체", "독립 실행", "자체 제어", "연결 주소", "세션", "리전", "영역", "대기 시간", "연속 실패 횟수", "최근 실패 원인",
        "로컬 실행 환경", "프런트엔드", "제어 영역", "상태", "에이전트(실행 중 / 전체)", "배포", "시스템 상태", "로컬",
        "클라우드", "분산", "성능 저하", "원격 에이전트", "Orchestra 관리", "오프라인 메시", "전체"],
    "ms": ["Mod kawalan", "Pihak pengawal", "Kendiri", "Kawalan sendiri", "Titik akhir", "Sesi", "Wilayah", "Zon", "Tempoh menunggu", "Kegagalan berturut-turut", "Kegagalan terakhir",
        "Persekitaran setempat", "Antara muka", "Satah kawalan", "Status", "Ejen (aktif / jumlah)", "Laksana", "Kesihatan sistem", "Setempat",
        "Awan", "Teragih", "Prestasi merosot", "Ejen jauh", "Diurus oleh Orchestra", "Mesh luar talian", "Semua"],
    "nl": ["Besturingsmodus", "Beheerder", "Zelfstandig", "Zelfgestuurd", "Eindpunt", "Sessie", "Regio", "Zone", "Wachttijd", "Opeenvolgende fouten", "Laatste fout",
        "Lokale omgeving", "Interface", "Besturingslaag", "Status", "Agents (actief / totaal)", "Uitrollen", "Systeemstatus", "Lokaal",
        "Cloud", "Gedistribueerd", "Beperkt", "Externe agents", "Beheerd door Orchestra", "Offline meshnetwerk", "Alles"],
    "no": ["Styringsmodus", "Styringsansvar", "Frittstående", "Selvstyrt", "Endepunkt", "Økt", "Region", "Sone", "Ventetid", "Feil på rad", "Siste feil",
        "Lokalt kjøremiljø", "Grensesnitt", "Kontrollplan", "Status", "Agenter (aktive / totalt)", "Distribuer", "Systemhelse", "Lokal",
        "Sky", "Distribuert", "Redusert drift", "Eksterne agenter", "Administrert av Orchestra", "Frakoblet mesh", "Alle"],
    "pl": ["Tryb sterowania", "Podmiot sterujący", "Samodzielny", "Samosterowanie", "Punkt końcowy", "Sesja", "Region", "Strefa", "Czas oczekiwania", "Kolejne błędy", "Ostatni błąd",
        "Środowisko lokalne", "Interfejs", "Warstwa sterowania", "Stan", "Agenci (aktywni / wszyscy)", "Wdróż", "Kondycja", "Lokalnie",
        "Chmura", "Rozproszony", "Ograniczone działanie", "Zdalni agenci", "Zarządzani przez Orchestra", "Sieć mesh offline", "Wszystkie"],
    "pt-BR": ["Modo de controle", "Autoridade", "Independente", "Autogerenciado", "Ponto de conexão", "Sessão", "Região", "Zona", "Tempo de espera", "Falhas consecutivas", "Última falha",
        "Ambiente local", "Interface", "Plano de controle", "Estado", "Agentes (ativos / total)", "Implantar", "Integridade", "Local",
        "Nuvem", "Distribuído", "Degradado", "Agentes remotos", "Gerenciados pelo Orchestra", "Malha offline", "Todos"],
    "ro": ["Mod de control", "Autoritate", "Independent", "Autogestionat", "Punct de conectare", "Sesiune", "Regiune", "Zonă", "Timp de așteptare", "Erori consecutive", "Ultima eroare",
        "Mediu local", "Interfață", "Plan de control", "Stare", "Agenți (activi / total)", "Implementare", "Starea sistemului", "Local",
        "Cloud", "Distribuit", "Degradat", "Agenți la distanță", "Gestionați de Orchestra", "Rețea mesh offline", "Toate"],
    "ru": ["Режим управления", "Кто управляет", "Автономный", "Самоуправление", "Адрес подключения", "Сеанс", "Регион", "Зона", "Время ожидания", "Ошибки подряд", "Последняя ошибка",
        "Локальная среда", "Интерфейс", "Контур управления", "Состояние", "Агенты (активны / всего)", "Развернуть", "Состояние системы", "Локально",
        "Облако", "Распределённый", "Сбои в работе", "Удалённые агенты", "Под управлением Orchestra", "Автономная сеть Mesh", "Все"],
    "sv": ["Styrningsläge", "Styransvar", "Fristående", "Självstyrd", "Slutpunkt", "Session", "Region", "Zon", "Väntetid", "Fel i följd", "Senaste fel",
        "Lokal körmiljö", "Gränssnitt", "Kontrollplan", "Status", "Agenter (aktiva / totalt)", "Distribuera", "Systemhälsa", "Lokalt",
        "Moln", "Distribuerat", "Nedsatt funktion", "Fjärragenter", "Hanteras av Orchestra", "Offline-mesh", "Alla"],
    "sw": ["Hali ya udhibiti", "Msimamizi", "Huru", "Inajidhibiti", "Anwani ya muunganisho", "Kipindi", "Eneo", "Kanda", "Muda wa kusubiri", "Hitilafu mfululizo", "Hitilafu ya mwisho",
        "Mazingira ya ndani", "Kiolesura", "Safu ya udhibiti", "Hali", "Ajenti (zinazotumika / jumla)", "Sambaza", "Afya ya mfumo", "Ndani",
        "Wingu", "Iliyosambazwa", "Utendaji umepungua", "Ajenti za mbali", "Zinazosimamiwa na Orchestra", "Mtandao wa mesh nje ya mtandao", "Zote"],
    "ta": ["கட்டுப்பாட்டு முறை", "கட்டுப்பாட்டு அதிகாரம்", "தனித்தியக்கம்", "சுய கட்டுப்பாடு", "இணைப்பு முகவரி", "அமர்வு", "பகுதி", "மண்டலம்", "காத்திருப்பு நேரம்", "தொடர் தோல்விகள்", "கடைசித் தோல்வி",
        "உள்ளூர் இயக்கச் சூழல்", "இடைமுகம்", "கட்டுப்பாட்டுத் தளம்", "நிலை", "முகவர்கள் (இயக்கத்தில் / மொத்தம்)", "நிறுவல்", "கணினி நலம்", "உள்ளூர்",
        "மேகம்", "பகிர்ந்தமைந்தது", "திறன் குறைவு", "தொலை முகவர்கள்", "Orchestra நிர்வாகம்", "இணையமில்லா மெஷ்", "அனைத்தும்"],
    "th": ["โหมดควบคุม", "ผู้ควบคุม", "ทำงานอิสระ", "ควบคุมตนเอง", "จุดเชื่อมต่อ", "เซสชัน", "ภูมิภาค", "โซน", "เวลารอ", "ความล้มเหลวติดต่อกัน", "ข้อผิดพลาดล่าสุด",
        "สภาพแวดล้อมในเครื่อง", "ส่วนติดต่อ", "ระบบควบคุม", "สถานะ", "เอเจนต์ (ทำงาน / ทั้งหมด)", "ปรับใช้", "สุขภาพระบบ", "ในเครื่อง",
        "คลาวด์", "กระจาย", "ประสิทธิภาพลดลง", "เอเจนต์ระยะไกล", "จัดการโดย Orchestra", "เมชออฟไลน์", "ทั้งหมด"],
    "tr": ["Denetim modu", "Denetim yetkisi", "Bağımsız", "Öz yönetimli", "Uç nokta", "Oturum", "Bölge", "Alan", "Bekleme süresi", "Ardışık hatalar", "Son hata",
        "Yerel ortam", "Arayüz", "Kontrol düzlemi", "Durum", "Aracılar (çalışan / toplam)", "Dağıt", "Sistem sağlığı", "Yerel",
        "Bulut", "Dağıtık", "Kısıtlı", "Uzak aracılar", "Orchestra yönetiminde", "Çevrimdışı ağ", "Tümü"],
    "uk": ["Режим керування", "Хто керує", "Автономний", "Самокерування", "Адреса підключення", "Сеанс", "Регіон", "Зона", "Час очікування", "Послідовні помилки", "Остання помилка",
        "Локальне середовище", "Інтерфейс", "Контур керування", "Стан", "Агенти (активні / усього)", "Розгорнути", "Стан системи", "Локально",
        "Хмара", "Розподілений", "Обмежена робота", "Віддалені агенти", "Під керуванням Orchestra", "Автономна мережа Mesh", "Усі"],
    "ur": ["کنٹرول کا طریقہ", "کنٹرول کا اختیار", "خود مختار", "خودکار کنٹرول", "رابطے کا پتہ", "نشست", "خطہ", "زون", "انتظار کا وقت", "مسلسل ناکامیاں", "آخری ناکامی",
        "مقامی ماحول", "انٹرفیس", "کنٹرول کی تہہ", "حالت", "ایجنٹ (فعال / کل)", "تعینات کریں", "نظام کی صحت", "مقامی",
        "کلاؤڈ", "تقسیم شدہ", "کمزور کارکردگی", "دور دراز ایجنٹ", "Orchestra کے زیر انتظام", "آف لائن میش", "سب"],
    "vi": ["Chế độ điều khiển", "Quyền điều khiển", "Độc lập", "Tự quản", "Điểm kết nối", "Phiên", "Khu vực", "Vùng", "Thời gian chờ", "Lỗi liên tiếp", "Lỗi gần nhất",
        "Môi trường cục bộ", "Giao diện", "Lớp điều khiển", "Trạng thái", "Tác nhân (đang chạy / tổng)", "Triển khai", "Tình trạng hệ thống", "Cục bộ",
        "Đám mây", "Phân tán", "Suy giảm", "Tác nhân từ xa", "Do Orchestra quản lý", "Mạng lưới ngoại tuyến", "Tất cả"],
    "zh-TW": ["控制模式", "控制權歸屬", "獨立執行", "自主控制", "連線端點", "工作階段", "區域", "可用區", "冷卻時間", "連續失敗次數", "上次失敗原因",
        "本機執行環境", "前端", "控制平面", "狀態", "代理程式（執行中 / 總數）", "部署", "系統健康狀態", "本機",
        "雲端", "分散式", "效能下降", "遠端代理程式", "由 Orchestra 管理", "離線 Mesh", "全部"],
};
export function runtimeLabels(language) {
    const row = Object.hasOwn(cardRows, language) ? cardRows[language] : cardRows.en;
    return Object.fromEntries(cardKeys.map((key, i) => [key, row[i]]));
}
// Translate presentation only. IDs, filter keys and diagnostics remain protocol values.
export function runtimeCardPresenter(language, labels = runtimeLabels(language), counts) {
    const services = assistantRuntimeCopy(language);
    const tokens = new Map([
        ...Object.entries(services),
        ["local", labels.local], ["cloud", labels.cloud], ["distributed", labels.distributed],
        ["degraded", labels.degraded], ["standalone", labels.standalone],
        ["self_directed", labels.selfDirected], ["orch_managed", labels.managed],
        ["single_orchestrator", labels.managed], ["offline_mesh", labels.mesh],
    ]);
    const value = (raw) => tokens.get(raw) ?? raw;
    const names = {
        ...labels, orchestrator: labels.controlPlane, cooldown: labels.cooldown + " (ms)",
    };
    const filters = new Map([
        ["all", labels.all], ["orch-managed", labels.managed],
        ["offline-mesh", labels.mesh], ["degraded", labels.degraded],
    ]);
    function presentCard(entry) {
        const remote = entry.filterTags?.includes("mesh");
        const controller = entry.type === "orchestrator";
        const label = entry.type === "frontend" ? labels.frontend : controller ? labels.controlPlane : entry.label;
        const fields = entry.detail.fields;
        const items = fields.flatMap(field => {
            if (!field.key)
                return [field];
            if (field.key === "activeAgents" || field.key === "agents")
                return [];
            const token = ["status", "deployment", "control", "authority"].includes(field.key);
            return [{ ...field, label: names[field.key] ?? field.label, value: token ? value(field.value) : field.value }];
        });
        if (controller) {
            // Hub may explicitly mark contradictory counters as unknown. Do not replace that decision.
            if (counts !== undefined) {
                items.push({ label: labels.agents, value: counts ? counts.active + " / " + counts.total : services.unknown });
            }
            else {
                const active = fields.find(f => f.key === "activeAgents")?.value;
                const total = fields.find(f => f.key === "agents")?.value;
                if (active || total)
                    items.push({ label: labels.agents, value: (active ?? "?") + " / " + (total ?? "?") });
            }
        }
        return {
            ...entry, label, statusLabel: value(entry.status), badgeLabel: value(entry.badge),
            detail: {
                ...entry.detail, title: language === "en" ? entry.detail.title : label,
                eyebrow: remote ? labels.remote : labels.title, fields: items,
            },
        };
    }
    return (model) => ({
        ...model, runtimes: model.runtimes.map(presentCard),
        filters: model.filters.map(filter => ({ ...filter, label: filters.get(filter.value) ?? filter.label })),
    });
}
