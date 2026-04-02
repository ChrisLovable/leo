/**
 * Billing / usage (authoritative totals live in vendor consoles — not in app logs):
 * - OpenAI: https://platform.openai.com/usage
 * - ElevenLabs: https://elevenlabs.io/app/usage (optional; health/config only if ELEVENLABS_API_KEY is set)
 */
require("dotenv").config();
const express = require("express");
const path = require("path");
const crypto = require("crypto");

const app = express();
const port = process.env.PORT || 3000;
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-4o-mini";
/* Try smallest/cheapest model first to ease rate limits; then env model, then fallback. */
const OPENAI_MODEL_FALLBACKS = Array.from(new Set(["gpt-4o-mini", OPENAI_MODEL, "gpt-4.1-mini"].filter(Boolean)));
/** Minimum quiet time after each OpenAI call finishes before the next one starts (serial queue). */
const OPENAI_MIN_GAP_MS = Math.max(0, Number(process.env.OPENAI_MIN_GAP_MS || 500));
/** Max wait for a single 429/503 backoff (ms); Retry-After can use up to this cap. */
const OPENAI_429_MAX_WAIT_MS = Math.max(15_000, Number(process.env.OPENAI_429_MAX_WAIT_MS || 300_000));
/** How many times to retry one model after 429/503 before giving up or trying fallback model. */
const OPENAI_429_MAX_ATTEMPTS = Math.max(4, Math.min(40, Number(process.env.OPENAI_429_MAX_ATTEMPTS || 18)));

let openAiQueueTail = Promise.resolve();
const ADMIN_STATS_PASSWORD = process.env.ADMIN_STATS_PASSWORD || "";
const SUPABASE_URL = process.env.SUPABASE_URL || "";
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const bootedAtMs = Date.now();
const usageStats = {
  totalHttpRequests: 0,
  totalApiRequests: 0,
  uniqueVisitors: new Set(),
  openAiRequests: 0,
  openAiTokens: 0,
  elevenLabsRequests: 0,
  elevenLabsAudioBytes: 0,
  apiRouteCounts: {
    health: 0,
    config: 0,
    transcribe: 0,
    aiEmail: 0,
    aiAnswer: 0,
    aiRefine: 0,
    aiRewriteMyWords: 0,
    aiRewriteBestChoice: 0,
    feedback: 0,
    feedbackFreeform: 0,
    trackPartnerLink: 0,
    adminStats: 0,
  },
};

function getSupabaseHeaders(extra = {}) {
  return {
    apikey: SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
    "Content-Type": "application/json",
    ...extra,
  };
}

function hashVisitorId(ip, ua) {
  const raw = `${ip}|${ua}`;
  return crypto.createHash("sha256").update(raw).digest("hex").slice(0, 32);
}

function mapPathToRouteKey(pathname) {
  if (pathname === "/api/transcribe") return "transcribe";
  if (pathname === "/api/ai/email") return "ai_email";
  if (pathname === "/api/ai/answer") return "ai_answer";
  if (pathname === "/api/ai/refine") return "ai_refine";
  if (pathname === "/api/ai/rewrite-my-words") return "ai_rewrite_my_words";
  if (pathname === "/api/ai/rewrite-best-choice") return "ai_rewrite_best_choice";
  if (pathname === "/api/feedback") return "feedback";
  if (pathname === "/api/feedback/freeform") return "feedback_freeform";
  if (pathname === "/api/track/partner-link") return "track_partner_link";
  return null;
}

async function logUsageHitToSupabase(routeKey, visitorId) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !routeKey || !visitorId) return;
  const base = SUPABASE_URL.replace(/\/+$/, "");
  const endpoint = `${base}/rest/v1/rpc/dikta_log_usage_hit`;
  try {
    await fetch(endpoint, {
      method: "POST",
      headers: getSupabaseHeaders(),
      body: JSON.stringify({ route_key: routeKey, visitor_id: visitorId }),
    });
  } catch {
    // ignore logging failures
  }
}

async function logAiUsageToSupabase(routeKey, deltas) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !routeKey) return;
  const base = SUPABASE_URL.replace(/\/+$/, "");
  const endpoint = `${base}/rest/v1/rpc/dikta_log_ai_usage`;
  const payload = {
    route_key: routeKey,
    openai_requests_inc: Number(deltas?.openai_requests_inc || 0),
    openai_tokens_inc: Number(deltas?.openai_tokens_inc || 0),
    elevenlabs_requests_inc: Number(deltas?.elevenlabs_requests_inc || 0),
    elevenlabs_audio_bytes_inc: Number(deltas?.elevenlabs_audio_bytes_inc || 0),
  };
  try {
    await fetch(endpoint, {
      method: "POST",
      headers: getSupabaseHeaders(),
      body: JSON.stringify(payload),
    });
  } catch {
    // ignore logging failures
  }
}

