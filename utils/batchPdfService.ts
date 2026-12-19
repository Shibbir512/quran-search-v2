import React from 'react';
import { createRoot } from 'react-dom/client';
import PaperSheetContent, { type PrintablePaperLike } from '../components/PaperSheetContent';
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
  let centerIdx = 1;
  grouped.forEach((groupPapers, markazName) => {
    const slug = sanitizeFileSlug(markazName);
    const subParts = Math.ceil(groupPapers.length / chunkSize);
    for (let s = 0; s < groupPapers.length; s += chunkSize) {
      const slice = groupPapers.slice(s, s + chunkSize);
      const partNum = Math.floor(s / chunkSize) + 1;
      const partSuffix = subParts > 1 ? `_Part${partNum}` : '';
      chunks.push({
        chunkIndex: chunks.length,
        fileName: `Quran_Exam_Center_${String(centerIdx).padStart(2, '0')}_${slug}${partSuffix}.pdf`,
        label: `${markazName}${subParts > 1 ? ` (অংশ ${partNum})` : ''}`,
        papers: slice,
      });
    }
    centerIdx++;
  });

  return chunks;
}

async function waitForRenderAndFonts(container: HTMLElement): Promise<void> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready;
  }
  const imgs = Array.from(container.querySelectorAll('img'));
  await Promise.all(
    imgs.map((img) =>
      img.complete
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            img.onload = () => resolve();
            img.onerror = () => resolve();
          })
    )
  );
  await new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  );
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

  // Printable area inside A4 portrait (210mm x 297mm) matching @page margin: 12mm 14mm
  const MARGIN_X_MM = 14;
  const MARGIN_Y_MM = 12;
  const PRINTABLE_W_MM = 210 - MARGIN_X_MM * 2; // 182mm
  const PRINTABLE_H_MM = 297 - MARGIN_Y_MM * 2; // 273mm
  const CAPTURE_WIDTH_PX = 688; // ~182mm at 96dpi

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
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4',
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
        mountEl.style.width = `${CAPTURE_WIDTH_PX}px`;
        mountEl.style.backgroundColor = '#ffffff';
        mountEl.style.padding = '2px';
        host.appendChild(mountEl);

        const root = createRoot(mountEl);
        root.render(React.createElement(PaperSheetContent, { paper }));

        await waitForRenderAndFonts(mountEl);

        const canvas = await html2canvas(mountEl, {
          scale: 2,
          useCORS: true,
          backgroundColor: '#ffffff',
          logging: false,
          width: CAPTURE_WIDTH_PX,
          windowWidth: 1024,
        });

        root.unmount();
        host.removeChild(mountEl);

        const totalImgHeightMm = (canvas.height * PRINTABLE_W_MM) / canvas.width;

        if (totalImgHeightMm <= PRINTABLE_H_MM) {
          if (hasAddedFirstPdfPage) pdf.addPage();
          hasAddedFirstPdfPage = true;
          const imgData = canvas.toDataURL('image/jpeg', 0.92);
          pdf.addImage(
            imgData,
            'JPEG',
            MARGIN_X_MM,
            MARGIN_Y_MM,
            PRINTABLE_W_MM,
            totalImgHeightMm,
            undefined,
            'FAST'
          );
        } else {
          // Slice tall paper cleanly across consecutive A4 pages
          const sliceHeightPx = Math.floor((PRINTABLE_H_MM * canvas.width) / PRINTABLE_W_MM);
          let yOffsetPx = 0;

          while (yOffsetPx < canvas.height) {
            const currentSlicePx = Math.min(sliceHeightPx, canvas.height - yOffsetPx);
            const sliceCanvas = document.createElement('canvas');
            sliceCanvas.width = canvas.width;
            sliceCanvas.height = currentSlicePx;
            const ctx = sliceCanvas.getContext('2d');
            if (ctx) {
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(0, 0, sliceCanvas.width, sliceCanvas.height);
              ctx.drawImage(
                canvas,
                0,
                yOffsetPx,
                canvas.width,
                currentSlicePx,
                0,
                0,
                canvas.width,
                currentSlicePx
              );
            }
            const sliceHeightMm = (currentSlicePx * PRINTABLE_W_MM) / canvas.width;
            if (hasAddedFirstPdfPage) pdf.addPage();
            hasAddedFirstPdfPage = true;
            const sliceData = sliceCanvas.toDataURL('image/jpeg', 0.92);
            pdf.addImage(
              sliceData,
              'JPEG',
              MARGIN_X_MM,
              MARGIN_Y_MM,
              PRINTABLE_W_MM,
              sliceHeightMm,
              undefined,
              'FAST'
            );
            sliceCanvas.width = 0;
            sliceCanvas.height = 0;
            yOffsetPx += currentSlicePx;
          }
        }

        // Explicitly release canvas memory before next paper
        canvas.width = 0;
        canvas.height = 0;

        overallCompleted++;
        progress.overallCompleted = overallCompleted;
        callbacks.onProgress({ ...progress });

        // Yield to event loop so browser UI stays responsive
        await new Promise((r) => setTimeout(r, 8));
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
