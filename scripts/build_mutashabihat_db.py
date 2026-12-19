"""
Builds data/mutashabihat_db.json from Waqar144's CC0 Quran_Mutashabihat_Data
(https://github.com/Waqar144/Quran_Mutashabihat_Data), cross-referencing every
ayah with data/mushaf_pages_15line.json for Juz & 15-line page numbers,
strictly filtering references to stay inside the same Decade (POLICY.md v1.0),
and keeping the schema extensible for merging local Mutashabihat books later.
"""

from __future__ import annotations

import json
import urllib.request
from pathlib import Path
from typing import Any

WAQAR_RAW_URL = (
    "https://raw.githubusercontent.com/Waqar144/Quran_Mutashabihat_Data/master/mutashabiha_data.json"
)
LOCAL_CACHE_PATH = Path(
    r"C:\Users\user\.gemini\antigravity\brain\6ae4c1fb-1664-4d4a-9a8e-8987fbe599e6\scratch\waqar_mut\mutashabiha_data.json"
)
MUSHAF_PAGES_PATH = Path("data/mushaf_pages_15line.json")
OUTPUT_PATH = Path("data/mutashabihat_db.json")

# 0-based absolute ayah start offsets per Surah (1..114), total 6236 ayahs
SURAH_AYAH_OFFSETS = [
    0, 7, 293, 493, 669, 789, 954, 1160, 1235, 1364, 1473, 1596, 1707, 1750, 1802,
    1901, 2029, 2140, 2250, 2348, 2483, 2595, 2673, 2791, 2855, 2932, 3159, 3252,
    3340, 3409, 3469, 3503, 3533, 3606, 3660, 3705, 3788, 3970, 4058, 4133, 4218,
    4272, 4325, 4414, 4473, 4510, 4545, 4583, 4612, 4630, 4675, 4735, 4784, 4846,
    4901, 4979, 5075, 5104, 5126, 5150, 5163, 5177, 5188, 5199, 5217, 5229, 5241,
    5271, 5323, 5375, 5419, 5447, 5475, 5495, 5551, 5591, 5622, 5672, 5712, 5758,
    5800, 5829, 5848, 5884, 5909, 5931, 5948, 5967, 5993, 6023, 6043, 6058, 6079,
    6090, 6098, 6106, 6125, 6130, 6138, 6146, 6157, 6168, 6176, 6179, 6188, 6193,
    6197, 6204, 6207, 6213, 6216, 6221, 6225, 6230,
]

# 0-based absolute ayah start offsets per Juz (1..30)
PARA_AYAH_OFFSETS = [
    0, 148, 259, 384, 516, 640, 751, 899, 1041, 1200,
    1328, 1478, 1648, 1803, 2029, 2214, 2483, 2673, 2875, 3218,
    3384, 3563, 3726, 4089, 4264, 4510, 4705, 5104, 5241, 5672,
]

# Three pages in mushaf_pages_15line.json had duplicate '24:54-24:58' strings;
# verified directly against data/Quran.pdf print pages 417, 424, 462:
PDF_VERIFIED_PAGE_OVERRIDES = {
    416: (32, 11, 32, 20),
    423: (33, 36, 33, 43),
    461: (39, 22, 39, 31),
}


def get_decade(juz_number: int) -> str:
    if juz_number <= 10:
        return "1-10"
    if juz_number <= 20:
        return "11-20"
    return "21-30"


def abs_to_surah_ayah(abs_num: int) -> tuple[int, int]:
    for idx in range(len(SURAH_AYAH_OFFSETS) - 1, -1, -1):
        if abs_num > SURAH_AYAH_OFFSETS[idx]:
            return idx + 1, abs_num - SURAH_AYAH_OFFSETS[idx]
    raise ValueError(f"Invalid absolute ayah number: {abs_num}")


def abs_to_juz(abs_num: int) -> int:
    for idx in range(len(PARA_AYAH_OFFSETS) - 1, -1, -1):
        if abs_num > PARA_AYAH_OFFSETS[idx]:
            return idx + 1
    return 1