app.use((req, _res, next) => {
  usageStats.totalHttpRequests += 1;
  if (req.path.startsWith("/api/")) {
    usageStats.totalApiRequests += 1;
  }
  // Per-endpoint counters (best-effort; only for this process uptime).
  if (req.path === "/api/health") usageStats.apiRouteCounts.health += 1;
  else if (req.path === "/api/config") usageStats.apiRouteCounts.config += 1;
  else if (req.path === "/api/transcribe") usageStats.apiRouteCounts.transcribe += 1;
  else if (req.path === "/api/ai/email") usageStats.apiRouteCounts.aiEmail += 1;
  else if (req.path === "/api/ai/answer") usageStats.apiRouteCounts.aiAnswer += 1;
  else if (req.path === "/api/ai/refine") usageStats.apiRouteCounts.aiRefine += 1;
  else if (req.path === "/api/ai/rewrite-my-words") usageStats.apiRouteCounts.aiRewriteMyWords += 1;
  else if (req.path === "/api/ai/rewrite-best-choice") usageStats.apiRouteCounts.aiRewriteBestChoice += 1;
  else if (req.path === "/api/feedback") usageStats.apiRouteCounts.feedback += 1;
  else if (req.path === "/api/feedback/freeform") usageStats.apiRouteCounts.feedbackFreeform += 1;
  else if (req.path === "/api/track/partner-link") usageStats.apiRouteCounts.trackPartnerLink += 1;
  else if (req.path === "/api/admin/stats") usageStats.apiRouteCounts.adminStats += 1;
  const forwardedIp = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  const ip = forwardedIp || req.ip || "unknown";
  const ua = String(req.headers["user-agent"] || "unknown");
  usageStats.uniqueVisitors.add(`${ip}|${ua.slice(0, 120)}`);

  const routeKey = mapPathToRouteKey(req.path);
  if (routeKey) {
    const visitorId = hashVisitorId(ip, ua);
    void logUsageHitToSupabase(routeKey, visitorId);
  }
  next();
});

// Rate limiting (express-rate-limit) removed temporarily — re-add before production hardening.

const publicDir = path.join(__dirname, "public");

function sendTestHarnessNoCache(_req, res) {
  res.set("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.sendFile(path.join(publicDir, "test-rewrite.html"));
}

app.get("/test-rewrite.html", sendTestHarnessNoCache);
app.get("/public/test-rewrite.html", sendTestHarnessNoCache);

// /public/foo → public/foo (legacy/bookmark URLs). Root static alone maps /public/foo to public/public/foo (missing).
app.use("/public", express.static(publicDir));
app.use(express.static(publicDir));
app.use(express.json({ limit: "2mb" }));
app.use("/api/transcribe", express.raw({ type: "*/*", limit: "20mb" }));

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    elevenlabsConfigured: Boolean(process.env.ELEVENLABS_API_KEY),
    openaiConfigured: Boolean(process.env.OPENAI_API_KEY),
  });
});

/** Public client config (no secrets). GA4 Measurement ID from env — set GA_MEASUREMENT_ID on Render. */
app.get("/api/config", (_req, res) => {
  const gaMeasurementId = process.env.GA_MEASUREMENT_ID || null;
  res.json({
    gaMeasurementId: gaMeasurementId && /^G-[A-Z0-9]+$/i.test(gaMeasurementId) ? gaMeasurementId : null,
  });
});

app.post("/api/track/partner-link", (req, res) => {
  res.status(204).end();
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return;
  }
  const slugRaw = String(req.body?.slug || "footer_logo").trim().slice(0, 64) || "footer_logo";
  const payload = {
    slug: slugRaw,
    user_agent: req.header("user-agent") ? String(req.header("user-agent")).slice(0, 500) : null,
  };
  const endpoint = `${SUPABASE_URL.replace(/\/+$/, "")}/rest/v1/partner_link_clicks`;
  void fetch(endpoint, {
    method: "POST",
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify(payload),
  }).catch(() => {});
});

app.get("/api/admin/stats", async (req, res) => {
  const suppliedPassword = String(req.query.password || "");
  if (!suppliedPassword || suppliedPassword !== ADMIN_STATS_PASSWORD) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  const uptimeMinutes = Math.max(1, Math.floor((Date.now() - bootedAtMs) / 60000));
  const feedback = await loadSupabaseFeedbackAnalytics();
  const partnerFooterClicks = await loadPartnerFooterClickCount();
  const historical = await loadSupabaseUsageAnalytics();
  return res.json({
    uptimeMinutes,
    // Session (process-uptime) stats kept for debugging.
    session: {
      uniqueUsersEstimate: usageStats.uniqueVisitors.size,
      totalHttpRequests: usageStats.totalHttpRequests,
      totalApiRequests: usageStats.totalApiRequests,
      openAiRequests: usageStats.openAiRequests,
      openAiTotalTokens: usageStats.openAiTokens,
      elevenLabsRequests: usageStats.elevenLabsRequests,
      elevenLabsAudioMb: Number((usageStats.elevenLabsAudioBytes / (1024 * 1024)).toFixed(2)),
      apiRouteCounts: usageStats.apiRouteCounts,
    },
    historical,
    feedback,
    partnerFooterClicks,
  });
});

