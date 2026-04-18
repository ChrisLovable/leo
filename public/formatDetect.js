/**
 * Post-STT: detect whether the user asked for email, WhatsApp, or letter format
 * from spoken phrases (plus explicit "in X format"). Used after accurate STT.
 * @param {string} text
 * @returns {"email"|"whatsapp"|"letter"|null}
 */
export function detectRequestedFormatFromTranscript(text) {
  const s = String(text || "");
  if (!s.trim()) return null;

  const explicit = [
    { type: "email", re: /\bin\s+email\s+format\b/i },
    { type: "email", re: /\bas\s+an\s+email\b/i },
    { type: "whatsapp", re: /\bin\s+whatsapp\s+format\b/i },
    { type: "letter", re: /\bin\s+letter\s+format\b/i },
  ];
  for (const { type, re } of explicit) {
    if (re.test(s)) return type;
  }

  /** @type {Record<string, string[]>} */
  const groups = {
    email: [
      "write an email",
      "send an email",
      "mail this to",
      "email to",
      "subject line",
      "formal email",
      "business email",
      "skryf 'n e-pos",
      'skryf n e-pos',
      "stuur 'n e-pos",
      'stuur n e-pos',
      "stuur e-pos",
      "e-pos aan",
      "e-pos na",
    ],
    whatsapp: [
      "send a whatsapp",
      "whatsapp message",
      "whatsapp this to",
      "casual message",
      "short message",
      "text this",
      "stuur 'n whatsapp",
      'stuur n whatsapp',
      "stuur whatsapp",
      "los 'n whatsapp",
      'los n whatsapp',
    ],
    letter: [
      "write a letter",
      "formal letter",
      "business letter",
      "complaint letter",
      "application letter",
      "cover letter",
      "skryf 'n brief",
      'skryf n brief',
      "stuur 'n brief",
      'stuur n brief',
      "formele brief",
      "besigheidsbrief",
      "aansoekbrief",
      "klagbrief",
    ],
  };

  const lower = s.toLowerCase();
  let best = /** @type {{ idx: number; type: string; pri: number } | null} */ (null);
  const tiePri = { letter: 3, email: 2, whatsapp: 1 };

  for (const [type, phrases] of Object.entries(groups)) {
    for (const phrase of phrases) {
      const idx = lower.indexOf(phrase.toLowerCase());
      if (idx < 0) continue;
      const pri = tiePri[type] ?? 0;
      if (!best || idx < best.idx || (idx === best.idx && pri > best.pri)) {
        best = { idx, type, pri };
      }
    }
  }

  return best ? /** @type {"email"|"whatsapp"|"letter"} */ (best.type) : null;
}
