# AI Qur'an Examination Agent — Question Selection Policy (v2.2 — Q1 Page-Start & Dynamic Slot Reclamation)

> Supersedes v2.1 by adding two mandatory rules: **(1) Q1 Page-Start Rule** (Question 1 must begin at Line 1 or the first ayah line after a Surah header/Bismillah) and **(2) Delete & Automatic Slot Reclamation** (usage tracking computed dynamically from active non-deleted papers only). Preserves every v1.0, v2.0, and v2.1 rule.

---

## 1. Mandatory Pre-Flight Confirmation Gate (HARD RULE)
- NEVER start question pool generation or exam paper assembly without a valid `LockedExamPlan` produced by `src/lib/examPreFlightEngine.ts`.
- Call `assertPlanIsLockedAndValid(lockedPlan, currentCounts, currentOptions, eligibleRange)` as the **first line** of the generation pipeline. If it throws (`PREFLIGHT_NOT_LOCKED` or `PREFLIGHT_STALE`), abort immediately and require user confirmation.
- If ANY student count, batch count (`targetBatches`), reuse limit (`maxReuse`), per-page density limit (`maxPerPageLimit`), or Mushaf range changes, the existing lock MUST be invalidated immediately and re-confirmed.
- Do NOT hard-code per-page question counts (such as 4 or 5) anywhere in generator code. Read all targets dynamically from `lockedPlan`.

---

## 2. Scope, Eligible Boundaries, Three-Thirds Partitioning & Sequential Order (Mandatory)

### 2.1 Decade / Block Definitions & Eligible Mushaf Range (15-Line Indo-Pak, 610-Page Standard)
- **Block 1 (`block_1`, 1st Decade — Juz 1–10):** Pages `4–201` (`198` eligible pages; excludes Pages `1–3`).
- **Block 2 (`block_2`, 2nd Decade — Juz 11–20):** Pages `202–401` (`200` eligible pages).
- **Block 3 (`block_3`, 3rd Decade — Juz 21–30\*):** Pages `402–597` (`196` eligible pages; includes Surah 78 *An-Naba* through Surah 88 *Al-Ghashiyah*).
- **Total Eligible Range:** Pages `4–597` (`594` pages total).
- **Excluded Content:** Pages `1–3` (Surah 1 *Al-Fatihah* and opening of *Al-Baqarah*) and Surahs `89–114` (*Al-Fajr* through *An-Nas*).
- **Boundary Clamping (Critical):** No question starting in Surah 87 or 88 may spill into Surah `89:1`. Strictly clamp the end ayah at **`88:26`**.
- **611-Page Edition Offset Check:** If `mushaf_15line.json` uses 611-page numbering, filter canonically by Surah/Ayah boundaries (excluding opening 3 pages and stopping at `88:26`) and compute the exact thirds from the loaded eligible page list.

### 2.2 Mandatory Three-Thirds Partitioning & Chronological Order (ALL 7 Divisions)
Every 3-question exam paper MUST divide its assigned syllabus into **3 equal sequential thirds** (`Segment 1`, `Segment 2`, `Segment 3`) and assign **strictly 1 question per third in ascending Mushaf order**:
- **Question 1 (`১ নং প্রশ্ন`)** MUST come from **Segment 1** (first third).
- **Question 2 (`২ নং প্রশ্ন`)** MUST come from **Segment 2** (second third).
- **Question 3 (`৩ নং প্রশ্ন`)** MUST come from **Segment 3** (third third).
- **Strict Monotonicity & Boundary Gap:** For every assembled paper, enforce:
  `q1.startPage + 2 <= q2.startPage` AND `q2.startPage + 2 <= q3.startPage`.

#### Exact Page Segments (610-Page Standard)
- **10-Para Divisions (~3.33 Paras / সওয়া তিন পারা per third):**
  - `p10_b1` (Juz 1–10): Q1 `4–69` (66p) | Q2 `70–135` (66p) | Q3 `136–201` (66p).
  - `p10_b2` (Juz 11–20): Q1 `202–268` (67p) | Q2 `269–335` (67p) | Q3 `336–401` (66p).
  - `p10_b3` (Juz 21–30\*): Q1 `402–467` (66p) | Q2 `468–532` (65p) | Q3 `533–597` (65p).
- **20-Para Divisions (~6.67 Paras per third — Harmonized with Smart Load Balancing):**
  - `p20_12` (Juz 1–20): Q1 `4–136` (133p) | Q2 `137–269` (133p: `137–201` in `block_1`, `202–269` in `block_2`) | Q3 `270–401` (132p).
  - `p20_23` (Juz 11–30\*): Q1 `202–333` (132p) | Q2 `334–465` (132p: `334–401` in `block_2`, `402–465` in `block_3`) | Q3 `466–597` (132p).
  - `p20_13` (Juz 1–10 & 21–30\*): Q1 `4–135` (132p) | Q2 `136–201` OR `402–466` (131p combined) | Q3 `467–597` (131p).
  - *Smart Load-Balancing Harmony:* Notice that for every 20-Para division, Q1 always lies in the first block, Q3 always lies in the second block, and Q2 spans the junction of both blocks. Therefore, selecting Q2 from the **first-block sub-half** (`2:1` recipe) vs the **second-block sub-half** (`1:2` recipe) strictly satisfies `lockedPlan.twentyParaRecipes`, Three-Thirds Partitioning, AND ascending order (`Q1 < Q2 < Q3`) simultaneously.