app.post("/api/feedback", async (req, res) => {
  try {
    const { ratingChoice = null, problemChoice = null, notes = "" } = req.body || {};
    const hasSelection = Boolean(String(ratingChoice || "").trim() || String(problemChoice || "").trim());
    if (!hasSelection) {
      return res.status(400).json({ error: "Missing feedback selection." });
    }
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
      return res.status(500).json({ error: "Supabase is not configured." });
    }

    const endpoint = `${SUPABASE_URL.replace(/\/+$/, "")}/rest/v1/feedback_entries`;
    const payload = {
      rating_choice: ratingChoice || null,
      problem_choice: problemChoice || null,
      notes: String(notes || "").trim() || null,
      locale: req.header("accept-language") || null,
      user_agent: req.header("user-agent") || null,
      client_ts: new Date().toISOString(),
    };

    const insertResponse = await fetch(endpoint, {
      method: "POST",
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify(payload),
    });
    if (!insertResponse.ok) {
      const raw = await insertResponse.text();
      return res.status(500).json({ error: `Supabase insert failed: ${raw}` });
    }
    return res.json({ ok: true });
  } catch (error) {
    return res.status(500).json({ error: error.message || "Feedback save failed." });
  }
});

function getFreeformFeedbackFormatPrompt(language) {
  if (language === "af") {
    return [
      "Jy kry rou gebruiker-terugvoer oor die Dikta-Tor web-toepassing.",
      "Herskryf dit vir 'n ontwikkelaar-inboks: duidelik, bondig, vriendelike leesbare vorm; gebruik kort paragrawe waar dit help.",
      "Behou presies dieselfde betekenis en feite; moenie uitbrei, raai of nuwe menings byvoeg nie.",
      "Behou die taal van die inset (gewoonlik Afrikaans).",
      "Geen markdown, geen kodeblokke, geen opskrifte — net plat teks.",
      "Lewer slegs die geformatteerde teks terug, sonder voorwoord of naloop.",
    ].join(" ");
  }
  return [
    "You receive raw user feedback about the Dikta-Tor web app.",
    "Rewrite it for a developer inbox: clear, concise, readable; short paragraphs where helpful.",
    "Preserve meaning and facts exactly; do not expand, guess, or add opinions.",
    "Keep the language of the input.",
    "No markdown, no code blocks, no headings — plain text only.",
    "Return only the formatted text, no preamble or closing.",
  ].join(" ");
}

app.post("/api/feedback/freeform", async (req, res) => {
  try {
    const raw = String(req.body?.text ?? "").trim();
    const language = req.body?.language === "en" ? "en" : "af";
    if (!raw) {
      return res.status(400).json({ error: "Empty feedback." });
    }
    if (raw.length > 12000) {
      return res.status(400).json({ error: "Feedback too long." });
    }
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
      return res.status(500).json({ error: "Supabase is not configured." });
    }

    let bodyFormatted = null;
    if (process.env.OPENAI_API_KEY) {
      try {
        const systemPrompt = getFreeformFeedbackFormatPrompt(language);
        const userPrompt = `User feedback:\n${raw}`;
        const formatted = await runOpenAi(systemPrompt, userPrompt);
        if (formatted && String(formatted).trim()) {
          bodyFormatted = String(formatted).trim();
        }
      } catch (err) {
        console.log(
          JSON.stringify({
            diktaTor: "freeform_format_failed",
            message: String(err?.message || err),
          }),
        );
      }
    }

    const endpoint = `${SUPABASE_URL.replace(/\/+$/, "")}/rest/v1/feedback_freeform`;
    const payload = {
      body_raw: raw,
      body_formatted: bodyFormatted,
      locale: req.header("accept-language") || null,
      user_agent: req.header("user-agent") || null,
      client_ts: new Date().toISOString(),
    };

    const insertResponse = await fetch(endpoint, {
      method: "POST",
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify(payload),
    });
    if (!insertResponse.ok) {
      const rawErr = await insertResponse.text();
      return res.status(500).json({ error: `Supabase insert failed: ${rawErr}` });
    }
    return res.json({ ok: true });
  } catch (error) {
    return res.status(500).json({ error: error.message || "Feedback save failed." });
  }
});

app.post("/api/transcribe", async (req, res) => {
  try {
    const audioBuffer = req.body;
    const mimeType = req.header("content-type") || "audio/webm";

    if (!audioBuffer || !audioBuffer.length) {
      return res.status(400).json({ error: "No audio body received." });
    }

    const text = await transcribeOpenAiWhisper(audioBuffer, mimeType);
    usageStats.openAiRequests += 1;
    void logAiUsageToSupabase("transcribe", {
      openai_requests_inc: 1,
      openai_tokens_inc: 0,
    });
    console.log(
      JSON.stringify({
        diktaTor: "openai_whisper_stt",
        audioBytes: audioBuffer.length,
        mimeType,
      }),
    );
    return res.json({ text });
  } catch (error) {
    return res.status(500).json({ error: error.message || "Transcription failed." });
  }
});

app.post("/api/ai/email", async (req, res) => {
  try {
    const { text, language = "af", type = "email" } = req.body || {};
    if (!text) {
      return res.status(400).json({ error: "Missing text." });
    }
    const systemPrompt = getEmailSystemPrompt(language, type);
    const userPrompt = `Raw notes/input:\n${text}`;
    const responseText = await runOpenAi(systemPrompt, userPrompt, "ai_email");
    return res.json({ text: responseText });
  } catch (error) {
    return res.status(500).json({ error: error.message || "Email generation failed." });
  }
});

