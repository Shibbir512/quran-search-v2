import React, { useEffect, useMemo, useState, lazy, Suspense } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Copy,
  FileDown,
  FolderOpen,
  History,
  Pencil,
  Printer,
  Search,
} from 'lucide-react';
import type { SavedQuestionPaper } from '../types';
import { markazData, marhalaData } from '../utils/madrasaData';
import { toBanglaDigits } from '../utils/surahData';
import {
  getPaperPrintStats,
  loadPrintHistory,
  recordPrintEntries,
  type PrintLogEntry,
} from '../utils/printHistoryStore';
import {
  A5PrintBatch,
  QuestionPaperPrintView,
} from '../src/components/QuestionPaperPrintView';
import { PrintPortal } from '../src/components/PrintPortal';
import {
  MarkazPrintSection,
  type DivisionKey,
  type GeneratedExamPaper,
} from '../src/components/MarkazPrintSection';
import { exportPapersInSafeChunks } from '../utils/batchPdfService';
import { toQuestionPaperProps } from '../utils/paperPrintAdapter';
import { validatePapersBeforePrint } from '../utils/printValidation';
import { waitForPrintAssets } from '../src/utils/printAssets';
const BatchPdfModal = lazy(() => import('./BatchPdfModal'));

function resolveDivisionKey(marhala: string, paraGroup: string): DivisionKey {
  const m = (marhala || '').trim();
  const pg = (paraGroup || '').replace(/\s+/g, '').replace(/[–—]/g, '-');
  if (m.includes('দশ') || m.includes('১০')) {
    if (pg === '১১-২০' || pg === '11-20') return 'p10_b2';
    if (pg === '২১-৩০' || pg === '21-30') return 'p10_b3';
    return 'p10_b1';
  }
  if (m.includes('বিশ') || m.includes('২০')) {
    if (pg === '১১-৩০' || pg === '11-30') return 'p20_23';
    if (pg.includes('২১-৩০') || pg.includes('21-30')) return 'p20_13';
    return 'p20_12';
  }
  return 'p30';
}

interface PrintablePaperViewProps {
  paper: SavedQuestionPaper | null;
  allPapers: SavedQuestionPaper[];
  onSelectPaper: (paper: SavedQuestionPaper) => void;
  onOpenPrintCenter?: () => void;
  onBack: () => void;
  onEdit: (paper: SavedQuestionPaper) => void;
}

