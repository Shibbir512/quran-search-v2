# AI Qur'an Examination Agent — Question Selection Policy (v1.0)

## 1. Scope & Decade Rule (Mandatory)
- **1st Decade:** Juz 1–10
- **2nd Decade:** Juz 11–20
- **3rd Decade:** Juz 21–30
- **All Three Decades:** 1 question from each respective decade.
- **Strict Constraint:** Both the selected question ayahs AND their Mutashabihat references MUST remain strictly inside the assigned decade.

## 2. Three-Question Structure
1. **Question 1 (Easy):** Fluent, straightforward ayahs; avoid complex mutashabihat. Tests general memorization flow.
2. **Question 2 (Mutashabihat Focus):** Must include verified mutashabihat (same surah, different surah, or alfaz-e-mutashabihat).
3. **Question 3 (Overall Balance):** Must include verified mutashabihat (distinct from Q2) and balance total difficulty with Q1 & Q2 (e.g., Easy → Medium → Hard, or Medium → Hard → Easy).

## 3. Middle Placement Rule (Critical)
- For Q2 and Q3, the mutashabihat ayah MUST be in the **middle** of the selected ayah range.
- Never start or end a question with the mutashabihat ayah.

## 4. Mushaf Precision & Length (15-Line Indo-Pak)
- **Edition:** 15-Line Indo-Pak Mushaf.
- **Target Length:** 10–12 actual Mushaf lines (calculated across page boundaries if needed).
- **Page Regions:**
  - Start: Lines 1–5
  - Middle: Lines 6–10
  - End: Lines 11–15
- **Diversity:** Vary starting regions across Q1, Q2, and Q3 within the same exam paper.

## 5. Verification & Non-Hallucination Rule
- Never guess or fabricate page numbers, line numbers, or mutashabihat references.
- Use only verified records (`verification_status: "verified"`) from `mushaf_15line.json` and `mutashabihat_db.json`.
- Always show a preview for human approval before saving or printing.