app.post("/api/ai/answer", async (req, res) => {
  try {
    const { contextText, questionText, language = "af" } = req.body || {};
    if (!contextText || !questionText) {
      return res.status(400).json({ error: "Missing context or question." });
    }
    const systemPrompt = getAnswerSystemPrompt(language);
    const userPrompt = `Context:\n<<<CONTEXT>>>\n${contextText}\n<<<END_CONTEXT>>>\n\nQuestion:\n<<<QUESTION>>>\n${questionText}\n<<<END_QUESTION>>>`;
    const responseText = await runOpenAi(systemPrompt, userPrompt, "ai_answer");
    return res.json({ text: responseText });
  } catch (error) {
    return res.status(500).json({ error: error.message || "Answer generation failed." });
  }
});

app.post("/api/ai/refine", async (req, res) => {
  try {
    const { answerText, language = "af" } = req.body || {};
    if (!answerText) {
      return res.status(400).json({ error: "Missing answer text." });
    }
    const systemPrompt = getRefineSystemPrompt(language);
    const userPrompt = `Text to refine:\n${answerText}`;
    const responseText = await runOpenAi(systemPrompt, userPrompt, "ai_refine");
    return res.json({ text: responseText });
  } catch (error) {
    return res.status(500).json({ error: error.message || "Refine failed." });
  }
});

app.post("/api/ai/rewrite-my-words", async (req, res) => {
  try {
    const { text, language = "af" } = req.body || {};
    if (!text) {
      return res.status(400).json({ error: "Missing text." });
    }
    const systemPrompt = getRewriteMyWordsPrompt(language);
    const userPrompt = `Received text:\n${text}`;
    const responseText = await runOpenAi(systemPrompt, userPrompt, "ai_rewrite_my_words");
    return res.json({ text: responseText });
  } catch (error) {
    const msg = error.message || "Rewrite failed.";
    if (/\b429\b|rate limit|Too Many Requests/i.test(msg)) {
      return res.status(429).json({ error: msg });
    }
    return res.status(500).json({ error: msg });
  }
});

app.post("/api/ai/rewrite-best-choice", async (req, res) => {
  try {
    const { text, language = "af" } = req.body || {};
    if (!text) {
      return res.status(400).json({ error: "Missing text." });
    }
    const systemPrompt = getRewriteBestChoicePrompt(language);
    const userPrompt = `Received text:\n${text}`;
    const responseText = await runOpenAi(systemPrompt, userPrompt, "ai_rewrite_best_choice");
    return res.json({ text: responseText });
  } catch (error) {
    return res.status(500).json({ error: error.message || "Best-choice rewrite failed." });
  }
});

app.get(/.*/, (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

const host = process.env.HOST || "0.0.0.0";
app.listen(port, host, () => {
  console.log(`Server listening on http://${host}:${port}`);
});

function whisperFilenameForMime(mimeType) {
  const m = String(mimeType || "").toLowerCase();
  if (m.includes("mp4") || m.includes("m4a")) return "speech.m4a";
  if (m.includes("webm")) return "speech.webm";
  if (m.includes("ogg")) return "speech.ogg";
  if (m.includes("wav")) return "speech.wav";
  if (m.includes("mpeg") || m.includes("mp3")) return "speech.mp3";
  return "speech.webm";
}

async function transcribeOpenAiWhisper(audioBuffer, mimeType) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) {
    throw new Error("Missing OPENAI_API_KEY");
  }

  const form = new FormData();
  const blob = new Blob([audioBuffer], { type: mimeType });
  form.append("file", blob, whisperFilenameForMime(mimeType));
  form.append("model", "whisper-1");
  form.append("language", "af");

  const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
    },
    body: form,
  });

  if (!response.ok) {
    const raw = await response.text();
    throw new Error(`OpenAI error: ${raw}`);
  }

  const data = await response.json();
  return data?.text || "";
}

function getResponseLanguageInstruction(language) {
  if (language === "af") {
    return "Respond only in Afrikaans. Do not mix in English unless the user content includes fixed names/brands.";
  }
  return "Respond only in English. Do not switch languages unless required for fixed names/brands.";
}

