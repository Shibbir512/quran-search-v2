import { getSurahOpeningPrefixMinWords } from './duplicateStartGuard';

/**
 * Smart Auto-Trim Utility for Arabic Qur'anic Ayahs
 * হরকত, তাশদিদ ও ওয়াকফের চিহ্ন অক্ষুণ্ণ রেখে শুরুর ৮টি ও শেষের ৬টি শব্দ সংরক্ষণ করে।
 */

export interface SmartTrimOptions {
  /** শুরুর অংশে ন্যূনতম শব্দ সংখ্যা (ডিফল্ট: 8; পরীক্ষার প্রশ্নপত্রে smartTrimForExamPaper ব্যবহার করুন যা 4 দেয়) */
  startWords?: number;
  /** শেষের অংশে ন্যূনতম শব্দ সংখ্যা (ডিফল্ট: 6; smartTrimForExamPaper-এ 4) */
  endWords?: number;
  /** অর্থ রক্ষার্থে বা কলিশন এড়াতে সর্বোচ্চ কত শব্দ পর্যন্ত বাড়ানো যাবে (ডিফল্ট: 10) */
  maxWordsPerSide?: number;
  /** মাঝখানের কাটা অংশের চিহ্ন (ডিফল্ট: " ... ") */
  separator?: string;
  /** প্রিফিক্স কলিশন চেকের জন্য অন্যান্য আয়াতের শুরুর অংশ (নরমালাইজড বা আসল আরবি) */
  existingOpeningPrefixes?: string[];
  /** Q2/Q3-তে স্পয়লার রোধে যেসব মুতাশাবিহাত পার্থক্য বাক্যাংশ ট্রিম স্নিপেটে দেখানো যাবে না */
  forbiddenMutashabihatPhrases?: string[];
  /** কলিশন হলে শুরুর অংশে সর্বোচ্চ কত শব্দ পর্যন্ত বাড়ানো যাবে (ডিফল্ট: 7) */
  maxCollisionStartWords?: number;
  /** সূরা নম্বর (fromAyah === 1 হলে 8-শব্দ ওপেনিং কলিশনে স্বয়ংক্রিয়ভাবে ১৬ শব্দ পর্যন্ত বাড়াতে) */
  surahNumber?: number;
  /** শুরুর আয়াত নম্বর (Surah-Start Exception & Auto-Extend Guard) */
  fromAyah?: number;
  /** Exam-paper hard floor: never shrink closing snippet below 4 words (default false on low-level helper, true in smartTrimForExamPaper) */
  enforceMinClosingFloor?: boolean;
}

export interface SmartTrimResult {
  text: string;
  openingPhrase: string;
  closingPhrase: string;
  wasTrimmed: boolean;
  totalWords: number;
  prefixExtended?: boolean;
  spoilerGuarded?: boolean;
  /** True when hiding a forbidden Mutashabihat snippet hits the 4-word clue floor or particle rule (yellow warning, not red) */
  spoilerConflict?: boolean;
}

// কুরআনের ওয়াকফ চিহ্ন, আয়াত নম্বর, ইন্দোপাক প্রতীক (যেমন U+08E2) ও বিরামচিহ্ন শনাক্তের রেজেক্স
const NON_WORD_TOKEN_REGEX =
  /^(?:[\u0600-\u0605\u0610-\u061A\u06D6-\u06ED\u06DD\u06DE\u06E9\u08D3-\u08FF\u0660-\u0669\u06F0-\u06F90-9﴿﴾()\[\]۞۩،؛؟.\-]|[\u06DD\u06DE][\u0660-\u0669\u06F0-\u06F90-9]*)+$/;

// আরবি মূল বর্ণ (Base Letter) শনাক্তকরণ — কোনো টোকেনে একটিও মূল আরবি বর্ণ না থাকলে তা শব্দ নয় (W4)
const ARABIC_BASE_LETTER_REGEX = /[\u0621-\u064A\u066E-\u066F\u0671-\u06D3\u06D5]/;

