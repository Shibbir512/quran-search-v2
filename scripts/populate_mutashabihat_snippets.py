#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Offline Deterministic `snippet_ar` Builder for `data/mutashabihat_db.json` (Policy v2.2 C4).
Zero AI / Zero LLM API calls.

Guards implemented:
- Guard 1 (Question-Section Only): In *ملاك التأويل* (`001.htm`, `002.htm`), extracts
  quoted Qur'anic phrases ONLY from question headings (`الآية ...` / `السؤال ...`)
  up to the answer delimiter (`والجواب` / `الجواب` / `ووجه ذلك`), strictly ignoring
  all supporting shawahid verses inside the explanation body.
- Normalized Matching (Imla'i <-> Indo-Pak): Strips harakat/tatweel/waqf marks and
  unifies `أ/إ/آ/ٱ -> ا`, `ى -> ي`, `ة -> ه` strictly for matching, then slices the
  EXACT harakat-preserved Indo-Pak substring from verified local Qur'an ayah text.
- Guard 3 (Common-Phrase Filter for `ayah_diff`): For entries not matched in the book,
  computes the diverging 2–4 word phrase between `primary_ayah` and its similar ref,
  excluding generic Qur'anic boilerplate phrases.
"""

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from bs4 import BeautifulSoup

# Diacritics, tatweel, waqf marks, Indo-Pak symbols, joiners (stripped strictly for matching)
DIACRITICS_RE = re.compile(
    r"[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u08D3-\u08FF\u0640\u200A\u200C\u200D\u2060\uFEFF]"
)
PUNCT_RE = re.compile(r"[\u0600-\u0605\u06DD\u06DE\u06E9\u0660-\u0669\u06F0-\u06F90-9﴿﴾()\[\]۞۩۝،؛؟.\-:,;\"«»{}'!]+")
ARABIC_BASE_RE = re.compile(r"[\u0621-\u064A\u066E-\u066F\u0671-\u06D3\u06D5]")

# Answer / explanation delimiters marking the end of the Question-Section (Guard 1)
ANSWER_DELIM_RE = re.compile(
    r"(?:^|[\s،:.؟!])(?:والجواب|الجواب|ووجه\s+ذلك|وجواب\s+هذا|فالجواب)(?=[\s،:.؟!]|$)"
)
QUESTION_START_RE = re.compile(
    r"(?:^|[\s،:.؟!])(?:السؤال\s+\S+|الآية\s+[^\n]{0,120}|(?:مسألة|فصل)\s*:)"
)
QUOTED_PHRASE_RE = re.compile(r'["«{]([^"»}]{5,220})["»}]')

# Guard 3: Generic boilerplate phrases to exclude from `ayah_diff` / loose matches
RAW_BOILERPLATE_PHRASES = [
    "يا أيها الذين آمنوا",
    "إن الله على كل شيء",
    "والله على كل شيء",
    "إن الله غفور رحيم",
    "والله غفور رحيم",
    "إن الله عليم حكيم",
    "والله عليم حكيم",
    "إن الله سميع عليم",
    "والله سميع عليم",
    "إن الله بما تعملون",
    "والله بما تعملون",
    "إن الله خبير بما تعملون",
    "والله خبير بما تعملون",
    "إن الله بصير بما تعملون",
    "والله بصير بما تعملون",
    "ذلك الفوز العظيم",
    "وهم لا يشعرون",
    "أكثرهم لا يعلمون",
    "أكثرهم لا يعقلون",
    "لا إله إلا هو",
    "لا إله إلا الله",
    "في السماوات والأرض",
    "في السماوات وما في الأرض",
    "ما في السماوات وما في الأرض",
    "له ملك السماوات والأرض",
    "ولله ملك السماوات والأرض",
    "على كل شيء قدير",
    "وهو على كل شيء قدير",
    "إن الله على كل شيء قدير",
    "والله على كل شيء قدير",
    "عليهم ولا هم يحزنون",
    "خالدين فيها أبدا",
    "أولئك أصحاب النار",
    "أولئك أصحاب الجنة",
    "إن الله لا يهدي",
    "والله لا يهدي",
    "رب العالمين",
    "بسم الله الرحمن الرحيم",
    "وما كان الله لي",
    "إن في ذلك لآيات",
    "إن في ذلك لآية",
    "لقوم يعقلون",
    "لقوم يؤمنون",
    "لقوم يتفكرون",
    "عذاب أليم",
    "عذاب عظيم",
    "عذاب مهين",
    "وإلى الله المصير",
    "إلى الله مرجعكم",
    "هو العزيز الحكيم",
    "العزيز الحكيم",
    "السميع العليم",
    "الغفور الرحيم",
    "علیم حکیم",
]


def normalize_arabic(text: str) -> str:
    """Normalizes Arabic (Imla'i <-> Indo-Pak) strictly for matching/comparison."""
    if not text:
        return ""
    s = DIACRITICS_RE.sub("", text)
    s = PUNCT_RE.sub(" ", s)
    s = re.sub(r"[أإآٱ]", "ا", s)
    s = s.replace("ى", "ي").replace("ی", "ي").replace("ک", "ك")
    s = s.replace("ة", "ه").replace("ۃ", "ه")
    # Unify hamza carriers softly so Imla'i and Indo-Pak orthography align
    s = s.replace("ؤ", "و").replace("ئ", "ي").replace("ء", "")
    # Normalize Indo-Pak spelling quirks where dagger alif drops out (e.g., السموت -> السماوات)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def normalize_word(token: str) -> str:
    return normalize_arabic(token)


def is_actual_word(token: str) -> bool:
    return bool(token and ARABIC_BASE_RE.search(token))


BOILERPLATE_NORM = {
    normalize_arabic(p) for p in RAW_BOILERPLATE_PHRASES if normalize_arabic(p)
}
# Also precompute word-set tokens for exact-contained check
BOILERPLATE_LIST = sorted(BOILERPLATE_NORM, key=len, reverse=True)


def is_boilerplate(phrase_norm: str) -> bool:
    if not phrase_norm:
        return True
    if phrase_norm in BOILERPLATE_NORM:
        return True
    # Reject phrase if it is completely covered by a generic boilerplate phrase
    for bp in BOILERPLATE_LIST:
        if len(phrase_norm) >= 6 and (phrase_norm == bp or phrase_norm in bp):
            return True
    # Also reject if phrase ONLY repeats super-common framing (e.g. "والله على كل")
    tokens = phrase_norm.split()
    if len(tokens) >= 2 and phrase_norm.startswith("ان الله علي كل"):
        return True
    if len(tokens) >= 2 and phrase_norm.startswith("والله علي كل"):
        return True
    if len(tokens) >= 2 and phrase_norm.startswith("يا ايها الذين امنوا"):
        return True
    return False


def tokenize_ayah(raw_ayah: str) -> List[Tuple[str, str]]:
    """
    Returns list of (raw_token, normalized_token) for actual Arabic word tokens.
    Original raw_token keeps all Indo-Pak harakat, tashdid, and intra-word marks intact.
    """
    cleaned = re.sub(r"[ \t\r\n\f\v\u00A0\u2028\u2029\u3000]+", " ", raw_ayah.strip())
    result: List[Tuple[str, str]] = []
    for tok in cleaned.split(" "):
        if not is_actual_word(tok):
            continue
        norm = normalize_word(tok)
        if norm:
            result.append((tok, norm))
    return result


def match_word_relaxed(a: str, b: str) -> bool:
    """Allows minor Imla'i vs Indo-Pak orthography differences (e.g. السموات vs السماوات, الصلوه vs الصلاه)."""
    if a == b:
        return True
    # Strip medial/long alif & waw differences only when both words are >= 4 chars
    if len(a) >= 3 and len(b) >= 3:
        if a.replace("ا", "") == b.replace("ا", ""):
            return True
        if a.replace("و", "ا") == b.replace("و", "ا"):
            return True
    return False


def find_quote_in_ayah(quote_norm_words: List[str], ayah_tokens: List[Tuple[str, str]]) -> Optional[str]:
    """
    Finds a contiguous match of `quote_norm_words` (or a distinctive 2–4 word window of it)
    inside `ayah_tokens`, returning the exact harakat-preserved Indo-Pak substring.
    """
    n_q = len(quote_norm_words)
    n_a = len(ayah_tokens)
    if n_q < 2 or n_a < 2:
        return None

    # First try exact full match (if quote is concise, 2..6 words), else try windows of size 4, 3, 2
    candidate_sizes = []
    if 2 <= n_q <= 5:
        candidate_sizes.append(n_q)
    for sz in (4, 3, 2):
        if sz <= n_q and sz not in candidate_sizes:
            candidate_sizes.append(sz)

    for sz in candidate_sizes:
        # Prefer windows further into the quote if the quote opens with boilerplate
        max_start_q = n_q - sz
        for q_start in range(0, max_start_q + 1):
            window = quote_norm_words[q_start : q_start + sz]
            window_norm = " ".join(window)
            if is_boilerplate(window_norm):
                continue
            for a_start in range(0, n_a - sz + 1):
                if all(match_word_relaxed(window[k], ayah_tokens[a_start + k][1]) for k in range(sz)):
                    raw_slice = " ".join(ayah_tokens[a_start + k][0] for k in range(sz))
                    return raw_slice
    return None


def extract_malak_question_quotes(books_dir: Path) -> List[str]:
    """
    Guard 1 (Question-Section Only):
    Parses `001.htm` and `002.htm` and extracts quoted phrases strictly from question
    headings (`الآية ...` / `السؤال ...`) BEFORE `والجواب` / `الجواب` / `ووجه ذلك`.
    All explanation/answer body text (and shawahid verses inside it) is strictly ignored.
    """
    html_files = sorted(books_dir.glob("*.htm"))
    quotes: List[str] = []
    seen_norm = set()

    for hf in html_files:
        raw_html = hf.read_text(encoding="utf-8", errors="ignore")
        soup = BeautifulSoup(raw_html, "html.parser")

        page_chunks: List[str] = []
        for div in soup.find_all("div", class_="PageText"):
            # Remove page headers/numbers/dividers before extracting text
            for head in div.find_all("div", class_="PageHead"):
                head.decompose()
            page_chunks.append(div.get_text(" ", strip=True))

        full_text = "\n".join(page_chunks)
        if not full_text:
            continue

        # Walk through question sections bounded by QUESTION_START_RE -> ANSWER_DELIM_RE
        # Strict state machine: only collect quotes when inside_question == True.
        pos = 0
        length = len(full_text)
        while pos < length:
            q_match = QUESTION_START_RE.search(full_text, pos)
            if not q_match:
                break
            q_start = q_match.start()
            a_match = ANSWER_DELIM_RE.search(full_text, q_match.end())
            q_end = a_match.start() if a_match else min(length, q_start + 1200)
            # Cap safety length in case an answer delimiter is missing in a malformed section
            question_block = full_text[q_start : min(q_end, q_start + 1500)]

            for qm in QUOTED_PHRASE_RE.finditer(question_block):
                phrase = qm.group(1).strip()
                norm = normalize_arabic(phrase)
                words = norm.split()
                if 2 <= len(words) <= 18 and not is_boilerplate(norm):
                    if norm not in seen_norm:
                        seen_norm.add(norm)
                        quotes.append(norm)

            pos = a_match.end() if a_match else q_end

    return quotes


def build_inverted_quote_index(quotes: List[str]) -> Dict[str, List[List[str]]]:
    """Indexes normalized book quotes by distinctive 2-word bigrams for fast ayah matching."""
    index: Dict[str, List[List[str]]] = {}
    for q in quotes:
        words = q.split()
        if len(words) < 2:
            continue
        keys = set()
        for i in range(len(words) - 1):
            w1, w2 = words[i], words[i + 1]
            # Key by relaxed root-ish form (drop medial alif for Imla'i <-> Indo-Pak recall)
            k = f"{w1.replace('ا', '')}|{w2.replace('ا', '')}"
            keys.add(k)
        for k in keys:
            index.setdefault(k, []).append(words)
    return index


def match_ayah_against_book(
    ayah_tokens: List[Tuple[str, str]],
    bigram_index: Dict[str, List[List[str]]],
) -> Optional[str]:
    """Looks up candidate Malak al-Tawil question quotes sharing a 2-word bigram with this ayah."""
    if len(ayah_tokens) < 2:
        return None
    checked_quotes = set()
    candidates: List[List[str]] = []

    for i in range(len(ayah_tokens) - 1):
        w1 = ayah_tokens[i][1].replace("ا", "")
        w2 = ayah_tokens[i + 1][1].replace("ا", "")
        k = f"{w1}|{w2}"
        for q_words in bigram_index.get(k, ()):
            sig = " ".join(q_words)
            if sig not in checked_quotes:
                checked_quotes.add(sig)
                candidates.append(q_words)

    # Prefer concise, high-precision question quotes
    candidates.sort(key=lambda w: len(w))
    for q_words in candidates:
        matched = find_quote_in_ayah(q_words, ayah_tokens)
        if matched:
            return matched
    return None


def compute_ayah_diff_snippet(
    primary_tokens: List[Tuple[str, str]],
    ref_tokens_list: List[List[Tuple[str, str]]],
) -> str:
    """
    Guard 3: Computes the diverging 2–4 word phrase between `primary_ayah` and its
    similar references, strictly excluding generic boilerplate phrases.
    Always slices exact harakat-preserved Indo-Pak words from `primary_ayah`.
    """
    n = len(primary_tokens)
    if n == 0:
        return ""
    if n <= 3:
        return " ".join(t[0] for t in primary_tokens)

    # Build normalized word set of all reference ayahs to identify shared vs diverging tokens
    ref_word_sets = [set(t[1] for t in rtoks) for rtoks in ref_tokens_list if rtoks]
    if not ref_word_sets:
        # Fallback: non-boilerplate 3-word slice from middle/end
        start = min(max(0, n // 3), max(0, n - 3))
        return " ".join(primary_tokens[i][0] for i in range(start, min(n, start + 3)))

    # Mark each primary token position as unique (diverging) vs shared with reference
    primary_ref = ref_word_sets[0]
    diverges = [
        not any(match_word_relaxed(tok_norm, rw) for rw in primary_ref)
        for _, tok_norm in primary_tokens
    ]

    # Collect candidate 2–4 word windows that contain at least one diverging word
    # Score higher for: (a) more diverging words, (b) adjacent to a shared anchor (true mutashabihat seam),
    # (c) length 3 words, (d) not boilerplate.
    scored: List[Tuple[int, int, str]] = []
    for sz in (3, 2, 4):
        if sz > n:
            continue
        for start in range(0, n - sz + 1):
            window_norm = " ".join(primary_tokens[start + k][1] for k in range(sz))
            if is_boilerplate(window_norm):
                continue
            div_count = sum(1 for k in range(sz) if diverges[start + k])
            if div_count == 0:
                continue
            has_shared_seam = 0 < div_count < sz
            # Prefer a clean seam where shared mutashabihat turns into unique wording
            score = div_count * 10 + (15 if has_shared_seam else 0) + (5 if sz == 3 else 2 if sz == 2 else 1)
            # Slight preference for interior/closing over very first word when tied
            if start > 0:
                score += 3
            raw_phrase = " ".join(primary_tokens[start + k][0] for k in range(sz))
            scored.append((score, -start, raw_phrase))

    if scored:
        scored.sort(reverse=True)
        return scored[0][2]

    # Second pass: relax boilerplate check only if every single window matched boilerplate
    for sz in (3, 2):
        if sz <= n:
            for start in range(0, n - sz + 1):
                if any(diverges[start + k] for k in range(sz)):
                    return " ".join(primary_tokens[start + k][0] for k in range(sz))

    # Final fallback for identical/near-identical short ayahs: pick interior/ending 2–3 words
    sz = min(3, n)
    start = max(0, n - sz)
    return " ".join(primary_tokens[start + k][0] for k in range(sz))


def load_quran_indopak(quran_path: Path) -> Dict[Tuple[int, int], str]:
    data = json.loads(quran_path.read_text(encoding="utf-8"))
    surahs = data.get("data", {}).get("surahs", [])
    lookup: Dict[Tuple[int, int], str] = {}
    for s in surahs:
        s_num = int(s["number"])
        for a in s.get("ayahs", []):
            a_num = int(a["numberInSurah"])
            lookup[(s_num, a_num)] = str(a.get("text", "")).strip()
    return lookup


def resolve_default_books_dir() -> Path:
    for candidate in (Path("data/books"), Path("data/book")):
        if candidate.exists() and list(candidate.glob("*.htm")):
            return candidate
    return Path("data/book")


def resolve_default_quran_json() -> Path:
    candidates = [
        Path("data/quran_indopak_cache.json"),
        Path(
            r"C:\Users\user\.gemini\antigravity\brain\6ae4c1fb-1664-4d4a-9a8e-8987fbe599e6\scratch\quran_indopak.json"
        ),
    ]
    for c in candidates:
        if c.exists():
            return c
    return candidates[0]


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Populate verified snippet_ar in mutashabihat_db.json")
    parser.add_argument("--books-dir", type=Path, default=resolve_default_books_dir())
    parser.add_argument("--db", type=Path, default=Path("data/mutashabihat_db.json"))
    parser.add_argument("--quran-json", type=Path, default=resolve_default_quran_json())
    args = parser.parse_args()

    if not args.books_dir.exists():
        print(f"ERROR: Books directory not found: {args.books_dir}")
        return 1
    if not args.db.exists():
        print(f"ERROR: Mutashabihat DB not found: {args.db}")
        return 1
    if not args.quran_json.exists():
        print(f"ERROR: Local quran-indopak JSON not found: {args.quran_json}")
        return 1

    print(f"Loading local quran-indopak text from {args.quran_json} ...")
    ayah_lookup = load_quran_indopak(args.quran_json)
    print(f"Loaded {len(ayah_lookup)} verified Indo-Pak ayahs.")

    print(f"Parsing Malak al-Tawil question sections (Guard 1) from {args.books_dir} ...")
    book_quotes = extract_malak_question_quotes(args.books_dir)
    bigram_index = build_inverted_quote_index(book_quotes)
    print(f"Extracted {len(book_quotes)} unique non-boilerplate question-section quotes.")

    db = json.loads(args.db.read_text(encoding="utf-8"))
    entries = db.get("entries", [])

    malak_count = 0
    diff_count = 0
    missing_count = 0
    diff_samples: List[Dict[str, str]] = []

    for entry in entries:
        p_surah = int(entry["primary_surah"])
        p_ayah = int(entry["primary_ayah"])
        primary_raw = ayah_lookup.get((p_surah, p_ayah), "")
        primary_tokens = tokenize_ayah(primary_raw)

        refs = entry.get("references", [])
        ref_tokens_list = [
            tokenize_ayah(ayah_lookup.get((int(r["surah_number"]), int(r["ayah_number"])), ""))
            for r in refs
        ]

        snippet = match_ayah_against_book(primary_tokens, bigram_index)
        if snippet:
            source = "malak_al_tawil"
            malak_count += 1
        else:
            snippet = compute_ayah_diff_snippet(primary_tokens, ref_tokens_list)
            source = "ayah_diff"
            diff_count += 1
            if len(diff_samples) < 15:
                first_ref = (
                    f"{refs[0]['surah_number']}:{refs[0]['ayah_number']}" if refs else "none"
                )
                diff_samples.append(
                    {
                        "id": str(entry.get("id", "")),
                        "primary": f"{p_surah}:{p_ayah}",
                        "ref": first_ref,
                        "snippet_ar": snippet,
                    }
                )

        if not snippet or not snippet.strip():
            missing_count += 1

        entry["snippet_ar"] = snippet
        entry["snippet_source"] = source

        # Also mirror snippet onto each reference entry for compatibility with existing readers
        for ref in refs:
            ref["snippet_ar"] = snippet
            ref["snippet_source"] = source

    # Save updated DB metadata & file
    stats = db.setdefault("stats", {})
    stats["snippet_coverage"] = {
        "total_entries": len(entries),
        "malak_al_tawil": malak_count,
        "ayah_diff": diff_count,
        "missing": missing_count,
    }
    args.db.write_text(json.dumps(db, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print("\n=== SNIPPET POPULATION SUMMARY ===")
    print(f"Total entries    : {len(entries)}")
    print(f"malak_al_tawil   : {malak_count}")
    print(f"ayah_diff        : {diff_count}")
    print(f"missing          : {missing_count}")

    print("\n=== SAMPLE OF 15 `ayah_diff` ENTRIES ===")
    for i, s in enumerate(diff_samples, 1):
        print(f"{i:2d}. [{s['id']}] {s['primary']} vs {s['ref']} -> {s['snippet_ar']}")

    return 0 if missing_count == 0 else 2


if __name__ == "__main__":
    raise SystemExit(main())
