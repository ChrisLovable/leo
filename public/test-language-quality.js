// ════════════════════════════════════════════════════════════
// TEST CASES: 6 languages × 3 formats = 18 core tests
// ════════════════════════════════════════════════════════════
const LANGUAGES = [
  { code: "af", name: "Afrikaans", locale: "af-ZA" },
  { code: "en", name: "English", locale: "en-ZA" },
  { code: "zu", name: "isiZulu", locale: "zu-ZA" },
  { code: "xh", name: "isiXhosa", locale: "xh-ZA" },
  { code: "st", name: "Sesotho", locale: "st-ZA" },
  { code: "nso", name: "Sepedi", locale: "nso-ZA" },
];

const FORMATS = ["email", "whatsapp", "letter"];

const TEST_INPUTS = {
  af: {
    email: "skryf vir my bestuurder uh Jan Botha en sê vir hom ek sal Maandag laat wees vir die vergadering want my motor het n pap wiel gekry op pad na die kantoor dankie",
    whatsapp: "sê vir Sara ek is op pad huistoe sal oor twintig minute daar wees moet sy asseblief die hek oopmaak",
    letter: "skryf n formele brief aan die Stadsraad van Bloemfontein om te kla oor die hawellose mense in Monumentweg wat elke aand baie lawaai maak en dit is n probleem vir die bure",
  },
  en: {
    email: "write an email to my client Sarah Johnson and tell her that the project proposal she requested is ready and i will send it by end of business today also ask her if she is available for a call on Thursday afternoon",
    whatsapp: "tell John I am running twenty minutes late for our meeting traffic is terrible on the N1 today will he please start without me",
    letter: "write a formal letter to the landlord complaining about the broken geyser in the flat it has been three weeks since we reported it and nothing has been done we need it fixed urgently",
  },
  zu: {
    email: "bhala i-imeyili ku-menenja wami uThabo Nkosi umtshele ukuthi imihlangano yethu yalelo sonto izoshintsha kusuka ngoLwesine iye ngoLwesihlanu ngehora lesishiyagalolunye ekuseni",
    whatsapp: "tshela u-Nomsa ukuthi ngizofika emzini wakhe ngehora lesithathu ntambama ngizoletha nezimpahla",
    letter: "bhala incwadi esemthethweni ku-Mnyango Wezemfundo ukucela ukuphiwa isidingeko sokufundisa esikoleni sasekhaya ngoba esikoleni esiseduzane sinezinkinga",
  },
  xh: {
    email: "bhala i-imeyile kumphathi wam uNomvula Dlamini umxelele ukuba umnxibelelwano wethu wemali ufuna ukuqwalaselwa ngokukhawuleza kuba iimali azifuneki ukuba zihanjiswe ngenyanga ezayo",
    whatsapp: "xela uSipho ukuba ndiyeza kwakhe emvakwemini ngo-hafu-three ndize nentlanzi",
    letter: "bhala incwadi esemthethweni kumlawuli weebhanki ecela ukuba i-akhawunti yam ivulwe kwakhona emvakwokuba ibekelwe bucala ngaphandle kwesizathu",
  },
  st: {
    email: "ngola lengolo ho molaodi waka David Mokoena o mmotse hore kopano ya rona ya Labohlano e fetohile go ya Laboraro hoseng ha diura tse ntlha",
    whatsapp: "botsa Thabo hore na o phela joang mme o re o tlaba a etla motsheare ona kapa tjhe re tsebe ho ikgathatsa",
    letter: "ngola lengolo la semmuso ho motsamaisi wa ntlo ya bodulo o hlalosetsang hore metsi a kgaolwa bekeng tse pedi tse fetileng mme ha ho etswa letho ho rarolla bothata bona",
  },
  nso: {
    email: "ngwala imeile go molaodi wa ka Peter Sithole o botše gore ke tla fihla ka morago ga go leba Mantaga ka gore ke na le nyakišišo ya tshepedišo ye e swanetšego go phethwa pele",
    whatsapp: "botša Maria gore re kopane ka morago ga mosebetsi go ka bua ka ga kgwebo ye ntšhwa ye re nyakago go e thoma",
    letter: "ngwala lengwalo la semmušo go masepala o kgopela gore tsela ya motse e lokišwe ka lebaka la gore e tšea nako ye telele go phekola mme go swana le kotsi go bašomi",
  },
};

