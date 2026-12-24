import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { PrintablePaperLike } from '../components/PaperSheetContent';
import { QuestionPaperPrintView } from '../src/components/QuestionPaperPrintView';
import { loadRequiredPrintFonts, waitForPrintAssets } from '../src/utils/printAssets';
import { toQuestionPaperProps } from './paperPrintAdapter';
import { validatePapersBeforePrint } from './printValidation';
import type { PaperInput } from './questionService';

export type BatchChunkMode = 'fixed' | 'by_markaz';

export interface PdfExportChunk {
  chunkIndex: number;
  fileName: string;
  label: string;
  papers: Array<PrintablePaperLike | PaperInput>;
}

export interface BatchPdfProgress {
  status: 'running' | 'paused' | 'completed' | 'cancelled' | 'error';
  currentChunk: number;
  totalChunks: number;
  currentPaperInChunk: number;
  chunkTotalPapers: number;
  overallCompleted: number;
  overallTotal: number;
  currentFileName: string;
  exportedFiles: string[];
  errorMessage?: string;
}

function sanitizeFileSlug(text: string): string {
  // Keep ASCII alphanumeric and replace spaces/non-ASCII safely; fallback to hash if purely non-ASCII
  const ascii = text
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[^a-zA-Z0-9_\-]/g, '');
  if (ascii.length >= 2) return ascii.slice(0, 40);
  // Deterministic short code for Bengali markaz names
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  }
  return `Center_${hash.toString(36)}`;
}

/**
 * Splits papers into safe export chunks (50/100 per PDF, or grouped by Exam Center/Markaz).
 */
export function buildPdfExportChunks(
  papers: Array<PrintablePaperLike | PaperInput>,
  options: {
    mode: BatchChunkMode;
    chunkSize?: number;
    filePrefix?: string;
  }
): PdfExportChunk[] {
  const chunkSize = Math.min(100, Math.max(1, options.chunkSize ?? 50));
  const prefix = options.filePrefix || 'Quran_Exam_Batch';
  const padWidth = Math.max(3, String(papers.length).length);

  if (papers.length === 0) return [];

  if (options.mode === 'fixed') {
    const chunks: PdfExportChunk[] = [];
    for (let i = 0; i < papers.length; i += chunkSize) {
      const slice = papers.slice(i, i + chunkSize);
      const fromNum = String(i + 1).padStart(padWidth, '0');
      const toNum = String(i + slice.length).padStart(padWidth, '0');
      chunks.push({
        chunkIndex: chunks.length,
        fileName: `${prefix}_${fromNum}-${toNum}.pdf`,
        label: `প্রশ্নপত্র ${fromNum}–${toNum}`,
        papers: slice,
      });
    }
    return chunks;
  }

  // Group by Exam Center (Markaz), still capping each file at 100 papers to prevent OOM
  const grouped = new Map<string, Array<PrintablePaperLike | PaperInput>>();
  for (const p of papers) {
    const key = (p.markaz || 'Unknown_Center').trim();
    const list = grouped.get(key) || [];
    list.push(p);
    grouped.set(key, list);
  }

  const chunks: PdfExportChunk[] = [];
  const usedFileNames = new Set<string>();
  const ensureUniqueFileName = (baseName: string): string => {
    if (!usedFileNames.has(baseName)) {
      usedFileNames.add(baseName);
      return baseName;
    }
    const dotIdx = baseName.lastIndexOf('.');
    const stem = dotIdx > -1 ? baseName.slice(0, dotIdx) : baseName;
    const ext = dotIdx > -1 ? baseName.slice(dotIdx) : '';
    let counter = 2;
    let candidate = `${stem}_${counter}${ext}`;
    while (usedFileNames.has(candidate)) {
      counter++;
      candidate = `${stem}_${counter}${ext}`;
    }
    usedFileNames.add(candidate);
    return candidate;
  };

  let centerIdx = 1;
  grouped.forEach((groupPapers, markazName) => {
    const slug = sanitizeFileSlug(markazName);
    const subParts = Math.ceil(groupPapers.length / chunkSize);
    for (let s = 0; s < groupPapers.length; s += chunkSize) {
      const slice = groupPapers.slice(s, s + chunkSize);
      const partNum = Math.floor(s / chunkSize) + 1;
      const partSuffix = subParts > 1 ? `_Part${partNum}` : '';
      const rawName = `Quran_Exam_Center_${String(centerIdx).padStart(2, '0')}_${slug}${partSuffix}.pdf`;
      chunks.push({
        chunkIndex: chunks.length,
        fileName: ensureUniqueFileName(rawName),
        label: `${markazName}${subParts > 1 ? ` (অংশ ${partNum})` : ''}`,
        papers: slice,
      });
    }
    centerIdx++;
  });

  return chunks;
}