- **30-Para Division (1 Decade per third):**
  - `p30` (Full Quran up to `88:26`): Q1 `4–201` (`block_1`) | Q2 `202–401` (`block_2`) | Q3 `402–597` (`block_3`).

### 2.3 Strict Decade Constraint for Mutashabihat
- Both the selected question ayahs **AND** their Mutashabihat references MUST remain strictly inside the assigned decade (`block_1`, `block_2`, or `block_3`) for every question.

---

## 3. Three-Question Structure & Difficulty Progression
1. **Question 1 (Segment 1 — Easy & Page-Start Rule):** Fluent, straightforward ayahs from Segment 1; avoid complex mutashabihat. Tests general memorization flow.
   - **Q1 Page-Start Rule (HARD RULE — Default):** When no question in the paper starts at the beginning of a Surah (`from_ayah === 1`), Question 1 (`১ নং প্রশ্ন`) MUST start at the **beginning of the Mushaf page** — specifically `startLine === 1` (or the very first ayah starting on that page when a Surah header/Bismillah occupies Lines `1–2`, e.g., Line `3`).
   - **Exhaustion Fallback Only:** ONLY if all `startLine === 1` (or first-ayah-after-header) slots in the segment are exhausted by `maxReuse` limits may Q1 fall back to Lines `1–5` (top `Start` region). **Lines `6–15` are forbidden unless the Surah-Start Exemption applies below.**
   - **Surah-Start Exemption (Policy v2.2 Refinement):** If **any** question in the 3-question paper (`Q1`, `Q2`, or `Q3`) starts from the beginning of a Surah (`from_ayah === 1`), **`Q1` is exempted from the page-start (`lines 1–5`) restriction** and may start on any Mushaf line (`1–15`):
     - **Case A (`Q1` starts at `from_ayah === 1`):** `Q1` may start on any line `1–15`.
     - **Case B (`Q2` or `Q3` starts at `from_ayah === 1`):** `Q1` may start on any line `1–15` (all other rules — `10–12` lines, `easy`, three-thirds, `>= 2`-page gap, `distinctRegions >= 2`, anti-duplication — remain strictly enforced).
     - **Default Case (no `from_ayah === 1` in paper):** The strict `lines 1–5` page-start rule applies in full and violations remain **Red**.
