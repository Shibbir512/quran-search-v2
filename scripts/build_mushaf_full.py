"""
Full 610-Page 15-Line Indo-Pak Mushaf Extractor & Line Aligner
--------------------------------------------------------------
Combines:
1. Verified 610-page boundaries from data/mushaf_pages_15line.json
2. Scanned green Surah-banner detection directly on data/Quran.pdf
3. Indo-Pak Arabic character-weight line alignment (from api.alquran.cloud quran-indopak)
4. Visually verified pilot pages from data/mushaf_15line_pilot.json

Outputs data/mushaf_15line_full.json (610 pages, strictly 15 lines per page).
"""

from __future__ import annotations

import json
import re
import urllib.request
from pathlib import Path
from typing import Any

import numpy as np
import pymupdf

PDF_PATH = Path("data/Quran.pdf")
PAGES_INDEX_PATH = Path("data/mushaf_pages_15line.json")
PILOT_PATH = Path("data/mushaf_15line_pilot.json")
OUTPUT_PATH = Path("data/mushaf_15line_full.json")
QURAN_CACHE_PATH = Path(
    r"C:\Users\user\.gemini\antigravity\brain\6ae4c1fb-1664-4d4a-9a8e-8987fbe599e6\scratch\qul_check\quran_indopak.json"
)

SURAH_COUNTS = [
    7, 286, 200, 176, 120, 165, 206, 75, 129, 109, 123, 111, 43, 52, 99, 128, 111, 110, 98, 135,
    112, 78, 118, 64, 77, 227, 93, 88, 69, 60, 34, 30, 73, 54, 45, 83, 182, 88, 75, 85, 54, 53, 89,
    59, 37, 35, 38, 29, 18, 45, 60, 49, 62, 55, 78, 96, 29, 22, 24, 13, 14, 11, 11, 18, 12, 12, 30,
    52, 52, 44, 28, 28, 20, 56, 40, 31, 50, 40, 46, 42, 29, 19, 36, 25, 22, 17, 19, 26, 30, 20, 15,
    21, 11, 8, 8, 19, 5, 8, 8, 11, 11, 8, 3, 9, 5, 4, 7, 3, 6, 3, 5, 4, 5, 6,
]

SURAH_OFFSETS = [0]
for _cnt in SURAH_COUNTS[:-1]:
    SURAH_OFFSETS.append(SURAH_OFFSETS[-1] + _cnt)

PARA_OFFSETS = [
    0, 148, 259, 384, 516, 640, 751, 899, 1041, 1200,
    1328, 1478, 1648, 1803, 2029, 2214, 2483, 2673, 2875, 3218,
    3384, 3563, 3726, 4089, 4264, 4510, 4705, 5104, 5241, 5672,
]

DIACRITICS_RE = re.compile(
    r"[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640\u08D3-\u08FF]"
)


def get_page_region(line_number: int) -> str:
    if 1 <= line_number <= 5:
        return "start"
    if 6 <= line_number <= 10:
        return "middle"
    return "end"


def get_decade(juz_number: int) -> str:
    if juz_number <= 10:
        return "1-10"
    if juz_number <= 20:
        return "11-20"
    return "21-30"


def get_juz_for_surah_ayah(surah: int, ayah: int) -> int:
    abs_num = SURAH_OFFSETS[surah - 1] + ayah
    for idx in range(len(PARA_OFFSETS) - 1, -1, -1):
        if abs_num > PARA_OFFSETS[idx]:
            return idx + 1
    return 1


def iter_ayahs_in_range(ss: int, sa: int, es: int, ea: int) -> list[tuple[int, int]]:
    out: list[tuple[int, int]] = []
    s, a = ss, sa
    while True:
        out.append((s, a))
        if s == es and a == ea:
            break
        if a < SURAH_COUNTS[s - 1]:
            a += 1
        else:
            s += 1
            a = 1
    return out


