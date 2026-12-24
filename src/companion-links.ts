import type { CanonicalLocale } from "./cache";

export interface CompanionLink {
  label: string;
  url: string;
}

export interface CompanionReading {
  note?: string;
  links: CompanionLink[];
}

const BEYOND_BASE_URL = "https://audreyt.org/beyond-the-boring-slide";
const NOEMA_BASE_URL = "https://audreyt.org/noema-pace";
const WEBINAR_CONV_ID = "mmjan4nhog";
const POLIS_TW_HOST = "polis.tw";

const NOTE_BY_LOCALE: Record<CanonicalLocale, string> = {
  en: "Open through the end of 2026 · Related reading",
  "zh-TW": "本場討論開放至 2026 年底 · 延伸閱讀",
  "zh-CN": "本场讨论开放至 2026 年底 · 延伸阅读",
  ja: "2026年末まで開放 · 関連エッセイ",
  ko: "2026년 말까지 개방 · 관련 글",
  vi: "Mở đến hết năm 2026 · Bài viết liên quan",
  th: "เปิดจนถึงสิ้นปี 2026 · บทความที่เกี่ยวข้อง",
  id: "Terbuka hingga akhir 2026 · Bacaan terkait",
  ms: "Terbuka sehingga akhir 2026 · Bacaan berkaitan",
  tl: "Bukas hanggang sa katapusan ng 2026 · Kaugnay na babasahin",
  hi: "2026 के अंत तक खुला · संबंधित लेख",
  bn: "2026 সালের শেষ পর্যন্ত খোলা · সম্পর্কিত লেখা",
  ta: "2026 இறுதி வரை திறந்திருக்கும் · தொடர்புடைய வாசிப்பு",
  es: "Abierto hasta finales de 2026 · Lecturas relacionadas",
  "pt-BR": "Aberto até o final de 2026 · Leituras relacionadas",
  fr: "Ouvert jusqu’à la fin de 2026 · Lectures connexes",
  de: "Bis Ende 2026 geöffnet · Weiterführende Lektüre",
  it: "Aperta fino alla fine del 2026 · Letture correlate",
  nl: "Open tot eind 2026 · Verder lezen",
  pl: "Otwarta do końca 2026 r. · Powiązane lektury",
  uk: "Відкрито до кінця 2026 року · Пов’язані матеріали",
  ru: "Открыто до конца 2026 года · Материалы по теме",
  sr: "Отворено до краја 2026. · Повезана литература",
  tr: "2026 sonuna kadar açık · İlgili okumalar",
  sv: "Öppet till slutet av 2026 · Relaterad läsning",
  sw: "Wazi hadi mwisho wa 2026 · Usomaji unaohusiana",
  am: "እስከ 2026 መጨረሻ ድረስ ክፍት ነው፤ ተዛማጅ ንባቦች",
  ar: "مفتوحة حتى نهاية 2026 · قراءات ذات صلة",
  fa: "تا پایان 2026 باز است · مطالب مرتبط",
  he: "פתוח עד סוף 2026 · קריאה נוספת",
  ur: "2026 کے آخر تک کھلا · متعلقہ مطالعہ",
};

const BEYOND_LABEL_BY_LOCALE: Record<CanonicalLocale, string> = {
  en: "Beyond the Boring Slide",
  "zh-TW": "無聊投影片之外",
  "zh-CN": "无聊幻灯片之外",
  ja: "退屈なスライドの向こう側",
  ko: "지루한 슬라이드를 넘어",
  vi: "Vượt Ra Ngoài Slide Tẻ Nhạt",
  th: "เหนือกว่าสไลด์ที่น่าเบื่อ",
  id: "Melampaui Slide yang Membosankan",
  ms: "Melangkaui Slaid yang Membosankan",
  tl: "Lampas sa Nakababagot na Slide",
  hi: "उबाऊ स्लाइड से आगे",
  bn: "বিরক্তিকর স্লাইডের ওপারে",
  ta: "சலிப்பூட்டும் ஸ்லைடைத் தாண்டி",
  es: "Más allá de la diapositiva aburrida",
  "pt-BR": "Além do Slide Entediante",
  fr: "Au-delà de la diapositive ennuyeuse",
  de: "Jenseits der langweiligen Folie",
  it: "Oltre la slide noiosa",
  nl: "Voorbij de saaie slide",
  pl: "Poza nudnym slajdem",
  uk: "За межами нудного слайда",
  ru: "За пределами скучного слайда",
  sr: "Иза досадног слајда",
  tr: "Sıkıcı Slaytın Ötesinde",
  sv: "Bortom den tråkiga bilden",
  sw: "Zaidi ya Slaidi ya Kuchosha",
  am: "ከአሰልቺው ስላይድ ባሻገር",
  ar: "ما وراء الشريحة المملة",
  fa: "فراسوی اسلاید خسته‌کننده",
  he: "מעבר לשקופית המשעממת",
  ur: "بورنگ سلائیڈ سے آگے",
};

