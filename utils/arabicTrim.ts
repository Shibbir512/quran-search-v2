/**
 * Smart Auto-Trim Utility for Arabic Qur'anic Ayahs
 * হরকত, তাশদিদ ও ওয়াকফের চিহ্ন অক্ষুণ্ণ রেখে শুরুর ৮টি ও শেষের ৬টি শব্দ সংরক্ষণ করে।
 */

export interface SmartTrimOptions {
  /** শুরুর অংশে ন্যূনতম শব্দ সংখ্যা (ডিফল্ট: 8) */
  startWords?: number;
  /** শেষের অংশে ন্যূনতম শব্দ সংখ্যা (ডিফল্ট: 6) */
  endWords?: number;
  /** অর্থ রক্ষার্থে সর্বোচ্চ কত শব্দ পর্যন্ত বাড়ানো যাবে (ডিফল্ট: 10) */
  maxWordsPerSide?: number;
  /** মাঝখানের কাটা অংশের চিহ্ন (ডিফল্ট: " ... ") */
  separator?: string;
}

export interface SmartTrimResult {
  text: string;
  openingPhrase: string;
  closingPhrase: string;
  wasTrimmed: boolean;
  totalWords: number;
}

// কুরআনের ওয়াকফ চিহ্ন, আয়াত নম্বর, ইন্দোপাক প্রতীক ও বিরামচিহ্ন শনাক্তের রেজেক্স
const NON_WORD_TOKEN_REGEX =
  /^(?:[\u0600-\u0605\u0610-\u061A\u06D6-\u06ED\u06DD\u06DE\u06E9\u0660-\u0669\u06F0-\u06F90-9﴿﴾()\[\]۞۩،؛؟.\-]|[\u06DD\u06DE][\u0660-\u0669\u06F0-\u06F90-9]*)+$/;

// শব্দের ভেতরের hair-space (\u200A) + dagger-alif (\u0670) অক্ষুণ্ণ রেখে কেবল প্রকৃত শব্দ-বিভাজক স্পেস নরমালাইজ করা
const WORD_SEPARATOR_WS_REGEX = /[ \t\r\n\f\v\u00A0\u2028\u2029\u3000]+/g;

// আগের সংরক্ষিত ডেটায় কোনো শব্দের অংশ (যেমন "\u0670\u2060تِ") স্পেস দিয়ে বিচ্ছিন্ন হয়ে থাকলে তা শনাক্ত করতে
const LEADING_COMBINING_MARK_REGEX = /^[\u064B-\u065F\u0670\u200A\u2060]/;

/**
 * Normalizes word-separating whitespace while preserving intra-word hair spaces
 * (U+200A) and word joiners (U+2060) used by Indo-Pak Qur'an text around dagger alif (U+0670).
 * Without this, JS `\s+` turns `أَزۡوَ\u200Aٰ\u2060جٌ` into two broken words.
 */
export function normalizeArabicWordWhitespace(rawText: string): string {
  const collapsed = (rawText ?? '').replace(WORD_SEPARATOR_WS_REGEX, ' ').trim();
  if (!collapsed) return '';
  const parts = collapsed.split(' ');
  const merged: string[] = [];
  for (const part of parts) {
    if (!part) continue;
    // Re-attach accidental orphaned combining/dagger-alif fragment to the previous word
    if (merged.length > 0 && LEADING_COMBINING_MARK_REGEX.test(part)) {
      merged[merged.length - 1] = `${merged[merged.length - 1]}\u200A${part}`;
    } else {
      merged.push(part);
    }
  }
  return merged.join(' ');
}

// শুধু হরকত/তাশদিদ/মদ্দ/ইন্দোপাক মার্ক বাদ দিয়ে মূল অক্ষর বের করার রেজেক্স (শুধু তুলনার জন্য, আসল টেক্সট বদলাবে না)
const DIACRITICS_REGEX =
  /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640\u08D3-\u08FF\u200C\u200D]/g;

// শব্দের গায়ে লেগে থাকা আয়াত-শেষ চিহ্ন বা বিরামচিহ্ন শুধু তুলনার সময় আলাদা করার জন্য
const TRAILING_PUNCTUATION_FOR_CHECK_REGEX =
  /[\u06DD\u06DE\u06E9\u0660-\u0669\u06F0-\u06F90-9﴿﴾()\[\]۞۩،؛؟.\-]+/g;

// যেসব অব্যয়/সর্বনামের ওপর শুরুর অংশ থামলে বাক্য অসম্পূর্ণ শোনায়
const DANGLING_START_WORDS = new Set([
  'في', 'من', 'على', 'إلى', 'الى', 'عن', 'مع', 'عند', 'بين', 'بعد', 'قبل',
  'إن', 'ان', 'أن', 'إنما', 'لعل', 'ليت', 'لكن', 'كأن',
  'لا', 'ما', 'لم', 'لن', 'قد', 'هل', 'بل', 'أم', 'أو', 'ثم', 'حتى',
  'الا', 'إلا', 'غير', 'سوى',
  'يا', 'أيها', 'ياأيها', 'الذي', 'التي', 'الذين', 'اللاتي', 'إذا', 'إذ', 'لو', 'لولا'
]);

/** তুলনার জন্য শব্দের হরকত সরিয়ে সাধারণ রূপ তৈরি করে */
function normalizeForCheck(word: string): string {
  return word
    .replace(DIACRITICS_REGEX, '')
    .replace(TRAILING_PUNCTUATION_FOR_CHECK_REGEX, '')
    .replace(/[أإآٱ]/g, 'ا')
    .trim();
}