// শব্দের ভেতরের hair-space (\u200A) + dagger-alif (\u0670) অক্ষুণ্ণ রেখে কেবল প্রকৃত শব্দ-বিভাজক স্পেস নরমালাইজ করা
const WORD_SEPARATOR_WS_REGEX = /[ \t\r\n\f\v\u00A0\u2028\u2029\u3000]+/g;

// আগের সংরক্ষিত ডেটায় কোনো শব্দের অংশ (যেমন "\u0670\u2060تِ") স্পেস দিয়ে বিচ্ছিন্ন হয়ে থাকলে তা শনাক্ত করতে
const LEADING_COMBINING_MARK_REGEX = /^[\u064B-\u065F\u0670\u200A\u2060]/;

/**
 * Display-only normalization for Mutashabihat Arabic snippets (which remain raw on disk
 * in `data/mutashabihat_db.json`): maps extended open-tanwin marks missing from
 * Indopak Nastaleeq's cmap (`U+08F0/1/2`) to standard tanwin (`U+064B/C/D`).
 * Do NOT use this for file mutation or spoiler comparison.
 */
export function normalizeArabicTanwinForDisplay(rawText: string): string {
  return (rawText ?? '')
    .replace(/\u08F0/g, '\u064B')
    .replace(/\u08F1/g, '\u064C')
    .replace(/\u08F2/g, '\u064D');
}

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
  /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640\u08D3-\u08FF\u200C\u200D\u200A\u2060]/g;

// শব্দের গায়ে লেগে থাকা আয়াত-শেষ চিহ্ন বা বিরামচিহ্ন শুধু তুলনার সময় আলাদা করার জন্য
const TRAILING_PUNCTUATION_FOR_CHECK_REGEX =
  /[\u06DD\u06DE\u06E9\u0660-\u0669\u06F0-\u06F90-9﴿﴾()\[\]۞۩،؛؟.\-]+/g;