const NOEMA_LABEL_BY_LOCALE: Record<CanonicalLocale, string> = {
  en: "Let The People Set The Pace Of Frontier AI (Noema)",
  "zh-TW": "讓人民設定前沿 AI 的步調（Noema）",
  "zh-CN": "让人民来定前沿 AI 的节奏（Noema）",
  ja: "フロンティアAIのペースを、人々の手に（Noema）",
  ko: "사람들이 프론티어 AI의 속도를 정하게 하라 (Noema)",
  vi: "Để Nhân Dân Định Nhịp Độ AI Tiên Phong (Noema)",
  th: "ให้ประชาชนเป็นผู้กำหนดจังหวะของปัญญาประดิษฐ์ขั้นแนวหน้า (Noema)",
  id: "Biarkan Rakyat Menentukan Laju AI Frontier (Noema)",
  ms: "Biarkan Rakyat Menetapkan Rentak AI Frontier (Noema)",
  tl: "Hayaan ang Bayan ang Magtakda ng Bilis ng Frontier AI (Noema)",
  hi: "लोगों को फ्रंटियर एआई की गति तय करने दें (Noema)",
  bn: "ফ্রন্টিয়ার এআইয়ের গতি জনগণই স্থির করুক (Noema)",
  ta: "முன்னணி AI-இன் வேகத்தை மக்களே தீர்மானிக்கட்டும் (Noema)",
  es: "Que el pueblo marque el ritmo de la IA de frontera (Noema)",
  "pt-BR": "Que o Povo Defina o Ritmo da IA de Fronteira (Noema)",
  fr: "Que le peuple donne le rythme de l’IA de frontière (Noema)",
  de: "Lasst das Volk das Tempo der Frontier-KI bestimmen (Noema)",
  it: "Che sia il popolo a stabilire il ritmo dell'AI di frontiera (Noema)",
  nl: "Laat het volk het tempo van frontier-AI bepalen (Noema)",
  pl: "Niech ludzie wyznaczają tempo AI granicznej (Noema)",
  uk: "Нехай люди задають темп фронтирному ШІ (Noema)",
  ru: "Пусть люди задают темп пограничного ИИ (Noema)",
  sr: "Нека људи одреде темпо најнапредније вештачке интелигенције (Noema)",
  tr: "Sınır Yapay Zekânın Hızını Halk Belirlesin (Noema)",
  sv: "Låt folket sätta takten för AI vid forskningsfronten (Noema)",
  sw: "Waacheni Watu Waamue Kasi ya Akili Bandia ya Mipaka (Noema)",
  am: "የግንባር ቀደም ሰው ሠራሽ እውቀትን ፍጥነት ሕዝቡ ይወስን (Noema)",
  ar: "ليدع الشعب يحدّد إيقاع الذكاء الاصطناعي الحدودي (Noema)",
  fa: "بگذارید مردم سرعت هوش مصنوعی مرزی را تعیین کنند (Noema)",
  he: "לתת לעם לקבוע את קצב הבינה המלאכותית החזיתית (Noema)",
  ur: "عوام فرنٹیئر مصنوعی ذہانت کی رفتار طے کریں (Noema)",
};

/**
 * Curated external companion reading for `mmjan4nhog` on polis.tw so participants
 * see localized links to the full essays without mutating DO description/translations.
 */
export function resolveCompanionReading(
  conversationId: string,
  lang: CanonicalLocale,
  canonicalHost?: string,
): CompanionReading | null {
  const host = canonicalHost?.trim().toLowerCase().replace(/\.$/, "").replace(/:\d+$/, "") || "";
  if (host !== POLIS_TW_HOST) return null;
  if (conversationId.trim().toLowerCase() !== WEBINAR_CONV_ID) return null;

  const langParam = encodeURIComponent(lang);
  return {
    note: NOTE_BY_LOCALE[lang] ?? NOTE_BY_LOCALE.en,
    links: [
      {
        label: BEYOND_LABEL_BY_LOCALE[lang] ?? BEYOND_LABEL_BY_LOCALE.en,
        url: `${BEYOND_BASE_URL}?lang=${langParam}`,
      },
      {
        label: NOEMA_LABEL_BY_LOCALE[lang] ?? NOEMA_LABEL_BY_LOCALE.en,
        url: `${NOEMA_BASE_URL}?lang=${langParam}`,
      },
    ],
  };
}
