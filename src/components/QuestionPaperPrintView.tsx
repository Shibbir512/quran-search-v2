import React, { useEffect, useRef } from 'react';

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
  examEdition?: string;       // যেমন: "২৩তম"
  hijriYear?: string;         // যেমন: "১৪৪৮"
  gregorianYear?: string;     // যেমন: "২০২৬"
  markaz?: string;
  marhala: string;            // যেমন: "৩০ পারা", "২০ পারা", "১০ পারা"
  paraGroup: string;          // যেমন: "প্রযোজ্য নয়", "১–১০"
  questions: QuestionItem[];  // ক. তিলাওয়াতের ৩টি প্রশ্ন
  tajweedQuestions: string[]; // খ. তাজবীদ সংক্রান্ত প্রশ্ন
  masalaQuestions: string[];  // গ. দোয়া ও মাসআলা
}

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
function toBnDigits(value: string | number): string {
  return String(value).replace(/\d/g, (d) => BN_DIGITS[Number(d)]);
}

function cleanArabic(text: string): string {
  return text
    .replace(/["“”'‘’]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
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
      let size = 14.8; // ~11pt, A5 ল্যান্ডস্কেপ ১৮৬ মিমি প্রস্থের জন্য
      el.style.fontSize = `${size}px`;
      while (el.scrollWidth > el.clientWidth && size > 9.5) {
        size -= 0.35;
        el.style.fontSize = `${size.toFixed(1)}px`;
      }
    };

    fit();
    if (document.fonts?.ready) {
      document.fonts.ready.then(fit);
    }
  }, [startClean, endClean]);

  return (
    <p ref={ref} dir="rtl" lang="ar" className="tanjim-q-arabic">
      {startClean} <span className="tanjim-gap">-----</span> {endClean} -
    </p>
  );
}

export const QuestionPaperPrintView: React.FC<QuestionPaperProps> = ({
  logoUrl = `${import.meta.env.BASE_URL}tanjim-logo.png`,
  examEdition = '২৩তম',
  hijriYear = '১৪৪৮',
  gregorianYear = '২০২৬',
  markaz = 'দারুল উলুম দত্তপাড়া মাদরাসা, দত্তপাড়া, নরসিংদী সদর, নরসিংদী',
  marhala,
  paraGroup,
  questions,
  tajweedQuestions,
  masalaQuestions,
}) => {
  const examTitle = `${examEdition} কেন্দ্রীয় পরীক্ষা ${hijriYear} হিজরী, ${gregorianYear} ঈসাব্দ-এর প্রশ্নপত্র`;

  return (
    <article className="tanjim-a5-sheet">
      {/* হেডার: বামে মনোগ্রাম লোগো, মাঝখানে ১ম ছবির শিরোনাম (কোনো বিসমিল্লাহ নেই) */}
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
          <span className="tanjim-exam-pill">{examTitle}</span>
        </div>

        <p className="tanjim-meta-line">
          <strong>মারকায:</strong> {markaz}
        </p>
        <p className="tanjim-meta-line">
          <strong>বিভাগ:</strong> হিফযুল কুরআন,&nbsp;&nbsp;&nbsp;
          <strong>মারহালা:</strong> {marhala},&nbsp;&nbsp;&nbsp;
          <strong>পারা গ্রুপ:</strong> {paraGroup}
        </p>
      </header>

      {/* ক. পবিত্র কুরআন মাজীদ থেকে তিলাওয়াত (সূরার নাম ছাড়া) */}
      <section className="tanjim-section">
        <h2 className="tanjim-section-title">ক. পবিত্র কুরআন মাজীদ থেকে তিলাওয়াত</h2>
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

      {/* খ. তাজবীদ সংক্রান্ত প্রশ্ন */}
      {tajweedQuestions.length > 0 && (
        <section className="tanjim-section">
          <h2 className="tanjim-section-title">খ. তাজবীদ সংক্রান্ত প্রশ্ন</h2>
          <ul className="tanjim-text-list">
            {tajweedQuestions.map((item, idx) => (
              <li key={idx}>
                <span className="tanjim-num">{toBnDigits(idx + 1)}.</span>
                {item}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* গ. দোয়া ও মাসআলা (শেষে কোনো স্বাক্ষর বা তারিখ থাকবে না) */}
      {masalaQuestions.length > 0 && (
        <section className="tanjim-section">
          <h2 className="tanjim-section-title">গ. দোয়া ও মাসআলা</h2>
          <ul className="tanjim-text-list">
            {masalaQuestions.map((item, idx) => (
              <li key={idx}>
                <span className="tanjim-num">{toBnDigits(idx + 1)}.</span>
                {item}
              </li>
            ))}
          </ul>
        </section>
      )}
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
