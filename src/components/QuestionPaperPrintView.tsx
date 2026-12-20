import React, { useEffect, useRef } from 'react';
import { dedupeRepeatedArabicPrefix, normalizeArabicWordWhitespace } from '../../utils/arabicTrim';
import { TANJIM_LOGO_DATA_URI } from '../utils/printAssets';
import { CornerOrnaments } from './CornerOrnaments';

export interface QuestionItem {
  number: number;    // ১, ২, ৩
  surahNo: number;   // কেবল সূরার নম্বর (সূরার নাম থাকবে না)
  ayahRange: string; // যেমন: "26-30" বা "২৬-৩০"
  pageNo: number;    // যেমন: 154
  startText: string; // শুরুর অংশ
  endText: string;   // শেষের অংশ
}

export interface QuestionPaperProps {
  logoUrl?: string;           // public/tanjim-logo.png
  examEdition?: string;       // যেমন: "২৪তম"
  hijriYear?: string;         // যেমন: "১৪৪৮"
  gregorianYear?: string;     // যেমন: "২০২৭"
  markaz?: string;
  marhala: string;            // যেমন: "৩০ পারা", "২০ পারা", "১০ পারা"
  paraGroup: string;          // যেমন: "প্রযোজ্য নয়", "১–১০"
  questions: QuestionItem[];  // ক. তিলাওয়াতের ৩টি প্রশ্ন
  tajweedQuestions: string[]; // খ. তাজবীদ সংক্রান্ত প্রশ্ন
  masalaQuestions: string[];  // গ. মাসায়েল
}

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
function toBnDigits(value: string | number): string {
  return String(value).replace(/\d/g, (d) => BN_DIGITS[Number(d)]);
}

function cleanArabic(text: string): string {
  const cleaned = normalizeArabicWordWhitespace(text.replace(/["“”'‘’]/g, ''));
  return dedupeRepeatedArabicPrefix(cleaned);
}

function AutoFitArabicLine({
  startText,
  endText,
}: {
  startText: string;
  endText: string;
}) {
  const ref = useRef<HTMLParagraphElement>(null);
  const startClean = cleanArabic(startText);
  const endClean = cleanArabic(endText);

  useEffect(() => {
    const fit = () => {
      const el = ref.current;
      if (!el) return;
      let size = 16; // AlQuran IndoPak A5 ল্যান্ডস্কেপ ইনার ফ্রেমের জন্য
      el.style.fontSize = `${size}px`;
      while (el.scrollWidth > el.clientWidth && size > 9.5) {
        size -= 0.35;
        el.style.fontSize = `${size.toFixed(1)}px`;
      }
    };

    fit();
    let active = true;
    if (document.fonts?.ready) {
      document.fonts.ready.then(() => {
        if (active) fit();
      });
    }
    return () => {
      active = false;
    };
  }, [startClean, endClean]);

  return (
    <p ref={ref} dir="rtl" lang="ar" className="tanjim-q-arabic">
      {startClean} <span className="tanjim-gap">-----</span> {endClean} -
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

  return (
    <article className="tanjim-a5-sheet">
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
            <section>
              <h2 className="sec-title sec-title-row">
                <span className="sec-title-left">ক. পবিত্র কুরআন মাজীদ থেকে তিলাওয়াত</span>
                <span className="sec-title-marks">মান: ১০০</span>
              </h2>
              {questions.slice(0, 3).map((q) => (
                <div key={q.number} className="tanjim-question-item">
                  <div className="tanjim-q-meta">
                    <strong>{toBnDigits(q.number)} নং প্রশ্ন:</strong>
                    <span>সূরা নং: {toBnDigits(q.surahNo)}</span>
                    <span>আয়াত নং: {toBnDigits(q.ayahRange)}</span>
                    <span>পৃষ্ঠা নং: {toBnDigits(q.pageNo)}</span>
                  </div>
                  <AutoFitArabicLine startText={q.startText} endText={q.endText} />
                </div>
              ))}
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
      <QuestionPaperPrintView key={idx} {...paper} />
    ))}
  </div>
);