/** তুলনার জন্য শব্দের হরকত সরিয়ে সাধারণ রূপ তৈরি করে */
function normalizeForCheck(word: string): string {
  return word
    .replace(DIACRITICS_REGEX, '')
    .replace(TRAILING_PUNCTUATION_FOR_CHECK_REGEX, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .trim();
}

function buildNormalizedWordSet(words: string[]): Set<string> {
  return new Set(words.map(normalizeForCheck).filter(Boolean));
}

// যেসব অব্যয়/সর্বনামের ওপর শুরুর অংশ থামলে বাক্য অসম্পূর্ণ শোনায় (Ayat al-Kursi 2:255 'الا' সহ)
const DANGLING_START_WORDS = buildNormalizedWordSet([
  'في', 'من', 'على', 'إلى', 'الى', 'عن', 'مع', 'عند', 'بين', 'بعد', 'قبل',
  'إن', 'ان', 'أن', 'إنما', 'انما', 'لعل', 'ليت', 'لكن', 'كأن', 'وإن', 'وأن', 'فإن', 'لأن',
  'لا', 'ما', 'لم', 'لن', 'قد', 'هل', 'بل', 'أم', 'أو', 'ثم', 'حتى',
  'الا', 'إلا', 'غير', 'سوى', 'ولا', 'فلا', 'وما', 'فما', 'كما', 'بما', 'مما', 'عما', 'فيما', 'لما',
  'يا', 'أيها', 'ياأيها', 'الذي', 'التي', 'الذين', 'اللاتي', 'إذا', 'إذ', 'لو', 'لولا',
  'واذ', 'فإذ', 'فإذا', 'وإذا', 'ومن', 'ومما', 'وفي', 'وعلى',
]);

// শেষের অংশের শুরুতে যেসব অব্যয়/সংযোজক থাকা কখনোই উচিত নয় (من، عن، في، إلى/الى، على، حتى، ثم ইত্যাদি)
const DANGLING_END_WORDS = buildNormalizedWordSet([
  'من', 'عن', 'في', 'إلى', 'الى', 'على', 'حتى', 'ثم', 'مع', 'عند', 'بين', 'بعد', 'قبل',
  'ومن', 'وعن', 'وفي', 'والى', 'وإلى', 'وعلى', 'وحتى', 'وثم', 'ومع',
  'فمن', 'فعن', 'ففي', 'فالى', 'فإلى', 'فعلى', 'فحتى', 'فثم',
  'إن', 'ان', 'أن', 'وإن', 'وأن', 'فإن', 'لأن', 'إنما', 'انما', 'لكن', 'لعل', 'ليت', 'كأن',
  'الا', 'إلا', 'ألا', 'اما', 'أما', 'إما', 'غير', 'سوى',
  'لا', 'ما', 'لم', 'لن', 'قد', 'هل', 'بل', 'أم', 'أو', 'واو',
  'ولا', 'فلا', 'وما', 'فما', 'ولم', 'ولن', 'كما', 'بما', 'مما', 'عما', 'فيما', 'لما',
  'الذي', 'التي', 'الذين', 'اللاتي', 'إذا', 'إذ', 'وإذا', 'فإذا', 'لو', 'لولا',
  'يا', 'أيها', 'ياأيها',
]);

/** টোকেনটি আসল আরবি শব্দ নাকি শুধু ওয়াকফ/U+08E2/আয়াত নম্বর তা যাচাই করে */
function isActualWord(token: string): boolean {
  if (!token) return false;
  if (NON_WORD_TOKEN_REGEX.test(token)) return false;
  return ARABIC_BASE_LETTER_REGEX.test(token);
}

/**
 * Extracts a normalized N-word prefix (stripping harakat & waqf strictly for comparison).
 */
export function extractNormalizedPrefix(rawText: string, wordCount = 4): string {
  const cleaned = normalizeArabicWordWhitespace(rawText ?? '');
  if (!cleaned) return '';
  const words = cleaned
    .split(' ')
    .filter(isActualWord)
    .map(normalizeForCheck)
    .filter(Boolean);
  return words.slice(0, Math.max(1, wordCount)).join(' ');
}

function normalizeFullPhraseForComparison(rawText: string): string {
  const cleaned = normalizeArabicWordWhitespace(rawText ?? '');
  if (!cleaned) return '';
  return cleaned
    .split(' ')
    .filter(isActualWord)
    .map(normalizeForCheck)
    .filter(Boolean)
    .join(' ');
}

/**
 * Detects whether the opening N words match any prefix in existingOpeningPrefixes.
 */
export function detectPrefixCollision(
  openingPhrase: string,
  existingOpeningPrefixes: string[],
  compareWords = 4
): boolean {
  if (!existingOpeningPrefixes || existingOpeningPrefixes.length === 0) return false;
  const candidatePrefix = extractNormalizedPrefix(openingPhrase, compareWords);
  if (!candidatePrefix) return false;

  for (const other of existingOpeningPrefixes) {
    const otherPrefix = extractNormalizedPrefix(other, compareWords);
    if (otherPrefix && otherPrefix === candidatePrefix) {
      return true;
    }
  }
  return false;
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
 * - প্রিফিক্স কলিশন হলে +১ বা +২ শব্দ বাড়ায় (সর্বোচ্চ maxCollisionStartWords বা ৭ শব্দ)।
 * - মুতাশাবিহাত স্পয়লার গার্ড সক্রিয় থাকলে Q2/Q3-এর পার্থক্য বাক্যাংশ প্রিভিউতে দেখায় না।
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
  const maxCollisionStartWords = Math.min(
    safeMaxPerSide,
    Math.max(safeStartWords, Math.floor(options.maxCollisionStartWords ?? 7))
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
      prefixExtended: false,
      spoilerGuarded: false,
    };
  }

  // স্পেস দিয়ে ভাগ করলে প্রতিটি অক্ষরের সাথে তার হরকত/তাশদিদ ও যুক্তাক্ষর অক্ষুণ্ণ থাকে
  const tokens = cleaned.split(' ');

  // শুধু আসল শব্দগুলোর ইনডেক্স তালিকা (ওয়াকফ চিহ্ন ও আয়াত নম্বর বাদে)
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
      prefixExtended: false,
      spoilerGuarded: false,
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
      prefixExtended: false,
      spoilerGuarded: false,
    };
  }

  // ১. শুরুর অংশের শেষ সীমা নির্ধারণ (অসম্পূর্ণ অব্যয় যেমন 'الا' বা 'في'-এ থামবে না)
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

  // ১ক. প্রিফিক্স / ফাসিলা কলিশন চেক: অন্য আয়াতের শুরুর ৪ শব্দের সাথে মিললে +১/+২ করে বাড়ানো (সর্বোচ্চ ৭ শব্দ)
  let prefixExtended = false;
  const existingPrefixes = (options.existingOpeningPrefixes || []).filter(Boolean);
  if (existingPrefixes.length > 0) {
    const maxAllowedStart = Math.max(startWordCount, Math.min(maxCollisionStartWords, wordIndices.length));
    while (startWordCount < maxAllowedStart) {
      const currentOpening = tokens.slice(0, wordIndices[startWordCount - 1] + 1).join(' ');
      if (detectPrefixCollision(currentOpening, existingPrefixes, startWordCount)) {
        startWordCount++;
        prefixExtended = true;
        // বর্ধিত শব্দটি যদি অসম্পূর্ণ অব্যয় হয় তবে আরও ১ শব্দ বাড়ানো
        if (startWordCount < maxAllowedStart) {
          const addedNorm = normalizeForCheck(tokens[wordIndices[startWordCount - 1]]);
          if (DANGLING_START_WORDS.has(addedNorm)) {
            startWordCount++;
          }
        }
      } else {
        break;
      }
    }
  }

  // ২. শেষের অংশের শুরুর সীমা নির্ধারণ (কখনোই من, عن, في, إلى/الى, على, حتى, ثم ইত্যাদি দিয়ে শুরু হবে না)
  let endWordCount = Math.min(safeEndWords, safeMaxPerSide, wordIndices.length);
  let endStartWordPos = Math.max(0, wordIndices.length - endWordCount);

  const ensureValidClosingStart = () => {
    // ২ক. শেষের অংশের প্রথম শব্দ বা ঠিক আগের শব্দ অব্যয় হলে আগের শব্দ যুক্ত করা (maxWordsPerSide সীমার মধ্যে)
    while (endWordCount < safeMaxPerSide && endStartWordPos > startWordCount) {
      const firstEndToken = tokens[wordIndices[endStartWordPos]];
      const prevWordToken = tokens[wordIndices[endStartWordPos - 1]];
      if (
        DANGLING_END_WORDS.has(normalizeForCheck(firstEndToken)) ||
        DANGLING_END_WORDS.has(normalizeForCheck(prevWordToken))
      ) {
        endWordCount++;
        endStartWordPos--;
      } else {
        break;
      }
    }

    // W4: ensure bare non-word markers (like U+08E2 or waqf) right after ellipsis never start closing snippet
    while (
      endStartWordPos < wordIndices.length - 1 &&
      (!isActualWord(tokens[wordIndices[endStartWordPos]]) ||
        DANGLING_END_WORDS.has(normalizeForCheck(tokens[wordIndices[endStartWordPos]])))
    ) {
      endStartWordPos++;
      endWordCount = wordIndices.length - endStartWordPos;
    }
  };

  ensureValidClosingStart();

  // ৩. স্পয়লার গার্ড (C4 Guard 2: কখনোই শুরু বা শেষের অংশ ৪ শব্দের নিচে নামানো যাবে না)
  let spoilerGuarded = false;
  let spoilerConflict = false;
  const MIN_CLUE_FLOOR = 4;
  const forbiddenNormalized = (options.forbiddenMutashabihatPhrases || [])
    .map(normalizeFullPhraseForComparison)
    .filter((p) => p.length >= 4);
  const containsForbidden = (snippet: string): boolean => {
    if (forbiddenNormalized.length === 0) return false;
    const normSnippet = normalizeFullPhraseForComparison(snippet);
    if (!normSnippet) return false;
    return forbiddenNormalized.some((phrase) => normSnippet.includes(phrase));
  };

  if (forbiddenNormalized.length > 0) {
    // প্রথমে শুরুর অংশ থেকে স্পয়লার থাকলে পিছিয়ে আনা (কঠোর ন্যূনতম ফ্লোর: ৪ শব্দ)
    const openingFloor = Math.min(MIN_CLUE_FLOOR, wordIndices.length);
    while (startWordCount > openingFloor) {
      const candidateOpen = tokens.slice(0, wordIndices[startWordCount - 1] + 1).join(' ');
      if (containsForbidden(candidateOpen)) {
        startWordCount--;
        spoilerGuarded = true;
      } else {
        break;
      }
    }
    const finalOpeningCandidate = tokens.slice(0, wordIndices[Math.max(0, startWordCount - 1)] + 1).join(' ');
    if (containsForbidden(finalOpeningCandidate)) {
      spoilerConflict = true;
    }

    // এরপর শেষের অংশ থেকে স্পয়লার থাকলে সামনের দিকে ছোট করা (কঠোর ন্যূনতম ফ্লোর: ৪ শব্দ)
    const maxEndStartPos = Math.max(0, wordIndices.length - MIN_CLUE_FLOOR);
    while (endStartWordPos < maxEndStartPos) {
      const candidateClose = tokens.slice(wordIndices[endStartWordPos]).join(' ');
      if (containsForbidden(candidateClose)) {
        endStartWordPos++;
        spoilerGuarded = true;
      } else {
        break;
      }
    }

    // স্পয়লার গার্ড শেষেও নিশ্চিত করা যে শেষের অংশের শুরুতে কোনো অব্যয় বা নন-ওয়ার্ড চিহ্ন নেই,
    // এবং কখনোই ৪ শব্দের নিচে নামবে না (প্রয়োজনে পেছনে ৫+ শব্দে প্রসারিত হবে)।
    while (
      endStartWordPos < maxEndStartPos &&
      (!isActualWord(tokens[wordIndices[endStartWordPos]]) ||
        DANGLING_END_WORDS.has(normalizeForCheck(tokens[wordIndices[endStartWordPos]])))
    ) {
      endStartWordPos++;
    }

    // যদি ফ্লোরে আটকে যাওয়ার ফলে এখনও অব্যয়/নন-ওয়ার্ড দিয়ে শুরু হয়, তবে সামনের বদলে পেছনে প্রসারিত করুন
    if (
      !isActualWord(tokens[wordIndices[endStartWordPos]]) ||
      DANGLING_END_WORDS.has(normalizeForCheck(tokens[wordIndices[endStartWordPos]]))
    ) {
      spoilerConflict = true;
      while (
        endStartWordPos > startWordCount &&
        (!isActualWord(tokens[wordIndices[endStartWordPos]]) ||
          DANGLING_END_WORDS.has(normalizeForCheck(tokens[wordIndices[endStartWordPos]])))
      ) {
        endStartWordPos--;
      }
    }

    const finalClosingCandidate = tokens
      .slice(wordIndices[Math.min(wordIndices.length - 1, endStartWordPos)])
      .join(' ');
    if (containsForbidden(finalClosingCandidate)) {
      spoilerConflict = true;
    }
  }

  // কঠোর পোস্ট-পাস: পরীক্ষার প্রশ্নপত্রে বা স্পয়লার গার্ড সক্রিয় থাকলে >= ৪ শব্দের মূল টেক্সটে শেষের অংশ কখনোই ৪ শব্দের নিচে নামবে না।
  if (
    (options.enforceMinClosingFloor || forbiddenNormalized.length > 0) &&
    wordIndices.length >= MIN_CLUE_FLOOR &&
    wordIndices.length - endStartWordPos < MIN_CLUE_FLOOR
  ) {
    endStartWordPos = Math.max(startWordCount, wordIndices.length - MIN_CLUE_FLOOR);
    while (
      endStartWordPos > startWordCount &&
      (!isActualWord(tokens[wordIndices[endStartWordPos]]) ||
        DANGLING_END_WORDS.has(normalizeForCheck(tokens[wordIndices[endStartWordPos]])))
    ) {
      endStartWordPos--;
    }
    const restoredClose = tokens
      .slice(wordIndices[Math.min(wordIndices.length - 1, endStartWordPos)])
      .join(' ');
    if (containsForbidden(restoredClose)) {
      spoilerConflict = true;
    }
  }

  const startEndTokenIdx = wordIndices[Math.max(0, startWordCount - 1)];
  const endStartTokenIdx = wordIndices[Math.min(wordIndices.length - 1, endStartWordPos)];

  // যদি দুই প্রান্ত মিলে যায় বা ওভারল্যাপ করে, তবে মূল টেক্সটই ফেরত দেবে
  if (startEndTokenIdx >= endStartTokenIdx) {
    return {
      text: cleaned,
      openingPhrase: cleaned,
      closingPhrase: '',
      wasTrimmed: false,
      totalWords: wordIndices.length,
      prefixExtended,
      spoilerGuarded,
      spoilerConflict,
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
    prefixExtended,
    spoilerGuarded,
    spoilerConflict,
  };
}

