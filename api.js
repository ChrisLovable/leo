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
    throw new Error(data.error || "Transkripsie het misluk.");
  }
  return data.text || "";
}

export async function writeEmailFromText(text, language) {
  return runAiEndpoint("/api/ai/email", { text, language });
}

export async function getAnswerFromText(contextText, questionText, language) {
  return runAiEndpoint("/api/ai/answer", { contextText, questionText, language });
}

export async function refineAnswer(answerText, language) {
  return runAiEndpoint("/api/ai/refine", { answerText, language });
}

async function runAiEndpoint(url, payload) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || "AI versoek het misluk.");
  }
  return data.text || "";
}