/**
 * Exports chunks sequentially, rendering only ONE paper offscreen at a time
 * and immediately releasing DOM + canvas memory so 3,000 papers never crash the browser.
 */
export async function exportPdfChunksSequentially(
  chunks: PdfExportChunk[],
  callbacks: {
    onProgress: (progress: BatchPdfProgress) => void;
    shouldPause?: () => boolean;
    shouldCancel?: () => boolean;
  }
): Promise<BatchPdfProgress> {
  // Hard pre-export validation: refuse to export any paper with missing/fallback Arabic text
  const allPapersToCheck = chunks.flatMap((c) => c.papers);
  const validation = validatePapersBeforePrint(allPapersToCheck);
  if (!validation.valid) {
    const errorProgress: BatchPdfProgress = {
      status: 'error',
      currentChunk: 0,
      totalChunks: chunks.length,
      currentPaperInChunk: 0,
      chunkTotalPapers: 0,
      overallCompleted: 0,
      overallTotal: allPapersToCheck.length,
      currentFileName: '',
      exportedFiles: [],
      errorMessage: validation.summaryBn,
    };
    callbacks.onProgress(errorProgress);
    return errorProgress;
  }

  const [{ jsPDF }, html2canvasMod] = await Promise.all([
    import('jspdf'),
    import('html2canvas'),
  ]);
  const html2canvas = html2canvasMod.default;

  const overallTotal = chunks.reduce((acc, c) => acc + c.papers.length, 0);
  const exportedFiles: string[] = [];
  let overallCompleted = 0;

  const progress: BatchPdfProgress = {
    status: 'running',
    currentChunk: 0,
    totalChunks: chunks.length,
    currentPaperInChunk: 0,
    chunkTotalPapers: 0,
    overallCompleted: 0,
    overallTotal,
    currentFileName: '',
    exportedFiles,
  };

  callbacks.onProgress({ ...progress });

  // Pre-cut A5 Landscape sheet (210mm x 148mm; container 210mm x 147mm with 0 margin)
  const SHEET_W_MM = 210;
  const SHEET_H_MM = 147;
  const CAPTURE_WIDTH_PX = 794; // 210mm at 96dpi
  const CAPTURE_HEIGHT_PX = 556; // 147mm at 96dpi

  // Offscreen host container (reused cleanly for one paper at a time)
  const host = document.createElement('div');
  host.style.position = 'fixed';
  host.style.left = '-99999px';
  host.style.top = '0';
  host.style.width = `${CAPTURE_WIDTH_PX}px`;
  host.style.backgroundColor = '#ffffff';
  host.style.zIndex = '-1';
  host.style.pointerEvents = 'none';
  document.body.appendChild(host);

  try {
    for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
      const chunk = chunks[cIdx];
      progress.currentChunk = cIdx + 1;
      progress.chunkTotalPapers = chunk.papers.length;
      progress.currentPaperInChunk = 0;
      progress.currentFileName = chunk.fileName;

      const pdf = new jsPDF({
        orientation: 'landscape',
        unit: 'mm',
        format: [210, 148],
        compress: true,
      });

      let hasAddedFirstPdfPage = false;

      for (let pIdx = 0; pIdx < chunk.papers.length; pIdx++) {
        if (callbacks.shouldCancel?.()) {
          progress.status = 'cancelled';
          callbacks.onProgress({ ...progress });
          return progress;
        }

        while (callbacks.shouldPause?.()) {
          if (progress.status !== 'paused') {
            progress.status = 'paused';
            callbacks.onProgress({ ...progress });
          }
          await new Promise((r) => setTimeout(r, 150));
          if (callbacks.shouldCancel?.()) {
            progress.status = 'cancelled';
            callbacks.onProgress({ ...progress });
            return progress;
          }
        }

        if (progress.status === 'paused') {
          progress.status = 'running';
        }

        const paper = chunk.papers[pIdx];
        progress.currentPaperInChunk = pIdx + 1;
        callbacks.onProgress({ ...progress });

        const mountEl = document.createElement('div');
        mountEl.className = 'is-html2canvas-export';
        mountEl.style.width = `${CAPTURE_WIDTH_PX}px`;
        mountEl.style.height = `${CAPTURE_HEIGHT_PX}px`;
        mountEl.style.backgroundColor = '#ffffff';
        host.appendChild(mountEl);

        const root = createRoot(mountEl);
        flushSync(() => {
          root.render(React.createElement(QuestionPaperPrintView, toQuestionPaperProps(paper)));
        });

        await loadRequiredPrintFonts();
        await waitForPrintAssets(mountEl);

        // W9: Detect & reject sheets overflowing A5 Landscape 147mm height (556px at 96dpi)
        const sheetEl = mountEl.querySelector('.tanjim-a5-sheet') as HTMLElement | null;
        const innerEl = mountEl.querySelector('.content-layer') as HTMLElement | null;
        const frameInnerEl = mountEl.querySelector('.frame-inner') as HTMLElement | null;
        const OVERFLOW_TOLERANCE_PX = 4;
        const sheetOverflow =
          sheetEl !== null && sheetEl.scrollHeight > CAPTURE_HEIGHT_PX + OVERFLOW_TOLERANCE_PX;
        const contentOverflow =
          innerEl !== null &&
          frameInnerEl !== null &&
          frameInnerEl.clientHeight > 0 &&
          innerEl.scrollHeight > frameInnerEl.clientHeight + OVERFLOW_TOLERANCE_PX;
        if (sheetOverflow || contentOverflow) {
          root.unmount();
          host.removeChild(mountEl);
          throw new Error(
            `প্রশ্নপত্র #${pIdx + 1} (${paper.madrasaName || paper.markaz || 'অজানা মারকায'}) A5 Landscape পৃষ্ঠার ১৪৭মিমি উচ্চতা অতিক্রম করেছে। অনুগ্রহ করে প্রশ্ন সংখ্যা বা আরবি লাইন সংক্ষিপ্ত করুন।`
          );
        }

        const canvas = await html2canvas(mountEl, {
          scale: 2,
          useCORS: true,
          backgroundColor: '#ffffff',
          logging: false,
          width: CAPTURE_WIDTH_PX,
          height: CAPTURE_HEIGHT_PX,
          windowWidth: 1024,
        });

        root.unmount();
        host.removeChild(mountEl);

        if (hasAddedFirstPdfPage) pdf.addPage([210, 148], 'landscape');
        hasAddedFirstPdfPage = true;
        const imgData = canvas.toDataURL('image/jpeg', 0.94);
        pdf.addImage(imgData, 'JPEG', 0, 0, SHEET_W_MM, SHEET_H_MM, undefined, 'FAST');

        // Explicitly release canvas memory before next paper
        canvas.width = 0;
        canvas.height = 0;

        overallCompleted++;
        progress.overallCompleted = overallCompleted;
        callbacks.onProgress({ ...progress });

        // Yield via requestAnimationFrame so browser UI stays responsive on 100-300+ page exports
        await new Promise<void>((resolve) => {
          if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
            window.requestAnimationFrame(() => resolve());
          } else {
            setTimeout(() => resolve(), 8);
          }
        });
      }

      pdf.save(chunk.fileName);
      exportedFiles.push(chunk.fileName);
      progress.exportedFiles = [...exportedFiles];
      callbacks.onProgress({ ...progress });

      // Brief pause between chunk file downloads
      await new Promise((r) => setTimeout(r, 120));
    }

    progress.status = 'completed';
    callbacks.onProgress({ ...progress });
    return progress;
  } catch (err) {
    progress.status = 'error';
    progress.errorMessage = err instanceof Error ? err.message : String(err);
    callbacks.onProgress({ ...progress });
    return progress;
  } finally {
    if (host.parentNode) {
      host.parentNode.removeChild(host);
    }
  }
}

/**
 * Safe wrapper for MarkazPrintSection: splits papers into 50-paper PDF files,
 * exports sequentially via jsPDF + html2canvas, and reports live (done, total) progress.
 */
export async function exportPapersInSafeChunks(
  papers: Array<PrintablePaperLike | PaperInput>,
  onProgress: (done: number, total: number) => void,
  options: { chunkSize?: number; filePrefix?: string } = {}
): Promise<BatchPdfProgress> {
  const safeChunkSize = Math.min(50, Math.max(1, options.chunkSize ?? 50));
  const chunks = buildPdfExportChunks(papers, {
    mode: 'fixed',
    chunkSize: safeChunkSize,
    filePrefix: options.filePrefix || 'Quran_Exam_Markaz',
  });
  return exportPdfChunksSequentially(chunks, {
    onProgress: (p) => onProgress(p.overallCompleted, p.overallTotal),
  });
}