/** টোকেনটি আসল আরবি শব্দ নাকি শুধু ওয়াকফ/আয়াত নম্বর তা যাচাই করে */
function isActualWord(token: string): boolean {
  if (!token) return false;
  return !NON_WORD_TOKEN_REGEX.test(token);
}

/**
 * Removes an accidentally duplicated consecutive 3+ word Arabic opening prefix
 * (handles both space-separated and glued without a space).
 */
export function dedupeRepeatedArabicPrefix(rawText: string): string {
  const cleaned = normalizeArabicWordWhitespace(rawText ?? '');
  if (!cleaned) return '';

  // 1) Space-separated exact consecutive duplicate prefix of k >= 3 words
  const tokens = cleaned.split(' ');
  for (let k = Math.min(12, Math.floor(tokens.length / 2)); k >= 3; k--) {
    let matches = true;
    for (let i = 0; i < k; i++) {
      if (tokens[i] !== tokens[k + i]) {
        matches = false;
        break;
      }
    }
    if (matches) {
      return dedupeRepeatedArabicPrefix([...tokens.slice(0, k), ...tokens.slice(2 * k)].join(' '));
    }
  }

  // 2) Glued duplicate prefix (e.g. "وَرَفَعْنَاوَإِذْ ..." with no space between repeats)
  for (let len = Math.min(160, Math.floor(cleaned.length / 2)); len >= 12; len--) {
    const first = cleaned.slice(0, len);
    if (!first.includes(' ')) continue;
    const wordCount = first.trim().split(/\s+/).length;
    if (wordCount < 3) continue;
    const second = cleaned.slice(len, len * 2);
    if (first === second && (cleaned.length === len * 2 || cleaned[len * 2] === ' ')) {
      return dedupeRepeatedArabicPrefix(first + cleaned.slice(len * 2));
    }
  }

  return cleaned;
}

/**
 * স্মার্ট অটো-ট্রিম ফাংশন (মেটাডাটা সহ)
 * ইউনিকোড হরকত/তাশদিদ এবং যুক্তাক্ষর অক্ষুণ্ণ রাখে।
 */
export function smartTrimArabicAyahsWithMeta(
  rawText: string,
  options: SmartTrimOptions = {}
): SmartTrimResult {
  const safeStartWords = Math.max(1, Math.floor(options.startWords ?? 8));
  const safeEndWords = Math.max(1, Math.floor(options.endWords ?? 6));
  const safeMaxPerSide = Math.max(
    safeStartWords,
    safeEndWords,
    Math.floor(options.maxWordsPerSide ?? 10)
  );
  const separator = options.separator ?? ' ... ';

  const cleaned = dedupeRepeatedArabicPrefix(rawText ?? '');
  if (!cleaned) {
    return {
      text: '',
      openingPhrase: '',
      closingPhrase: '',
      wasTrimmed: false,
      totalWords: 0,
    };
  }

  // স্পেস দিয়ে ভাগ করলে প্রতিটি অক্ষরের সাথে তার হরকত/তাশদিদ ও যুক্তাক্ষর অক্ষুণ্ণ থাকে
  const tokens = cleaned.split(' ');

  // শুধু আসল শব্দগুলোর ইনডেক্স তালিকা
  const wordIndices: number[] = [];
  tokens.forEach((token, idx) => {
    if (isActualWord(token)) {
      wordIndices.push(idx);
    }
  });

  if (wordIndices.length === 0) {
    return {
      text: cleaned,
      openingPhrase: cleaned,
      closingPhrase: '',
      wasTrimmed: false,
      totalWords: 0,
    };
  }

  // পুরো টেক্সট যদি এমনিতেই ছোট হয়, তবে কাটার প্রয়োজন নেই
  if (wordIndices.length <= safeStartWords + safeEndWords + 2) {
    return {
      text: cleaned,
      openingPhrase: cleaned,
      closingPhrase: '',
      wasTrimmed: false,
      totalWords: wordIndices.length,
    };
  }

  // ১. শুরুর অংশের শেষ সীমা নির্ধারণ (৩–৫ শব্দ, অসম্পূর্ণ অব্যয়ে থামবে না)
  let startWordCount = Math.min(safeStartWords, safeMaxPerSide, wordIndices.length);
  while (startWordCount < safeMaxPerSide && startWordCount < wordIndices.length) {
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
  let endWordCount = Math.min(safeEndWords, safeMaxPerSide, wordIndices.length);
  let endStartWordPos = Math.max(0, wordIndices.length - endWordCount);

  // শেষের অংশের ঠিক আগের শব্দটি যদি অব্যয় (যেমন فِي বা مِنْ) হয়, তবে সেটিকেও সাথে নেওয়া
  while (endWordCount < safeMaxPerSide && endStartWordPos > startWordCount) {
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
    return {
      text: cleaned,
      openingPhrase: cleaned,
      closingPhrase: '',
      wasTrimmed: false,
      totalWords: wordIndices.length,
    };
  }

  const startSnippet = tokens.slice(0, startEndTokenIdx + 1).join(' ');
  const endSnippet = tokens.slice(endStartTokenIdx).join(' ');

  return {
    text: `${startSnippet}${separator}${endSnippet}`,
    openingPhrase: startSnippet,
    closingPhrase: endSnippet,
    wasTrimmed: true,
    totalWords: wordIndices.length,
  };
}

/**
 * মূল Smart Auto-Trim ফাংশন (ব্যাকওয়ার্ড-কম্প্যাটিবল স্ট্রিং আউটপুট)
 */
export function smartTrimArabicAyahs(
  rawText: string,
  options: SmartTrimOptions = {}
): string {
  return smartTrimArabicAyahsWithMeta(rawText, options).text;
}