/**
 * Unified Exam Paper trimmer (Markaz-First, Bulk Generator, and manual trim):
 * Keeps 8 opening & 6 closing words by default, allows prefix collision / dangling-particle
 * extension up to 10 words, enforces Mutashabihat spoiler guard, forbids opening on 'الا',
 * and guarantees closing never starts with من/عن/في/على/إلى/حتى/ثم while preserving harakat.
 */
export function smartTrimForExamPaper(
  rawText: string,
  options: Omit<SmartTrimOptions, 'startWords' | 'endWords' | 'maxWordsPerSide'> = {}
): SmartTrimResult {
  // Manual-trim protection: never overwrite a string that already contains a manual separator
  if (/\.\.\.|…|-----/.test(rawText ?? '')) {
    const preserved = normalizeArabicWordWhitespace(rawText ?? '');
    return {
      text: preserved,
      openingPhrase: preserved,
      closingPhrase: '',
      wasTrimmed: false,
      totalWords: preserved ? preserved.split(' ').filter(isActualWord).length : 0,
      prefixExtended: false,
      spoilerGuarded: false,
      spoilerConflict: false,
    };
  }

  // Surah-Start Exception & Auto-Extend Guard: if from_ayah === 1 collides at 8 words (e.g., 59/61 -> 12, 62/64 -> 9),
  // automatically extend the rendered opening word count (capped at 16) while keeping the 6-word ending unchanged.
  const requiredOpeningWords =
    options.fromAyah === 1 && typeof options.surahNumber === 'number'
      ? Math.min(16, Math.max(8, getSurahOpeningPrefixMinWords(options.surahNumber)))
      : 8;
  const surahAutoExtended = requiredOpeningWords > 8;
  const maxPerSide = surahAutoExtended ? Math.max(10, Math.min(16, requiredOpeningWords + 2)) : 10;

  const result = smartTrimArabicAyahsWithMeta(rawText, {
    startWords: requiredOpeningWords,
    endWords: 6,
    maxWordsPerSide: maxPerSide,
    maxCollisionStartWords: surahAutoExtended ? 16 : 10,
    enforceMinClosingFloor: true,
    ...options,
  });

  return surahAutoExtended ? { ...result, prefixExtended: true } : result;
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

