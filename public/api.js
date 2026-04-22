export async function transcribeAudio(audioBlob, dictateLang = "af") {
  const lang = dictateLang === "en" ? "en" : "af";
  const response = await fetch("/api/transcribe", {
    method: "POST",
    headers: {
      "Content-Type": audioBlob.type || "audio/webm",
      "X-Leo-Lang": lang,
      "X-Dikta-Lang": lang,
    },
    body: audioBlob,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const details = data.error || `HTTP ${response.status}`;
    throw new Error(`Transkripsie het misluk. ${details}`);
  }
  return data.text || "";
}

export async function writeEmailFromText(text, language, type = "email", outputLanguage) {
  return runAiEndpoint("/api/ai/email", {
    text,
    language,
    type,
    outputLanguage: outputLanguage || language,
  });
}

export async function getAnswerFromText(contextText, questionText, language) {
  return runAiEndpoint("/api/ai/answer", { contextText, questionText, language });
}

export async function refineAnswer(answerText, language) {
  return runAiEndpoint("/api/ai/refine", { answerText, language });
}

export async function rewriteMyWordsText(text, languageOrOptions) {
  if (languageOrOptions && typeof languageOrOptions === "object") {
    return runAiEndpoint("/api/ai/rewrite-my-words", {
      text,
      language: languageOrOptions.language || languageOrOptions.inputLanguage || "af",
      outputLanguage: languageOrOptions.outputLanguage,
      format: languageOrOptions.format,
    });
  }
  return runAiEndpoint("/api/ai/rewrite-my-words", { text, language: languageOrOptions });
}

export async function rewriteBestChoiceText(text, languageOrOptions) {
  if (languageOrOptions && typeof languageOrOptions === "object") {
    return runAiEndpoint("/api/ai/rewrite-best-choice", {
      text,
      inputLanguage: languageOrOptions.inputLanguage,
      outputLanguage: languageOrOptions.outputLanguage,
      language: languageOrOptions.language || languageOrOptions.outputLanguage || "af",
    });
  }
  return runAiEndpoint("/api/ai/rewrite-best-choice", { text, language: languageOrOptions });
}

function short(value, max = 180) {
  const s = String(value ?? "");
  return s.length > max ? `${s.slice(0, max)}...` : s;
}

function clientTraceId(prefix = "api") {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

async function runAiEndpoint(url, payload) {
  const traceId = clientTraceId("client");
  console.log(`[client][${traceId}] step_01 request_start`, {
    url,
    payload: {
      ...payload,
      text: short(payload?.text, 120),
      contextText: short(payload?.contextText, 120),
      answerText: short(payload?.answerText, 120),
    },
  });
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  console.log(`[client][${traceId}] step_02 response_received`, {
    url,
    status: response.status,
    ok: response.ok,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const details = data.error || `HTTP ${response.status}`;
    console.error(`[client][${traceId}] step_03 request_failed`, {
      url,
      details: short(details, 220),
    });
    throw new Error(`AI versoek het misluk. ${details}`);
  }
  console.log(`[client][${traceId}] step_03 request_success`, {
    url,
    textPreview: short(data?.text, 180),
  });
  return data.text || "";
}

/** Language code for /api/tts (matches output-language radios: af, en, xh, zu, nso, st). */
export function ttsRequestLanguage(language) {
  const raw = String(language ?? "af").trim().toLowerCase();
  const allowed = new Set(["af", "en", "xh", "zu", "nso", "st"]);
  return allowed.has(raw) ? raw : "af";
}

/** Document quality rating via Anthropic (server uses ANTHROPIC_API_KEY). */
export async function rateDocument({ input, output, format, language }) {
  const response = await fetch("/api/rate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      input: input ?? "",
      output: output ?? "",
      format: format ?? "unknown",
      language: language === "en" ? "en" : "af",
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `HTTP ${response.status}`);
  }
  return data;
}

/** TTS as MP3. Server prefers ElevenLabs when ELEVENLABS_API_KEY is set, else Google Cloud TTS. */
export async function fetchTtsMpeg(text, language = "af") {
  const response = await fetch("/api/tts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, language: ttsRequestLanguage(language) }),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const details = data.message || data.error || `HTTP ${response.status}`;
    throw new Error(details);
  }
  return response.blob();
}