def load_waqar_source() -> dict[str, list[dict[str, Any]]]:
    if LOCAL_CACHE_PATH.exists():
        return json.loads(LOCAL_CACHE_PATH.read_text(encoding="utf-8"))
    req = urllib.request.Request(WAQAR_RAW_URL, headers={"User-Agent": "python"})
    raw_bytes = urllib.request.urlopen(req).read()
    return json.loads(raw_bytes.decode("utf-8"))


def build_page_lookup() -> list[dict[str, Any]]:
    raw = json.loads(MUSHAF_PAGES_PATH.read_text(encoding="utf-8"))
    pages = []
    for p in raw["pages"]:
        op = p["online_page"]
        if op in PDF_VERIFIED_PAGE_OVERRIDES:
            ss, sa, es, ea = PDF_VERIFIED_PAGE_OVERRIDES[op]
        else:
            ss, sa, es, ea = (
                p["start_surah"],
                p["start_ayah"],
                p["end_surah"],
                p["end_ayah"],
            )
        pages.append(
            {
                "online_page": op,
                "print_page": p["print_page"],
                "start": (ss, sa),
                "end": (es, ea),
            }
        )
    return pages


def find_page(pages: list[dict[str, Any]], surah: int, ayah: int) -> tuple[int, int] | None:
    target = (surah, ayah)
    for p in pages:
        if p["start"] <= target <= p["end"]:
            return p["online_page"], p["print_page"]
    return None


