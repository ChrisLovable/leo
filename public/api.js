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

export async function writeEmailFromText(text, language, type = "email") {
  return runAiEndpoint("/api/ai/email", { text, language, type });
}

export async function getAnswerFromText(contextText, questionText, language) {
  return runAiEndpoint("/api/ai/answer", { contextText, questionText, language });
}

export async function refineAnswer(answerText, language) {
  return runAiEndpoint("/api/ai/refine", { answerText, language });
}

/** Refine existing AI output using extra user instructions (same output language). */
export async function refineWithInstructions(currentText, instructions, language, format = "prose") {
  return runAiEndpoint("/api/ai/refine-with-instructions", {
    currentText,
    instructions,
    language,
    format,
  });
}

export async function rewriteMyWordsText(text, language) {
  return runAiEndpoint("/api/ai/rewrite-my-words", { text, language });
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

async function runAiEndpoint(url, payload) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const details = data.error || `HTTP ${response.status}`;
    throw new Error(`AI versoek het misluk. ${details}`);
  }
  return data.text || "";
}

/** Normalize to API language tag; default Afrikaans. */
function ttsRequestLanguage(language) {
  const raw = String(language ?? "af").trim().toLowerCase();
  return raw === "en" ? "en" : "af";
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

/** Google Cloud TTS (MP3). Server needs GOOGLE_TTS_API_KEY; voice follows `language` ("af" | "en"). */
export async function fetchTtsMpeg(text, language = "af") {
  const response = await fetch("/api/tts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, language: ttsRequestLanguage(language) }),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const details = data.error || `HTTP ${response.status}`;
    throw new Error(details);
  }
  return response.blob();
}
