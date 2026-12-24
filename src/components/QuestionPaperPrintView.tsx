import React, { useEffect, useRef } from 'react';
import {
  dedupeRepeatedArabicPrefix,
  normalizeArabicTanwinForDisplay,
  normalizeArabicWordWhitespace,
} from '../../utils/arabicTrim';
import { loadRequiredPrintFonts, TANJIM_LOGO_DATA_URI } from '../utils/printAssets';
import { CornerOrnaments } from './CornerOrnaments';

export interface QuestionItem {
  number: number;      // ১, ২, ৩
  surahNo: number;     // কেবল সূরার নম্বর (সূরার নাম থাকবে না)
  surahLabel?: string; // একাধিক সূরার ক্ষেত্রে (যেমন: "2, 3")
  ayahRange: string;   // যেমন: "26-30" বা "২৬-৩০"
  pageNo: number;      // যেমন: 154
  pageLabel?: string;  // একাধিক পৃষ্ঠার ক্ষেত্রে (যেমন: "23-24")
  startText: string;   // শুরুর অংশ (বা সংক্ষিপ্ত না হলে পূর্ণ আয়াত)
  endText: string;     // শেষের অংশ (খালি থাকলে ----- দেখাবে না)
  isTrimmed?: boolean; // true হলে মাঝখানে ----- দেখাবে
}

export interface QuestionPaperProps {
  id?: string;                // স্টেবল React key-এর জন্য
  logoUrl?: string;           // inline base64 Data URI
  examEdition?: string;       // যেমন: "২৪তম"
  hijriYear?: string;         // যেমন: "১৪৪৮"
  gregorianYear?: string;     // যেমন: "২০২৭"
  markaz?: string;
  marhala: string;            // যেমন: "৩০ পারা", "২০ পারা", "১০ পারা"
  paraGroup: string;          // যেমন: "প্রযোজ্য নয়", "১–১০"
  questions: QuestionItem[];  // ক. তিলাওয়াতের প্রশ্নসমূহ
  tajweedQuestions: string[]; // খ. তাজবীদ সংক্রান্ত প্রশ্ন
  masalaQuestions: string[];  // গ. মাসায়েল
}

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
function toBnDigits(value: string | number): string {
  return String(value).replace(/\d/g, (d) => BN_DIGITS[Number(d)]);
}