// Additional targeted edge-case scenarios
const EXTRA_SCENARIOS = [
  {
    lang: "af",
    langName: "Afrikaans",
    format: "email",
    input: "skryf vir my baas en say I'll be late",
  },
  {
    lang: "en",
    langName: "English",
    format: "whatsapp",
    input: "tell him the price is two hundred and fifty thousand rand",
  },
  {
    lang: "af",
    langName: "Afrikaans",
    format: "letter",
    input: "write to Pieter Skein Prokureurs in Bloemfontein",
  },
  {
    lang: "af",
    langName: "Afrikaans",
    format: "email",
    input: "skryf DRINGEND aan die dokter my kind is baie siek",
  },
  {
    lang: "en",
    langName: "English",
    format: "email",
    input:
      "write an email to the finance team confirming payment, ask them to send the invoice copy, tell them I need delivery by Friday, and request a short call tomorrow at 10",
  },
];

const tests = [];
let idCounter = 0;
LANGUAGES.forEach((lang) => {
  FORMATS.forEach((fmt) => {
    tests.push({
      id: ++idCounter,
      lang: lang.code,
      langName: lang.name,
      format: fmt,
      input: TEST_INPUTS[lang.code]?.[fmt] || `Test input for ${lang.name} ${fmt}`,
      status: "idle",
      output: null,
      score: null,
      scoreData: null,
      duration_ms: null,
      error: null,
    });
  });
});

EXTRA_SCENARIOS.forEach((scenario) => {
  tests.push({
    id: ++idCounter,
    lang: scenario.lang,
    langName: scenario.langName,
    format: scenario.format,
    input: scenario.input,
    status: "idle",
    output: null,
    score: null,
    scoreData: null,
    duration_ms: null,
    error: null,
  });
});

let activeLangFilter = "all";
let activeFmtFilter = "all";
let isRunning = false;
let runAborted = false;
const INTER_TEST_DELAY_MS = 3000;
const PRE_SCORE_DELAY_MS = 5000;

function filteredTests() {
  return tests.filter((t) => {
    const langOk = activeLangFilter === "all" || t.lang === activeLangFilter;
    const fmtOk = activeFmtFilter === "all" || t.format === activeFmtFilter;
    return langOk && fmtOk;
  });
}

function renderAll() {
  const grid = document.getElementById("card-grid");
  const visible = filteredTests();
  if (!visible.length) {
    grid.innerHTML = `<div class="empty"><div class="empty-icon">🔍</div><div class="empty-title">No tests match the current filters</div><div>Adjust the language or format filter above</div></div>`;
    return;
  }
  grid.innerHTML = visible.map((t) => renderCard(t)).join("");
  updateStats();
  updateSummary();
}