2. **Question 2 (Segment 2 — Mutashabihat Focus):** Must come from Segment 2 and include verified mutashabihat (same surah, different surah, or *alfaz-e-mutashabihat*).
3. **Question 3 (Segment 3 — Overall Balance):** Must come from Segment 3, include verified mutashabihat (distinct from Q2), and balance total difficulty with Q1 & Q2 (e.g., `Easy → Medium → Hard` or `Easy → Hard → Medium`) while preserving strict chronological order (`Q1 < Q2 < Q3`).
4. **Exact-Duplicate Start Guard & Surah-Start Rendered Prefix Rule (HARD RULE — Addendum to v2.2):**
   - **Mid-surah exact duplicates (`from_ayah > 1`):** Strictly blocked when normalized full-ayah text repeats verbatim (`count >= 2`) anywhere in the Qur'an (e.g., `26:107`, `26:108`, `26:125`, `26:126`, `54:17`, `55:13`, `77:15`). Candidate selection shifts forward to the next allowed non-duplicate ayah while preserving `10–12` lines and Interior Mutashabihat placement.
   - **Surah-start exception (`from_ayah === 1`):** Surah openings (including Huruf Muqatta'at like `2:1`, `3:1`, `26:1`, `45:1`, `46:1`) are **NOT** blocked solely because ayah `1` repeats. Uniqueness is enforced on the **rendered opening prefix** flowing into ayah `2`/`3`.
   - **Auto-Extend on surah-opening collisions:** Colliding surahs sharing an `8`-word opening (`59`/`61` → `12` words; `62`/`64` → `9` words) auto-extend their rendered opening word count (capped at `16` words) in `smartTrimForExamPaper`, keeping the `6`-word ending unchanged and preserving manual trims.
   - Precomputed in `data/duplicate_ayahs.json` (`276` duplicate ayahs / `96` groups; `2` surah-opening collision groups / `4` surahs) and enforced via `O(1)` lookup in `utils/duplicateStartGuard.ts`.
5. **Markaz Surah-Start Soft Quota (`2–3` per Markaz Batch — Preference Rule, Subordinate to All Hard Rules):**
   - In markaz-based generation (`generateMarkazBatch`), aim for **`2` to `3` distinct surah-start questions (`from_ayah === 1`)** per markaz batch across every marhala, distributed across **different sets** (max `1` surah-start question per paper by default; tiny batches scale via `Math.min(3, setCount)`).
   - Prioritize **least-used** eligible `from_ayah === 1` candidates across the paginated global usage ledger so consecutive markazes rotate through available surah starts, breaking equal-fairness ties `Q1 → Q2 → Q3`.
   - **Strictly soft / best-effort:** NEVER relax any Policy v2.2 hard rule (Three-Thirds order, `>= 2`-page gap, `10–12` lines, Q1 page-start, Q2/Q3 lines `6–15` + interior Mutashabihat, overlap block, canonical group ID block, `verified_only`, rendered-prefix guard). If boosting a surah start risks a failure or red paper, backtrack cleanly to a regular valid candidate and record `surahStartStats.shortReason`.

---

## 4. Middle Placement Rule (Critical)
- For Q2 and Q3, the mutashabihat ayah MUST be in the **middle** of the selected ayah range.
- Never start or end a question with the mutashabihat ayah.
- **Boundary Edge Case (Surah 87–88):** Because questions must clamp at `88:26`, if clamping would place a mutashabihat ayah at the very end of the range, discard that anchor and select an earlier starting ayah so Middle Placement remains intact.

---

## 5. Mushaf Precision, Length & Dynamic Zones (15-Line Indo-Pak)
- **Edition:** 15-Line Indo-Pak Mushaf.
- **Target Length:** `10–12` actual Mushaf lines (calculated across page boundaries if needed, keeping full Arabic diacritics intact and avoiding dangling words).
- **Intra-Paper Region Diversity (Within the Same Exam Paper):**
  - Vary starting regions across Q1, Q2, and Q3 using the three visual regions:
    - **Start:** Lines `1–5`
    - **Middle:** Lines `6–10`
    - **End:** Lines `11–15`
  - Because **Q1 normally occupies the `Start` region** (Page-Start Rule), select **Q2 and Q3** from the **`Middle` (`Lines 6–10`) and `End` (`Lines 11–15`)** regions (`Start → Middle → End` or `Start → End → Middle`) to preserve intra-paper visual diversity. When the **Surah-Start Exemption** applies (`from_ayah === 1` in any question), `Q1` may start on lines `1–15` while still preserving `distinctRegions >= 2` across the paper.
- **Intra-Page Pool Diversity (Across the Question Pool on the Same Page):**
  - Read `minPool`, `slotMode`, `flexRange`, and `zones` strictly from `lockedPlan.blocks`.
  - Two questions starting on the same Mushaf page MUST NOT start in the same dynamic zone (`zones[z].startLine`–`zones[z].endLine`) unless that page explicitly uses its `flexRange` overflow.
- **No Same-Page or Adjacent-Page Collision (Critical):**
  - Enforce `q2.startPage - q1.startPage >= 2` and `q3.startPage - q2.startPage >= 2` so boundary-adjacent pages (e.g., Page 69 & Page 70) never appear in the same paper.

---

## 6. Reuse, Batch Isolation, Paper Uniqueness & Automatic Slot Reclamation
- **Max Question Reuse:** Each unique question may be used at most `lockedPlan.options.maxReuse` times across currently active (non-deleted) papers.
- **Batch Isolation:** Zero repeat within any single active batch (`maxRepeatsWithinSameBatch = 0`).
- **Zero Pair-Overlap:** Any two active exam papers across the entire dataset may share at most **1** question (never 2 or 3 shared questions, and never identical 3-question sets).
- **Effective Divisor Rule:** Generation enforces `effectiveDivisor = min(maxReuse, targetBatches)` computed inside `examPreFlightEngine.ts`.
- **Delete & Automatic Slot Reclamation (HARD RULE):** Whenever a generated exam paper OR an individual question is deleted by the user, its Mushaf location (`pageNo`, `startLine`, `zone`, `surah/ayah range`) MUST be released immediately so new questions can be generated again from that exact spot.
- **Dynamic Active Usage Index:** Usage tracking (`usageCount`, `usedSlots`, `batchUsedQuestions`, and `pairOverlapSet`) MUST be computed dynamically from currently active (non-deleted) papers/questions (`buildActiveUsageIndex`). Persistent append-only "ever-used" blocklists that remain locked after deletion are strictly forbidden.

---

## 7. Verification, Non-Hallucination & Human Approval
- Never guess or fabricate page numbers, line numbers, or mutashabihat references.
- Use only verified records (`verification_status: "verified"`) from `mushaf_15line.json` and `mutashabihat_db.json`.
- Always run `assertPaperFollowsThreeThirdsAndOrder(...)` before saving/exporting and show a preview for human approval before printing.