function cleanArabic(text: string): string {
  const cleaned = normalizeArabicWordWhitespace(
    normalizeArabicTanwinForDisplay(text.replace(/["“”'‘’]/g, ''))
  );
  return dedupeRepeatedArabicPrefix(cleaned);
}

function AutoFitArabicLine({
  startText,
  endText,
  isTrimmed,
}: {
  startText: string;
  endText: string;
  isTrimmed?: boolean;
}) {
  const ref = useRef<HTMLParagraphElement>(null);
  const startClean = cleanArabic(startText);
  const endClean = cleanArabic(endText);
  const showGap = Boolean(endClean) && isTrimmed !== false;

  useEffect(() => {
    const MIN_READABLE_PX = 10.5;
    const el = ref.current;
    if (!el) return;

    const fit = () => {
      const node = ref.current;
      if (!node) return;
      let size = 16; // AlQuran IndoPak A5 ল্যান্ডস্কেপ ইনার ফ্রেমের জন্য
      node.style.whiteSpace = 'nowrap';
      node.style.fontSize = `${size}px`;
      while (node.scrollWidth > node.clientWidth && size > MIN_READABLE_PX) {
        size -= 0.35;
        node.style.fontSize = `${Math.max(MIN_READABLE_PX, size).toFixed(1)}px`;
      }
      // Enforce readable minimum floor: wrap cleanly instead of clipping or shrinking illegibly
      if (node.scrollWidth > node.clientWidth) {
        node.style.whiteSpace = 'normal';
        node.style.lineHeight = '1.5';
      } else {
        node.style.lineHeight = '';
      }
    };

    el.setAttribute('data-autofit-pending', 'true');
    fit();

    let active = true;
    const done = () => {
      if (!active) return;
      fit();
      ref.current?.setAttribute('data-autofit-pending', 'false');
      ref.current?.setAttribute('data-autofit-done', 'true');
    };

    if (typeof document !== 'undefined' && document.fonts) {
      loadRequiredPrintFonts().then(done).catch(done);
    } else {
      done();
    }

    return () => {
      active = false;
    };
  }, [startClean, endClean, showGap]);

  return (
    <p
      ref={ref}
      dir="rtl"
      lang="ar"
      data-autofit-pending="true"
      className="tanjim-q-arabic"
    >
      {showGap ? (
        <>
          {startClean} <span className="tanjim-gap">-----</span> {endClean} -
        </>
      ) : (
        startClean
      )}
    </p>
  );
}

export const QuestionPaperPrintView: React.FC<QuestionPaperProps> = ({
  logoUrl = TANJIM_LOGO_DATA_URI,
  examEdition = '২৪তম',
  hijriYear = '১৪৪৮',
  gregorianYear = '২০২৭',
  markaz = '',
  marhala,
  paraGroup,
  questions,
  tajweedQuestions,
  masalaQuestions,
}) => {
  const examTitle = `${examEdition} কেন্দ্রীয় পরীক্ষা ${hijriYear} হিজরী, ${gregorianYear} ঈসাব্দ-এর প্রশ্নপত্র`;
  const hasBottomOral = tajweedQuestions.length > 0 || masalaQuestions.length > 0;
  const isCompact =
    questions.length > 3 || tajweedQuestions.length + masalaQuestions.length > 8;

  return (
    <article className={`tanjim-a5-sheet${isCompact ? ' tanjim-density-compact' : ''}`}>
      <div className="frame-outer">
        <div className="frame-inner">
          <CornerOrnaments />

          <img src={logoUrl} className="watermark" alt="" aria-hidden="true" />

          <div className="content-layer">
            {/* হেডার: খাঁটি সাদা-কালো, কোনো বিসমিল্লাহ নেই */}
            <header className="tanjim-header">
              <div className="tanjim-brand-table">
                <div className="tanjim-brand-logo-cell">
                  <img src={logoUrl} alt="তানযীম লোগো" className="tanjim-logo" />
                </div>
                <div className="tanjim-brand-text-cell">
                  <h1 className="tanjim-org-name">তানযীমুল মাদারিসিল কাওমিয়া নরসিংদী</h1>
                  <p className="tanjim-org-subtitle">(নরসিংদী জেলা কওমী মাদরাসা পরিষদ)</p>
                </div>
              </div>

              <div className="tanjim-pill-wrap">
                <span className="tanjim-exam-pill">
                  <span className="tanjim-exam-pill-text">{examTitle}</span>
                </span>
              </div>

              <p className="tanjim-meta-line">
                <strong>মারকায:</strong> {markaz}
              </p>
              <p className="tanjim-meta-line">
                <strong>বিভাগ:</strong> হিফযুল কুরআন,&nbsp;&nbsp;&nbsp;
                <strong>মারহালা:</strong> {marhala},&nbsp;&nbsp;&nbsp;
                <strong>পারা গ্রুপ:</strong> {paraGroup},&nbsp;&nbsp;&nbsp;
                <strong>পূর্ণমান:</strong> ২০০
              </p>
            </header>

            {/* ক. পবিত্র কুরআন মাজীদ থেকে তিলাওয়াত (সূরার নাম ছাড়া) */}
            <section className="tanjim-quran-section">
              <h2 className="sec-title sec-title-row">
                <span className="sec-title-left">ক. পবিত্র কুরআন মাজীদ থেকে তিলাওয়াত</span>
                <span className="sec-title-marks">মান: ১০০</span>
              </h2>
              <div className="tanjim-questions-list">
                {questions.map((q) => (
                  <div key={q.number} className="tanjim-question-item">
                    <div className="tanjim-q-meta">
                      <strong>{toBnDigits(q.number)} নং প্রশ্ন:</strong>
                      <span>সূরা নং: {toBnDigits(q.surahLabel ?? q.surahNo)}</span>
                      <span>আয়াত নং: {toBnDigits(q.ayahRange)}</span>
                      <span>পৃষ্ঠা নং: {toBnDigits(q.pageLabel ?? q.pageNo)}</span>
                    </div>
                    <AutoFitArabicLine
                      startText={q.startText}
                      endText={q.endText}
                      isTrimmed={q.isTrimmed}
                    />
                  </div>
                ))}
              </div>
            </section>

            {/* খ ও গ: পাশাপাশি ২ কলাম, শেষে কোনো স্বাক্ষর বা তারিখ নেই */}
            {hasBottomOral && (
              <div className="bottom-grid">
                <div className="bottom-col-left">
                  <h2 className="oral-title sec-title-row">
                    <span className="sec-title-left">খ. তাজবীদ সংক্রান্ত প্রশ্ন</span>
                    <span className="sec-title-marks">মান: ৫০</span>
                  </h2>
                  <ul className="tanjim-text-list">
                    {tajweedQuestions.map((item, idx) => (
                      <li key={idx}>
                        <span className="tanjim-num">{toBnDigits(idx + 1)}.</span>
                        {item}
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="bottom-col-right">
                  <h2 className="oral-title sec-title-row">
                    <span className="sec-title-left">গ. মাসায়েল</span>
                    <span className="sec-title-marks">মান: ৫০</span>
                  </h2>
                  <ul className="tanjim-text-list">
                    {masalaQuestions.map((item, idx) => (
                      <li key={idx}>
                        <span className="tanjim-num">{toBnDigits(idx + 1)}.</span>
                        {item}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </article>
  );
};

export const A5PrintBatch: React.FC<{ papers: QuestionPaperProps[] }> = ({
  papers,
}) => (
  <div className="tanjim-print-container">
    {papers.map((paper, idx) => (
      <QuestionPaperPrintView
        key={paper.id || `a5_${idx}_${paper.markaz || ''}_${paper.questions[0]?.pageNo ?? 0}`}
        {...paper}
      />
    ))}
  </div>
);