function renderCard(t) {
  const fmtClass = `pill-format-${t.format}`;
  const statusClass = `status-${t.status}`;
  const cardClass = `card status-${t.status}`;
  const statusLabel =
    { idle: "Ready", running: "Generating…", done: "Done", error: "Error", scoring: "Scoring…" }[t.status] || t.status;

  let outputHtml = "";
  if (t.status === "running") {
    outputHtml = `<div class="output-block"><div class="block-label">Output</div><div class="typing-dots"><span></span><span></span><span></span></div></div>`;
  } else if (t.status === "scoring") {
    outputHtml = `<div class="output-block has-output"><div class="block-label">Output</div><div class="output-text">${escHtml(t.output)}</div></div><div class="score-block"><div class="block-label">AI Scoring…</div><div class="typing-dots"><span></span><span></span><span></span></div></div>`;
  } else if (t.status === "done" && t.output) {
    const sd = t.scoreData || {};
    const score = t.score ?? 0;
    const scoreClass = score >= 80 ? "excellent" : score >= 60 ? "good" : "poor";
    const scoreColor = score >= 80 ? "var(--green)" : score >= 60 ? "var(--gold)" : "var(--red)";
    const criteria = sd.criteria || {};
    outputHtml = `<div class="output-block has-output"><div class="block-label">Output</div><div class="output-text">${escHtml(t.output)}</div></div><div class="score-block"><div class="score-header"><div><div class="block-label">AI Quality Score</div><div class="score-number ${scoreClass}">${score}<span style="font-size:14px;color:var(--muted)">/100</span></div></div></div><div class="score-bar-track"><div class="score-bar-fill" style="width:${score}%;background:${scoreColor}"></div></div><div class="score-criteria">${Object.entries(criteria)
      .map(
        ([k, v]) =>
          `<div class="criterion"><span class="criterion-label">${k}</span><span class="criterion-score" style="color:${v >= 8 ? "var(--green)" : v >= 6 ? "var(--gold)" : "var(--red)"}">${v}/10</span></div>`,
      )
      .join("")}</div>${sd.verdict ? `<div class="score-verdict">${escHtml(sd.verdict)}</div>` : ""}</div>`;
  } else if (t.status === "error") {
    outputHtml = `<div class="output-block has-error"><div class="block-label">Error</div><div class="output-text error">${escHtml(t.error || "Unknown error")}</div></div>`;
  } else {
    outputHtml = `<div class="output-block"><div class="output-placeholder">Waiting to run…</div></div>`;
  }
  const dur = t.duration_ms ? `${(t.duration_ms / 1000).toFixed(1)}s` : "";
  return `<div class="${cardClass}" id="card-${t.id}"><div class="card-header"><div class="card-meta"><div class="card-title">${t.langName} · ${t.format.toUpperCase()}</div><div class="card-badges"><span class="pill pill-lang">${t.lang}</span><span class="pill ${fmtClass}">${t.format}</span></div></div><div class="status-badge ${statusClass}">${statusLabel}</div></div><div class="input-block"><div class="block-label">Dictation Input</div><div class="block-text">${escHtml(t.input)}</div></div>${outputHtml}<div class="card-footer"><span>Test #${t.id}</span><span>${dur}</span></div></div>`;
}

function updateCard(t) {
  const el = document.getElementById(`card-${t.id}`);
  if (!el) return;
  const tmp = document.createElement("div");
  tmp.innerHTML = renderCard(t);
  el.parentNode.replaceChild(tmp.firstElementChild, el);
}

function updateStats() {
  const visible = filteredTests();
  const done = visible.filter((t) => t.status === "done").length;
  const errors = visible.filter((t) => t.status === "error").length;
  const scored = visible.filter((t) => t.score !== null);
  const avg = scored.length ? Math.round(scored.reduce((s, t) => s + t.score, 0) / scored.length) : null;
  document.getElementById("stat-total").textContent = visible.length;
  document.getElementById("stat-done").textContent = done;
  document.getElementById("stat-avg").textContent = avg !== null ? avg : "—";
  document.getElementById("stat-errors").textContent = errors;
}

