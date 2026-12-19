/**
 * Smart Auto-Trim Utility for Arabic Qur'anic Ayahs
 * হরকত, তাশদিদ ও ওয়াকফের চিহ্ন অক্ষুণ্ণ রেখে শুরুর ও শেষের ৩–৫ শব্দ সংরক্ষণ করে।
 */

export interface SmartTrimOptions {
  /** শুরুর অংশে ন্যূনতম শব্দ সংখ্যা (ডিফল্ট: 4) */
  startWords?: number;
  /** শেষের অংশে ন্যূনতম শব্দ সংখ্যা (ডিফল্ট: 4) */
  endWords?: number;
  /** অর্থ রক্ষার্থে সর্বোচ্চ কত শব্দ পর্যন্ত বাড়ানো যাবে (ডিফল্ট: 6) */
  maxWordsPerSide?: number;
  /** মাঝখানের কাটা অংশের চিহ্ন (ডিফল্ট: " ... ") */
  separator?: string;
}

// কুরআনের ওয়াকফ চিহ্ন, আয়াত নম্বর ও বিরামচিহ্ন শনাক্তের রেজেক্স
const NON_WORD_TOKEN_REGEX =
  /^[\u06D6-\u06ED\u06DD\u06DE\u0660-\u0669\u06F0-\u06F90-9﴿﴾()\[\]۞۩،؛؟.\-]+$/;

// শুধু হরকত/তাশদিদ বাদ দিয়ে মূল অক্ষর বের করার রেজেক্স (শুধু তুলনার জন্য, আসল টেক্সট বদলাবে না)
const DIACRITICS_REGEX = /[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;

// যেসব অব্যয়/সর্বনামের ওপর শুরুর অংশ থামলে বাক্য অসম্পূর্ণ শোনায়
const DANGLING_START_WORDS = new Set([
  'في', 'من', 'على', 'إلى', 'الى', 'عن', 'مع', 'عند', 'بين', 'بعد', 'قبل',
  'إن', 'ان', 'أن', 'إنما', 'لعل', 'ليت', 'لكن', 'كأن',
  'لا', 'ما', 'لم', 'لن', 'قد', 'هل', 'بل', 'أم', 'أو', 'ثم', 'حتى',
  'يا', 'أيها', 'ياأيها', 'الذي', 'التي', 'الذين', 'اللاتي', 'إذا', 'إذ', 'لو', 'لولا'
]);

/** তুলনার জন্য শব্দের হরকত সরিয়ে সাধারণ রূপ তৈরি করে */
function normalizeForCheck(word: string): string {
  return word
    .replace(DIACRITICS_REGEX, '')
    .replace(/[أإآٱ]/g, 'ا')
    .trim();
}

/** টোকেনটি আসল আরবি শব্দ নাকি শুধু ওয়াকফ/আয়াত নম্বর তা যাচাই করে */
function isActualWord(token: string): boolean {
  return !NON_WORD_TOKEN_REGEX.test(token);
}

/**
 * মূল Smart Auto-Trim ফাংশন
 */
export function smartTrimArabicAyahs(
  rawText: string,
  options: SmartTrimOptions = {}
): string {
  const {
    startWords = 4,
    endWords = 4,
    maxWordsPerSide = 6,
    separator = ' ... ',
  } = options;

  const cleaned = rawText.trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';

  // স্পেস দিয়ে ভাগ করলে প্রতিটি অক্ষরের সাথে তার হরকত/তাশদিদ অক্ষুণ্ণ থাকে
  const tokens = cleaned.split(' ');

  // শুধু আসল শব্দগুলোর ইনডেক্স তালিকা
  const wordIndices: number[] = [];
  tokens.forEach((token, idx) => {
    if (isActualWord(token)) {
      wordIndices.push(idx);
    }
  });

  // পুরো টেক্সট যদি এমনিতেই ছোট হয়, তবে কাটার প্রয়োজন নেই
  if (wordIndices.length <= startWords + endWords + 2) {
    return cleaned;
  }

  // ১. শুরুর অংশের শেষ সীমা নির্ধারণ (৩–৫ শব্দ, অসম্পূর্ণ অব্যয়ে থামবে না)
  let startWordCount = Math.min(startWords, maxWordsPerSide);
  while (startWordCount < maxWordsPerSide && startWordCount < wordIndices.length) {
    const lastWordToken = tokens[wordIndices[startWordCount - 1]];
    const normalized = normalizeForCheck(lastWordToken);
    if (DANGLING_START_WORDS.has(normalized)) {
      startWordCount++;
    } else {
      break;
    }
  }
  const startEndTokenIdx = wordIndices[startWordCount - 1];

  // ২. শেষের অংশের শুরুর সীমা নির্ধারণ (৩–৫ শব্দ)
  let endWordCount = Math.min(endWords, maxWordsPerSide);
  let endStartWordPos = wordIndices.length - endWordCount;

  // শেষের অংশের ঠিক আগের শব্দটি যদি অব্যয় (যেমন فِي বা مِنْ) হয়, তবে সেটিকেও সাথে নেওয়া
  while (endWordCount < maxWordsPerSide && endStartWordPos > startWordCount) {
    const prevWordToken = tokens[wordIndices[endStartWordPos - 1]];
    if (DANGLING_START_WORDS.has(normalizeForCheck(prevWordToken))) {
      endWordCount++;
      endStartWordPos--;
    } else {
      break;
    }
  }
  const endStartTokenIdx = wordIndices[endStartWordPos];

  // যদি দুই প্রান্ত মিলে যায় বা ওভারল্যাপ করে, তবে মূল টেক্সটই ফেরত দেবে
  if (startEndTokenIdx >= endStartTokenIdx) {
    return cleaned;
  }

  const startSnippet = tokens.slice(0, startEndTokenIdx + 1).join(' ');
  const endSnippet = tokens.slice(endStartTokenIdx).join(' ');

  return `${startSnippet}${separator}${endSnippet}`;
}
