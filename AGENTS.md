# AGENTS.md — Qur'an Examination App (`quran-search-v2`)

> Project context and non-negotiable invariants for AI coding agents working in this repository. Always treat `POLICY.md` as the governing specification for question selection and auditing.

## 1. Stack & Key Commands
- **Frontend:** React 18, Vite 5, TypeScript (`"strict": true`), Tailwind CSS
- **Backend / Persistence:** Firebase (`quran-examner`, `(default)` Firestore DB in `asia-south1`), Email/Password + Google Auth, IndexedDB (unified store via `openTanzimBulkStore()`), optional serverless proxy `api/qa-review.ts` (`@google/genai`, `gemini-3.5-flash-lite`, Firebase ID-token verified, click-only — never auto-called)
- **Testing & Verification (Windows PowerShell 5.1 — use `;`, not `&&`):**
  - `npm test` — runs Vitest (`src/`, `tests/markazGenerator.test.ts`) + `tests/questionSelectionEngine.test.ts`
  - `npx tsc --noEmit` / `npm run lint` — strict TypeScript check
  - `npm run build` — `tsc -b && vite build`
  - Deploy Firestore rules: `npx -y firebase-tools@latest deploy --only firestore:rules --project quran-examner`

## 2. Policy v2.2 Invariants (NEVER Weaken)
1. **Pre-Flight Gate:** Never generate pools/papers without a valid `LockedExamPlan` from `src/lib/examPreFlightEngine.ts`.
2. **Eligible Range & Clamping:** 15-line Indo-Pak Mushaf (610-page standard). Eligible pages `4–597` (`block_1`: `4–201`, `block_2`: `202–401`, `block_3`: `402–597`). Exclude pages `1–3` and surahs `89–114`. Strictly clamp end ayah at **`88:26`**.
3. **Three-Thirds & Order:** Every paper has 3 sequential questions (`Q1 < Q2 < Q3`), 1 per third, with minimum **2-page gap** (`q1.startPage + 2 <= q2.startPage`, `q2.startPage + 2 <= q3.startPage`).
4. **Q1 Page-Start Rule:** `Q1` MUST start at `startLine === 1` (or first ayah immediately after Surah header/Bismillah). Fallback to Lines `1–5` only on exhaustion; NEVER Lines `6–15`.
5. **Q2 / Q3 Mutashabihat & Middle Placement:** Verified Mutashabihat strictly inside the assigned decade, placed strictly in the **interior** (`from_ayah < primary_ayah < to_ayah`). Use canonical Mutashabihat group IDs so no group repeats within a Markaz.
6. **Target Length & Regions:** `10–12` actual Mushaf lines. `regions.size >= 2` (avoid `Q2` and `Q3` both in `start`). `maxSurahStartPerPaper = 1`.
7. **Exact-Duplicate Start Guard & Surah-Start Soft Quota:**
   - Mid-surah exact verbatim duplicates (`from_ayah > 1`) are blocked via `utils/duplicateStartGuard.ts` (`data/duplicate_ayahs.json`).
   - Surah starts (`from_ayah === 1`) use rendered-prefix uniqueness with auto-extend up to `16` words on collisions (`59`/`61` → `12w`, `62`/`64` → `9w`).
   - Soft quota targets `2–3` distinct surah starts per Markaz batch (`best-effort`, subordinate to all hard rules).
8. **Dynamic Slot Reclamation:** Usage counts (`usageCount`, `usedSlots`, `pairOverlapSet`) are derived dynamically from **active (non-deleted)** papers. Deleting a paper/question immediately releases its slot.
9. **3-Tier Cross-Markaz Uniqueness & Auditor Severity (`utils/markazFairnessEngine.ts`, `utils/markazBatchRepair.ts`):**
   - Tier 1: globally unused ranges → Tier 2: 1–2 line shifted cross-Markaz variants → Tier 3: least-used fallback.
   - **Red (blocks save):** Policy v2.2 violation, same-Markaz exact duplicate or ayah overlap, duplicate `(Q1+Q2+Q3)` combo, `regions = 1`, missing `snippet_ar`, missing Arabic text, invalid line count.
   - **Yellow (warns, repairable):** cross-Markaz exact range reuse, non-1–2-line cross-Markaz overlap, `hard + hard` / `easy + easy` Q2/Q3 pair, `distinctRegions = 2` (when upgradeable).
   - **Green + Info Badge:** valid 1–2 line cross-Markaz shifted variants (`অন্য মারকায থেকে শিফটেড`) and pool-limited `medium + medium` Q2/Q3 pairs.

## 3. Data, Typography & Print Invariants
- **Verified Data:** `data/mushaf_15line_full.json` (`610/610` verified: `608` `qul_15line` + `2` `manual_pdf`, `0` sample). Display text: offline `data/quran_indopak_qul.json` (`0` missing glyphs against QUL font). Mutashabihat: `data/mutashabihat_db.json` (100% populated `snippet_ar`). Markaz list: `utils/madrasaData.ts` (authoritative 55 centers).
- **Fonts:** Self-hosted unmodified `indopak-nastaleeq.{woff2,woff,ttf}` in `src/assets/fonts/` (`font-family: 'AlQuran IndoPak'`, `font-display: block`). Always preserve `dir="rtl"` and `letter-spacing: 0 !important` for Arabic, and `Noto Sans Bengali` for Bengali.
- **Auto-Trim (`utils/arabicTrim.ts`):** Deterministic `8 + 6` profile (max `10` on collision; up to `16` on surah-opening collision), harakat/tashdid/waqf-safe, dangling-particle safe, hard `4`-word minimum closing floor. Non-letter waqf marks (`U+08E2`) count as non-words. Skip auto-trim on manual `...` selections.
- **Print Pipeline:** Single standard **`A5 Landscape (210×148mm)`** B&W print, isolated in `document.body` via `src/components/PrintPortal.tsx` (prevents blank page 1 & app-footer overlap). Await `document.fonts.ready` before print/capture. Detect overflow beyond `147mm`. Never auto-mark "প্রিন্ট সম্পন্ন" in `afterprint` — require explicit user confirmation.

## 4. Security & Repo Hygiene
- Never commit secrets, `.env*`, API keys, heavy archives under `data/sources/` (`.db`, `.zip`), or `tmp/` artifacts.
- Never weaken `firestore.rules` to `allow read, write: if true;`, and never log emails, UIDs, tokens, or raw paper text in diagnostics.
- Do not run destructive git commands or push without explicit user approval.

## 5. Current Status (HEAD `1c8f33a`)
- Completed & pushed: C1 (`610/610` QUL 15-line), C4 (`snippet_ar` spoiler guard), Exact-Duplicate Start Guard + surah-opening auto-extend, Soft Surah-Start Quota (`2–3`), Stress-Test Blockers #1/#2 + `maxSurahStartPerPaper = 1`, `PrintPortal` A5 print isolation, QUL `Indopak Nastaleeq` self-hosted font (`0` missing `cmap`), Firebase switch to `quran-examner` + hardened rules, AI QA click-only wiring (`MarkazGeneratorPanel`), 55-center authoritative Markaz list, 3-tier cross-Markaz uniqueness + 1–2 line shifts + Red/Yellow repair (`2f5ff27`), and Green + info badges for shifted variants & `medium+medium` pairs (`1c8f33a`).