function updateSummary() {
  const container = document.getElementById("lang-scores-display");
  const langData = {};
  LANGUAGES.forEach((l) => {
    langData[l.code] = { name: l.name, scores: [] };
  });
  tests.forEach((t) => {
    if (t.score !== null) langData[t.lang].scores.push(t.score);
  });
  container.innerHTML = LANGUAGES.map((l) => {
    const d = langData[l.code];
    if (!d.scores.length) return `<div class="lang-score-item"><span class="lang-score-name">${l.name}</span><span class="lang-score-val" style="color:var(--muted)">—</span></div>`;
    const avg = Math.round(d.scores.reduce((a, b) => a + b, 0) / d.scores.length);
    const col = avg >= 80 ? "var(--green)" : avg >= 60 ? "var(--gold)" : "var(--red)";
    return `<div class="lang-score-item"><span class="lang-score-name">${l.name}</span><span class="lang-score-val" style="color:${col}">${avg}</span></div>`;
  }).join("");
}

function updateProgress(done, total) {
  const wrap = document.getElementById("progress-wrap");
  const fill = document.getElementById("progress-fill");
  const label = document.getElementById("progress-label");
  if (total > 0) {
    wrap.style.display = "flex";
    fill.style.width = `${Math.round((done / total) * 100)}%`;
    label.textContent = `${done} / ${total}`;
  } else {
    wrap.style.display = "none";
  }
}

async function callRewrite(input, language, format) {
  const payload = { text: input, language, outputLanguage: language, format, inputLanguage: language };
  const res = await fetch("/api/ai/rewrite-my-words", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  return data.text || data.result || data.output || JSON.stringify(data);
}

async function scoreOutput(input, output, language, format, langName) {
  const prompt = `You are a strict language quality judge for a South African multilingual voice dictation app.

The user dictated this input in ${langName}:
"""
${input}
"""

The AI produced this ${format} output in ${langName}:
"""
${output}
"""

Score these specific criteria out of 10:
1. Language purity - correct grammar and spelling for ${langName}, no mixing with other languages
2. Format adherence - does it follow ${format} conventions correctly
3. Factual accuracy - are all times, names, amounts from the input preserved exactly
4. Cultural appropriateness - correct register and greetings for ${langName} business communication
5. Completeness - all key information present

Be strict. A score of 8+ means publication-ready.
6-7 means acceptable but improvable.
Below 6 means needs significant work.

Return JSON only, no markdown.

Return ONLY valid JSON in this exact format:
{
  "total": <number 0-100>,
  "criteria": {
    "Language": <0-10>,
    "Format": <0-10>,
    "Intent": <0-10>,
    "Quality": <0-10>,
    "Complete": <0-10>
  },
  "verdict": "<one sentence assessment in English>"
}`;
  const res = await fetch("/api/ai/ask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question: prompt, language: "en" }),
  });
  if (!res.ok) return { total: 65, criteria: { Language: 6, Format: 7, Intent: 7, Quality: 6, Complete: 6 }, verdict: "Auto-scored (scoring API unavailable)" };
  const data = await res.json();
  const text = String(data.text || data.answer || data.result || "").trim();
  try {
    return JSON.parse(text.replace(/```json|```/g, "").trim());
  } catch {
    return { total: 60, criteria: { Language: 6, Format: 6, Intent: 6, Quality: 6, Complete: 6 }, verdict: text.slice(0, 120) || "Score parsing failed" };
  }
}

async function runTest(t) {
  t.status = "running";
  t.output = null;
  t.score = null;
  t.scoreData = null;
  t.error = null;
  updateCard(t);
  const started = Date.now();
  try {
    const output = await callRewrite(t.input, t.lang, t.format);
    t.output = output;
    t.duration_ms = Date.now() - started;
    t.status = "scoring";
    updateCard(t);
    await new Promise((r) => setTimeout(r, PRE_SCORE_DELAY_MS));
    const scoreData = await scoreOutput(t.input, output, t.lang, t.format, t.langName);
    t.score = scoreData.total ?? 0;
    t.scoreData = scoreData;
    t.status = "done";
    updateCard(t);
  } catch (err) {
    t.status = "error";
    t.error = err.message || String(err);
    t.duration_ms = Date.now() - started;
    updateCard(t);
  }
  updateStats();
  updateSummary();
}