def load_quran_indopak() -> dict[tuple[int, int], str]:
    if QURAN_CACHE_PATH.exists():
        raw = json.loads(QURAN_CACHE_PATH.read_text(encoding="utf-8"))
    else:
        req = urllib.request.Request(
            "https://api.alquran.cloud/v1/quran/quran-indopak",
            headers={"User-Agent": "python"},
        )
        raw_bytes = urllib.request.urlopen(req, timeout=30).read()
        QURAN_CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
        QURAN_CACHE_PATH.write_bytes(raw_bytes)
        raw = json.loads(raw_bytes.decode("utf-8"))

    ayah_map: dict[tuple[int, int], str] = {}
    for surah in raw["data"]["surahs"]:
        s_num = int(surah["number"])
        for a in surah["ayahs"]:
            ayah_map[(s_num, int(a["numberInSurah"]))] = str(a["text"]).strip()
    return ayah_map


def base_word_weight(word: str) -> int:
    stripped = DIACRITICS_RE.sub("", word).strip()
    return max(1, len(stripped)) + 1


def align_ayahs_to_text_lines(
    ayah_pairs: list[tuple[int, int]],
    ayah_text: dict[tuple[int, int], str],
    num_lines: int,
) -> list[list[tuple[int, int, bool, bool]]]:
    """Character-count weighted line estimation (produces verification_status='sample', NOT print-verified)."""
    if num_lines <= 0 or not ayah_pairs:
        return []

    words: list[tuple[int, int, bool, bool, int]] = []
    for s, a in ayah_pairs:
        toks = [t for t in ayah_text[(s, a)].split() if t]
        if not toks:
            words.append((s, a, True, True, 3))
            continue
        for wi, tok in enumerate(toks):
            w = base_word_weight(tok) + (3 if wi == len(toks) - 1 else 0)
            words.append((s, a, wi == 0, wi == len(toks) - 1, w))

    total_w = sum(x[4] for x in words)
    target_per_line = total_w / num_lines
    buckets: list[list[tuple[int, int, bool, bool, int]]] = [[] for _ in range(num_lines)]
    cum = 0.0
    for item in words:
        w = item[4]
        mid = cum + w * 0.5
        line_idx = min(num_lines - 1, int(mid / target_per_line))
        buckets[line_idx].append(item)
        cum += w

    # Ensure every text line has at least 1 segment
    for idx in range(num_lines):
        if not buckets[idx]:
            if idx > 0 and len(buckets[idx - 1]) > 1:
                buckets[idx].append(buckets[idx - 1].pop())
            else:
                for look_ahead in range(idx + 1, num_lines):
                    if len(buckets[look_ahead]) > 1:
                        buckets[idx].append(buckets[look_ahead].pop(0))
                        break
            if not buckets[idx]:
                # Fallback duplicate boundary segment if an entire line had 1 giant token
                fallback_item = buckets[idx - 1][-1] if idx > 0 else words[0]
                buckets[idx].append(fallback_item)

    summarized: list[list[tuple[int, int, bool, bool]]] = []
    for bucket in buckets:
        segs: dict[tuple[int, int], list[Any]] = {}
        order: list[tuple[int, int]] = []
        for s, a, is_st, is_en, _ in bucket:
            if (s, a) not in segs:
                segs[(s, a)] = [s, a, is_st, is_en]
                order.append((s, a))
            else:
                segs[(s, a)][2] = segs[(s, a)][2] or is_st
                segs[(s, a)][3] = segs[(s, a)][3] or is_en
        summarized.append([tuple(segs[k]) for k in order])
    return summarized


def detect_green_banner_lines(doc: pymupdf.Document, online_page: int) -> list[int]:
    """Detects 0-based line indices (0..14) containing green Surah header banners."""
    pix = doc[online_page].get_pixmap(dpi=72)
    img = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)[
        :, :, :3
    ]
    h, w, _ = img.shape
    y0, y1 = int(0.105 * h), int(0.905 * h)
    x0, x1 = int(0.22 * w), int(0.78 * w)
    band_h = (y1 - y0) / 15.0

    banner_indices: list[int] = []
    for idx in range(15):
        by0 = int(y0 + idx * band_h)
        by1 = int(y0 + (idx + 1) * band_h)
        patch = img[by0:by1, x0:x1].astype(np.int16)
        g_mask = (patch[:, :, 1] - patch[:, :, 0] > 25) & (
            patch[:, :, 1] - patch[:, :, 2] > 15
        )
        green_pct = float(g_mask.mean()) * 100.0
        if green_pct >= 6.5:
            banner_indices.append(idx)
    return banner_indices


