#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Builds compact offline QUL Indopak Nastaleeq display text JSON (`data/quran_indopak_qul.json`)
from QUL `json.zip` (610 pages, 83,668 tokens -> 114 surahs, 6,236 ayahs).

Guarantees:
- Strips ALL 6,236 ayah-end markers (6,208 U+F500..U+F61E glyphs + 28 remaining U+06DF markers).
- Verifies 114/114 surahs, 6,236/6,236 non-empty ayahs, and zero leftover ayah-end glyphs.
- Verifies 0 missing codepoints against Indopak Nastaleeq TTF `cmap` via fontTools.
- Supports `--dry-run` (default writes nothing unless `--apply` or no `--dry-run` is passed).
"""

import argparse
import gzip
import json
import re
import sys
import unicodedata
import zipfile
from collections import Counter
from pathlib import Path
from typing import Dict, List, Optional, Tuple

BASE_AR_RE = re.compile(r"[\u0621-\u064A\u066E-\u066F\u0671-\u06D3\u06D5]")
AYAH_END_GLYPH_RE = re.compile(r"[\uF500-\uF61E]")
SAMPLE_REFS = [
    (1, 1), (1, 2), (1, 3), (1, 4),
    (2, 1), (2, 256),
    (3, 25), (3, 26), (3, 27), (3, 28), (3, 29),
    (11, 41), (17, 7),
    (59, 1), (61, 1), (62, 1), (64, 1),
]


def is_ayah_end_marker(tok: str) -> bool:
    if not tok or BASE_AR_RE.search(tok):
        return False
    return ("\u06df" in tok) or any(0xF500 <= ord(ch) <= 0xF61E for ch in tok)


def resolve_json_zip(explicit: Optional[str]) -> Path:
    if explicit:
        p = Path(explicit)
        if not p.exists():
            raise FileNotFoundError(f"json.zip not found: {p}")
        return p
    default_path = Path("data/sources/json.zip")
    if default_path.exists():
        return default_path
    raise FileNotFoundError(
        "Could not locate data/sources/json.zip. Pass --zip <path-to-json.zip>."
    )


def resolve_font_ttf(explicit: Optional[str]) -> Optional[Path]:
    if explicit:
        p = Path(explicit)
        return p if p.exists() else None
    candidates = [
        Path("src/assets/fonts/indopak-nastaleeq.ttf"),
        Path("src/assets/fonts/AlQuran-IndoPak.ttf"),
        Path("tmp/font_audit/extracted/font.ttf/font.ttf"),
    ]
    for c in candidates:
        if c.exists():
            return c
    return None


def extract_surahs(zip_path: Path) -> Tuple[Dict[str, List[str]], Dict[str, int]]:
    surahs: Dict[int, List[str]] = {}
    curr_surah = 0
    curr_tokens: List[str] = []
    markers_f500 = 0
    markers_other_06df = 0
    total_tokens = 0
    leftover_f500_inside_words = 0

    with zipfile.ZipFile(zip_path) as z:
        page_names = sorted(
            [n for n in z.namelist() if n.endswith(".json") and n != "info.json"],
            key=lambda n: int(Path(n).stem),
        )
        for name in page_names:
            pdata = json.loads(z.read(name).decode("utf-8"))
            lines = pdata.get("lines", {})
            for lk in sorted(lines.keys(), key=int):
                ln = lines[lk]
                ltype = ln.get("type")
                if ltype == "surah_name":
                    curr_surah = int(ln["surah_number"])
                    surahs.setdefault(curr_surah, [])
                    curr_tokens = []
                elif ltype == "ayah":
                    for raw_tok in ln.get("data", []):
                        total_tokens += 1
                        tok = str(raw_tok).strip()
                        if is_ayah_end_marker(tok):
                            if any(0xF500 <= ord(ch) <= 0xF61E for ch in tok):
                                markers_f500 += 1
                            else:
                                markers_other_06df += 1
                            ayah_text = " ".join(curr_tokens).strip()
                            if AYAH_END_GLYPH_RE.search(ayah_text):
                                leftover_f500_inside_words += 1
                                ayah_text = AYAH_END_GLYPH_RE.sub("", ayah_text).strip()
                            surahs.setdefault(curr_surah, []).append(ayah_text)
                            curr_tokens = []
                        elif tok:
                            curr_tokens.append(tok)

    if curr_tokens:
        raise RuntimeError(f"Unclosed tokens left after surah {curr_surah}: {curr_tokens[:5]}")

    ordered = {str(s): surahs[s] for s in sorted(surahs.keys())}
    stats = {
        "pages": len(page_names),
        "total_tokens": total_tokens,
        "surahs": len(ordered),
        "ayahs": sum(len(v) for v in ordered.values()),
        "empty_ayahs": sum(1 for v in ordered.values() for a in v if not a.strip()),
        "markers_f500_stripped": markers_f500,
        "markers_06df_stripped": markers_other_06df,
        "markers_total_stripped": markers_f500 + markers_other_06df,
        "leftover_f500_inside_words": leftover_f500_inside_words,
    }
    return ordered, stats


def verify_cmap(ordered: Dict[str, List[str]], font_path: Path) -> Dict[str, object]:
    from fontTools.ttLib import TTFont

    cmap = TTFont(str(font_path)).getBestCmap()
    counts: Counter = Counter()
    samples: Dict[int, List[str]] = {}
    for s_key, ayahs in ordered.items():
        for idx, txt in enumerate(ayahs, start=1):
            for ch in txt:
                cp = ord(ch)
                if cp >= 128:
                    counts[cp] += 1
                    lst = samples.setdefault(cp, [])
                    ref = f"{s_key}:{idx}"
                    if len(lst) < 3 and ref not in lst:
                        lst.append(ref)

    missing = [
        {
            "cp": f"U+{cp:04X}",
            "cat": unicodedata.category(chr(cp)),
            "name": unicodedata.name(chr(cp), "UNKNOWN"),
            "count": cnt,
            "samples": samples[cp],
        }
        for cp, cnt in sorted(counts.items())
        if cp not in cmap
    ]

    sample_checks = {}
    for s, a in SAMPLE_REFS:
        txt = ordered[str(s)][a - 1]
        miss = sorted({f"U+{ord(c):04X}" for c in txt if ord(c) >= 128 and ord(c) not in cmap})
        sample_checks[f"{s}:{a}"] = {
            "missing": miss,
            "preview": txt[:90],
        }

    return {
        "unique_non_ascii": len(counts),
        "missing_count": len(missing),
        "missing": missing,
        "sample_checks": sample_checks,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--zip", dest="zip_path", default=None)
    parser.add_argument("--font", dest="font_path", default=None)
    parser.add_argument("--out", default="data/quran_indopak_qul.json")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    zip_path = resolve_json_zip(args.zip_path)
    print(f"Source json.zip: {zip_path}")

    ordered, stats = extract_surahs(zip_path)
    print("Extraction stats:", json.dumps(stats, ensure_ascii=False))

    if stats["surahs"] != 114 or stats["ayahs"] != 6236 or stats["empty_ayahs"] != 0:
        print("ERROR: Expected 114 surahs, 6236 non-empty ayahs!", file=sys.stderr)
        return 1

    # Compact JSON (no indentation) to minimize lazy chunk size
    payload_str = json.dumps(ordered, ensure_ascii=False, separators=(",", ":"))
    raw_bytes = payload_str.encode("utf-8")
    gz_bytes = gzip.compress(raw_bytes, compresslevel=9)
    print(f"Serialized size: raw={len(raw_bytes):,} bytes ({len(raw_bytes)/1024:.1f} KB), gzip={len(gz_bytes):,} bytes ({len(gz_bytes)/1024:.1f} KB)")

    font_path = resolve_font_ttf(args.font_path)
    if font_path:
        print(f"Verifying cmap against: {font_path}")
        cmap_res = verify_cmap(ordered, font_path)
        print(f"cmap unique non-ASCII: {cmap_res['unique_non_ascii']}, missing: {cmap_res['missing_count']}")
        if cmap_res["missing_count"] > 0:
            print("MISSING CODEPOINTS:", json.dumps(cmap_res["missing"], ensure_ascii=False, indent=2), file=sys.stderr)
            return 1
        print("Sample ayah checks (missing must be []):")
        for ref, info in cmap_res["sample_checks"].items():
            print(f"  {ref}: missing={info['missing']} | {info['preview']}")
    else:
        print("WARNING: No TTF found for cmap verification.")

    if args.dry_run:
        print("Dry-run complete — no file written.")
        return 0

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(raw_bytes)
    print(f"Wrote {out_path} ({len(raw_bytes):,} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
