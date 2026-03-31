require("dotenv").config();
const express = require("express");
const path = require("path");

const app = express();
const port = process.env.PORT || 3000;
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-4o-mini";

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

app.post("/api/transcribe", async (req, res) => {
  try {
    const audioBuffer = req.body;
    const mimeType = req.header("content-type") || "audio/webm";

    if (!audioBuffer || !audioBuffer.length) {
      return res.status(400).json({ error: "No audio body received." });
    }

    const text = await transcribeElevenLabs(audioBuffer, mimeType);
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
    const prompt = language === "af"
      ? "Skryf 'n netjiese, professionele epos op grond van die insette. Hou dit duidelik en bondig."
      : "Turn the input into a clean, professional email. Keep it clear and concise.";
    const languageRule = getResponseLanguageInstruction(language);
    const responseText = await runOpenAi(`${prompt} ${languageRule}`, text);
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
    const prompt = language === "af"
      ? "Lees die konteks en antwoord die vraag duidelik. Wees prakties en reguit."
      : "Read the context and answer the question clearly. Be practical and direct.";
    const languageRule = getResponseLanguageInstruction(language);
    const userText = `KONTEKS:\n${contextText}\n\nVRAAG:\n${questionText}`;
    const responseText = await runOpenAi(`${prompt} ${languageRule}`, userText);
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
    const prompt = language === "af"
      ? "Verfyn hierdie antwoord om duideliker, beter gestruktureer en maklik kopieerbaar te wees."
      : "Refine this answer to be clearer, better structured, and easy to copy.";
    const languageRule = getResponseLanguageInstruction(language);
    const responseText = await runOpenAi(`${prompt} ${languageRule}`, answerText);
    return res.json({ text: responseText });
  } catch (error) {
    return res.status(500).json({ error: error.message || "Refine failed." });
  }
});

app.get(/.*/, (_req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.listen(port, () => {
  console.log(`Server running on http://localhost:${port}`);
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
  if (language === "af") return "Respond in Afrikaans.";
  return "Respond in English.";
}

async function runOpenAi(systemPrompt, userPrompt) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) {
    throw new Error("Missing OPENAI_API_KEY");
  }

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: OPENAI_MODEL,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      temperature: 0.3,
    }),
  });

  if (!response.ok) {
    const raw = await response.text();
    throw new Error(`OpenAI error: ${raw}`);
  }

  const data = await response.json();
  return data?.choices?.[0]?.message?.content?.trim() || "";
}