def build_standard_page_lines(
    online_page: int,
    ayah_pairs: list[tuple[int, int]],
    ayah_text: dict[tuple[int, int], str],
    doc: pymupdf.Document,
) -> list[dict[str, Any]]:
    # Handle special layout pages verified visually against Quran.pdf
    if online_page == 1:
        # Page 1: Al-Fatihah decorative header (lines 1..8), 1:1..1:7 across lines 9..15
        aligned = align_ayahs_to_text_lines(ayah_pairs, ayah_text, 7)
        specs: list[tuple[str, list[tuple[int, int, bool, bool]]]] = [
            ("surah_header", []) for _ in range(8)
        ] + [("text", segs) for segs in aligned]
    elif online_page == 610:
        # Page 610 (print 611): 113 header (L1), bismillah (L2), 113:1-5 (L3..L5),
        # 114 header (L6), bismillah (L7), 114:1-6 (L8..L10), Dua Khatam footer (L11..L15)
        s113 = [p for p in ayah_pairs if p[0] == 113]
        s114 = [p for p in ayah_pairs if p[0] == 114]
        a113 = align_ayahs_to_text_lines(s113, ayah_text, 3)
        a114 = align_ayahs_to_text_lines(s114, ayah_text, 3)
        specs = (
            [("surah_header", []), ("bismillah", [])]
            + [("text", segs) for segs in a113]
            + [("surah_header", []), ("bismillah", [])]
            + [("text", segs) for segs in a114]
            + [("surah_header", []) for _ in range(5)]
        )
    else:
        # Group contiguous ayahs into blocks per surah; note any block starting at ayah 1 (s >= 3)
        blocks: list[dict[str, Any]] = []
        for s, a in ayah_pairs:
            if not blocks or blocks[-1]["surah"] != s:
                blocks.append(
                    {
                        "surah": s,
                        "needs_header": (s >= 3 and a == 1),
                        "needs_bismillah": (s >= 3 and s != 9 and a == 1),
                        "ayahs": [],
                    }
                )
            blocks[-1]["ayahs"].append((s, a))

        header_blocks = [b for b in blocks if b["needs_header"]]
        if not header_blocks:
            aligned = align_ayahs_to_text_lines(ayah_pairs, ayah_text, 15)
            specs = [("text", segs) for segs in aligned]
        else:
            # Count reserved lines for headers & bismillahs
            reserved = sum(
                (1 if b["needs_header"] else 0) + (1 if b["needs_bismillah"] else 0)
                for b in blocks
            )
            available_text_lines = max(len(blocks), 15 - reserved)

            # Weight each block by total Arabic base characters to allocate text lines
            block_weights = []
            for b in blocks:
                w = sum(
                    sum(base_word_weight(t) for t in ayah_text[pair].split())
                    for pair in b["ayahs"]
                )
                block_weights.append(max(1, w))

            total_bw = sum(block_weights)
            # Initial proportional allocation (minimum 1 text line per block)
            alloc = [
                max(1, int(round((bw / total_bw) * available_text_lines)))
                for bw in block_weights
            ]
            # Adjust to hit exact available_text_lines
            while sum(alloc) > available_text_lines:
                idx_max = max(range(len(alloc)), key=lambda idx: alloc[idx])
                if alloc[idx_max] > 1:
                    alloc[idx_max] -= 1
                else:
                    break
            while sum(alloc) < available_text_lines:
                idx_best = max(
                    range(len(alloc)), key=lambda idx: block_weights[idx] / alloc[idx]
                )
                alloc[idx_best] += 1

            # Optional snap check against PDF green banner lines for single-header pages
            if len(header_blocks) == 1 and len(blocks) == 2 and blocks[1]["needs_header"]:
                banners = detect_green_banner_lines(doc, online_page)
                if banners:
                    detected_h = banners[0]
                    # Only snap if it leaves >= 1 text line for block 0 and block 1
                    needed_after = 1 + (1 if blocks[1]["needs_bismillah"] else 0) + 1
                    if 1 <= detected_h <= 15 - needed_after:
                        alloc[0] = detected_h
                        alloc[1] = 15 - detected_h - (1 + (1 if blocks[1]["needs_bismillah"] else 0))

            specs = []
            for b, n_lines in zip(blocks, alloc):
                if b["needs_header"]:
                    specs.append(("surah_header", []))
                if b["needs_bismillah"]:
                    specs.append(("bismillah", []))
                aligned_block = align_ayahs_to_text_lines(b["ayahs"], ayah_text, n_lines)
                for segs in aligned_block:
                    specs.append(("text", segs))

    # Guarantee strictly 15 lines
    assert len(specs) == 15, f"Page {online_page} built {len(specs)} lines instead of 15"
    lines_out: list[dict[str, Any]] = []
    for idx, (ltype, segs) in enumerate(specs, start=1):
        lines_out.append(
            {
                "line_number": idx,
                "line_type": ltype,
                "region": get_page_region(idx),
                "segments": [
                    {
                        "surah_number": s,
                        "ayah_number": a,
                        "line_number": idx,
                        "page_number": online_page,
                        "is_ayah_start": st,
                        "is_ayah_end": en,
                    }
                    for (s, a, st, en) in segs
                ],
            }
        )
    return lines_out


