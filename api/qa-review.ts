import { GoogleGenAI } from '@google/genai';

declare const process: { env: Record<string, string | undefined> };

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 15;
const userRequestTimestamps = new Map<string, number[]>();

function isRateLimited(uid: string): boolean {
  const now = Date.now();
  const prev = (userRequestTimestamps.get(uid) || []).filter(
    (ts) => now - ts < RATE_LIMIT_WINDOW_MS
  );
  if (prev.length >= RATE_LIMIT_MAX_REQUESTS) {
    userRequestTimestamps.set(uid, prev);
    return true;
  }
  prev.push(now);
  userRequestTimestamps.set(uid, prev);
  return false;
}

/**
 * Verifies a Firebase ID token against Google Identity Toolkit (zero firebase-admin bundle overhead).
 */
async function verifyFirebaseIdToken(req: any): Promise<string | null> {
  const authHeader = String(req.headers?.authorization || req.headers?.Authorization || '');
  if (!authHeader.startsWith('Bearer ')) return null;
  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken) return null;

  const firebaseApiKey =
    process.env.FIREBASE_API_KEY || process.env.VITE_FIREBASE_API_KEY;
  if (!firebaseApiKey) {
    throw new Error('FIREBASE_API_KEY not configured');
  }

  const verifyRes = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseApiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    }
  );
  if (!verifyRes.ok) return null;
  const data = (await verifyRes.json()) as { users?: Array<{ localId?: string }> };
  const uid = data.users?.[0]?.localId;
  return typeof uid === 'string' && uid.length > 0 ? uid : null;
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // W10: Require valid Firebase ID token & enforce per-user rate limit
  let uid: string | null = null;
  try {
    uid = await verifyFirebaseIdToken(req);
  } catch {
    return res.status(503).json({ error: 'Authentication service not configured' });
  }
  if (!uid) {
    return res.status(401).json({ error: 'Unauthorized: valid Firebase ID token required' });
  }
  if (isRateLimited(uid)) {
    return res.status(429).json({
      error: 'প্রতি মিনিটে সর্বোচ্চ ১৫টি অনুরোধ অনুমোদিত। অনুগ্রহ করে কিছুক্ষণ পর চেষ্টা করুন।',
    });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(503).json({ error: 'GEMINI_API_KEY not configured' });
  }

  const ai = new GoogleGenAI({ apiKey });
  const { mode, payload } = req.body || {};

  try {
    // ১. সন্দেহজনক ট্রিম যাচাই (Token-Index Selection only — never rewrite Arabic text)
    if (mode === 'trim_qa') {
      const items = Array.isArray(payload?.items) ? payload.items.slice(0, 15) : [];
      if (items.length === 0) return res.status(200).json({ results: [] });

      const prompt = `You are an expert Arabic Nahw, Waqf-Ibtida, and Qur'an Hifz exam QA reviewer.
Inspect each trimmed ayah item below. Each item provides:
- rangeKey
- tokens: array of Arabic words indexed 0..N
- startEndIndex: inclusive index where opening clue ends
- endStartIndex: inclusive index where closing clue starts

Check for:
1. Incomplete grammar (broken Mudaf-Mudaf Ilayhi, Mawsuf-Sifat, dangling particles like إلا/في/على/من/عن/إلى/حتى/ثم).
2. Awkward mid-sentence cut or ambiguous/repetitive closing fasila.
3. Never rewrite Arabic text. Return ONLY strict JSON array:
[{"rangeKey":"...","status":"ok"|"flagged","suggestedStartEndIndex":number|null,"suggestedEndStartIndex":number|null,"reasonBn":"সংক্ষিপ্ত বাংলা কারণ"}]

Items:
${JSON.stringify(items)}`;

      const response = await ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: prompt,
        config: { responseMimeType: 'application/json' },
      });

      const parsed = JSON.parse(response.text || '[]');
      return res.status(200).json({ results: parsed });
    }

    // ২. মারকায শেষে ১-ক্লিকে অডিট রিপোর্ট (শুধু বেনামি পরিসংখ্যান JSON — কোনো PII বা মারকাযের নাম নেই)
    if (mode === 'markaz_audit') {
      const metrics = payload?.metrics;
      if (!metrics) return res.status(400).json({ error: 'Missing metrics' });

      const prompt = `তুমি কুরআন পরীক্ষার (Policy v2.2) একজন QA অডিটর। নিচের বেনামি মারকায ব্যাচ পরিসংখ্যান বিশ্লেষণ করে সংক্ষিপ্ত, স্পষ্ট বাংলায় অডিট রিপোর্ট দাও।
আউটপুট অবশ্যই নিচের JSON ফরম্যাটে দেবে:
{
  "verdict": "প্রিন্টের জন্য প্রস্তুত" | "সতর্কতাসহ প্রস্তুত" | "পুনর্বিবেচনা প্রয়োজন",
  "summaryBn": "২-৩ বাক্যে সারসংক্ষেপ",
  "highlightsBn": ["ভালো দিক ১", "ভালো দিক ২"],
  "warningsBn": ["ঝুঁকি বা অসামঞ্জস্য (যদি থাকে)"],
  "actionBn": "করণীয় পরামর্শ"
}

Metrics JSON:
${JSON.stringify(metrics)}`;

      const response = await ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: prompt,
        config: { responseMimeType: 'application/json' },
      });

      const parsed = JSON.parse(response.text || '{}');
      return res.status(200).json({ report: parsed });
    }

    return res.status(400).json({ error: 'Invalid mode' });
  } catch (err: any) {
    const status = err?.status === 429 ? 429 : 500;
    console.error('QA API error:', status, err?.name || 'Error', err?.message || '');
    return res.status(status).json({
      error:
        status === 429
          ? 'ফ্রি টিয়ারের দৈনিক বা মিনিটের কোটা শেষ হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।'
          : 'QA Reviewer সংযোগে সমস্যা হয়েছে।',
    });
  }
}
