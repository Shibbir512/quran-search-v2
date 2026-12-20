export type PrintMethod = 'browser_print' | 'pdf_export';

export interface PrintLogEntry {
  id: string;
  paperId: string;
  printedAtIso: string;
  zone: string;
  markazCode: string;
  markazName: string;
  copies: number;
  method: PrintMethod;
}

export interface MarkazPrintSummary {
  markazCode: string;
  markazName: string;
  zone: string;
  printCount: number;
  totalCopies: number;
  lastPrintedAtIso: string;
}

export interface PaperPrintStats {
  totalPrints: number;
  totalCopies: number;
  lastPrintedAtIso?: string;
  byMarkaz: MarkazPrintSummary[];
  recentEntries: PrintLogEntry[];
}

const STORAGE_KEY = 'tanzim_print_history_v1';

export function loadPrintHistory(): PrintLogEntry[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function savePrintHistory(entries: PrintLogEntry[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    // Keep up to 10,000 most recent log records
    const trimmed = entries.length > 10000 ? entries.slice(-10000) : entries;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function recordPrintEntries(
  items: Array<{
    paperId: string;
    zone: string;
    markazCode: string;
    markazName: string;
    copies: number;
    method: PrintMethod;
  }>
): PrintLogEntry[] {
  const existing = loadPrintHistory();
  const nowIso = new Date().toISOString();
  const created: PrintLogEntry[] = items
    .filter((it) => Boolean(it.paperId))
    .map((it, idx) => ({
      id: `pr_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
      paperId: it.paperId,
      printedAtIso: nowIso,
      zone: it.zone || 'অনির্ধারিত',
      markazCode: it.markazCode || '',
      markazName: it.markazName || it.markazCode || 'অনির্ধারিত',
      copies: Math.max(1, Math.floor(it.copies || 1)),
      method: it.method,
    }));

  const next = [...existing, ...created];
  savePrintHistory(next);
  return next;
}

export function getPaperPrintStats(
  paperId: string,
  history: PrintLogEntry[]
): PaperPrintStats {
  const matched = history.filter((h) => h.paperId === paperId);
  if (matched.length === 0) {
    return {
      totalPrints: 0,
      totalCopies: 0,
      byMarkaz: [],
      recentEntries: [],
    };
  }

  const byMarkazMap = new Map<string, MarkazPrintSummary>();
  let totalCopies = 0;
  let lastPrintedAtIso = '';

  for (const entry of matched) {
    totalCopies += entry.copies;
    if (!lastPrintedAtIso || entry.printedAtIso > lastPrintedAtIso) {
      lastPrintedAtIso = entry.printedAtIso;
    }

    const key = `${entry.zone}|||${entry.markazCode || entry.markazName}`;
    const existing = byMarkazMap.get(key);
    if (existing) {
      existing.printCount += 1;
      existing.totalCopies += entry.copies;
      if (entry.printedAtIso > existing.lastPrintedAtIso) {
        existing.lastPrintedAtIso = entry.printedAtIso;
      }
    } else {
      byMarkazMap.set(key, {
        markazCode: entry.markazCode,
        markazName: entry.markazName,
        zone: entry.zone,
        printCount: 1,
        totalCopies: entry.copies,
        lastPrintedAtIso: entry.printedAtIso,
      });
    }
  }

  return {
    totalPrints: matched.length,
    totalCopies,
    lastPrintedAtIso,
    byMarkaz: Array.from(byMarkazMap.values()).sort(
      (a, b) => b.printCount - a.printCount || b.lastPrintedAtIso.localeCompare(a.lastPrintedAtIso)
    ),
    recentEntries: [...matched].sort((a, b) => b.printedAtIso.localeCompare(a.printedAtIso)),
  };
}