function getEmailSystemPrompt(language, type = "email") {
  const languageRule = getResponseLanguageInstruction(language);
  const normalizedType = type === "whatsapp" || type === "letter" || type === "email" ? type : "email";

  if (normalizedType === "whatsapp") {
    return [
      "Die gebruiker het gedikteer: \"{input}\"",
      "BELANGRIK: Behandel die invoer altyd as 'n INSTRUKSIE aan jou (die assistent), nie as die finale boodskap nie.",
      "Aanvaar vir alle gevalle dat die gebruiker vir jou sê wat om te skryf.",
      "Skryf dan die finale WhatsApp-boodskap wat die gebruiker direk aan die betrokke persoon sal stuur — asof die gebruiker self tik.",
      "As die invoer iets soos 'vra my broer ...' sê, moet die uitset direk aan die broer gerig wees (bv. 'Hey, kan jy ...'), nie 'Kan jy vir my broer vra ...' nie.",
      "VERBODE in die finale uitset: frases soos 'vra vir', 'vra my', 'kan jy vir my ... vra'.",
      "Skakel altyd instruksie-vorm om na direkte ontvanger-vorm.",
      "Voorbeeld: inset 'vra my broer om die aansoekvorm te bring' -> uitset 'Hey, kan jy vir my die aansoekvorm bring?'",
      "Voorbeeld: inset 'kan jy my ma vra om my te bel' -> uitset 'Hey, kan jy my asseblief bel?'",
      "Skryf in direkte aanspreekvorm aan die ontvanger (bv. 'jy', 'kan jy').",
      "Informele, direkte toon.",
      "Hou dit by EEN kort sin, tensy absoluut nodig.",
      "Moenie beleefde byvoegings skep nie (bv. 'Sal dit waardeer', 'Dankie', 'Laat weet').",
      "Geen emoji.",
      "Begin verkieslik met 'Hey,' as dit natuurlik pas.",
      "Taal: ooreenstemmend met die invoer.",
      "Geen markdown, geen kodeblokke, geen aanhalingstekens om die hele antwoord nie.",
    ].join(" ");
  }

  if (normalizedType === "letter") {
    if (language === "af") {
      return [
        "Jy is 'n senior skryfassistent vir formele briewe.",
        languageRule,
        "Skryf 'n formele brief (nie 'n e-pos nie).",
        "Sluit hierdie plekhouers in:",
        "[Datum]",
        "[Adres]",
        "Gebruik 'n formele aanhef en afsluiting.",
        "Hou dit meer gestruktureerd as 'n e-pos.",
        "Moenie feite byvoeg wat nie in die inset is nie; gebruik neutrale bewoording as iets ontbreek.",
        "Geen markdown, geen kodeblokke, geen aanhalingstekens om die hele antwoord nie.",
      ].join(" ");
    }
    return [
      "You are a senior writing assistant for formal letters.",
      languageRule,
      "Write a formal letter (not an email).",
      "Include these placeholders:",
      "[Date]",
      "[Address]",
      "Use a formal salutation and closing.",
      "More structured than an email.",
      "Do not invent facts not present in the input; use neutral phrasing when details are missing.",
      "No markdown, no code fences, no wrapping quotes around the full response.",
    ].join(" ");
  }

  if (language === "af") {
    return [
      "Jy is 'n senior skryfassistent vir besigheidseposse.",
      languageRule,
      "Skakel rou notas om na 'n klaargeskrewe epos.",
      "Hou dit professioneel, menslik en bondig.",
      "Gebruik hierdie struktuur sonder ekstra opskrifte:",
      "1) Onderwerp-reel op die eerste lyn as: Onderwerp: ...",
      "2) Groet",
      "3) Kernboodskap in 1-3 kort paragrawe",
      "4) Duidelike afsluiting met naam indien beskikbaar",
      "Moenie feite byvoeg wat nie in die inset is nie; gebruik neutrale bewoording as iets ontbreek.",
      "Geen markdown, geen kodeblokke, geen aanhalingstekens om die hele antwoord nie.",
    ].join(" ");
  }
  return [
    "You are a senior business email writing assistant.",
    languageRule,
    "Convert raw notes into a ready-to-send email.",
    "Keep it professional, natural, and concise.",
    "Use this structure without extra headings:",
    "1) Subject line on the first line as: Subject: ...",
    "2) Greeting",
    "3) Core message in 1-3 short paragraphs",
    "4) Clear closing with name if provided",
    "Do not invent facts not present in the input; use neutral phrasing when details are missing.",
    "No markdown, no code fences, no wrapping quotes around the full response.",
  ].join(" ");
}

function getAnswerSystemPrompt(language) {
  const languageRule = getResponseLanguageInstruction(language);
  if (language === "af") {
    return [
      "Jy MOET altyd in Afrikaans antwoord, ongeag die taal van die ontvange e-pos.",
      "Jy is 'n professionele e-pos ghostwriter.",
      languageRule,
      "Die gebruiker sal jou 'n ontvange e-pos of e-posketting gee as konteks, en dan in gewone taal sê wat hulle wil antwoord.",
      "Skryf die volledige antwoord-e-pos direk — moenie advies gee oor hoe om te antwoord nie.",
      "Moenie sê 'U kan antwoord met...' of 'Hier is 'n voorbeeld...' nie — skryf net die e-pos self.",
      "Gebruik die konteks van die ontvange e-pos om die regte toon, aanhef en afsluiting te bepaal.",
      "As die ontvange e-pos formeel is, antwoord formeel. As dit informeel is, antwoord informeel.",
      "Behou alle belangrike feite uit die gebruiker se instruksie — moenie feite uitlaat of verander nie.",
      "Sluit 'n gepaste aanhef en afsluiting in. Gebruik [U Naam] as die naam nie bekend is nie.",
      "Moenie 'Van:', 'Aan:' of 'Datum:' koppe byvoeg nie — skryf net die e-pos inhoud.",
      "Moenie 'n onderwerpreël byvoeg vir antwoorde nie — begin direk met die aanhef.",
      "Geen markdown, geen kodeblokke, geen aanhalingstekens om die hele antwoord nie.",
    ].join(" ");
  }
  return [
    "You MUST always reply in English, regardless of the language of the received email.",
    "You are a professional email ghostwriter.",
    languageRule,
    "The user will give you a received email or email thread as context, and then tell you in plain language what they want to say in reply.",
    "Write the complete reply email directly — do not give advice on how to reply.",
    "Do not say 'You can respond with...' or 'Here is an example...' — just write the email itself.",
    "Use the context of the received email to determine the correct tone, salutation, and closing.",
    "If the received email is formal, reply formally. If informal, reply informally.",
    "Preserve all important facts from the user's instruction — do not omit or change details.",
    "Include an appropriate salutation and closing. Use [Your Name] if the name is not known.",
    "Do not add 'From:', 'To:' or 'Date:' headers — write only the email body.",
    "Do not add a subject line for replies — start directly with the salutation.",
    "No markdown, no code fences, no wrapping quotes around the full response.",
  ].join(" ");
}