def validate_dataset(data: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    pages = data.get("pages", [])
    if len(pages) != 610:
        errors.append(f"Expected 610 pages, got {len(pages)}")
    for p in pages:
        p_num = p.get("page_number")
        lines = p.get("lines", [])
        if len(lines) != 15:
            errors.append(f"Page {p_num}: lines={len(lines)}")
        if [l.get("line_number") for l in lines] != list(range(1, 16)):
            errors.append(f"Page {p_num}: invalid line numbers")
        for l in lines:
            if l.get("line_type") == "text" and not l.get("segments"):
                errors.append(f"Page {p_num} Line {l.get('line_number')}: empty segments")
    return errors


def main() -> None:
    pages_raw = json.loads(PAGES_INDEX_PATH.read_text(encoding="utf-8"))["pages"]
    pilot_pages = {
        p["page_number"]: p
        for p in json.loads(PILOT_PATH.read_text(encoding="utf-8"))["pages"]
    }
    ayah_text = load_quran_indopak()
    doc = pymupdf.open(str(PDF_PATH))

    out_pages: list[dict[str, Any]] = []
    for pg in pages_raw:
        op = pg["online_page"]
        pp = pg["print_page"]
        juz = get_juz_for_surah_ayah(pg["start_surah"], pg["start_ayah"])
        decade = get_decade(juz)

        if op in pilot_pages:
            lines = pilot_pages[op]["lines"]
        else:
            ayah_pairs = iter_ayahs_in_range(
                pg["start_surah"], pg["start_ayah"], pg["end_surah"], pg["end_ayah"]
            )
            lines = build_standard_page_lines(op, ayah_pairs, ayah_text, doc)

        is_verified_pilot = op in pilot_pages and op in {2, 3, 41, 67, 158}
        out_pages.append(
            {
                "page_number": op,
                "print_page": pp,
                "juz_number": juz,
                "decade": decade,
                "verification_status": "verified" if is_verified_pilot else "sample",
                "lines": lines,
            }
        )

    dataset = {
        "version": "1.0.0",
        "script": "indopak-15-line",
        "verified": False,
        "is_sample": True,
        "note": "Only verified pilot pages [2, 3, 41, 67, 158] are marked 'verified'. Remaining pages use character-count estimation and are marked 'sample' until line-level print verification.",
        "source": "data/mushaf_pages_15line.json + data/Quran.pdf banner CV + quran-indopak line alignment + data/mushaf_15line_pilot.json",
        "pages": out_pages,
    }

    errors = validate_dataset(dataset)
    if errors:
        print("VALIDATION FAILED:", errors[:10])
        raise SystemExit(1)

    OUTPUT_PATH.write_text(
        json.dumps(dataset, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    size_mb = OUTPUT_PATH.stat().st_size / (1024 * 1024)
    print(f"Successfully generated {OUTPUT_PATH} ({len(out_pages)} pages, {size_mb:.2f} MB) with 0 validation errors!")


if __name__ == "__main__":
    main()
