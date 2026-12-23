import json
import os
import time
import argparse
from pathlib import Path
from google import genai
from google.genai import types

MUSHAF_FILE = Path("data/mushaf_pages_15line.json")
OUTPUT_FILE = Path("data/mutashabihat_pending.json")


def get_decade(juz: int) -> str:
    if 1 <= juz <= 10:
        return "1-10"
    if 11 <= juz <= 20:
        return "11-20"
    return "21-30"


def load_existing():
    if OUTPUT_FILE.exists():
        return json.loads(OUTPUT_FILE.read_text(encoding="utf-8"))
    return {"processed_pages": [], "entries": []}


def extract_from_image(client: genai.Client, image_path: Path):
    prompt = """Extract Qur'an Mutashabihat (المتشابه اللفظي) pairs from this Arabic book page.
Return ONLY a strict JSON array. Each item must have:
- primary_surah (int 1..114)
- primary_ayah (int)
- similar_refs: array of {"surah": int, "ayah": int, "difference_note_bn": "সংক্ষিপ্ত বাংলা পার্থক্য"}
If the page has no Mutashabihat entries, return []."""

    img_bytes = image_path.read_bytes()
    mime = "image/png" if image_path.suffix.lower() == ".png" else "image/jpeg"

    resp = client.models.generate_content(
        model="gemini-helium",
        contents=[
            types.Part.from_bytes(data=img_bytes, mime_type=mime),
            prompt,
        ],
        config=types.GenerateContentConfig(response_mime_type="application/json"),
    )
    return json.loads(resp.text or "[]")


def main():
    parser = argparse.ArgumentParser(
        description="Offline Mutashabihat extractor (writes strictly to pending_review JSON; never auto-merges)."
    )
    parser.add_argument("--images-dir", required=True, help="Folder with scanned book page images")
    parser.add_argument("--sleep", type=int, default=15, help="Seconds between calls (Free Tier safe)")
    parser.add_argument("--max-pages", type=int, default=18, help="Max pages per run (RPD safe)")
    args = parser.parse_args()

    api_key = os.environ.get("GEMINI_API_KEY")
    if not api_key:
        raise SystemExit("GEMINI_API_KEY environment variable is required.")

    client = genai.Client(api_key=api_key)
    state = load_existing()
    done = set(state["processed_pages"])

    images = sorted(Path(args.images_dir).glob("*.*"))
    processed_now = 0

    OUTPUT_FILE.parent.mkdir(parents=True, exist_ok=True)

    for img in images:
        if img.suffix.lower() not in {".png", ".jpg", ".jpeg"}:
            continue
        if img.name in done:
            continue
        if processed_now >= args.max_pages:
            print(f"Reached --max-pages ({args.max_pages}). Re-run after daily quota reset.")
            break

        print(f"Extracting: {img.name} ...")
        try:
            items = extract_from_image(client, img)
            for item in items:
                item["source_page"] = img.name
                item["verification_status"] = "pending_review"
                state["entries"].append(item)
            state["processed_pages"].append(img.name)
            OUTPUT_FILE.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
            processed_now += 1
            time.sleep(args.sleep)
        except Exception as e:
            print(f"Stopped on {img.name}: {e}")
            break

    print(f"Done. Total extracted entries in {OUTPUT_FILE}: {len(state['entries'])}")


if __name__ == "__main__":
    main()