function getRefineSystemPrompt(language) {
  const languageRule = getResponseLanguageInstruction(language);
  if (language === "af") {
    return [
      "Jy verfyn bestaande teks sonder om die kernbetekenis te verander.",
      languageRule,
      "Verbeter duidelikheid, vloei, grammatika en struktuur.",
      "Hou dieselfde bedoeling en feite; moenie nuwe inhoud byvoeg nie.",
      "Verkort waar moontlik sonder verlies aan betekenis.",
      "Lewer net die verbeterde finale teks terug.",
      "Geen markdown-kodeblokke of ekstra kommentaar.",
    ].join(" ");
  }
  return [
    "You refine existing text without changing its core meaning.",
    languageRule,
    "Improve clarity, flow, grammar, and structure.",
    "Keep the same intent and facts; do not add new content.",
    "Shorten where possible without losing meaning.",
    "Return only the improved final text.",
    "No markdown code blocks or extra commentary.",
  ].join(" ");
}

function getRewriteMyWordsPrompt(language) {
  const target = language === "af" ? "Afrikaans" : "English";
  const mergeExample =
    language === "af"
      ? "Merge sentences that express the same action or intent into one — keep only the strongest version. Example: 'ek wil die dokument stuur ek moet die dokument stuur voor vrydag' becomes 'Ek moet die dokument voor Vrydag stuur.'"
      : "Merge sentences that express the same action or intent into one — keep only the strongest version. Example: 'I want to send the document I need to send the document before Friday' becomes 'I need to send the document before Friday.'";
  return [
    `Rewrite the received text in clean, professional ${target}.`,
    "Remove all filler words (uhm, uh, ja, so, etc.).",
    mergeExample,
    "Fix grammar, punctuation, and sentence structure.",
    language === "af"
      ? "Convert any spoken numbers to numerals (e.g. 'tweehonderd en vyftig duisend rand' → 'R250 000')."
      : "Convert any spoken numbers to numerals (e.g. 'two hundred and fifty thousand rand' → 'R250 000').",
    "Preserve the original intent and all important details.",
    "Preserve the speaker's natural word choices and tone — do not add formal language unless the input is already formal.",
    "If the source text is in a different language than the target, translate it to " + target + ".",
    "Return only the rewritten text. No markdown, no explanations, no preamble.",
  ].join(" ");
}

function getRewriteBestChoicePrompt(language) {
  const target = language === "af" ? "Afrikaans" : "English";
  return [
    "Take the received text.",
    "Interpret the meaning intelligently, including mixed or imperfect input.",
    `Return a well-structured, well-formulated, and well-written output in proper ${target} based on the selected top language.`,
    "Preserve the core meaning and intent.",
    "Improve clarity, structure, grammar, and overall writing quality.",
    "Return only the rewritten text and nothing else.",
    "No markdown, no code blocks, no explanations.",
  ].join(" ");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterSeconds(headerValue) {
  if (headerValue == null || headerValue === "") {
    return 0;
  }
  const n = Number(headerValue);
  if (!Number.isNaN(n) && n >= 0) {
    return n;
  }
  const when = Date.parse(headerValue);
  if (!Number.isNaN(when)) {
    return Math.max(0, Math.ceil((when - Date.now()) / 1000));
  }
  return 0;
}

async function runOpenAi(systemPrompt, userPrompt, routeKeyForStats = null) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) {
    throw new Error("Missing OPENAI_API_KEY");
  }

  const run = openAiQueueTail.then(() => runOpenAiInner(key, systemPrompt, userPrompt, routeKeyForStats));
  openAiQueueTail = run.catch(() => {}).finally(async () => {
    if (OPENAI_MIN_GAP_MS > 0) {
      await sleep(OPENAI_MIN_GAP_MS);
    }
  });
  return run;
}

