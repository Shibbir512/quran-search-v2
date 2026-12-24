export interface TrimQaInputItem {
  rangeKey: string;
  tokens: string[];
  startEndIndex: number;
  endStartIndex: number;
}

export interface TrimQaResult {
  rangeKey: string;
  status: 'ok' | 'flagged';
  suggestedStartEndIndex: number | null;
  suggestedEndStartIndex: number | null;
  reasonBn: string;
}

export interface MarkazAuditMetrics {
  totalSets: number;
  decadeMode: string;
  policyViolations: number;
  intraMarkazDuplicates: number;
  regionPercentages: { start: number; middle: number; end: number };
  difficultyBalanceRatio: number;
  topReusedRangesCount: number;
  flaggedTrimCount: number;
}

export interface MarkazAuditReport {
  verdict: 'প্রিন্টের জন্য প্রস্তুত' | 'সতর্কতাসহ প্রস্তুত' | 'পুনর্বিবেচনা প্রয়োজন';
  summaryBn: string;
  highlightsBn: string[];
  warningsBn: string[];
  actionBn: string;
  isOfflineFallback?: boolean;
}

/**
 * Strictly strips any extra PII / Markaz names / raw papers, forwarding ONLY the
 * anonymized aggregated numeric fields allowed by MarkazAuditMetrics.
 */
export function sanitizeAuditMetrics(raw: MarkazAuditMetrics): MarkazAuditMetrics {
  return {
    totalSets: Number.isFinite(raw.totalSets) ? Math.max(0, Math.floor(raw.totalSets)) : 0,
    decadeMode: String(raw.decadeMode || 'mixed'),
    policyViolations: Number.isFinite(raw.policyViolations) ? Math.max(0, Math.floor(raw.policyViolations)) : 0,
    intraMarkazDuplicates: Number.isFinite(raw.intraMarkazDuplicates)
      ? Math.max(0, Math.floor(raw.intraMarkazDuplicates))
      : 0,
    regionPercentages: {
      start: Number.isFinite(raw.regionPercentages?.start) ? raw.regionPercentages.start : 0,
      middle: Number.isFinite(raw.regionPercentages?.middle) ? raw.regionPercentages.middle : 0,
      end: Number.isFinite(raw.regionPercentages?.end) ? raw.regionPercentages.end : 0,
    },
    difficultyBalanceRatio: Number.isFinite(raw.difficultyBalanceRatio)
      ? raw.difficultyBalanceRatio
      : 0,
    topReusedRangesCount: Number.isFinite(raw.topReusedRangesCount)
      ? Math.max(0, Math.floor(raw.topReusedRangesCount))
      : 0,
    flaggedTrimCount: Number.isFinite(raw.flaggedTrimCount)
      ? Math.max(0, Math.floor(raw.flaggedTrimCount))
      : 0,
  };
}

/**
 * Validates AI-returned token indices against the original verified Arabic token array
 * so out-of-bounds, non-integer, or overlapping indices are always rejected cleanly.
 */
export function applyTrimSuggestionSafely(
  tokens: string[],
  startEndIndex: number | null,
  endStartIndex: number | null,
  separator = ' ... '
): string | null {
  if (!Array.isArray(tokens) || tokens.length < 8) return null;
  if (typeof startEndIndex !== 'number' || !Number.isInteger(startEndIndex)) return null;
  if (typeof endStartIndex !== 'number' || !Number.isInteger(endStartIndex)) return null;
  if (startEndIndex < 2 || startEndIndex >= tokens.length - 3) return null;
  if (endStartIndex <= startEndIndex + 2 || endStartIndex >= tokens.length) return null;

  const opening = tokens.slice(0, startEndIndex + 1).join(' ');
  const closing = tokens.slice(endStartIndex).join(' ');
  if (!opening || !closing) return null;
  return `${opening}${separator}${closing}`;
}

async function buildQaAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    const { auth } = await import('../../firebase');
    const token = await auth.currentUser?.getIdToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  } catch {
    // Allow graceful fallback in unit tests or offline mode
  }
  return headers;
}

