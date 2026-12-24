#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Precomputes:
1. `duplicate_ayahs`: Exact verbatim duplicate full-ayah keys (`count >= 2`) across all 6,236 ayahs.
2. `surah_opening_prefix_collisions`: All 8-word rendered opening prefix collisions across all
   114 surah starts (spilling into ayah 2/3 as needed, matching the 8+6 auto-trim), plus
   `min_unique_words` (capped at 16) for each colliding surah.

Outputs: `data/duplicate_ayahs.json`
"""

import argparse
import json
import re
import sys
from collections import defaultdict
from pathlib import Path
from typing import Dict, List

# Harakat / tashkil / waqf / Indo-Pak marks (including U+08E2) / QUL PUA marks / tatweel / joiners
STRIP_MARKS_RE = re.compile(
    r"[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u08D3-\u08FF\uF500-\uF6FF\u0640\u200A\u200C\u200D\u2060\uFEFF]"
)
NON_WORD_PUNCT_RE = re.compile(
    r"[\u0600-\u0605\u06DD\u06DE\u06E9\u0660-\u0669\u06F0-\u06F90-9﴿﴾()\[\]۞۩۝،؛؟.\-:,;\"«»{}'!]+"
)
ARABIC_BASE_RE = re.compile(r"[\u0621-\u064A\u066E-\u066F\u0671-\u06D3\u06D5]")

BASE_OPENING_WORDS = 8
MAX_OPENING_WORDS = 16


def normalize_ayah_text(raw: str) -> str:
    """
    Deterministic Arabic normalization:
    - strips harakat/tashkil, waqf marks (incl. U+08E2), tatweel, ayah markers/digits, symbols
    - normalizes alef variants (أ إ آ ٱ -> ا), alef maqsura (ى -> ي), Indo-Pak ی/ک -> ي/ك
    - keeps ة distinct to avoid false merges
    - collapses whitespace
    """
    s = STRIP_MARKS_RE.sub("", raw or "")
    s = NON_WORD_PUNCT_RE.sub(" ", s)
    s = re.sub(r"[أإآٱ]", "ا", s)
    s = s.replace("ى", "ي").replace("ی", "ي").replace("ک", "ك")
    s = re.sub(r"\s+", " ", s).strip()
    return s


WORD_SEP_RE = re.compile(r"[ \t\r\n\f\v\u00A0\u2028\u2029\u3000]+")


def strip_prepended_bismillah(surah_num: int, ayah_num: int, raw_text: str) -> str:
    if surah_num in (1, 9) or ayah_num != 1:
        return raw_text
    cleaned = raw_text.strip()
    words = WORD_SEP_RE.split(cleaned)
    if len(words) >= 4:
        first_four_norm = normalize_ayah_text(" ".join(words[:4]))
        if first_four_norm == "بسم الله الرحمن الرحيم":
            return " ".join(words[4:]).strip()
    return cleaned


def resolve_default_quran_json() -> Path:
    candidates = [
        Path("data/quran_indopak_qul.json"),
        Path("data/quran_indopak_cache.json"),
    ]
    for c in candidates:
        if c.exists():
            return c
    return candidates[0]


def extract_surah_opening_words(surah_ayahs: List[Dict], surah_num: int, max_words: int = 24) -> List[str]:
    """Collects normalized word tokens flowing from ayah 1 into ayah 2/3... (matching JS normalizeArabicWordWhitespace)."""
    tokens: List[str] = []
    for a in surah_ayahs:
        a_num = int(a["numberInSurah"])
        raw_text = strip_prepended_bismillah(surah_num, a_num, str(a.get("text", "")))
        for raw_tok in WORD_SEP_RE.split(raw_text.strip()):
            if not ARABIC_BASE_RE.search(raw_tok):
                continue
            norm = normalize_ayah_text(raw_tok)
            if not norm:
                continue
            for w in norm.split():
                tokens.append(w)
                if len(tokens) >= max_words:
                    return tokens
    return tokens


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(
        description="Build data/duplicate_ayahs.json (exact duplicates + 114 surah opening prefix collisions)"
    )
    parser.add_argument("--quran-json", type=Path, default=resolve_default_quran_json())
    parser.add_argument("--out", type=Path, default=Path("data/duplicate_ayahs.json"))
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    if not args.quran_json.exists():
        print(f"ERROR: Local Qur'an text JSON not found: {args.quran_json}")
        return 1

    raw = json.loads(args.quran_json.read_text(encoding="utf-8"))
    if isinstance(raw, dict) and "data" in raw and isinstance(raw["data"], dict) and "surahs" in raw["data"]:
        surahs = raw["data"]["surahs"]
    elif isinstance(raw, dict) and all(str(k).isdigit() and isinstance(v, list) for k, v in raw.items()):
        surahs = [
            {
                "number": int(k),
                "ayahs": [{"numberInSurah": i + 1, "text": txt} for i, txt in enumerate(raw[k])],
            }
            for k in sorted(raw.keys(), key=int)
        ]
    else:
        print(f"ERROR: Unsupported Qur'an JSON format in {args.quran_json}")
        return 1
    total_ayahs = 0
    by_norm: Dict[str, List[Dict[str, str]]] = defaultdict(list)
    surah_openings: Dict[int, List[str]] = {}
    surah_opening_raw_preview: Dict[int, str] = {}

    for s in surahs:
        s_num = int(s["number"])
        ayahs_list = s.get("ayahs", [])
        surah_openings[s_num] = extract_surah_opening_words(ayahs_list, s_num, max_words=24)

        # Keep readable raw opening preview for reporting
        preview_parts = []
        for a in ayahs_list[:3]:
            a_num = int(a["numberInSurah"])
            preview_parts.append(strip_prepended_bismillah(s_num, a_num, str(a.get("text", ""))).strip())
        surah_opening_raw_preview[s_num] = " ۝ ".join(preview_parts)

        for a in ayahs_list:
            a_num = int(a["numberInSurah"])
            total_ayahs += 1
            text_no_bism = strip_prepended_bismillah(s_num, a_num, str(a.get("text", "")))
            norm = normalize_ayah_text(text_no_bism)
            if not norm:
                continue
            by_norm[norm].append(
                {
                    "key": f"{s_num}:{a_num}",
                    "text_ar": text_no_bism.strip(),
                }
            )

    # 1. Full-ayah exact duplicates
    dup_groups = []
    all_dup_keys: List[str] = []
    for norm_text, items in by_norm.items():
        if len(items) >= 2:
            keys = [it["key"] for it in items]
            all_dup_keys.extend(keys)
            dup_groups.append(
                {
                    "normalized": norm_text,
                    "example_ar": items[0]["text_ar"],
                    "count": len(items),
                    "ayahs": keys,
                }
            )

    dup_groups.sort(
        key=lambda g: (-g["count"], int(g["ayahs"][0].split(":")[0]), int(g["ayahs"][0].split(":")[1]))
    )
    all_dup_keys = sorted(
        set(all_dup_keys),
        key=lambda k: tuple(int(p) for p in k.split(":")),
    )

    # 2. All 114 surah 8-word opening prefix collisions
    by_prefix8: Dict[str, List[int]] = defaultdict(list)
    for s_num in sorted(surah_openings.keys()):
        p8 = " ".join(surah_openings[s_num][:BASE_OPENING_WORDS])
        by_prefix8[p8].append(s_num)

    collision_groups = []
    surah_opening_min_words: Dict[str, int] = {}
    unresolved_at_16 = []

    for prefix8, s_nums in sorted(by_prefix8.items(), key=lambda kv: kv[1][0]):
        if len(s_nums) < 2:
            continue

        group_entries = []
        for sn in s_nums:
            toks = surah_openings[sn]
            min_w = MAX_OPENING_WORDS
            unique_found = False
            for w_len in range(BASE_OPENING_WORDS + 1, MAX_OPENING_WORDS + 1):
                cand_prefix = " ".join(toks[:w_len])
                # Unique across ALL 114 surah openings (not only inside this group)
                collisions_at_len = [
                    other
                    for other, o_toks in surah_openings.items()
                    if other != sn and " ".join(o_toks[:w_len]) == cand_prefix
                ]
                if not collisions_at_len:
                    min_w = w_len
                    unique_found = True
                    break

            if not unique_found:
                unresolved_at_16.append(sn)

            surah_opening_min_words[str(sn)] = min_w
            group_entries.append(
                {
                    "surah": sn,
                    "min_unique_words": min_w,
                    "unique_within_16": unique_found,
                    "prefix_at_min": " ".join(toks[:min_w]),
                }
            )

        collision_groups.append(
            {
                "prefix_8_words": prefix8,
                "surahs": s_nums,
                "entries": group_entries,
            }
        )

    out_doc = {
        "version": "1.1.0",
        "source": "quran-indopak (6,236 ayahs, 114 surahs)",
        "metadata": {
            "total_ayahs_scanned": total_ayahs,
            "total_groups": len(dup_groups),
            "total_duplicate_ayahs": len(all_dup_keys),
            "total_surah_opening_collision_groups": len(collision_groups),
            "total_colliding_surahs": len(surah_opening_min_words),
            "unresolved_at_16_words": unresolved_at_16,
            "base_opening_words": BASE_OPENING_WORDS,
            "max_opening_words": MAX_OPENING_WORDS,
        },
        "total_ayahs_scanned": total_ayahs,
        "total_groups": len(dup_groups),
        "total_duplicate_ayahs": len(all_dup_keys),
        "duplicate_ayahs": all_dup_keys,
        "groups": dup_groups,
        "surah_opening_prefix_collisions": collision_groups,
        "surah_opening_min_words": surah_opening_min_words,
    }

    print("=== EXACT-DUPLICATE AYAHS & SURAH-OPENING COLLISIONS REPORT ===")
    print(f"Total ayahs scanned              : {total_ayahs}")
    print(f"Total duplicate groups           : {len(dup_groups)}")
    print(f"Total duplicate ayahs            : {len(all_dup_keys)}")
    print(f"Surah 8-word collision groups    : {len(collision_groups)}")
    print(f"Total colliding surahs           : {len(surah_opening_min_words)}")
    print(f"Unresolved at 16 words           : {unresolved_at_16}")

    # Verify required known duplicates
    dup_set = set(all_dup_keys)
    must_have = ["26:107", "26:108", "26:125", "26:126", "54:17", "55:13", "77:15"]
    print("\nRequired mid-surah duplicate check:", {k: (k in dup_set) for k in must_have})

    print("\n=== ALL DISCOVERED `surah_opening_prefix_collisions` GROUPS ===")
    if not collision_groups:
        print("  (none)")
    for i, cg in enumerate(collision_groups, 1):
        print(f"  Group {i}: surahs={cg['surahs']} | 8-word prefix=\"{cg['prefix_8_words']}\"")
        for ent in cg["entries"]:
            print(
                f"    - Surah {ent['surah']:3d}: min_unique_words={ent['min_unique_words']:2d}, "
                f"unique_within_16={ent['unique_within_16']} | \"{ent['prefix_at_min']}\""
            )

    if args.dry_run:
        print("\n[DRY-RUN] No file written.")
        return 0

    args.out.write_text(json.dumps(out_doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"\nSaved {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