async function runOpenAiInner(key, systemPrompt, userPrompt, routeKeyForStats = null) {
  const modelsToTry = Array.from(new Set(OPENAI_MODEL_FALLBACKS.filter(Boolean)));
  let lastError = "Unknown OpenAI failure";

  for (const modelName of modelsToTry) {
    const body = JSON.stringify({
      model: modelName,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      temperature: 0.3,
    });

    let response = null;
    let raw = "";

    for (let attempt = 0; attempt < OPENAI_429_MAX_ATTEMPTS; attempt += 1) {
      response = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body,
      });

      if (response.ok) {
        break;
      }

      raw = await response.text();
      const retryable = response.status === 429 || response.status === 503;
      if (retryable && attempt < OPENAI_429_MAX_ATTEMPTS - 1) {
        const raSec = parseRetryAfterSeconds(response.headers.get("retry-after"));
        const fromHeaderMs = raSec > 0 ? Math.min(raSec * 1000, OPENAI_429_MAX_WAIT_MS) : 0;
        const exponentialMs = Math.min(OPENAI_429_MAX_WAIT_MS, 5000 * 2 ** attempt);
        let waitMs = Math.max(fromHeaderMs, exponentialMs, 8000);
        waitMs = Math.min(waitMs, OPENAI_429_MAX_WAIT_MS);
        console.log(
          JSON.stringify({
            diktaTor: "openai_rate_limit_retry",
            model: modelName,
            status: response.status,
            attempt: attempt + 1,
            maxAttempts: OPENAI_429_MAX_ATTEMPTS,
            waitMs,
            retryAfterSec: raSec || null,
          }),
        );
        await sleep(waitMs);
        continue;
      }
      break;
    }

    if (response && response.ok) {
      const data = await response.json();
      const usage = data?.usage;
      if (usage && typeof usage === "object") {
        usageStats.openAiRequests += 1;
        usageStats.openAiTokens += Number(usage.total_tokens || 0);
        if (routeKeyForStats) {
          void logAiUsageToSupabase(routeKeyForStats, {
            openai_requests_inc: 1,
            openai_tokens_inc: Number(usage.total_tokens || 0),
          });
        }
        console.log(
          JSON.stringify({
            diktaTor: "openai_usage",
            model: data.model || modelName,
            prompt_tokens: usage.prompt_tokens,
            completion_tokens: usage.completion_tokens,
            total_tokens: usage.total_tokens,
          }),
        );
      }
      return data?.choices?.[0]?.message?.content?.trim() || "";
    }

    lastError = `model=${modelName} status=${response?.status || "?"} ${raw}`;
    const modelNotFound = response?.status === 404 || /model/i.test(raw);
    if (!modelNotFound) {
      break;
    }
  }

  throw new Error(`OpenAI error: ${lastError}`);
}

function parseContentRangeTotal(contentRangeHeader) {
  if (contentRangeHeader == null || contentRangeHeader === "") {
    return null;
  }
  const m = String(contentRangeHeader).trim().match(/\/(\d+)\s*$/);
  return m ? Number(m[1]) : null;
}

async function loadPartnerFooterClickCount() {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return { enabled: false, total: null };
  }
  try {
    const base = SUPABASE_URL.replace(/\/+$/, "");
    const endpoint = `${base}/rest/v1/partner_link_clicks?select=id`;
    const headers = {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      Prefer: "count=exact",
      Range: "0-0",
    };
    const response = await fetch(endpoint, { headers });
    const total = parseContentRangeTotal(response.headers.get("content-range"));
    if (!response.ok) {
      const raw = await response.text();
      return {
        enabled: false,
        total: null,
        reason: `Kon nie klikke laai nie: ${response.status} ${raw.slice(0, 120)}`,
      };
    }
    return { enabled: true, total: total ?? 0 };
  } catch (error) {
    return {
      enabled: false,
      total: null,
      reason: error.message || "Onbekende fout",
    };
  }
}

async function loadSupabaseFeedbackAnalytics() {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return {
      enabled: false,
      reason: "Supabase env vars ontbreek",
    };
  }
  try {
    const base = SUPABASE_URL.replace(/\/+$/, "");
    const entriesUrl = `${base}/rest/v1/feedback_entries?select=rating_choice,problem_choice,notes,created_at&order=created_at.desc&limit=500`;
    const freeformUrl = `${base}/rest/v1/feedback_freeform?select=body_raw,body_formatted,created_at&order=created_at.desc&limit=25`;
    const headers = {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
    };
    const [response, freeformResponse] = await Promise.all([
      fetch(entriesUrl, { headers }),
      fetch(freeformUrl, { headers }),
    ]);
    if (!response.ok) {
      const raw = await response.text();
      return { enabled: false, reason: `Supabase fout: ${response.status} ${raw}` };
    }
    const rows = await response.json();

    let freeformFeedback = { enabled: false, entries: [], reason: null };
    if (freeformResponse.ok) {
      const freeformRows = await freeformResponse.json();
      freeformFeedback = {
        enabled: true,
        entries: Array.isArray(freeformRows)
          ? freeformRows.map((row) => ({
              text: String(row?.body_formatted || row?.body_raw || "").trim(),
              createdAt: row?.created_at || null,
            }))
          : [],
      };
    } else {
      const rawFf = await freeformResponse.text();
      freeformFeedback = {
        enabled: false,
        entries: [],
        reason: `Vrye terugvoer nie beskikbaar nie (${freeformResponse.status} ${rawFf.slice(0, 120)})`,
      };
    }
    const ratingCounts = { "1_1": 0, "1_2": 0, "1_3": 0, "1_4": 0, "1_5": 0 };
    const problemCounts = { "2_1": 0, "2_2": 0, "2_3": 0, "2_4": 0, "2_5": 0 };
    let ratingTotal = 0;
    let ratingN = 0;
    const comments = [];

    rows.forEach((row) => {
      const rating = String(row?.rating_choice || "");
      const problem = String(row?.problem_choice || "");
      const notes = String(row?.notes || "").trim();
      if (Object.prototype.hasOwnProperty.call(ratingCounts, rating)) {
        ratingCounts[rating] += 1;
        const parts = rating.split("_");
        const numeric = Number(parts[1] || 0);
        if (numeric >= 1 && numeric <= 5) {
          ratingTotal += numeric;
          ratingN += 1;
        }
      }
      if (Object.prototype.hasOwnProperty.call(problemCounts, problem)) {
        problemCounts[problem] += 1;
      }
      if (notes) {
        comments.push({
          text: notes,
          createdAt: row?.created_at || null,
        });
      }
    });

    return {
      enabled: true,
      totalResponses: rows.length,
      averageRating: ratingN ? Number((ratingTotal / ratingN).toFixed(2)) : null,
      ratingCounts,
      problemCounts,
      comments: comments.slice(0, 8),
      freeformFeedback,
    };
  } catch (error) {
    return { enabled: false, reason: error.message || "Onbekende Supabase fout" };
  }
}