def main() -> None:
    waqar_data = load_waqar_source()
    pages = build_page_lookup()

    # Merge by (primary_surah, primary_ayah) so duplicate entries in source consolidate cleanly
    merged_by_key: dict[tuple[int, int], dict[str, Any]] = {}
    stats = {
        "raw_source_entries": 0,
        "dropped_no_same_decade_refs": 0,
        "dropped_cross_decade_refs": 0,
        "kept_entries": 0,
        "kept_references": 0,
        "by_decade": {"1-10": 0, "11-20": 0, "21-30": 0},
        "by_type": {"same_surah": 0, "different_surah": 0},
    }

    for juz_str, items in waqar_data.items():
        declared_juz = int(juz_str)
        for item in items:
            stats["raw_source_entries"] += 1
            src_raw = item["src"]["ayah"]
            src_abs_list = src_raw if isinstance(src_raw, list) else [src_raw]
            first_abs = int(src_abs_list[0])
            last_abs = int(src_abs_list[-1])

            p_surah, p_ayah = abs_to_surah_ayah(first_abs)
            _, p_ayah_end = abs_to_surah_ayah(last_abs)
            p_juz = abs_to_juz(first_abs) if 1 <= first_abs <= 6236 else declared_juz
            p_decade = get_decade(p_juz)
            p_page_info = find_page(pages, p_surah, p_ayah)

            in_decade_refs: list[dict[str, Any]] = []
            for mut in item.get("muts", []):
                m_raw = mut["ayah"]
                m_abs_list = m_raw if isinstance(m_raw, list) else [m_raw]
                m_first_abs = int(m_abs_list[0])
                m_last_abs = int(m_abs_list[-1])

                r_surah, r_ayah = abs_to_surah_ayah(m_first_abs)
                _, r_ayah_end = abs_to_surah_ayah(m_last_abs)
                r_juz = abs_to_juz(m_first_abs)
                r_decade = get_decade(r_juz)

                if r_decade != p_decade:
                    stats["dropped_cross_decade_refs"] += 1
                    continue

                if r_surah == p_surah and r_ayah == p_ayah:
                    continue

                r_page_info = find_page(pages, r_surah, r_ayah)
                relation = "same_surah" if r_surah == p_surah else "different_surah"

                ref_obj: dict[str, Any] = {
                    "surah_number": r_surah,
                    "ayah_number": r_ayah,
                    "juz_number": r_juz,
                    "decade": r_decade,
                    "relation": relation,
                    "sources": ["waqar144_cc0"],
                }
                if r_ayah_end != r_ayah:
                    ref_obj["ayah_end"] = r_ayah_end
                if r_page_info:
                    ref_obj["page_number"] = r_page_info[0]
                    ref_obj["print_page"] = r_page_info[1]

                in_decade_refs.append(ref_obj)

            if not in_decade_refs:
                stats["dropped_no_same_decade_refs"] += 1
                continue

            key = (p_surah, p_ayah)
            if key not in merged_by_key:
                entry_obj: dict[str, Any] = {
                    "id": f"waqar_{p_juz}_{p_surah}_{p_ayah}",
                    "merge_key": f"{p_surah}:{p_ayah}",
                    "primary_surah": p_surah,
                    "primary_ayah": p_ayah,
                    "juz_number": p_juz,
                    "decade": p_decade,
                    "type": "same_surah",  # finalized below
                    "difficulty": 3,       # finalized below
                    "verified": True,
                    "verification_status": "verified",
                    "sources": ["waqar144_cc0"],
                    "notes": [],
                    "references": [],
                }
                if p_ayah_end != p_ayah:
                    entry_obj["primary_ayah_end"] = p_ayah_end
                if p_page_info:
                    entry_obj["page_number"] = p_page_info[0]
                    entry_obj["print_page"] = p_page_info[1]
                if "ctx" in item:
                    entry_obj["ctx"] = item["ctx"]
                merged_by_key[key] = entry_obj

            existing_refs = merged_by_key[key]["references"]
            existing_pairs = {
                (r["surah_number"], r["ayah_number"]) for r in existing_refs
            }
            for r in in_decade_refs:
                pair = (r["surah_number"], r["ayah_number"])
                if pair not in existing_pairs:
                    existing_refs.append(r)
                    existing_pairs.add(pair)

    entries: list[dict[str, Any]] = []
    decades_index: dict[str, list[str]] = {"1-10": [], "11-20": [], "21-30": []}

    for key in sorted(merged_by_key.keys()):
        entry = merged_by_key[key]
        refs = entry["references"]
        has_same = any(r["relation"] == "same_surah" for r in refs)
        has_diff = any(r["relation"] == "different_surah" for r in refs)

        entry_type = "different_surah" if has_diff else "same_surah"
        entry["type"] = entry_type
        entry["has_same_surah_ref"] = has_same
        entry["has_different_surah_ref"] = has_diff

        # Deterministic difficulty score (1..5) based on cross-surah vs same-surah & ref count
        ref_count = len(refs)
        has_ctx = "ctx" in entry
        if entry_type == "same_surah":
            diff = 2 if (ref_count == 1 and not has_ctx) else 3
        else:
            if ref_count >= 3 or (ref_count >= 2 and has_ctx):
                diff = 5
            elif ref_count >= 2 or has_ctx:
                diff = 4
            else:
                diff = 3
        entry["difficulty"] = diff

        entries.append(entry)
        decades_index[entry["decade"]].append(entry["id"])

        stats["kept_entries"] += 1
        stats["kept_references"] += len(refs)
        stats["by_decade"][entry["decade"]] += 1
        stats["by_type"][entry_type] += 1

    output = {
        "version": "1.0.0",
        "verified": True,
        "is_sample": False,
        "source": {
            "id": "waqar144_cc0",
            "name": "Quran Mutashabihat Data (Waqar144 / Qari Idrees Al Asim)",
            "license": "CC0-1.0",
            "url": "https://github.com/Waqar144/Quran_Mutashabihat_Data",
            "referenced_on": "https://misbarquran.com/mutashabihat",
        },
        "merge_metadata": {
            "schema_version": "1.0",
            "merge_key_format": "{primary_surah}:{primary_ayah}",
            "installed_sources": ["waqar144_cc0"],
            "note": "Extensible schema: merge additional local Mutashabihat books by merge_key, append references/notes, and add source IDs to entry.sources.",
        },
        "stats": stats,
        "decades": decades_index,
        "entries": entries,
    }

    OUTPUT_PATH.write_text(
        json.dumps(output, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print("Built data/mutashabihat_db.json successfully!")
    print(json.dumps(stats, indent=2))


if __name__ == "__main__":
    main()