function formatDateTimeBn(iso?: string): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('bn-BD', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

const PrintablePaperView: React.FC<PrintablePaperViewProps> = ({
  paper,
  allPapers,
  onSelectPaper,
  onOpenPrintCenter,
  onBack,
  onEdit,
}) => {
  const [isBatchModalOpen, setBatchModalOpen] = useState(false);
  const [singleCopiesModalOpen, setSingleCopiesModalOpen] = useState(false);
  const [multiPdfModalOpen, setMultiPdfModalOpen] = useState(false);
  const [printTab, setPrintTab] = useState<'markaz_center' | 'question_bank'>('markaz_center');

  // Persistent Print History state (stored locally; firestore.rules stays untouched)
  const [printHistory, setPrintHistory] = useState<PrintLogEntry[]>(() => loadPrintHistory());
  const [printNotice, setPrintNotice] = useState<string | null>(null);
  // C7: Explicit confirmation modal after window.print() closes
  const [pendingPrintConfirm, setPendingPrintConfirm] = useState<{
    entries: Array<{
      paperId: string;
      zone: string;
      markazCode: string;
      markazName: string;
      copies: number;
      method: 'browser_print';
    }>;
    successNotice: string;
    totalCopies: number;
  } | null>(null);

  // Bank Multi-Set Print Selector state (in list view)
  const [bulkMarhala, setBulkMarhala] = useState<string>('');
  const [bulkParaGroup, setBulkParaGroup] = useState<string>('');
  const [bulkZone, setBulkZone] = useState<string>(() => markazData[0]?.name || '');
  const [bulkCustomZone, setBulkCustomZone] = useState('');
  const [bulkMarkazCode, setBulkMarkazCode] = useState<string>('');
  const [bulkCustomMarkaz, setBulkCustomMarkaz] = useState('');
  const [bulkSetCount, setBulkSetCount] = useState<number>(1);
  const [bulkCopiesPerSet, setBulkCopiesPerSet] = useState<number>(1);
  const [preferUnprinted, setPreferUnprinted] = useState<boolean>(true);
  const [activeMultiPrintPapers, setActiveMultiPrintPapers] = useState<SavedQuestionPaper[] | null>(
    null
  );

  // List view grouping & filtering state (Marhala & Para Group)
  const [listMarhalaFilter, setListMarhalaFilter] = useState('');
  const [listParaFilter, setListParaFilter] = useState('');
  const [listPrintStatusFilter, setListPrintStatusFilter] = useState<'all' | 'printed' | 'unprinted'>(
    'all'
  );
  const [listSearch, setListSearch] = useState('');

  // Single-paper print-time Markaz & Copy Count override state (does NOT mutate saved question set)
  const [printZone, setPrintZone] = useState('');
  const [customPrintZone, setCustomPrintZone] = useState('');
  const [printMarkazCode, setPrintMarkazCode] = useState('');
  const [customPrintMarkaz, setCustomPrintMarkaz] = useState('');
  const [copyCount, setCopyCount] = useState<number>(1);

  // Precompute stats per paperId
  const printStatsMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof getPaperPrintStats>>();
    for (const p of allPapers) {
      map.set(p.id, getPaperPrintStats(p.id, printHistory));
    }
    return map;
  }, [allPapers, printHistory]);

  // Adapt saved papers into GeneratedExamPaper[] for MarkazPrintSection (preserves canonical 7-division ordering & B&W A5 props)
  const markazGeneratedPapers: GeneratedExamPaper[] = useMemo(
    () =>
      allPapers.map((p, idx) => ({
        ...toQuestionPaperProps(p),
        id: p.id,
        serialNo: idx + 1,
        markazId: p.madrasa || p.madrasaName || p.markaz,
        markaz: p.madrasaName || p.madrasa || p.markaz,
        division: resolveDivisionKey(p.marhala, p.paraGroup),
        isPrinted: (printStatsMap.get(p.id)?.totalPrints || 0) > 0,
      })),
    [allPapers, printStatsMap]
  );

  const handleMarkazMarkAsPrinted = (paperIds: string[]) => {
    if (paperIds.length === 0) return;
    const byId = new Map(allPapers.map((p) => [p.id, p]));
    const entries = paperIds
      .map((id) => byId.get(id))
      .filter((p): p is SavedQuestionPaper => Boolean(p))
      .map((p) => ({
        paperId: p.id,
        zone: p.markaz,
        markazCode: p.madrasa,
        markazName: p.madrasaName || p.madrasa,
        copies: 1,
        method: 'browser_print' as const,
      }));
    const updated = recordPrintEntries(entries);
    setPrintHistory(updated);
  };

  const handleMarkazExportPdf = async (
    targetPapers: GeneratedExamPaper[],
    onProgress: (done: number, total: number) => void
  ) => {
    const byId = new Map(allPapers.map((p) => [p.id, p]));
    const savedSubset = targetPapers
      .map((gp) => byId.get(gp.id))
      .filter((p): p is SavedQuestionPaper => Boolean(p));
    if (savedSubset.length === 0) return;

    const result = await exportPapersInSafeChunks(savedSubset, onProgress, {
      chunkSize: 50,
      filePrefix: 'Quran_Exam_Markaz',
    });

    // Record "প্রিন্ট সম্পন্ন" ONLY when export fully succeeded
    if (result.status === 'completed') {
      const entries = savedSubset.map((p) => ({
        paperId: p.id,
        zone: p.markaz,
        markazCode: p.madrasa,
        markazName: p.madrasaName || p.madrasa,
        copies: 1,
        method: 'pdf_export' as const,
      }));
      const updated = recordPrintEntries(entries);
      setPrintHistory(updated);
    }
    return result;
  };

  // Initialize single-paper print-time Markaz defaults whenever selected paper changes
  useEffect(() => {
    if (!paper) return;
    const foundZone = markazData.find((z) => z.name === paper.markaz);
    if (foundZone) {
      setPrintZone(foundZone.name);
      setCustomPrintZone('');
      const foundMarkaz = foundZone.madrasas.find(
        (m) => m.code === paper.madrasa || m.name === paper.madrasaName
      );
      if (foundMarkaz) {
        setPrintMarkazCode(foundMarkaz.code);
        setCustomPrintMarkaz('');
      } else {
        setPrintMarkazCode('অন্যান্য');
        setCustomPrintMarkaz(paper.madrasaName || paper.madrasa);
      }
    } else {
      setPrintZone('অন্যান্য');
      setCustomPrintZone(paper.markaz);
      setPrintMarkazCode('অন্যান্য');
      setCustomPrintMarkaz(paper.madrasaName || paper.madrasa);
    }
    setCopyCount(1);
    setPrintNotice(null);
  }, [paper]);

  // Bulk selector derived options
  const bulkParaOptions = useMemo(() => {
    const base = marhalaData.find((m) => m.name === bulkMarhala)?.paraGroups || [];
    const fromData = allPapers
      .filter((p) => !bulkMarhala || p.marhala === bulkMarhala)
      .map((p) => p.paraGroup)
      .filter(Boolean);
    return Array.from(new Set([...base, ...fromData]));
  }, [bulkMarhala, allPapers]);

  const bulkAvailableMarkazes = useMemo(() => {
    if (!bulkZone || bulkZone === 'অন্যান্য') return [];
    return markazData.find((z) => z.name === bulkZone)?.madrasas || [];
  }, [bulkZone]);

  const bulkMatchingPool = useMemo(() => {
    const filtered = allPapers.filter(
      (p) =>
        (!bulkMarhala || p.marhala === bulkMarhala) &&
        (!bulkParaGroup || p.paraGroup === bulkParaGroup)
    );
    if (!preferUnprinted) return filtered;
    // Prioritize unprinted sets first, then least-printed sets
    return [...filtered].sort((a, b) => {
      const sa = printStatsMap.get(a.id)?.totalPrints || 0;
      const sb = printStatsMap.get(b.id)?.totalPrints || 0;
      return sa - sb;
    });
  }, [allPapers, bulkMarhala, bulkParaGroup, preferUnprinted, printStatsMap]);

  const bulkUnprintedCount = useMemo(
    () => bulkMatchingPool.filter((p) => (printStatsMap.get(p.id)?.totalPrints || 0) === 0).length,
    [bulkMatchingPool, printStatsMap]
  );

  const safeBulkSetCount = Math.max(
    1,
    Math.min(Math.max(1, bulkMatchingPool.length), Math.floor(bulkSetCount || 1))
  );
  const safeBulkCopies = Math.max(1, Math.min(100, Math.floor(bulkCopiesPerSet || 1)));

  const resolveBulkMarkaz = () => {
    const finalZone = bulkZone === 'অন্যান্য' ? bulkCustomZone.trim() || 'অনির্ধারিত' : bulkZone;
    const found =
      bulkMarkazCode && bulkMarkazCode !== 'অন্যান্য'
        ? bulkAvailableMarkazes.find((m) => m.code === bulkMarkazCode)
        : undefined;
    const finalCode = found ? found.code : bulkCustomMarkaz.trim();
    const finalName = found ? found.name : bulkCustomMarkaz.trim() || 'অনির্ধারিত মারকায';
    return { finalZone, finalCode, finalName };
  };

  const selectedBulkSets = useMemo(() => {
    if (bulkMatchingPool.length === 0) return [];
    const { finalZone, finalCode, finalName } = resolveBulkMarkaz();
    return bulkMatchingPool.slice(0, safeBulkSetCount).map((p) => ({
      ...p,
      markaz: finalZone || p.markaz,
      madrasa: finalCode || p.madrasa,
      madrasaName: finalName || p.madrasaName,
    }));
  }, [
    bulkMatchingPool,
    safeBulkSetCount,
    bulkZone,
    bulkCustomZone,
    bulkMarkazCode,
    bulkCustomMarkaz,
    bulkAvailableMarkazes,
  ]);

  const expandedBulkCopies = useMemo(() => {
    const list: SavedQuestionPaper[] = [];
    for (const p of selectedBulkSets) {
      for (let c = 0; c < safeBulkCopies; c++) {
        list.push(p);
      }
    }
    return list;
  }, [selectedBulkSets, safeBulkCopies]);

  // Track active afterprint listener for clean unmount/cancel teardown
  const afterPrintRef = React.useRef<(() => void) | null>(null);
  useEffect(() => {
    return () => {
      if (afterPrintRef.current) {
        window.removeEventListener('afterprint', afterPrintRef.current);
        afterPrintRef.current = null;
      }
    };
  }, []);

  const attachAfterPrint = (handler: () => void) => {
    if (afterPrintRef.current) {
      window.removeEventListener('afterprint', afterPrintRef.current);
    }
    const wrapped = () => {
      window.removeEventListener('afterprint', wrapped);
      if (afterPrintRef.current === wrapped) {
        afterPrintRef.current = null;
      }
      handler();
    };
    afterPrintRef.current = wrapped;
    window.addEventListener('afterprint', wrapped);
    return wrapped;
  };

  const triggerBankAllPrint = () => {
    if (allPapers.length === 0) return;
    const validation = validatePapersBeforePrint(allPapers);
    if (!validation.valid) {
      setPrintNotice(validation.summaryBn);
      return;
    }
    // For large banks (>50 papers), open BatchPdfModal so printing always uses safe 50/100 chunks
    if (allPapers.length > 50) {
      setBatchModalOpen(true);
      setPrintNotice(
        `নিরাপদ প্রিন্টের জন্য ${toBanglaDigits(allPapers.length)}টি প্রশ্নপত্র ৫০/১০০টি চাঙ্কে বিভক্ত করা হয়েছে। নিচ থেকে চাঙ্ক নির্বাচন করে প্রিন্ট/PDF করুন।`
      );
      return;
    }
    setActiveMultiPrintPapers(allPapers);
    const wrapped = attachAfterPrint(() => {
      setActiveMultiPrintPapers(null);
      // C7: Never auto-record inside afterprint; require explicit user confirmation
      setPendingPrintConfirm({
        entries: allPapers.map((p) => ({
          paperId: p.id,
          zone: p.markaz,
          markazCode: p.madrasa,
          markazName: p.madrasaName || p.madrasa,
          copies: 1,
          method: 'browser_print' as const,
        })),
        totalCopies: allPapers.length,
        successNotice: `✓ সকল সংরক্ষিত প্রশ্নপত্র (${toBanglaDigits(allPapers.length)}টি) একসাথে প্রিন্ট হয়েছে এবং হিস্ট্রিতে সংরক্ষিত হয়েছে।`,
      });
    });

    requestAnimationFrame(() => {
      waitForPrintAssets(document.querySelector('.tanjim-print-portal') || document.querySelector('.print-area')).then(() => {
        if (afterPrintRef.current === wrapped) {
          window.print();
        }
      });
    });
  };

  const triggerBankMultiPrint = () => {
    if (selectedBulkSets.length === 0) return;
    const { finalZone, finalCode, finalName } = resolveBulkMarkaz();
    if (!finalName || finalName === 'অনির্ধারিত মারকায') {
      setPrintNotice('প্রিন্টের আগে অনুগ্রহ করে একটি মারকায নির্বাচন করুন অথবা নাম লিখুন।');
      return;
    }
    const validation = validatePapersBeforePrint(selectedBulkSets);
    if (!validation.valid) {
      setPrintNotice(validation.summaryBn);
      return;
    }

    // W9: Enforce 50-sheet chunking on large multi-copy browser prints
    if (expandedBulkCopies.length > 50) {
      setMultiPdfModalOpen(true);
      setPrintNotice(
        `নিরাপদ প্রিন্টের জন্য ${toBanglaDigits(expandedBulkCopies.length)} কপি ৫০/১০০টি চাঙ্কে বিভক্ত করা হয়েছে। নিচ থেকে চাঙ্ক নির্বাচন করে PDF/প্রিন্ট করুন।`
      );
      return;
    }

    setActiveMultiPrintPapers(expandedBulkCopies);
    const wrapped = attachAfterPrint(() => {
      setActiveMultiPrintPapers(null);
      setPendingPrintConfirm({
        entries: selectedBulkSets.map((p) => ({
          paperId: p.id,
          zone: finalZone,
          markazCode: finalCode,
          markazName: finalName,
          copies: safeBulkCopies,
          method: 'browser_print' as const,
        })),
        totalCopies: expandedBulkCopies.length,
        successNotice: `✓ ${toBanglaDigits(selectedBulkSets.length)} টি প্রশ্নসেট (${toBanglaDigits(expandedBulkCopies.length)} কপি) "${finalName}"-এর জন্য প্রিন্ট হয়েছে এবং হিস্ট্রিতে সংরক্ষিত হয়েছে।`,
      });
    });

    requestAnimationFrame(() => {
      waitForPrintAssets(document.querySelector('.tanjim-print-portal') || document.querySelector('.print-area')).then(() => {
        if (afterPrintRef.current === wrapped) {
          window.print();
        }
      });
    });
  };

  // List view filtering & grouping
  const availablePrintParaGroups = useMemo(() => {
    const base = marhalaData.find((m) => m.name === listMarhalaFilter)?.paraGroups || [];
    const fromData = allPapers
      .filter((p) => !listMarhalaFilter || p.marhala === listMarhalaFilter)
      .map((p) => p.paraGroup)
      .filter(Boolean);
    return Array.from(new Set([...base, ...fromData]));
  }, [listMarhalaFilter, allPapers]);

  const groupedQuestionSets = useMemo(() => {
    const q = listSearch.trim().toLowerCase();
    const filtered = allPapers.filter((p) => {
      const mOk = !listMarhalaFilter || p.marhala === listMarhalaFilter;
      const pOk = !listParaFilter || p.paraGroup === listParaFilter;
      const stats = printStatsMap.get(p.id);
      const isPrinted = (stats?.totalPrints || 0) > 0;
      const sOk =
        listPrintStatusFilter === 'all' ||
        (listPrintStatusFilter === 'printed' ? isPrinted : !isPrinted);
      const printedMarkazText = (stats?.byMarkaz || []).map((m) => m.markazName).join(' ').toLowerCase();
      const qOk =
        !q ||
        (p.madrasaName || '').toLowerCase().includes(q) ||
        (p.madrasa || '').toLowerCase().includes(q) ||
        (p.markaz || '').toLowerCase().includes(q) ||
        (p.marhala || '').toLowerCase().includes(q) ||
        (p.paraGroup || '').toLowerCase().includes(q) ||
        (p.examTitle || '').toLowerCase().includes(q) ||
        printedMarkazText.includes(q);
      return mOk && pOk && sOk && qOk;
    });

    const groups = new Map<
      string,
      { key: string; marhala: string; paraGroup: string; items: SavedQuestionPaper[] }
    >();
    for (const item of filtered) {
      const key = `${item.marhala}|||${item.paraGroup}`;
      const existing = groups.get(key);
      if (existing) existing.items.push(item);
      else
        groups.set(key, {
          key,
          marhala: item.marhala || 'অনির্ধারিত',
          paraGroup: item.paraGroup || 'অনির্ধারিত',
          items: [item],
        });
    }

    const marhalaOrder = (name: string) => {
      const idx = marhalaData.findIndex((m) => m.name === name);
      return idx === -1 ? 99 : idx;
    };

    return Array.from(groups.values()).sort((a, b) => {
      const diff = marhalaOrder(a.marhala) - marhalaOrder(b.marhala);
      if (diff !== 0) return diff;
      return a.paraGroup.localeCompare(b.paraGroup, 'bn');
    });
  }, [allPapers, listMarhalaFilter, listParaFilter, listPrintStatusFilter, listSearch, printStatsMap]);

  // Single-paper helpers
  const availablePrintMarkazes = useMemo(() => {
    if (!printZone || printZone === 'অন্যান্য') return [];
    return markazData.find((z) => z.name === printZone)?.madrasas || [];
  }, [printZone]);

  const resolvedPrintPaper = useMemo(() => {
    if (!paper) return null;
    const finalZone =
      printZone === 'অন্যান্য' ? customPrintZone.trim() || paper.markaz : printZone || paper.markaz;
    const chosenMarkazObj =
      printMarkazCode && printMarkazCode !== 'অন্যান্য'
        ? availablePrintMarkazes.find((m) => m.code === printMarkazCode)
        : undefined;
    const finalMarkazCode = chosenMarkazObj
      ? chosenMarkazObj.code
      : customPrintMarkaz.trim() || paper.madrasa;
    const finalMarkazName = chosenMarkazObj
      ? chosenMarkazObj.name
      : customPrintMarkaz.trim() || paper.madrasaName || paper.madrasa;

    return {
      ...paper,
      markaz: finalZone,
      madrasa: finalMarkazCode,
      madrasaName: finalMarkazName,
    };
  }, [paper, printZone, customPrintZone, printMarkazCode, customPrintMarkaz, availablePrintMarkazes]);

  const safeCopyCount = Math.max(1, Math.min(500, Math.floor(copyCount || 1)));

  const expandedCopiesForPdf = useMemo(() => {
    if (!resolvedPrintPaper) return [];
    return Array.from({ length: safeCopyCount }, (_, idx) => ({
      ...resolvedPrintPaper,
      id: `${resolvedPrintPaper.id}_copy_${idx + 1}`,
    }));
  }, [resolvedPrintPaper, safeCopyCount]);

  const handleSinglePrintClick = () => {
    if (!paper || !resolvedPrintPaper) return;
    const validation = validatePapersBeforePrint([resolvedPrintPaper]);
    if (!validation.valid) {
      setPrintNotice(validation.summaryBn);
      return;
    }
    // W9: Enforce 50-copy chunking for large single-paper multi-copy browser prints
    if (safeCopyCount > 50) {
      setSingleCopiesModalOpen(true);
      setPrintNotice(
        `নিরাপদ প্রিন্টের জন্য ${toBanglaDigits(safeCopyCount)} কপি ৫০/১০০টি চাঙ্কে বিভক্ত করা হয়েছে।`
      );
      return;
    }
    const wrapped = attachAfterPrint(() => {
      setPendingPrintConfirm({
        entries: [
          {
            paperId: paper.id,
            zone: resolvedPrintPaper.markaz,
            markazCode: resolvedPrintPaper.madrasa,
            markazName: resolvedPrintPaper.madrasaName,
            copies: safeCopyCount,
            method: 'browser_print' as const,
          },
        ],
        totalCopies: safeCopyCount,
        successNotice: `✓ এই প্রশ্নসেটটি "${resolvedPrintPaper.madrasaName}"-এর জন্য ${toBanglaDigits(safeCopyCount)} কপি প্রিন্ট হয়েছে এবং হিস্ট্রিতে সংরক্ষিত হয়েছে।`,
      });
    });
    waitForPrintAssets(document.querySelector('.tanjim-print-portal') || document.querySelector('.print-area')).then(() => {
      if (afterPrintRef.current === wrapped) {
        window.print();
      }
    });
  };

  const confirmPrintDialog = pendingPrintConfirm ? (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bank-confirm-print-title"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl space-y-4">
        <h3 id="bank-confirm-print-title" className="text-base font-bold text-slate-900">
          সব কপি কি সঠিকভাবে ছাপা হয়েছে?
        </h3>
        <p className="text-sm text-slate-600">
          মোট {toBanglaDigits(pendingPrintConfirm.totalCopies)} কপির প্রিন্ট ডায়ালগ বন্ধ হয়েছে।
          বাতিল করে থাকলে &ldquo;না&rdquo; নির্বাচন করুন — এতে প্রিন্ট হিস্ট্রি আপডেট হবে না।
        </p>
        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={() => setPendingPrintConfirm(null)}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            না
          </button>
          <button
            type="button"
            onClick={() => {
              const current = pendingPrintConfirm;
              setPendingPrintConfirm(null);
              const updated = recordPrintEntries(current.entries);
              setPrintHistory(updated);
              setPrintNotice(current.successNotice);
            }}
            className="rounded-lg bg-[#0F5C7A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0c4a63]"
          >
            হ্যাঁ
          </button>
        </div>
      </div>
    </div>
  ) : null;

  // Dedicated print-only portal for Question Bank multi-set printing (1 pre-cut A5 landscape sheet per paper)
  if (activeMultiPrintPapers && activeMultiPrintPapers.length > 0) {
    return (
      <>
        <PrintPortal active={true}>
          <A5PrintBatch papers={activeMultiPrintPapers.map(toQuestionPaperProps)} />
        </PrintPortal>
        {confirmPrintDialog}
      </>
    );
  }

  // ============== LIST / QUESTION BANK VIEW ==============
  if (!paper) {
    return (
      <>
        {isBatchModalOpen && (
          <Suspense fallback={null}>
            <BatchPdfModal papers={allPapers} onClose={() => setBatchModalOpen(false)} />
          </Suspense>
        )}
        {multiPdfModalOpen && expandedBulkCopies.length > 0 && (
          <Suspense fallback={null}>
            <BatchPdfModal
              papers={expandedBulkCopies.map((p, idx) => ({
                ...p,
                id: `${p.id}_pdf_${idx + 1}`,
              }))}
              onClose={() => setMultiPdfModalOpen(false)}
              onExportComplete={() => {
                const { finalZone, finalCode, finalName } = resolveBulkMarkaz();
                const updated = recordPrintEntries(
                  selectedBulkSets.map((p) => ({
                    paperId: p.id,
                    zone: finalZone,
                    markazCode: finalCode,
                    markazName: finalName,
                    copies: safeBulkCopies,
                    method: 'pdf_export',
                  }))
                );
                setPrintHistory(updated);
                setPrintNotice(
                  `✓ ${toBanglaDigits(selectedBulkSets.length)} টি প্রশ্নসেট (${toBanglaDigits(expandedBulkCopies.length)} কপি) "${finalName}"-এর জন্য PDF এক্সপোর্ট হয়েছে এবং হিস্ট্রিতে সংরক্ষিত হয়েছে।`
                );
              }}
            />
          </Suspense>
        )}

        <div className="max-w-6xl space-y-5 print:space-y-0">
          {confirmPrintDialog}
          {/* Mode Tabs: Markaz-wise Print Center (new default) vs Saved Question Bank Sets */}
          <div className="no-print flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
              <button
                type="button"
                onClick={() => setPrintTab('markaz_center')}
                className={`rounded-lg px-4 py-2 text-xs sm:text-sm font-semibold transition-colors ${
                  printTab === 'markaz_center'
                    ? 'bg-[#0F5C7A] text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                মারকাযভিত্তিক প্রিন্ট সেন্টার
              </button>
              <button
                type="button"
                onClick={() => setPrintTab('question_bank')}
                className={`rounded-lg px-4 py-2 text-xs sm:text-sm font-semibold transition-colors ${
                  printTab === 'question_bank'
                    ? 'bg-[#0F5C7A] text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                প্রশ্ন ব্যাংক (সেট ও কপি)
              </button>
            </div>
          </div>

          {printTab === 'markaz_center' ? (
            <MarkazPrintSection
              allPapers={markazGeneratedPapers}
              onExportPdf={handleMarkazExportPdf}
              onMarkAsPrinted={handleMarkazMarkAsPrinted}
            />
          ) : (
            <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
                প্রশ্ন ব্যাংক প্রিন্ট — মারহালা ও পাড়া গ্রুপ ভিত্তিক সেট
              </h1>
              <p className="text-sm text-slate-500 mt-1">
                মারকায অনুযায়ী প্রশ্ন ব্যাংক থেকে কয়টি প্রশ্নসেট প্রিন্ট করবেন তা নির্ধারণ করুন; প্রিন্ট শেষে প্রতিটি সেটে প্রিন্ট স্ট্যাটাস ও মারকাযভিত্তিক হিসাব দেখাবে।
              </p>
            </div>
            {allPapers.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={triggerBankAllPrint}
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 px-4 py-2 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Printer className="w-4 h-4" />
                  <span>সকল সেট একসাথে প্রিন্ট ({toBanglaDigits(allPapers.length)})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setBatchModalOpen(true)}
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 px-4 py-2 rounded-lg transition-colors whitespace-nowrap"
                >
                  <FileDown className="w-4 h-4" />
                  <span>সকল সেট PDF ({toBanglaDigits(allPapers.length)})</span>
                </button>
              </div>
            )}
          </div>

          {printNotice && (
            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 flex-shrink-0" />
                <span>{printNotice}</span>
              </div>
              <button
                type="button"
                onClick={() => setPrintNotice(null)}
                className="text-xs font-semibold text-emerald-800 hover:underline"
              >
                ঠিক আছে
              </button>
            </div>
          )}

          {/* Multi-Set Print Selector from Question Bank */}
          {allPapers.length > 0 && (
            <section className="bg-white border border-teal-200 rounded-xl p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Printer className="w-4 h-4 text-teal-700" />
                  <span>প্রশ্ন ব্যাংক থেকে নির্ধারিত সংখ্যক প্রশ্নসেট প্রিন্ট করুন</span>
                </h2>
                <span className="text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 px-2.5 py-0.5 rounded-full tabular-nums">
                  মোট সেট: {toBanglaDigits(bulkMatchingPool.length)}টি (অপ্রিন্টকৃত:{' '}
                  {toBanglaDigits(bulkUnprintedCount)}টি)
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">মারহালা</label>
                  <select
                    value={bulkMarhala}
                    onChange={(e) => {
                      setBulkMarhala(e.target.value);
                      setBulkParaGroup('');
                    }}
                    className="w-full px-2.5 py-2 text-xs sm:text-sm bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="">সকল মারহালা</option>
                    {marhalaData.map((m) => (
                      <option key={m.name} value={m.name}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    পাড়া গ্রুপ
                  </label>
                  <select
                    value={bulkParaGroup}
                    onChange={(e) => setBulkParaGroup(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs sm:text-sm bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="">সকল পাড়া গ্রুপ</option>
                    {bulkParaOptions.map((pg) => (
                      <option key={pg} value={pg}>
                        পাড়া {pg}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    জোন (থানা)
                  </label>
                  <select
                    value={bulkZone}
                    onChange={(e) => {
                      setBulkZone(e.target.value);
                      setBulkMarkazCode('');
                      setBulkCustomMarkaz('');
                    }}
                    className="w-full px-2.5 py-2 text-xs sm:text-sm bg-white border border-slate-300 rounded-lg"
                  >
                    {markazData.map((z) => (
                      <option key={z.name} value={z.name}>
                        {z.name}
                      </option>
                    ))}
                    <option value="অন্যান্য">অন্যান্য</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">মারকায</label>
                  {bulkZone === 'অন্যান্য' ? (
                    <input
                      type="text"
                      value={bulkCustomMarkaz}
                      onChange={(e) => setBulkCustomMarkaz(e.target.value)}
                      placeholder="মারকাযের নাম..."
                      className="w-full px-2.5 py-2 text-xs sm:text-sm bg-white border border-slate-300 rounded-lg"
                    />
                  ) : (
                    <select
                      value={bulkMarkazCode}
                      onChange={(e) => setBulkMarkazCode(e.target.value)}
                      className="w-full px-2.5 py-2 text-xs sm:text-sm bg-white border border-slate-300 rounded-lg"
                    >
                      <option value="">মারকায বেছে নিন</option>
                      {bulkAvailableMarkazes.map((m) => (
                        <option key={m.code} value={m.code}>
                          {m.code} - {m.name}
                        </option>
                      ))}
                      <option value="অন্যান্য">অন্যান্য (নিজে লিখুন)</option>
                    </select>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    কয়টি প্রশ্নসেট?
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={Math.max(1, bulkMatchingPool.length)}
                    value={bulkSetCount}
                    onChange={(e) =>
                      setBulkSetCount(
                        Math.max(
                          1,
                          Math.min(
                            Math.max(1, bulkMatchingPool.length),
                            parseInt(e.target.value || '1', 10) || 1
                          )
                        )
                      )
                    }
                    className="w-full px-2.5 py-2 text-xs sm:text-sm bg-white border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    প্রতি সেটে কপি
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={bulkCopiesPerSet}
                    onChange={(e) =>
                      setBulkCopiesPerSet(
                        Math.max(1, Math.min(100, parseInt(e.target.value || '1', 10) || 1))
                      )
                    }
                    className="w-full px-2.5 py-2 text-xs sm:text-sm bg-white border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
              </div>

              {(bulkZone === 'অন্যান্য' || bulkMarkazCode === 'অন্যান্য') && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {bulkZone === 'অন্যান্য' && (
                    <input
                      type="text"
                      value={bulkCustomZone}
                      onChange={(e) => setBulkCustomZone(e.target.value)}
                      placeholder="থানা ভিত্তিক জোনের নাম লিখুন..."
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                    />
                  )}
                  {bulkZone !== 'অন্যান্য' && bulkMarkazCode === 'অন্যান্য' && (
                    <input
                      type="text"
                      value={bulkCustomMarkaz}
                      onChange={(e) => setBulkCustomMarkaz(e.target.value)}
                      placeholder="মারকাযের নাম লিখুন..."
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                    />
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={preferUnprinted}
                    onChange={(e) => setPreferUnprinted(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                  />
                  <span>আগে প্রিন্ট না হওয়া (অপ্রিন্টকৃত) প্রশ্নসেট আগে নির্বাচন করুন</span>
                </label>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={selectedBulkSets.length === 0}
                    onClick={() => {
                      const { finalName } = resolveBulkMarkaz();
                      if (!finalName || finalName === 'অনির্ধারিত মারকায') {
                        setPrintNotice('PDF এক্সপোর্টের আগে একটি মারকায নির্বাচন করুন অথবা নাম লিখুন।');
                        return;
                      }
                      setMultiPdfModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 disabled:opacity-40 border border-teal-200 px-3.5 py-2 rounded-lg"
                  >
                    <Copy className="w-4 h-4" />
                    <span>
                      PDF ({toBanglaDigits(selectedBulkSets.length)} সেট ×{' '}
                      {toBanglaDigits(safeBulkCopies)})
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={selectedBulkSets.length === 0}
                    onClick={triggerBankMultiPrint}
                    className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 px-4 py-2 rounded-lg"
                  >
                    <Printer className="w-4 h-4" />
                    <span>
                      প্রিন্ট করুন ({toBanglaDigits(selectedBulkSets.length)} টি সেট)
                    </span>
                  </button>
                </div>
              </div>
            </section>
          )}

          {/* List Filters */}
          {allPapers.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-3.5 grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={listSearch}
                  onChange={(e) => setListSearch(e.target.value)}
                  placeholder="মারকায, জোন বা শিরোনাম খুঁজুন..."
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>
              <select
                value={listMarhalaFilter}
                onChange={(e) => {
                  setListMarhalaFilter(e.target.value);
                  setListParaFilter('');
                }}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
              >
                <option value="">সকল মারহালা</option>
                {marhalaData.map((m) => (
                  <option key={m.name} value={m.name}>
                    {m.name}
                  </option>
                ))}
              </select>
              <select
                value={listParaFilter}
                onChange={(e) => setListParaFilter(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
              >
                <option value="">সকল পাড়া গ্রুপ</option>
                {availablePrintParaGroups.map((pg) => (
                  <option key={pg} value={pg}>
                    পাড়া {pg}
                  </option>
                ))}
              </select>
              <select
                value={listPrintStatusFilter}
                onChange={(e) =>
                  setListPrintStatusFilter(e.target.value as 'all' | 'printed' | 'unprinted')
                }
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
              >
                <option value="all">সকল প্রিন্ট স্ট্যাটাস</option>
                <option value="unprinted">শুধু অপ্রিন্টকৃত</option>
                <option value="printed">শুধু প্রিন্ট হয়েছে</option>
              </select>
            </div>
          )}

          {allPapers.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-slate-500 text-sm">
              এখনো কোনো সংরক্ষিত প্রশ্নপত্র নেই। প্রথমে নতুন প্রশ্নপত্র তৈরি করুন।
            </div>
          ) : groupedQuestionSets.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-slate-500 text-sm">
              ফিল্টারের সাথে মিলে এমন কোনো প্রশ্নসেট পাওয়া যায়নি।
            </div>
          ) : (
            <div className="space-y-4">
              {groupedQuestionSets.map((group) => {
                const printedInGroup = group.items.filter(
                  (it) => (printStatsMap.get(it.id)?.totalPrints || 0) > 0
                ).length;
                return (
                  <section
                    key={group.key}
                    className="bg-white border border-slate-200 rounded-xl overflow-hidden"
                  >
                    <header className="px-4 sm:px-6 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <FolderOpen className="w-4 h-4 text-teal-700" />
                        <h2 className="text-sm font-bold text-slate-900">
                          {group.marhala} — পাড়া {group.paraGroup}
                        </h2>
                      </div>
                      <div className="flex items-center gap-2 tabular-nums text-xs font-semibold">
                        <span className="text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full">
                          প্রিন্ট হয়েছে: {toBanglaDigits(printedInGroup)} /{' '}
                          {toBanglaDigits(group.items.length)}
                        </span>
                      </div>
                    </header>
                    <div className="divide-y divide-slate-100">
                      {group.items.map((item) => {
                        const stats = printStatsMap.get(item.id);
                        const isPrinted = (stats?.totalPrints || 0) > 0;
                        return (
                          <button
                            key={item.id}
                            onClick={() => onSelectPaper(item)}
                            className="w-full text-left px-4 sm:px-6 py-3.5 hover:bg-teal-50/40 transition-colors flex flex-col gap-2"
                          >
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <h3 className="text-sm sm:text-base font-semibold text-slate-900 truncate">
                                    {item.examTitle ? `${item.examTitle} — ` : ''}
                                    {item.madrasaName || item.madrasa}
                                  </h3>
                                  {isPrinted ? (
                                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full tabular-nums">
                                      <CheckCircle2 className="w-3 h-3" />
                                      প্রিন্ট হয়েছে · {toBanglaDigits(stats!.totalPrints)} বার (
                                      {toBanglaDigits(stats!.totalCopies)} কপি)
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-full">
                                      <Clock className="w-3 h-3" />
                                      অপ্রিন্টকৃত
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                                  জোন: {item.markaz} · {toBanglaDigits(item.quranQuestions.length)}{' '}
                                  টি কুরআন প্রশ্ন
                                </p>
                              </div>
                              <span className="text-xs font-semibold text-teal-700 whitespace-nowrap">
                                প্রিভিউ / প্রিন্ট →
                              </span>
                            </div>

                            {isPrinted && stats && stats.byMarkaz.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                <span className="text-slate-500 inline-flex items-center gap-1">
                                  <History className="w-3 h-3" />
                                  প্রিন্টকৃত মারকায:
                                </span>
                                {stats.byMarkaz.map((mk) => (
                                  <span
                                    key={`${mk.zone}_${mk.markazCode}_${mk.markazName}`}
                                    className="bg-sky-50 text-sky-900 border border-sky-200 px-2 py-0.5 rounded-md tabular-nums"
                                  >
                                    {mk.markazName} ({toBanglaDigits(mk.printCount)} বার ·{' '}
                                    {toBanglaDigits(mk.totalCopies)} কপি)
                                  </span>
                                ))}
                              </div>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </section>
                );
              })}
            </div>
          )}
            </>
          )}
        </div>
      </>
    );
  }

  // ============== SINGLE QUESTION SET VIEW ==============
  const singleStats = printStatsMap.get(paper.id);

  return (
    <>
      {isBatchModalOpen && (
        <Suspense fallback={null}>
          <BatchPdfModal papers={allPapers} onClose={() => setBatchModalOpen(false)} />
        </Suspense>
      )}
      {singleCopiesModalOpen && resolvedPrintPaper && (
        <Suspense fallback={null}>
          <BatchPdfModal
            papers={expandedCopiesForPdf}
            onClose={() => setSingleCopiesModalOpen(false)}
            onExportComplete={() => {
              const updated = recordPrintEntries([
                {
                  paperId: paper.id,
                  zone: resolvedPrintPaper.markaz,
                  markazCode: resolvedPrintPaper.madrasa,
                  markazName: resolvedPrintPaper.madrasaName,
                  copies: safeCopyCount,
                  method: 'pdf_export',
                },
              ]);
              setPrintHistory(updated);
              setPrintNotice(
                `✓ এই প্রশ্নসেটটি "${resolvedPrintPaper.madrasaName}"-এর জন্য ${toBanglaDigits(safeCopyCount)} কপি PDF এক্সপোর্ট হয়েছে।`
              );
            }}
          />
        </Suspense>
      )}
      <div className="space-y-5 max-w-4xl mx-auto">
        {/* Toolbar (hidden on print) */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-4 py-3">
          <div className="flex items-center gap-2">
            <button
              onClick={onBack}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 px-3 py-2 rounded-lg transition-colors whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>তালিকায় ফিরুন</span>
            </button>

            {onOpenPrintCenter && (
              <button
                type="button"
                onClick={onOpenPrintCenter}
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#0F5C7A] bg-sky-50 hover:bg-sky-100 border border-sky-200 px-3 py-2 rounded-lg transition-colors whitespace-nowrap"
              >
                <Printer className="w-4 h-4" />
                <span>সবগুলো একসাথে প্রিন্ট</span>
              </button>
            )}

            {allPapers.length > 1 && (
              <select
                value={paper.id}
                onChange={(e) => {
                  const chosen = allPapers.find((p) => p.id === e.target.value);
                  if (chosen) onSelectPaper(chosen);
                }}
                className="hidden sm:block text-sm border border-slate-300 rounded-lg px-2.5 py-2 bg-white max-w-[260px] truncate"
              >
                {allPapers.map((p) => (
                  <option key={p.id} value={p.id}>
                    [{p.marhala} · {p.paraGroup}] {p.madrasaName || p.madrasa}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => onEdit(paper)}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-700 hover:text-slate-900 border border-slate-300 bg-white hover:bg-slate-50 px-3.5 py-2 rounded-lg transition-colors whitespace-nowrap"
            >
              <Pencil className="w-4 h-4" />
              <span>সম্পাদনা</span>
            </button>
            <button
              type="button"
              onClick={() => setSingleCopiesModalOpen(true)}
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 px-3.5 py-2 rounded-lg transition-colors whitespace-nowrap"
            >
              <Copy className="w-4 h-4" />
              <span>PDF ({toBanglaDigits(safeCopyCount)} কপি)</span>
            </button>
            <button
              onClick={handleSinglePrintClick}
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 px-4 py-2 rounded-lg transition-colors whitespace-nowrap"
            >
              <Printer className="w-4 h-4" />
              <span>প্রিন্ট ({toBanglaDigits(safeCopyCount)} কপি)</span>
            </button>
          </div>
        </div>

        {printNotice && (
          <div className="no-print p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 flex-shrink-0" />
              {printNotice}
            </span>
            <button
              type="button"
              onClick={() => setPrintNotice(null)}
              className="text-xs font-semibold text-emerald-800 hover:underline"
            >
              ঠিক আছে
            </button>
          </div>
        )}

        {/* Print-time Markaz & Copy Count Selector (no-print) */}
        <section className="no-print bg-white border border-teal-200 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900">
              প্রিন্ট সেটিংস — মারকায ও প্রিন্টের সংখ্যা নির্ধারণ
            </h2>
            <span className="text-[11px] font-semibold text-teal-800 bg-teal-50 border border-teal-200 px-2.5 py-0.5 rounded-full">
              {paper.marhala} · পাড়া {paper.paraGroup}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-4">
              <label className="block text-xs font-medium text-slate-600 mb-1">জোন (থানা)</label>
              <select
                value={printZone}
                onChange={(e) => {
                  setPrintZone(e.target.value);
                  setPrintMarkazCode('');
                  setCustomPrintMarkaz('');
                }}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                {markazData.map((z) => (
                  <option key={z.name} value={z.name}>
                    {z.name}
                  </option>
                ))}
                <option value="অন্যান্য">অন্যান্য (নিজে লিখুন)</option>
              </select>
            </div>

            <div className="sm:col-span-5">
              <label className="block text-xs font-medium text-slate-600 mb-1">
                মারকায (প্রিন্টে যা দেখাবে)
              </label>
              {printZone === 'অন্যান্য' ? (
                <input
                  type="text"
                  value={customPrintMarkaz}
                  onChange={(e) => setCustomPrintMarkaz(e.target.value)}
                  placeholder="মারকাযের নাম লিখুন..."
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              ) : (
                <select
                  value={printMarkazCode}
                  onChange={(e) => setPrintMarkazCode(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                >
                  <option value="">মারকায নির্বাচন করুন</option>
                  {availablePrintMarkazes.map((m) => (
                    <option key={m.code} value={m.code}>
                      {m.code} - {m.name}
                    </option>
                  ))}
                  <option value="অন্যান্য">অন্যান্য (নিজে লিখুন)</option>
                </select>
              )}
            </div>

            <div className="sm:col-span-3">
              <label className="block text-xs font-medium text-slate-600 mb-1">
                প্রিন্টের সংখ্যা (কপি)
              </label>
              <input
                type="number"
                min={1}
                max={500}
                value={copyCount}
                onChange={(e) =>
                  setCopyCount(Math.max(1, Math.min(500, parseInt(e.target.value || '1', 10) || 1)))
                }
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
          </div>

          {(printZone === 'অন্যান্য' || printMarkazCode === 'অন্যান্য') && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {printZone === 'অন্যান্য' && (
                <input
                  type="text"
                  value={customPrintZone}
                  onChange={(e) => setCustomPrintZone(e.target.value)}
                  placeholder="থানা ভিত্তিক জোনের নাম লিখুন..."
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                />
              )}
              {printZone !== 'অন্যান্য' && printMarkazCode === 'অন্যান্য' && (
                <input
                  type="text"
                  value={customPrintMarkaz}
                  onChange={(e) => setCustomPrintMarkaz(e.target.value)}
                  placeholder="মারকাযের নাম লিখুন..."
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                />
              )}
            </div>
          )}

          {/* Print History Summary inside Single Paper View */}
          <div className="pt-3 border-t border-slate-100 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-800 inline-flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-teal-700" />
                <span>এই প্রশ্নসেটের প্রিন্ট ইতিহাস</span>
              </span>
              {singleStats && singleStats.totalPrints > 0 ? (
                <span className="font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full tabular-nums">
                  ✓ মোট প্রিন্ট: {toBanglaDigits(singleStats.totalPrints)} বার (
                  {toBanglaDigits(singleStats.totalCopies)} কপি)
                </span>
              ) : (
                <span className="text-slate-500">এখনো প্রিন্ট করা হয়নি</span>
              )}
            </div>

            {singleStats && singleStats.byMarkaz.length > 0 && (
              <div className="flex flex-wrap gap-1.5 text-[11px]">
                {singleStats.byMarkaz.map((mk) => (
                  <span
                    key={`${mk.zone}_${mk.markazCode}_${mk.markazName}`}
                    className="bg-sky-50 text-sky-900 border border-sky-200 px-2.5 py-1 rounded-md tabular-nums"
                  >
                    <strong>{mk.markazName}</strong> ({mk.zone}) —{' '}
                    {toBanglaDigits(mk.printCount)} বার · {toBanglaDigits(mk.totalCopies)} কপি ·{' '}
                    শেষ: {formatDateTimeBn(mk.lastPrintedAtIso)}
                  </span>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Live Pre-Cut A5 Landscape Sheet (210mm × 147mm) */}
        {resolvedPrintPaper && (
          <>
            <div className="no-print overflow-x-auto pb-2">
              <QuestionPaperPrintView {...toQuestionPaperProps(resolvedPrintPaper)} />
            </div>
            <PrintPortal active={true}>
              <A5PrintBatch
                papers={Array.from({ length: Math.max(1, safeCopyCount) }, (_, idx) => ({
                  ...toQuestionPaperProps(resolvedPrintPaper),
                  id: `${resolvedPrintPaper.id || 'single'}_copy_${idx + 1}`,
                }))}
              />
            </PrintPortal>
          </>
        )}
      </div>
      {confirmPrintDialog}
    </>
  );
};

export default PrintablePaperView;
