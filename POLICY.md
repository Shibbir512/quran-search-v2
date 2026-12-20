# AI Qur'an Examination Agent — Question Selection Policy (v2.0 — Pre-Flight Locked)

> Supersedes v1.0 by preserving all core pedagogical, mutashabihat, length, and verification rules while adding mandatory dynamic pre-flight locking, 7-division scope handling, Surah 78–88 boundary clamping, and reuse/batch isolation rules.

---

## 1. Mandatory Pre-Flight Confirmation Gate (HARD RULE)
- NEVER start question pool generation or exam paper assembly without a valid `LockedExamPlan` produced by `src/lib/examPreFlightEngine.ts`.
- Call `assertPlanIsLockedAndValid(lockedPlan, currentCounts, currentOptions, eligibleRange)` as the **first line** of the generation pipeline. If it throws (`PREFLIGHT_NOT_LOCKED` or `PREFLIGHT_STALE`), abort immediately and require user confirmation.
- If ANY student count, batch count (`targetBatches`), reuse limit (`maxReuse`), per-page density limit (`maxPerPageLimit`), or Mushaf range changes, the existing lock MUST be invalidated immediately and re-confirmed.
- Do NOT hard-code per-page question counts (such as 4 or 5) anywhere in generator code. Read all targets dynamically from `lockedPlan`.

---

## 2. Scope, Exam Divisions, Eligible Boundaries & Decade Rule (Mandatory)

### 2.1 Decade / Block Definitions & Eligible Mushaf Range (15-Line Indo-Pak, 610-Page Standard)
- **Block 1 (`block_1`, 1st Decade — Juz 1–10):** Pages `4–201` (`198` eligible pages; excludes Pages `1–3`).
- **Block 2 (`block_2`, 2nd Decade — Juz 11–20):** Pages `202–401` (`200` eligible pages).
- **Block 3 (`block_3`, 3rd Decade — Juz 21–30\*):** Pages `402–597` (`196` eligible pages; includes Surah 78 *An-Naba* through Surah 88 *Al-Ghashiyah*).
- **Total Eligible Range:** Pages `4–597` (`594` pages total).
- **Excluded Content:** Pages `1–3` (Surah 1 *Al-Fatihah* and opening of *Al-Baqarah*) and Surahs `89–114` (*Al-Fajr* through *An-Nas*).
- **Boundary Clamping (Critical):** No question starting in Surah 87 or 88 may spill into Surah `89:1`. Strictly clamp the end ayah at **`88:26`**.
- **611-Page Edition Offset Check:** If the loaded `mushaf_15line.json` is from a 611-page print/PDF edition (`indopak_15_line_611`), do NOT rely blindly on raw pages `4–597`. Filter canonically by Surah/Ayah boundaries (excluding Surah 1 / opening 3 pages and stopping at `88:26`) and update `eligibleRange` before locking the plan.

### 2.2 Seven Exam Divisions
- **10-Para (Single Decade):**
  - `p10_b1` (Juz 1–10): all 3 questions from `block_1`.
  - `p10_b2` (Juz 11–20): all 3 questions from `block_2`.
  - `p10_b3` (Juz 21–30\*): all 3 questions from `block_3`.
- **20-Para (Two Decades — Dynamic Load Balancing):**
  - `p20_12` (Juz 1–20), `p20_23` (Juz 11–30\*), and `p20_13` (Juz 1–10 & 21–30\*).
  - Strictly follow the exact `2:1` / `1:2` paper allocation counts in `lockedPlan.twentyParaRecipes` (`twoFirstOneSecond` and `oneFirstTwoSecond`) so outer blocks stay balanced.
- **30-Para (All Three Decades):**
  - `p30` (Full Quran up to *Al-Ghashiyah* `88:26`): **1 question from each respective decade** (`block_1`, `block_2`, `block_3`).

### 2.3 Strict Decade Constraint for Mutashabihat
- Both the selected question ayahs **AND** their Mutashabihat references MUST remain strictly inside the assigned decade (`block_1`, `block_2`, or `block_3`) for every question.

---

## 3. Three-Question Structure
1. **Question 1 (Easy):** Fluent, straightforward ayahs; avoid complex mutashabihat. Tests general memorization flow.
2. **Question 2 (Mutashabihat Focus):** Must include verified mutashabihat (same surah, different surah, or *alfaz-e-mutashabihat*).
3. **Question 3 (Overall Balance):** Must include verified mutashabihat (distinct from Q2) and balance total difficulty with Q1 & Q2 (e.g., Easy → Medium → Hard, or Medium → Hard → Easy).

---

## 4. Middle Placement Rule (Critical)
- For Q2 and Q3, the mutashabihat ayah MUST be in the **middle** of the selected ayah range.
- Never start or end a question with the mutashabihat ayah.
- **Boundary Edge Case (Surah 87–88):** Because questions must clamp at `88:26`, if clamping would place a mutashabihat ayah at the very end of the range, discard that anchor and select an earlier starting ayah so Middle Placement remains intact.

---

## 5. Mushaf Precision, Length & Dynamic Zones (15-Line Indo-Pak)
- **Edition:** 15-Line Indo-Pak Mushaf.
- **Target Length:** `10–12` actual Mushaf lines (calculated across page boundaries if needed, while keeping full Arabic diacritics intact and avoiding dangling words when trimming).
- **Intra-Paper Region Diversity (Within the Same Exam Paper):**
  - Vary starting regions across Q1, Q2, and Q3 using the three visual regions:
    - **Start:** Lines `1–5`
    - **Middle:** Lines `6–10`
    - **End:** Lines `11–15`
- **Intra-Page Pool Diversity (Across the Question Pool on the Same Page):**
  - Read `minPool`, `slotMode`, `flexRange`, and `zones` strictly from `lockedPlan.blocks`.
  - Two questions starting on the same Mushaf page MUST NOT start in the same dynamic zone (`zones[z].startLine`–`zones[z].endLine`) unless that page explicitly uses its `flexRange` overflow (e.g., high-ayah pages compensating for long-ayah pages).
- **No Same-Page or Adjacent-Page Collision (Critical):**
  - Within any single 3-question exam paper, NEVER place two questions from the same page (`N`) or adjacent pages (`N` and `N+1`). Require `|page_i - page_j| >= 2` for every pair inside a paper.

---

## 6. Reuse, Batch Isolation & Paper Uniqueness Rules
- **Max Question Reuse:** Each unique question may be used at most `lockedPlan.options.maxReuse` times across the entire generated exam dataset.
- **Batch Isolation:** Zero repeat within any single batch (`maxRepeatsWithinSameBatch = 0`).
- **Zero Pair-Overlap:** Any two exam papers across the entire dataset may share at most **1** question (never 2 or 3 shared questions, and never identical 3-question sets).
- **Effective Divisor Rule:** Generation enforces `effectiveDivisor = min(maxReuse, targetBatches)` computed inside `examPreFlightEngine.ts` so both reuse limits and single-batch isolation hold simultaneously.

---

## 7. Verification, Non-Hallucination & Human Approval
- Never guess or fabricate page numbers, line numbers, or mutashabihat references.
- Use only verified records (`verification_status: "verified"`) from `mushaf_15line.json` and `mutashabihat_db.json`.
- Always show a preview (including the active `lockedPlan.signature`, block targets, page/line ranges, and mutashabihat positions) for human approval before saving or printing.