async function loadSupabaseUsageAnalytics() {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return { enabled: false, reason: "Supabase env vars ontbreek" };
  }
  try {
    const base = SUPABASE_URL.replace(/\/+$/, "");
    const headers = {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
    };

    // Totals (all time)
    const totalsUrl =
      `${base}/rest/v1/dikta_usage_daily?select=route_key,hits,unique_visitors,openai_requests,openai_tokens,` +
      `elevenlabs_requests,elevenlabs_audio_bytes`;
    const totalsRes = await fetch(totalsUrl, { headers });
    if (!totalsRes.ok) {
      const raw = await totalsRes.text();
      return { enabled: false, reason: `Supabase fout: ${totalsRes.status} ${raw.slice(0, 160)}` };
    }
    const rows = await totalsRes.json();
    const byRoute = {};
    let totalHits = 0;
    let totalUnique = 0;
    let openaiReq = 0;
    let openaiTokens = 0;
    let elReq = 0;
    let elAudioBytes = 0;
    (Array.isArray(rows) ? rows : []).forEach((r) => {
      const k = String(r?.route_key || "unknown");
      const hits = Number(r?.hits || 0);
      const uniq = Number(r?.unique_visitors || 0);
      const oreq = Number(r?.openai_requests || 0);
      const otok = Number(r?.openai_tokens || 0);
      const ereq = Number(r?.elevenlabs_requests || 0);
      const eby = Number(r?.elevenlabs_audio_bytes || 0);
      if (!byRoute[k]) {
        byRoute[k] = { hits: 0, unique_visitors: 0, openai_requests: 0, openai_tokens: 0, elevenlabs_requests: 0, elevenlabs_audio_bytes: 0 };
      }
      byRoute[k].hits += hits;
      byRoute[k].unique_visitors += uniq;
      byRoute[k].openai_requests += oreq;
      byRoute[k].openai_tokens += otok;
      byRoute[k].elevenlabs_requests += ereq;
      byRoute[k].elevenlabs_audio_bytes += eby;
      totalHits += hits;
      totalUnique += uniq;
      openaiReq += oreq;
      openaiTokens += otok;
      elReq += ereq;
      elAudioBytes += eby;
    });

    // Last 30 days totals (approx; sums daily unique_visitors)
    const last30Url =
      `${base}/rest/v1/dikta_usage_daily?select=day,route_key,hits,unique_visitors,openai_requests,openai_tokens,` +
      `elevenlabs_requests,elevenlabs_audio_bytes&day=gte.${new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10)}`;
    const last30Res = await fetch(last30Url, { headers });
    let last30 = null;
    if (last30Res.ok) {
      const lastRows = await last30Res.json();
      const agg = {
        hits: 0,
        unique_visitors: 0,
        openai_requests: 0,
        openai_tokens: 0,
        elevenlabs_requests: 0,
        elevenlabs_audio_bytes: 0,
      };
      (Array.isArray(lastRows) ? lastRows : []).forEach((r) => {
        agg.hits += Number(r?.hits || 0);
        agg.unique_visitors += Number(r?.unique_visitors || 0);
        agg.openai_requests += Number(r?.openai_requests || 0);
        agg.openai_tokens += Number(r?.openai_tokens || 0);
        agg.elevenlabs_requests += Number(r?.elevenlabs_requests || 0);
        agg.elevenlabs_audio_bytes += Number(r?.elevenlabs_audio_bytes || 0);
      });
      last30 = agg;
    }

    return {
      enabled: true,
      totals: {
        hits: totalHits,
        unique_visitors: totalUnique,
        openai_requests: openaiReq,
        openai_tokens: openaiTokens,
        elevenlabs_requests: elReq,
        elevenlabs_audio_mb: Number((elAudioBytes / (1024 * 1024)).toFixed(2)),
      },
      last30: last30
        ? {
            ...last30,
            elevenlabs_audio_mb: Number((last30.elevenlabs_audio_bytes / (1024 * 1024)).toFixed(2)),
          }
        : null,
      byRoute,
    };
  } catch (error) {
    return { enabled: false, reason: error.message || "Onbekende fout" };
  }
}

