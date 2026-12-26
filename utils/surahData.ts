export interface SurahInfo {
  number: number;
  nameBn: string;
  nameAr: string;
  ayahCount: number;
}

export const surahList: SurahInfo[] = [
  { number: 1, nameBn: 'আল-ফাতিহা', nameAr: 'الفاتحة', ayahCount: 7 },
  { number: 2, nameBn: 'আল-বাক্বারাহ', nameAr: 'البقرة', ayahCount: 286 },
  { number: 3, nameBn: 'আলে ইমরান', nameAr: 'آل عمران', ayahCount: 200 },
  { number: 4, nameBn: 'আন-নিসা', nameAr: 'النساء', ayahCount: 176 },
  { number: 5, nameBn: 'আল-মায়িদাহ', nameAr: 'المائدة', ayahCount: 120 },
  { number: 6, nameBn: 'আল-আনআম', nameAr: 'الأنعام', ayahCount: 165 },
  { number: 7, nameBn: 'আল-আরাফ', nameAr: 'الأعراف', ayahCount: 206 },
  { number: 8, nameBn: 'আল-আনফাল', nameAr: 'الأنفال', ayahCount: 75 },
  { number: 9, nameBn: 'আত-তাওবাহ', nameAr: 'التوبة', ayahCount: 129 },
  { number: 10, nameBn: 'ইউনুস', nameAr: 'يونس', ayahCount: 109 },
  { number: 11, nameBn: 'হুদ', nameAr: 'هود', ayahCount: 123 },
  { number: 12, nameBn: 'ইউসুফ', nameAr: 'يوسف', ayahCount: 111 },
  { number: 13, nameBn: 'আর-রাদ', nameAr: 'الرعد', ayahCount: 43 },
  { number: 14, nameBn: 'ইবরাহীম', nameAr: 'إبراهيم', ayahCount: 52 },
  { number: 15, nameBn: 'আল-হিজর', nameAr: 'الحجر', ayahCount: 99 },
  { number: 16, nameBn: 'আন-নাহল', nameAr: 'النحل', ayahCount: 128 },
  { number: 17, nameBn: 'বনী ইসরাঈল', nameAr: 'الإسراء', ayahCount: 111 },
  { number: 18, nameBn: 'আল-কাহফ', nameAr: 'الكهف', ayahCount: 110 },
  { number: 19, nameBn: 'মারইয়াম', nameAr: 'مريم', ayahCount: 98 },
  { number: 20, nameBn: 'ত্বাহা', nameAr: 'طه', ayahCount: 135 },
  { number: 21, nameBn: 'আল-আম্বিয়া', nameAr: 'الأنبياء', ayahCount: 112 },
  { number: 22, nameBn: 'আল-হাজ্জ', nameAr: 'الحج', ayahCount: 78 },
  { number: 23, nameBn: 'আল-মুমিনূন', nameAr: 'المؤمنون', ayahCount: 118 },
  { number: 24, nameBn: 'আন-নূর', nameAr: 'النور', ayahCount: 64 },
  { number: 25, nameBn: 'আল-ফুরকান', nameAr: 'الفرقان', ayahCount: 77 },
  { number: 26, nameBn: 'আশ-শুআরা', nameAr: 'الشعراء', ayahCount: 227 },
  { number: 27, nameBn: 'আন-নামল', nameAr: 'النمل', ayahCount: 93 },
  { number: 28, nameBn: 'আল-ক্বাসাস', nameAr: 'القصص', ayahCount: 88 },
  { number: 29, nameBn: 'আল-আনকাবূত', nameAr: 'العنكبوت', ayahCount: 69 },
  { number: 30, nameBn: 'আর-রূম', nameAr: 'الروم', ayahCount: 60 },
  { number: 31, nameBn: 'লুকমান', nameAr: 'لقمان', ayahCount: 34 },
  { number: 32, nameBn: 'আস-সাজদাহ', nameAr: 'السجدة', ayahCount: 30 },
  { number: 33, nameBn: 'আল-আহযাব', nameAr: 'الأحزاب', ayahCount: 73 },
  { number: 34, nameBn: 'সাবা', nameAr: 'سبأ', ayahCount: 54 },
  { number: 35, nameBn: 'ফাতির', nameAr: 'فاطر', ayahCount: 45 },
  { number: 36, nameBn: 'ইয়াসীন', nameAr: 'يس', ayahCount: 83 },
  { number: 37, nameBn: 'আস-সাফফাত', nameAr: 'الصافات', ayahCount: 182 },
  { number: 38, nameBn: 'সাদ', nameAr: 'ص', ayahCount: 88 },
  { number: 39, nameBn: 'আয-যুমার', nameAr: 'الزمر', ayahCount: 75 },
  { number: 40, nameBn: 'গাফির (মুমিন)', nameAr: 'غافر', ayahCount: 85 },
  { number: 41, nameBn: 'ফুসসিলাত (হা-মীম সাজদাহ)', nameAr: 'فصلت', ayahCount: 54 },
  { number: 42, nameBn: 'আশ-শূরা', nameAr: 'الشورى', ayahCount: 53 },
  { number: 43, nameBn: 'আয-যুখরুফ', nameAr: 'الزخرف', ayahCount: 89 },
  { number: 44, nameBn: 'আদ-দুখান', nameAr: 'الدخان', ayahCount: 59 },
  { number: 45, nameBn: 'আল-জাসিয়াহ', nameAr: 'الجاثية', ayahCount: 37 },
  { number: 46, nameBn: 'আল-আহকাফ', nameAr: 'الأحقاف', ayahCount: 35 },
  { number: 47, nameBn: 'মুহাম্মাদ', nameAr: 'محمد', ayahCount: 38 },
  { number: 48, nameBn: 'আল-ফাতহ', nameAr: 'الفتح', ayahCount: 29 },
  { number: 49, nameBn: 'আল-হুজুরাত', nameAr: 'الحجرات', ayahCount: 18 },
  { number: 50, nameBn: 'ক্বাফ', nameAr: 'ق', ayahCount: 45 },
  { number: 51, nameBn: 'আয-যারিয়াত', nameAr: 'الذاريات', ayahCount: 60 },
  { number: 52, nameBn: 'আত-তূর', nameAr: 'الطور', ayahCount: 49 },
  { number: 53, nameBn: 'আন-নাজম', nameAr: 'النجم', ayahCount: 62 },
  { number: 54, nameBn: 'আল-কামার', nameAr: 'القمر', ayahCount: 55 },
  { number: 55, nameBn: 'আর-রাহমান', nameAr: 'الرحمن', ayahCount: 78 },
  { number: 56, nameBn: 'আল-ওয়াকিয়াহ', nameAr: 'الواقعة', ayahCount: 96 },
  { number: 57, nameBn: 'আল-হাদীদ', nameAr: 'الحديد', ayahCount: 29 },
  { number: 58, nameBn: 'আল-মুজাদালাহ', nameAr: 'المجادلة', ayahCount: 22 },
  { number: 59, nameBn: 'আল-হাশর', nameAr: 'الحشر', ayahCount: 24 },
  { number: 60, nameBn: 'আল-মুমতাহিনাহ', nameAr: 'الممتحنة', ayahCount: 13 },
  { number: 61, nameBn: 'আস-সাফ', nameAr: 'الصف', ayahCount: 14 },
  { number: 62, nameBn: 'আল-জুমুআহ', nameAr: 'الجمعة', ayahCount: 11 },
  { number: 63, nameBn: 'আল-মুনাফিকূন', nameAr: 'المنافقون', ayahCount: 11 },
  { number: 64, nameBn: 'আত-তাগাবুন', nameAr: 'التغابن', ayahCount: 18 },
  { number: 65, nameBn: 'আত-তালাক', nameAr: 'الطلاق', ayahCount: 12 },
  { number: 66, nameBn: 'আত-তাহরীম', nameAr: 'التحريم', ayahCount: 12 },
  { number: 67, nameBn: 'আল-মুলক', nameAr: 'الملك', ayahCount: 30 },
  { number: 68, nameBn: 'আল-কলম', nameAr: 'القلم', ayahCount: 52 },
  { number: 69, nameBn: 'আল-হাক্কাহ', nameAr: 'الحاقة', ayahCount: 52 },
  { number: 70, nameBn: 'আল-মাআরিজ', nameAr: 'المعارج', ayahCount: 44 },
  { number: 71, nameBn: 'নূহ', nameAr: 'نوح', ayahCount: 28 },
  { number: 72, nameBn: 'আল-জিন', nameAr: 'الجن', ayahCount: 28 },
  { number: 73, nameBn: 'আল-মুযযাম্মিল', nameAr: 'المزمل', ayahCount: 20 },
  { number: 74, nameBn: 'আল-মুদ্দাসসির', nameAr: 'المدثر', ayahCount: 56 },
  { number: 75, nameBn: 'আল-কিয়ামাহ', nameAr: 'القيامة', ayahCount: 40 },
  { number: 76, nameBn: 'আল-ইনসান (দাহর)', nameAr: 'الإنسان', ayahCount: 31 },
  { number: 77, nameBn: 'আল-মুরসালাত', nameAr: 'المرسلات', ayahCount: 50 },
  { number: 78, nameBn: 'আন-নাবা', nameAr: 'النبأ', ayahCount: 40 },
  { number: 79, nameBn: 'আন-নাযিয়াত', nameAr: 'النازعات', ayahCount: 46 },
  { number: 80, nameBn: 'আবাসা', nameAr: 'عبس', ayahCount: 42 },
  { number: 81, nameBn: 'আত-তাকভীর', nameAr: 'التكوير', ayahCount: 29 },
  { number: 82, nameBn: 'আল-ইনফিতার', nameAr: 'الانفطار', ayahCount: 19 },
  { number: 83, nameBn: 'আল-মুতাফফিফীন', nameAr: 'المطففين', ayahCount: 36 },
  { number: 84, nameBn: 'আল-ইনশিকাক', nameAr: 'الانشقاق', ayahCount: 25 },
  { number: 85, nameBn: 'আল-বুরূজ', nameAr: 'البروج', ayahCount: 22 },
  { number: 86, nameBn: 'আত-তারিক', nameAr: 'الطارق', ayahCount: 17 },
  { number: 87, nameBn: 'আল-আলা', nameAr: 'الأعلى', ayahCount: 19 },
  { number: 88, nameBn: 'আল-গাশিয়াহ', nameAr: 'الغاشية', ayahCount: 26 },
  { number: 89, nameBn: 'আল-ফাজর', nameAr: 'الفجر', ayahCount: 30 },
  { number: 90, nameBn: 'আল-বালাদ', nameAr: 'البلد', ayahCount: 20 },
  { number: 91, nameBn: 'আশ-শামস', nameAr: 'الشمس', ayahCount: 15 },
  { number: 92, nameBn: 'আল-লাইল', nameAr: 'الليل', ayahCount: 21 },
  { number: 93, nameBn: 'আদ-দুহা', nameAr: 'الضحى', ayahCount: 11 },
  { number: 94, nameBn: 'আল-ইনশিরাহ', nameAr: 'الشرح', ayahCount: 8 },
  { number: 95, nameBn: 'আত-তীন', nameAr: 'التين', ayahCount: 8 },
  { number: 96, nameBn: 'আল-আলাক', nameAr: 'العلق', ayahCount: 19 },
  { number: 97, nameBn: 'আল-কদর', nameAr: 'القدر', ayahCount: 5 },
  { number: 98, nameBn: 'আল-বাইয়্যিনাহ', nameAr: 'البينة', ayahCount: 8 },
  { number: 99, nameBn: 'আয-যিলযাল', nameAr: 'الزلزلة', ayahCount: 8 },
  { number: 100, nameBn: 'আল-আদিয়াত', nameAr: 'العاديات', ayahCount: 11 },
  { number: 101, nameBn: 'আল-কারিআহ', nameAr: 'القارعة', ayahCount: 11 },
  { number: 102, nameBn: 'আত-তাকাসুর', nameAr: 'التكاثر', ayahCount: 8 },
  { number: 103, nameBn: 'আল-আসর', nameAr: 'العصر', ayahCount: 3 },
  { number: 104, nameBn: 'আল-হুমাযাহ', nameAr: 'الهمزة', ayahCount: 9 },
  { number: 105, nameBn: 'আল-ফীল', nameAr: 'الفيل', ayahCount: 5 },
  { number: 106, nameBn: 'কুরাইশ', nameAr: 'قريش', ayahCount: 4 },
  { number: 107, nameBn: 'আল-মাঊন', nameAr: 'الماعون', ayahCount: 7 },
  { number: 108, nameBn: 'আল-কাওসার', nameAr: 'الكوثر', ayahCount: 3 },
  { number: 109, nameBn: 'আল-কাফিরূন', nameAr: 'الكافرون', ayahCount: 6 },
  { number: 110, nameBn: 'আন-নাসর', nameAr: 'النصر', ayahCount: 3 },
  { number: 111, nameBn: 'আল-লাহাব', nameAr: 'المسد', ayahCount: 5 },
  { number: 112, nameBn: 'আল-ইখলাস', nameAr: 'الإخلاص', ayahCount: 4 },
  { number: 113, nameBn: 'আল-ফালাক', nameAr: 'الفلق', ayahCount: 5 },
  { number: 114, nameBn: 'আন-নাস', nameAr: 'الناس', ayahCount: 6 },
];

export const getSurahByNumber = (num: number): SurahInfo | undefined =>
  surahList.find((s) => s.number === num);

export const toBanglaDigits = (value: string | number): string => {
  const digits = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
  return String(value).replace(/\d/g, (d) => digits[Number(d)] ?? d);
};

export const toEnglishDigits = (str: string): string => {
  return str.replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
};

/**
 * Parses a non-negative integer containing either Bengali (`০-৯`) or
 * English (`0-9`) numerals. Returns `null` for empty, decimal, or invalid text.
 */
export const parseBanglaOrEnglishInt = (raw: string): number | null => {
  const normalized = toEnglishDigits(String(raw ?? '')).trim();
  if (!/^\d+$/.test(normalized)) return null;
  const num = parseInt(normalized, 10);
  return Number.isFinite(num) ? num : null;
};