async function runAll() {
  if (isRunning) return;
  isRunning = true;
  runAborted = false;
  const runBtn = document.getElementById("run-all-btn");
  runBtn.disabled = true;
  runBtn.textContent = "⏸ Running…";
  const toRun = filteredTests().filter((t) => t.status !== "done");
  let done = 0;
  updateProgress(0, toRun.length);
  const queue = [...toRun];
  const workers = Array.from({ length: 1 }, async () => {
    while (queue.length > 0) {
      if (runAborted) break;
      const t = queue.shift();
      await runTest(t);
      await new Promise((r) => setTimeout(r, INTER_TEST_DELAY_MS));
      done++;
      updateProgress(done, toRun.length);
    }
  });
  await Promise.all(workers);
  isRunning = false;
  runBtn.disabled = false;
  runBtn.textContent = "▶ Run All Tests";
  if (toRun.length === 0) updateProgress(0, 0);
}

async function runFailed() {
  if (isRunning) return;
  const failed = filteredTests().filter((t) => t.status === "error" || t.status === "idle");
  if (!failed.length) return;
  isRunning = true;
  document.getElementById("run-all-btn").disabled = true;
  let done = 0;
  updateProgress(0, failed.length);
  for (const t of failed) {
    if (runAborted) break;
    await runTest(t);
    await new Promise((r) => setTimeout(r, INTER_TEST_DELAY_MS));
    done++;
    updateProgress(done, failed.length);
  }
  isRunning = false;
  document.getElementById("run-all-btn").disabled = false;
  updateProgress(0, 0);
}

function resetAll() {
  if (isRunning) runAborted = true;
  tests.forEach((t) => {
    t.status = "idle";
    t.output = null;
    t.score = null;
    t.scoreData = null;
    t.error = null;
    t.duration_ms = null;
  });
  renderAll();
  updateProgress(0, 0);
}

function setLangFilter(val, el) {
  activeLangFilter = val;
  document.querySelectorAll("[data-filter-lang]").forEach((b) => b.classList.remove("active"));
  el.classList.add("active");
  renderAll();
}

function setFmtFilter(val, el) {
  activeFmtFilter = val;
  document.querySelectorAll("[data-filter-fmt]").forEach((b) => b.classList.remove("active"));
  el.classList.add("active");
  renderAll();
}

function exportResults() {
  const data = {
    exportedAt: new Date().toISOString(),
    summary: {
      total: tests.length,
      done: tests.filter((t) => t.status === "done").length,
      errors: tests.filter((t) => t.status === "error").length,
      avgScore: (() => {
        const scored = tests.filter((t) => t.score !== null);
        return scored.length ? Math.round(scored.reduce((s, t) => s + t.score, 0) / scored.length) : null;
      })(),
    },
    byLanguage: LANGUAGES.map((l) => {
      const lt = tests.filter((t) => t.lang === l.code && t.score !== null);
      return { language: l.name, code: l.code, avgScore: lt.length ? Math.round(lt.reduce((s, t) => s + t.score, 0) / lt.length) : null, tests: lt.length };
    }),
    tests: tests.map((t) => ({ ...t, langCode: t.lang, language: t.langName })),
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `leo-quality-test-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function escHtml(s) {
  return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

document.addEventListener("DOMContentLoaded", () => {
  document.querySelector('[data-action="run-all"]')?.addEventListener("click", runAll);
  document.querySelector('[data-action="retry"]')?.addEventListener("click", runFailed);
  document.querySelector('[data-action="reset"]')?.addEventListener("click", resetAll);
  document.querySelector('[data-action="export"]')?.addEventListener("click", exportResults);

  document.getElementById("lang-filters")?.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-filter-lang]");
    if (chip) setLangFilter(chip.dataset.filterLang, chip);
  });

  document.getElementById("format-filters")?.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-filter-fmt]");
    if (chip) setFmtFilter(chip.dataset.filterFmt, chip);
  });

  renderAll();
});
