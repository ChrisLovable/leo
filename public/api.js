export async function transcribeAudio(audioBlob) {
  const response = await fetch("/api/transcribe", {
    method: "POST",
    headers: {
      "Content-Type": audioBlob.type || "audio/webm",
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

export async function rewriteMyWordsText(text, language) {
  return runAiEndpoint("/api/ai/rewrite-my-words", { text, language });
}

export async function rewriteBestChoiceText(text, language) {
  return runAiEndpoint("/api/ai/rewrite-best-choice", { text, language });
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
