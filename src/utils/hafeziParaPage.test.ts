import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  HAFEZI_PARA_PAGE_RANGES,
  clampPageInPara,
  getHafeziParaPage,
  getHafeziParaPageFromOnline,
  getHafeziPrintPageFromPara,
  getHafeziTotalPagesInPara,
} from '../../utils/mushafDataStore';
import { parseBanglaOrEnglishInt } from '../../utils/surahData';
import type { MushafDataset } from '../../utils/mushafTypes';

describe('Single-source Hafezi Para/Page reverse lookup (610-page standard)', () => {
  const mushaf = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'data/mushaf_15line_full.json'), 'utf8')
  ) as MushafDataset;

  it('covers all 30 Paras contiguously across online 1–610 and print 2–611 with exact dataset parity', () => {
    expect(HAFEZI_PARA_PAGE_RANGES.length).toBe(30);
    expect(mushaf.pages.length).toBe(610);

    let expectedOnline = 1;
    for (const range of HAFEZI_PARA_PAGE_RANGES) {
      expect(range.startOnline).toBe(expectedOnline);
      expect(range.startPrint).toBe(range.startOnline + 1);
      expect(range.endPrint).toBe(range.endOnline + 1);
      expectedOnline = range.endOnline + 1;
    }
    expect(expectedOnline).toBe(611);

    // Every single one of the 610 pages in mushaf_15line_full.json must match exact juz_number & print_page
    for (const page of mushaf.pages) {
      const printPage = page.print_page ?? page.page_number + 1;
      const fromOnline = getHafeziParaPageFromOnline(page.page_number);
      const fromPrint = getHafeziParaPage(printPage);
      expect(fromOnline).not.toBeNull();
      expect(fromPrint).toEqual(fromOnline);
      expect(fromOnline!.para).toBe(page.juz_number);
      expect(fromOnline!.onlinePage).toBe(page.page_number);
      expect(fromOnline!.printPage).toBe(printPage);
    }
  });

  it('passes full round-trip (para, pageInPara) -> printPage -> (para, pageInPara) across all 30 Paras', () => {
    for (const range of HAFEZI_PARA_PAGE_RANGES) {
      const total = range.endPrint - range.startPrint + 1;
      for (let pip = 1; pip <= total; pip++) {
        const printPage = getHafeziPrintPageFromPara(range.para, pip);
        expect(printPage).not.toBeNull();
        const rev = getHafeziParaPage(printPage!);
        expect(rev).not.toBeNull();
        expect(rev!.para).toBe(range.para);
        expect(rev!.pageInPara).toBe(pip);
        expect(rev!.totalPagesInPara).toBe(total);
        expect(rev!.onlinePage).toBe(printPage! - 1);
      }
      // Out-of-bounds pageInPara returns null
      expect(getHafeziPrintPageFromPara(range.para, total + 1)).toBeNull();
    }
  });

  it('matches known Hafezi boundary pages for Para 1, 7, 9, and 30 and rejects invalid inputs', () => {
    expect(getHafeziParaPage(2)).toMatchObject({ para: 1, pageInPara: 1, totalPagesInPara: 21, onlinePage: 1 });
    expect(getHafeziParaPage(22)).toMatchObject({ para: 1, pageInPara: 21, totalPagesInPara: 21, onlinePage: 21 });
    expect(getHafeziParaPage(123)).toMatchObject({ para: 7, pageInPara: 1, totalPagesInPara: 20, onlinePage: 122 });
    expect(getHafeziParaPage(128)).toMatchObject({ para: 7, pageInPara: 6, totalPagesInPara: 20, onlinePage: 127 });
    expect(getHafeziParaPage(142)).toMatchObject({ para: 7, pageInPara: 20, totalPagesInPara: 20, onlinePage: 141 });
    expect(getHafeziParaPage(163)).toMatchObject({ para: 9, pageInPara: 1, totalPagesInPara: 20, onlinePage: 162 });
    expect(getHafeziParaPage(179)).toMatchObject({ para: 9, pageInPara: 17, totalPagesInPara: 20, onlinePage: 178 });
    expect(getHafeziParaPage(182)).toMatchObject({ para: 9, pageInPara: 20, totalPagesInPara: 20, onlinePage: 181 });
    expect(getHafeziParaPage(587)).toMatchObject({ para: 30, pageInPara: 1, totalPagesInPara: 25, onlinePage: 586 });
    expect(getHafeziParaPage(611)).toMatchObject({ para: 30, pageInPara: 25, totalPagesInPara: 25, onlinePage: 610 });

    expect(getHafeziParaPage(1)).toBeNull();
    expect(getHafeziParaPage(612)).toBeNull();
    expect(getHafeziParaPageFromOnline(0)).toBeNull();
    expect(getHafeziParaPageFromOnline(611)).toBeNull();
    expect(getHafeziPrintPageFromPara(0, 1)).toBeNull();
    expect(getHafeziPrintPageFromPara(31, 1)).toBeNull();
  });

  it('parses Bengali and English numerals cleanly and clamps page-in-Para across Para 1, 7, 29, 30', () => {
    expect(parseBanglaOrEnglishInt('৭')).toBe(7);
    expect(parseBanglaOrEnglishInt('25')).toBe(25);
    expect(parseBanglaOrEnglishInt('১৯')).toBe(19);
    expect(parseBanglaOrEnglishInt(' ০৮ ')).toBe(8);
    expect(parseBanglaOrEnglishInt('')).toBeNull();
    expect(parseBanglaOrEnglishInt('abc')).toBeNull();
    expect(parseBanglaOrEnglishInt('7.5')).toBeNull();
    expect(parseBanglaOrEnglishInt('-3')).toBeNull();

    expect(getHafeziTotalPagesInPara(1)).toBe(21);
    expect(getHafeziTotalPagesInPara(7)).toBe(20);
    expect(getHafeziTotalPagesInPara(29)).toBe(24);
    expect(getHafeziTotalPagesInPara(30)).toBe(25);
    expect(getHafeziTotalPagesInPara(0)).toBe(0);

    expect(clampPageInPara(1, 25)).toBe(21);
    expect(clampPageInPara(7, 25)).toBe(20);
    expect(clampPageInPara(29, 25)).toBe(24);
    expect(clampPageInPara(30, 30)).toBe(25);
    expect(clampPageInPara(7, 0)).toBe(1);
    expect(clampPageInPara(7, null)).toBeNull();

    // 3-way sync check: (Para + PageInPara) -> printPage -> (Para + PageInPara)
    const para7Page19Print = getHafeziPrintPageFromPara(7, 19);
    expect(para7Page19Print).toBe(141);
    expect(getHafeziParaPage(para7Page19Print!)).toMatchObject({
      para: 7,
      pageInPara: 19,
      onlinePage: 140,
      printPage: 141,
    });
  });
});
