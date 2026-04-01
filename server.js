/**
 * Billing / usage (authoritative totals live in vendor consoles — not in app logs):
 * - OpenAI: https://platform.openai.com/usage
 * - ElevenLabs: https://elevenlabs.io/app/usage (Speech-to-text / Scribe as configured in transcribeElevenLabs)
 */
require("dotenv").config();
const express = require("express");
const path = require("path");

const app = express();
const port = process.env.PORT || 3000;
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-4o-mini";
const OPENAI_MODEL_FALLBACKS = [OPENAI_MODEL, "gpt-4o-mini", "gpt-4.1-mini"];
const ADMIN_STATS_PASSWORD = process.env.ADMIN_STATS_PASSWORD || "11274";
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
};

app.use((req, _res, next) => {
  usageStats.totalHttpRequests += 1;
  if (req.path.startsWith("/api/")) {
    usageStats.totalApiRequests += 1;
  }
  const forwardedIp = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  const ip = forwardedIp || req.ip || "unknown";
  const ua = String(req.headers["user-agent"] || "unknown");
  usageStats.uniqueVisitors.add(`${ip}|${ua.slice(0, 120)}`);
  next();
});

app.use(express.static(__dirname));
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

app.get("/api/admin/stats", async (req, res) => {
  const suppliedPassword = String(req.query.password || "");
  if (suppliedPassword !== ADMIN_STATS_PASSWORD) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  const uptimeMinutes = Math.max(1, Math.floor((Date.now() - bootedAtMs) / 60000));
  const feedback = await loadSupabaseFeedbackAnalytics();
  return res.json({
    uptimeMinutes,
    uniqueUsersEstimate: usageStats.uniqueVisitors.size,
    totalHttpRequests: usageStats.totalHttpRequests,
    totalApiRequests: usageStats.totalApiRequests,
    openAiRequests: usageStats.openAiRequests,
    openAiTotalTokens: usageStats.openAiTokens,
    elevenLabsRequests: usageStats.elevenLabsRequests,
    elevenLabsAudioMb: Number((usageStats.elevenLabsAudioBytes / (1024 * 1024)).toFixed(2)),
    feedback,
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

app.post("/api/transcribe", async (req, res) => {
  try {
    const audioBuffer = req.body;
    const mimeType = req.header("content-type") || "audio/webm";

    if (!audioBuffer || !audioBuffer.length) {
      return res.status(400).json({ error: "No audio body received." });
    }

    const text = await transcribeElevenLabs(audioBuffer, mimeType);
    usageStats.elevenLabsRequests += 1;
    usageStats.elevenLabsAudioBytes += audioBuffer.length;
    console.log(
      JSON.stringify({
        diktaTor: "elevenlabs_stt",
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
    const { text, language = "af" } = req.body || {};
    if (!text) {
      return res.status(400).json({ error: "Missing text." });
    }
    const systemPrompt = getEmailSystemPrompt(language);
    const userPrompt = `Raw notes/input:\n${text}`;
    const responseText = await runOpenAi(systemPrompt, userPrompt);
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
    const responseText = await runOpenAi(systemPrompt, userPrompt);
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
    const responseText = await runOpenAi(systemPrompt, userPrompt);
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
    const responseText = await runOpenAi(systemPrompt, userPrompt);
    return res.json({ text: responseText });
  } catch (error) {
    return res.status(500).json({ error: error.message || "Rewrite failed." });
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
    const responseText = await runOpenAi(systemPrompt, userPrompt);
    return res.json({ text: responseText });
  } catch (error) {
    return res.status(500).json({ error: error.message || "Best-choice rewrite failed." });
  }
});

app.get(/.*/, (_req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

const host = process.env.HOST || "0.0.0.0";
app.listen(port, host, () => {
  console.log(`Server listening on http://${host}:${port}`);
});

async function transcribeElevenLabs(audioBuffer, mimeType) {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) {
    throw new Error("Missing ELEVENLABS_API_KEY");
  }

  const form = new FormData();
  const blob = new Blob([audioBuffer], { type: mimeType });
  form.append("file", blob, "speech.webm");
  form.append("model_id", "scribe_v1");
  form.append("language_code", "afr");

  const response = await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
    method: "POST",
    headers: {
      "xi-api-key": key,
    },
    body: form,
  });

  if (!response.ok) {
    const raw = await response.text();
    throw new Error(`ElevenLabs error: ${raw}`);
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

function getEmailSystemPrompt(language) {
  const languageRule = getResponseLanguageInstruction(language);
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
      "Jy is 'n praktiese assistent wat vrae beantwoord vanuit gegewe konteks.",
      languageRule,
      "Gebruik die konteks as primere bron en antwoord die vraag direk.",
      "As die konteks onvoldoende is, se dit kortliks en gee die beste veilige volgende stap.",
      "Hou antwoorde duidelik, akkuraat en maklik kopieerbaar.",
      "Gebruik kort paragrawe of bondige kolpunte waar dit help.",
      "Moenie bronne, verwysings of ekstra feite uitdink nie.",
      "Geen markdown-kodeblokke.",
    ].join(" ");
  }
  return [
    "You are a practical assistant answering questions from provided context.",
    languageRule,
    "Use the context as the primary source and answer the question directly.",
    "If context is insufficient, say so briefly and provide the safest next step.",
    "Keep responses clear, accurate, and easy to copy.",
    "Use short paragraphs or concise bullets where helpful.",
    "Do not invent sources, references, or extra facts.",
    "No markdown code blocks.",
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
  return [
    "Take the received text.",
    "Intelligently detect whether the source text is Afrikaans or English (or mixed).",
    `Rewrite the text in proper ${target} based on the selected top language toggle.`,
    "Preserve the original intent and important details.",
    "Clean grammar, punctuation, and wording while keeping the style close to the original voice.",
    "Return only the rewritten text and nothing else.",
    "No markdown, no code blocks, no explanations.",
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

async function runOpenAi(systemPrompt, userPrompt) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) {
    throw new Error("Missing OPENAI_API_KEY");
  }

  const modelsToTry = Array.from(new Set(OPENAI_MODEL_FALLBACKS.filter(Boolean)));
  let lastError = "Unknown OpenAI failure";

  for (const modelName of modelsToTry) {
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: modelName,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        temperature: 0.3,
      }),
    });

    if (response.ok) {
      const data = await response.json();
      const usage = data?.usage;
      if (usage && typeof usage === "object") {
        usageStats.openAiRequests += 1;
        usageStats.openAiTokens += Number(usage.total_tokens || 0);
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

    const raw = await response.text();
    lastError = `model=${modelName} status=${response.status} ${raw}`;
    const modelNotFound = response.status === 404 || /model/i.test(raw);
    if (!modelNotFound) {
      break;
    }
  }

  throw new Error(`OpenAI error: ${lastError}`);
}

async function loadSupabaseFeedbackAnalytics() {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return {
      enabled: false,
      reason: "Supabase env vars ontbreek",
    };
  }
  try {
    const endpoint = `${SUPABASE_URL.replace(/\/+$/, "")}/rest/v1/feedback_entries?select=rating_choice,problem_choice,notes,created_at&order=created_at.desc&limit=500`;
    const response = await fetch(endpoint, {
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      },
    });
    if (!response.ok) {
      const raw = await response.text();
      return { enabled: false, reason: `Supabase fout: ${response.status} ${raw}` };
    }
    const rows = await response.json();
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
    };
  } catch (error) {
    return { enabled: false, reason: error.message || "Onbekende Supabase fout" };
  }
}

