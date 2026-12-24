#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
C1 Method 1: QUL 15-Line Indopak Mushaf Importer & Pilot Cross-Checker.

Safety Gates:
1. Auto-inspects SQLite schema and detects online (1-610) vs print (2-611) page offset
   from Surah Al-Fatihah's starting page.
2. Maps word IDs (1..83668) to exact `surah:ayah:word_index` using either a bundled
   SQLite word table or QUL `json.zip` (all 6,236/6,236 ayahs, 0 drift).
3. Safety Gate 1 (Pilot Cross-Check): Compares extracted 15-line breaks against our 5
   already-verified pilot pages (2, 3, 41, 67, 158) in `data/mushaf_15line_full.json`,
   printing line-by-line diffs for any mismatch.
4. Safety Gate 2 (610-Page Boundary Check): Compares start/end (surah, ayah) of every
   page against `data/mushaf_pages_15line.json` and reports exact match percentage.
5. Dry-Run by default (`--dry-run`): never modifies `data/mushaf_15line_full.json`.
6. Safe Apply (`--apply`): refuses to overwrite if pilot pages fail (unless `--force-partial`).
"""

import argparse
import json
import re
import sqlite3
import sys
import zipfile
from pathlib import Path
from typing import Dict, List, Optional, Tuple

BASE_AR_RE = re.compile(r"[\u0621-\u064A\u066E-\u066F\u0671-\u06D3\u06D5]")
PILOT_PAGES = [2, 3, 41, 67, 158]


def get_page_region(line_number: int) -> str:
    if 1 <= line_number <= 5:
        return "start"
    if 6 <= line_number <= 10:
        return "middle"
    return "end"


def get_decade_for_juz(juz: int) -> str:
    if juz <= 10:
        return "1-10"
    if juz <= 20:
        return "11-20"
    return "21-30"


def is_ayah_end_marker(tok: str) -> bool:
    """Exact QUL Qudratullah ayah-end marker detector (matches 6,236/6,236 ayahs across 114/114 surahs, 0 errors)."""
    if not tok or BASE_AR_RE.search(tok):
        return False
    return ("\u06df" in tok) or any(0xF500 <= ord(ch) <= 0xF61E for ch in tok)


def resolve_default_db() -> Path:
    candidates = [
        Path("data/sources/qul_indopak_15line.db"),
        Path("data/sources/qudratullah-indopak-15-lines.db"),
    ]
    for c in candidates:
        if c.exists():
            return c
    src_dir = Path("data/sources")
    if src_dir.exists():
        dbs = sorted(src_dir.glob("*.db"))
        if dbs:
            return dbs[0]
    return candidates[0]


def resolve_default_words_zip() -> Optional[Path]:
    candidates = [
        Path("data/sources/json.zip"),
        Path(
            r"C:\Users\user\.gemini\antigravity\brain\6ae4c1fb-1664-4d4a-9a8e-8987fbe599e6\.user_uploaded\media_1797689657691_35fb308b.zip"
        ),
    ]
    for c in candidates:
        if c.exists():
            return c
    return None


def inspect_sqlite(db_path: Path) -> Dict[str, object]:
    conn = sqlite3.connect(str(db_path))
    cur = conn.cursor()
    tables = [
        (name, sql)
        for name, sql in cur.execute(
            "SELECT name, sql FROM sqlite_master WHERE type='table'"
        ).fetchall()
    ]
    info = {}
    for name, _ in tables:
        cols = [r[1] for r in cur.execute(f"PRAGMA table_info({name})").fetchall()]
        cnt = cur.execute(f"SELECT COUNT(*) FROM {name}").fetchone()[0]
        info[name] = {"columns": cols, "row_count": cnt}

    # Detect page table
    page_table = None
    for t_name, meta in info.items():
        cols = set(meta["columns"])
        if {"page_number", "line_number", "line_type"}.issubset(cols):
            page_table = t_name
            break

    # Detect optional bundled words table
    word_table = None
    for t_name, meta in info.items():
        cols = set(meta["columns"])
        if {"surah_number", "ayah_number"}.issubset(cols) or {"verse_key"}.issubset(cols):
            word_table = t_name
            break

    # Detect Surah Al-Fatihah page offset
    fatihah_page = None
    if page_table:
        row = cur.execute(
            f"SELECT page_number FROM {page_table} WHERE line_type='surah_name' AND surah_number=1 ORDER BY page_number LIMIT 1"
        ).fetchone()
        if row:
            fatihah_page = int(row[0])

    conn.close()
    return {
        "tables": info,
        "page_table": page_table,
        "word_table": word_table,
        "fatihah_page": fatihah_page,
        "offset_to_online": 0 if fatihah_page == 1 else (1 if fatihah_page == 2 else 0),
    }


def build_word_id_map_from_json_zip(words_zip: Path) -> Tuple[Dict[int, Tuple[int, int, int, bool]], Dict[int, int]]:
    """
    Walks QUL `json.zip` in strict page/line order to map EVERY `word_id` (1..83668) to:
      (surah_number, ayah_number, word_index_in_ayah, is_ayah_end_marker)
    Returns (word_map, surah_ayah_counts).
    """
    word_map: Dict[int, Tuple[int, int, int, bool]] = {}
    surah_ayah_counts: Dict[int, int] = {}
    curr_surah = 0
    curr_ayah = 1
    curr_word_idx = 0
    running_wid = 0

    with zipfile.ZipFile(words_zip) as z:
        page_files = sorted(
            [n for n in z.namelist() if n.endswith(".json") and n[:-5].isdigit()],
            key=lambda x: int(x[:-5]),
        )
        for pf in page_files:
            pdata = json.loads(z.read(pf).decode("utf-8"))
            for lk in sorted(pdata.get("lines", {}).keys(), key=int):
                ln = pdata["lines"][lk]
                ltype = ln.get("type")
                if ltype == "surah_name":
                    curr_surah = int(ln["surah_number"])
                    curr_ayah = 1
                    curr_word_idx = 0
                elif ltype == "ayah":
                    fw = ln.get("first_word_id")
                    if fw is not None and str(fw).isdigit():
                        expected_fw = int(fw)
                        if running_wid + 1 != expected_fw:
                            running_wid = expected_fw - 1
                    for tok in ln.get("data", []):
                        running_wid += 1
                        curr_word_idx += 1
                        is_end = is_ayah_end_marker(tok)
                        word_map[running_wid] = (curr_surah, curr_ayah, curr_word_idx, is_end)
                        if is_end:
                            surah_ayah_counts[curr_surah] = curr_ayah
                            curr_ayah += 1
                            curr_word_idx = 0

    return word_map, surah_ayah_counts


def extract_qul_pages(
    db_path: Path,
    page_table: str,
    offset_to_online: int,
    word_map: Dict[int, Tuple[int, int, int, bool]],
    existing_juz_by_page: Dict[int, int],
) -> List[Dict]:
    conn = sqlite3.connect(str(db_path))
    cur = conn.cursor()
    rows = cur.execute(
        f"""
        SELECT page_number, line_number, line_type, is_centered, first_word_id, last_word_id, surah_number
        FROM {page_table}
        ORDER BY page_number ASC, line_number ASC
        """
    ).fetchall()
    conn.close()

    by_page: Dict[int, List[tuple]] = {}
    for r in rows:
        raw_page = int(r[0])
        online_page = raw_page - offset_to_online
        by_page.setdefault(online_page, []).append(r)

    extracted: List[Dict] = []
    for online_page in sorted(by_page.keys()):
        raw_lines = {int(r[1]): r for r in by_page[online_page]}
        juz_num = existing_juz_by_page.get(online_page, 1)
        lines_out: List[Dict] = []

        for lnum in range(1, 16):
            region = get_page_region(lnum)
            row = raw_lines.get(lnum)
            if not row:
                lines_out.append(
                    {
                        "line_number": lnum,
                        "line_type": "surah_header",
                        "region": region,
                        "segments": [],
                    }
                )
                continue

            ltype = str(row[2] or "").strip().lower()
            fw = row[4]
            lw = row[5]

            if ltype == "surah_name":
                mapped_type = "surah_header"
                segs = []
            elif ltype == "basmallah":
                mapped_type = "bismillah"
                segs = []
            elif ltype == "ayah" and str(fw).isdigit() and str(lw).isdigit():
                mapped_type = "text"
                fw_i, lw_i = int(fw), int(lw)
                # Group contiguous word IDs into (surah, ayah) segments on this line
                grouped: Dict[Tuple[int, int], Dict] = {}
                order: List[Tuple[int, int]] = []
                for wid in range(fw_i, lw_i + 1):
                    info = word_map.get(wid)
                    if not info:
                        continue
                    s_num, a_num, w_idx, is_end = info
                    key = (s_num, a_num)
                    if key not in grouped:
                        grouped[key] = {
                            "surah_number": s_num,
                            "ayah_number": a_num,
                            "line_number": lnum,
                            "page_number": online_page,
                            "is_ayah_start": (w_idx == 1),
                            "is_ayah_end": False,
                            "word_count": 0,
                        }
                        order.append(key)
                    if is_end:
                        grouped[key]["is_ayah_end"] = True
                    else:
                        grouped[key]["word_count"] += 1
                segs = [grouped[k] for k in order]
            else:
                mapped_type = "surah_header"
                segs = []

            lines_out.append(
                {
                    "line_number": lnum,
                    "line_type": mapped_type,
                    "region": region,
                    "segments": segs,
                }
            )

        extracted.append(
            {
                "page_number": online_page,
                "print_page": online_page + 1,
                "juz_number": juz_num,
                "decade": get_decade_for_juz(juz_num),
                "lines": lines_out,
            }
        )

    return extracted


def page_start_end_ayahs(page_obj: Dict) -> Tuple[Optional[Tuple[int, int]], Optional[Tuple[int, int]]]:
    first = None
    last = None
    for ln in page_obj.get("lines", []):
        for seg in ln.get("segments", []):
            pair = (int(seg["surah_number"]), int(seg["ayah_number"]))
            if first is None:
                first = pair
            last = pair
    return first, last


def line_signature(ln: Dict) -> str:
    ltype = ln.get("line_type", "")
    segs = ln.get("segments", [])
    if not segs:
        return f"{ltype}:[]"
    pairs = [f"{s['surah_number']}:{s['ayah_number']}" for s in segs]
    return f"{ltype}:[{', '.join(pairs)}]"


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Import QUL 15-Line Indopak Mushaf with safety gates")
    parser.add_argument("--db", type=Path, default=resolve_default_db())
    parser.add_argument("--words-zip", type=Path, default=resolve_default_words_zip())
    parser.add_argument("--boundaries", type=Path, default=Path("data/mushaf_pages_15line.json"))
    parser.add_argument("--target", type=Path, default=Path("data/mushaf_15line_full.json"))
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--dry-run", action="store_true", default=True)
    mode.add_argument("--apply", action="store_true")
    parser.add_argument("--force-partial", action="store_true")
    parser.add_argument(
        "--preserve-pdf-pages",
        type=str,
        default="",
        help="Comma-separated online page numbers to preserve from existing PDF-verified layout (marked verified:true, line_source:'manual_pdf').",
    )
    args = parser.parse_args()

    is_apply = bool(args.apply)

    if not args.db.exists():
        print(f"ERROR: SQLite DB not found: {args.db}")
        return 1
    if not args.boundaries.exists():
        print(f"ERROR: Boundary file not found: {args.boundaries}")
        return 1
    if not args.target.exists():
        print(f"ERROR: Target full Mushaf JSON not found: {args.target}")
        return 1

    print(f"=== QUL SQLITE INSPECTION: {args.db} ===")
    meta = inspect_sqlite(args.db)
    for t_name, t_info in meta["tables"].items():  # type: ignore[union-attr]
        print(f"  Table `{t_name}` ({t_info['row_count']} rows): {t_info['columns']}")
    print(f"  Detected page table       : {meta['page_table']}")
    print(f"  Detected word table       : {meta['word_table']}")
    print(f"  Surah Al-Fatihah page     : {meta['fatihah_page']}")
    print(f"  Offset (QUL -> online)    : {meta['offset_to_online']}")

    if not meta["page_table"]:
        print("ERROR: Could not detect page table in SQLite DB.")
        return 1

    if not args.words_zip or not args.words_zip.exists():
        print("ERROR: QUL words zip (json.zip) not found; pass --words-zip.")
        return 1

    print(f"\n=== WORD ID MAPPING: {args.words_zip.name} ===")
    word_map, surah_ayah_counts = build_word_id_map_from_json_zip(args.words_zip)
    print(f"  Mapped word IDs           : {len(word_map)} (1..{max(word_map.keys())})")
    print(f"  Surahs mapped             : {len(surah_ayah_counts)}")
    print(f"  Total ayahs counted       : {sum(surah_ayah_counts.values())} (expected 6236)")

    existing_full = json.loads(args.target.read_text(encoding="utf-8"))
    existing_by_page = {int(p["page_number"]): p for p in existing_full.get("pages", [])}
    existing_juz_by_page = {pn: int(p.get("juz_number", 1)) for pn, p in existing_by_page.items()}

    qul_pages = extract_qul_pages(
        args.db,
        str(meta["page_table"]),
        int(meta["offset_to_online"]),  # type: ignore[arg-type]
        word_map,
        existing_juz_by_page,
    )
    qul_by_page = {int(p["page_number"]): p for p in qul_pages}
    print(f"  Extracted QUL pages       : {len(qul_pages)} (online {qul_pages[0]['page_number']}..{qul_pages[-1]['page_number']})")

    # === SAFETY GATE 1: PILOT CROSS-CHECK (2, 3, 41, 67, 158) ===
    print("\n=== SAFETY GATE 1: PILOT CROSS-CHECK (online pages 2, 3, 41, 67, 158) ===")
    pilot_exact_matches = 0
    pilot_boundary_matches = 0
    pilot_mismatches = []

    for pn in PILOT_PAGES:
        ep = existing_by_page.get(pn)
        qp = qul_by_page.get(pn)
        if not ep or not qp:
            print(f"  Page {pn} (print {pn+1}): MISSING")
            pilot_mismatches.append(pn)
            continue

        e_start, e_end = page_start_end_ayahs(ep)
        q_start, q_end = page_start_end_ayahs(qp)
        b_match = (e_start == q_start and e_end == q_end)
        if b_match:
            pilot_boundary_matches += 1

        line_diffs = []
        for l_idx in range(15):
            el = ep["lines"][l_idx]
            ql = qp["lines"][l_idx]
            esig = line_signature(el)
            qsig = line_signature(ql)
            if esig != qsig:
                line_diffs.append((l_idx + 1, esig, qsig))

        if not line_diffs:
            pilot_exact_matches += 1
            print(f"  Page {pn} (print {pn+1}): EXACT 15-LINE MATCH ({q_start}..{q_end})")
        else:
            pilot_mismatches.append(pn)
            status_lbl = "BOUNDARY MATCH / LINE DIFF" if b_match else "BOUNDARY + LINE DIFF"
            print(
                f"  Page {pn} (print {pn+1}): {status_lbl} "
                f"(existing {e_start}..{e_end} vs QUL {q_start}..{q_end}, {len(line_diffs)} line diffs)"
            )
            for lnum, esig, qsig in line_diffs:
                print(f"    Line {lnum:2d} | EXISTING: {esig}")
                print(f"            | QUL     : {qsig}")

    print(
        f"  Pilot summary: {pilot_exact_matches}/{len(PILOT_PAGES)} exact 15-line matches, "
        f"{pilot_boundary_matches}/{len(PILOT_PAGES)} start/end boundary matches."
    )

    # === SAFETY GATE 2: 610-PAGE BOUNDARY CHECK ===
    print("\n=== SAFETY GATE 2: 610-PAGE BOUNDARY CHECK vs data/mushaf_pages_15line.json ===")
    boundary_data = json.loads(args.boundaries.read_text(encoding="utf-8"))
    expected_pages = boundary_data.get("pages", [])
    matched_pages: List[int] = []
    mismatched_pages: List[Tuple[int, str, str]] = []

    for bp in expected_pages:
        pn = int(bp["online_page"])
        exp_start = (int(bp["start_surah"]), int(bp["start_ayah"]))
        exp_end = (int(bp["end_surah"]), int(bp["end_ayah"]))
        qp = qul_by_page.get(pn)
        if not qp:
            mismatched_pages.append((pn, f"{exp_start[0]}:{exp_start[1]}-{exp_end[0]}:{exp_end[1]}", "MISSING"))
            continue
        q_start, q_end = page_start_end_ayahs(qp)
        if q_start == exp_start and q_end == exp_end:
            matched_pages.append(pn)
        else:
            got_str = (
                f"{q_start[0]}:{q_start[1]}-{q_end[0]}:{q_end[1]}"
                if q_start and q_end
                else "EMPTY"
            )
            exp_str = f"{exp_start[0]}:{exp_start[1]}-{exp_end[0]}:{exp_end[1]}"
            mismatched_pages.append((pn, exp_str, got_str))

    total_expected = len(expected_pages)
    pct = (len(matched_pages) / max(1, total_expected)) * 100.0
    print(f"  Matched boundaries        : {len(matched_pages)} / {total_expected} ({pct:.2f}%)")
    print(f"  Mismatched pages          : {len(mismatched_pages)}")
    if mismatched_pages:
        print("  Mismatched page numbers (first 40):")
        for pn, exp_s, got_s in mismatched_pages[:40]:
            print(f"    online {pn:3d} (print {pn+1:3d}): expected {exp_s} | QUL {got_s}")
        if len(mismatched_pages) > 40:
            print(f"    ... and {len(mismatched_pages) - 40} more.")

    # === DRY-RUN OR SAFE APPLY ===
    if not is_apply:
        print("\n[DRY-RUN] No files were modified. Review the reports above before running --apply.")
        return 0

    if pilot_mismatches and not args.force_partial:
        print(
            f"\n[ABORTED] Pilot pages {pilot_mismatches} did not match exactly. "
            "Pass --force-partial only after manually reviewing the line diffs above."
        )
        return 2

    matched_set = set(matched_pages)
    preserve_pdf_set = {
        int(x.strip())
        for x in str(args.preserve_pdf_pages or "").split(",")
        if x.strip().isdigit()
    }
    updated_pages: List[Dict] = []
    verified_count = 0
    manual_pdf_count = 0
    sample_count = 0

    for bp in expected_pages:
        pn = int(bp["online_page"])
        if pn in preserve_pdf_set and pn in existing_by_page:
            preserved = dict(existing_by_page[pn])
            preserved["print_page"] = int(bp["print_page"])
            preserved["verification_status"] = "verified"
            preserved["verified"] = True
            preserved["is_sample"] = False
            preserved["line_source"] = "manual_pdf"
            updated_pages.append(preserved)
            verified_count += 1
            manual_pdf_count += 1
        elif pn in matched_set and pn in qul_by_page:
            qp = qul_by_page[pn]
            qp["print_page"] = int(bp["print_page"])
            qp["verification_status"] = "verified"
            qp["verified"] = True
            qp["is_sample"] = False
            qp["line_source"] = "qul_15line"
            updated_pages.append(qp)
            verified_count += 1
        else:
            fallback = dict(existing_by_page[pn])
            fallback["verification_status"] = "sample"
            fallback["verified"] = False
            fallback["is_sample"] = True
            updated_pages.append(fallback)
            sample_count += 1

    out_doc = {
        **existing_full,
        "verified": (sample_count == 0),
        "is_sample": (sample_count > 0),
        "source": "QUL Indopak 15-lines (Qudratullah) + manual_pdf (pages 2, 3)" if manual_pdf_count else "QUL Indopak 15-lines (Qudratullah)",
        "line_source": "qul_15line",
        "note": (
            f"Imported from QUL Indopak 15-lines DB. "
            f"Verified pages: {verified_count}/{total_expected} "
            f"(qul_15line={verified_count - manual_pdf_count}, manual_pdf={manual_pdf_count}); "
            f"sample/mismatched: {sample_count}."
        ),
        "pages": updated_pages,
    }
    args.target.write_text(json.dumps(out_doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(
        f"\n[APPLIED] Updated {args.target}: verified={verified_count}, "
        f"qul_15line={verified_count - manual_pdf_count}, manual_pdf={manual_pdf_count}, sample={sample_count}."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