export async function reviewSuspiciousTrims(
  items: TrimQaInputItem[],
  endpoint = '/api/qa-review'
): Promise<TrimQaResult[]> {
  if (items.length === 0) return [];

  const capped = items.slice(0, 15);
  const headers = await buildQaAuthHeaders();
  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({ mode: 'trim_qa', payload: { items: capped } }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'ট্রিম যাচাই করা যায়নি');
  }

  const data = await res.json();
  const rawResults: TrimQaResult[] = Array.isArray(data.results) ? data.results : [];

  // Strict bounds validation: discard any invalid/overlapping/non-integer AI token indices
  const tokenMap = new Map(capped.map((i) => [i.rangeKey, i.tokens.length]));
  return rawResults.map((r) => {
    const len = tokenMap.get(r.rangeKey) ?? 0;
    const validStart =
      typeof r.suggestedStartEndIndex === 'number' &&
      Number.isInteger(r.suggestedStartEndIndex) &&
      r.suggestedStartEndIndex >= 2 &&
      r.suggestedStartEndIndex < len - 3;
    const validEnd =
      typeof r.suggestedEndStartIndex === 'number' &&
      Number.isInteger(r.suggestedEndStartIndex) &&
      r.suggestedEndStartIndex > (validStart ? (r.suggestedStartEndIndex as number) : 2) + 2 &&
      r.suggestedEndStartIndex < len;

    return {
      rangeKey: String(r.rangeKey || ''),
      status: r.status === 'flagged' ? 'flagged' : 'ok',
      suggestedStartEndIndex: validStart ? r.suggestedStartEndIndex : null,
      suggestedEndStartIndex: validEnd ? r.suggestedEndStartIndex : null,
      reasonBn: String(r.reasonBn || ''),
    };
  });
}

export async function generateMarkazAuditReport(
  metrics: MarkazAuditMetrics,
  endpoint = '/api/qa-review'
): Promise<MarkazAuditReport> {
  const safeMetrics = sanitizeAuditMetrics(metrics);

  try {
    const headers = await buildQaAuthHeaders();
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ mode: 'markaz_audit', payload: { metrics: safeMetrics } }),
    });
    if (!res.ok) throw new Error('API fallback');
    const data = await res.json();
    if (data?.report?.verdict) return data.report as MarkazAuditReport;
    throw new Error('Invalid report');
  } catch {
    // অফলাইন বা কোটা শেষ হলে সম্পূর্ণ ডিটারমিনিস্টিক বাংলা রিপোর্ট
    const hasCritical =
      safeMetrics.policyViolations > 0 || safeMetrics.intraMarkazDuplicates > 0;
    const hasWarn =
      safeMetrics.flaggedTrimCount > 0 || safeMetrics.difficultyBalanceRatio < 0.6;
    return {
      verdict: hasCritical
        ? 'পুনর্বিবেচনা প্রয়োজন'
        : hasWarn
        ? 'সতর্কতাসহ প্রস্তুত'
        : 'প্রিন্টের জন্য প্রস্তুত',
      summaryBn: `মোট ${safeMetrics.totalSets}টি সেট যাচাই করা হয়েছে (অফলাইন মোড)। Policy ভায়োলেশন: ${safeMetrics.policyViolations}টি, ডুপ্লিকেট: ${safeMetrics.intraMarkazDuplicates}টি।`,
      highlightsBn: [
        `পৃষ্ঠার অঞ্চল বণ্টন — শুরু ${safeMetrics.regionPercentages.start}%, মাঝ ${safeMetrics.regionPercentages.middle}%, শেষ ${safeMetrics.regionPercentages.end}%।`,
        `কঠিন্যতার ভারসাম্য অনুপাত: ${Math.round(safeMetrics.difficultyBalanceRatio * 100)}%।`,
      ],
      warningsBn: [
        ...(safeMetrics.policyViolations > 0
          ? [`Policy ভায়োলেশন পাওয়া গেছে: ${safeMetrics.policyViolations}টি।`]
          : []),
        ...(safeMetrics.intraMarkazDuplicates > 0
          ? [`একই ব্যাচে ডুপ্লিকেট পাওয়া গেছে: ${safeMetrics.intraMarkazDuplicates}টি।`]
          : []),
        ...(safeMetrics.flaggedTrimCount > 0
          ? [`সন্দেহজনক ট্রিম: ${safeMetrics.flaggedTrimCount}টি। প্রিন্টের আগে একবার চোখ বুলিয়ে নিন।`]
          : []),
        ...(safeMetrics.difficultyBalanceRatio < 0.6
          ? ['Q2/Q3 কঠিন্যতার ভারসাম্য ৬০%-এর নিচে; প্রয়োজনে কিছু সেট রিজেনারেট করুন।']
          : []),
      ],
      actionBn: hasCritical
        ? 'লাল চিহ্নিত সেটগুলো রিজেনারেট করে আবার যাচাই করুন।'
        : hasWarn
        ? 'সতর্কতামূলক ট্রিম বা ভারসাম্যগুলো দেখে প্রিন্টে যেতে পারেন।'
        : 'প্রিভিউ দেখে নিশ্চিন্তে PDF এক্সপোর্ট করতে পারেন।',
      isOfflineFallback: true,
    };
  }
}
