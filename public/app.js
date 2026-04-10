import {
  fetchTtsMpeg,
  getAnswerFromText,
  rateDocument,
  refineAnswer,
  rewriteBestChoiceText,
  rewriteMyWordsText,
  transcribeAudio,
  writeEmailFromText,
} from "./api.js";

const statusEl = document.getElementById("status-line");
const toastEl = document.getElementById("toast");
const languageToggleEl = document.getElementById("language-toggle");
const langOptionEls = Array.from(document.querySelectorAll(".language-toggle .lang-option"));
const appLogoStackEl = document.querySelector(".app-logo-stack");
const appLogoAfEl = document.getElementById("app-logo-af");
const appLogoEnEl = document.getElementById("app-logo-en");
const tabPanels = Array.from(document.querySelectorAll(".tab-panel"));
const langAfBtn = document.getElementById("lang-af");
const langEnBtn = document.getElementById("lang-en");
const installBtn = document.getElementById("install-btn");
const writeEmailBtn = document.getElementById("write-email-btn");
const answerBtn = document.getElementById("answer-btn");
const refineBtn = document.getElementById("refine-btn");
const rewriteMyWordsBtn = document.querySelector('#tab-diktafoon [data-i18n="modeMyWords"]');
const rewriteBestChoiceBtn = document.querySelector('#tab-diktafoon [data-i18n="modeBestChoice"]');
const i18nTextEls = Array.from(document.querySelectorAll("[data-i18n]"));
const i18nPlaceholderEls = Array.from(document.querySelectorAll("[data-i18n-placeholder]"));
const startButtons = Array.from(document.querySelectorAll('[data-action="start"]'));
const stopButtons = Array.from(document.querySelectorAll('[data-action="stop"]'));
const clearButtons = Array.from(document.querySelectorAll('[data-action="clear"]'));
const diktafoonTtsButtons = Array.from(document.querySelectorAll('[data-action="diktafoon-tts"]'));
const appInfoBtn = document.getElementById("app-info-btn");
const appInfoModal = document.getElementById("app-info-modal");
const appInfoBackdrop = document.getElementById("app-info-backdrop");
const appInfoClose = document.getElementById("app-info-close");
const appInfoTitle = document.getElementById("app-info-title");
const adminStatsModal = document.getElementById("admin-stats-modal");
const adminStatsBackdrop = document.getElementById("admin-stats-backdrop");
const adminStatsClose = document.getElementById("admin-stats-close");
const adminStatsTitle = document.getElementById("admin-stats-title");
const adminStatsList = document.getElementById("admin-stats-list");
const feedbackModal = document.getElementById("feedback-modal");
const feedbackBackdrop = document.getElementById("feedback-backdrop");
const feedbackTitle = document.getElementById("feedback-title");
const feedbackSubmitBtn = document.getElementById("feedback-submit");
const feedbackBackBtn = document.getElementById("feedback-back");
const feedbackTextEl = document.getElementById("feedback-text");
const freeformFeedbackModal = document.getElementById("freeform-feedback-modal");
const freeformFeedbackBackdrop = document.getElementById("freeform-feedback-backdrop");
const freeformFeedbackTitle = document.getElementById("freeform-feedback-title");
const freeformFeedbackSubmitBtn = document.getElementById("freeform-feedback-submit");
const freeformFeedbackBackBtn = document.getElementById("freeform-feedback-back");
const freeformFeedbackTextEl = document.getElementById("freeform-feedback-text");

const MESSAGES = {
  af: {
    headerTitle: "Afrikaans Dikteer",
    appTitle: "Dikta-Tor: Ons taal. Ons tor.",
    langAfr: "Afr",
    langEng: "Eng",
    tabDictation: "Diktafoon",
    tabEmail: "Skryf 'n epos",
    tabAnswer: "Antwoord email",
    btnQuestion: "Antwoord my vraag",
    backToDictation: "Terug na Diktafoon",
    btnStart: "Praat met my...",
    btnStartListening: "..... ek luister",
    btnStop: "Moeg gepraat",
    btnClear: "Vee teks uit",
    btnCopy: "Kopieer teks",
    modeMyWords: "Direkte woorde",
    modeBestChoice: "Slim herskryf",
    btnWriteEmail: "Vra Dikta-Tor om epos te skryf.",
    btnCopyEmail: "Kopieer epos",
    btnAnswer: "Vra Dikta-Tor om te antwoord.",
    btnRefine: "Vra Dikta-Tor om antwoord te verfyn.",
    btnCopyAnswer: "Kopieer antwoord",
    btnWhatsapp: "Kopieer na WhatsApp",
    btnFeedback: "Evalueer",
    btnFreeformFeedback: "Gee terugvoer",
    freeformModalTitle: "Gee terugvoer",
    freeformInfoNote:
      "Jou kommentaar sal omgesit word in 'n geformateerde vorm so jy kan jou kommentaar stuur net soos dit hier verskyn.",
    freeformLabel: "Jou kommentaar",
    freeformPlaceholder: "Skryf of dikteer jou kommentaar hier…",
    freeformSubmit: "Stuur",
    freeformBack: "Terug",
    freeformEmptyPrompt: "Voeg eers kommentaar by",
    installApp: "Installeer Dikta-Tor",
    dictationPlaceholder: "Tik of praat jou hart uit...",
    emailInputPlaceholder: "Dikteer of tik jou notas vir die epos...",
    emailOutputPlaceholder: "AI epos verskyn hier...",
    answerContextPlaceholder: "Plak konteks / bron-teks hier...",
    answerQuestionPlaceholder: "Praat of tik jou vraag hier...",
    answerOutputPlaceholder: "AI antwoord verskyn hier...",
    ready: "Gereed",
    selectedAfr: "Afrikaans gekies",
    selectedEng: "Engels gekies",
    cleared: "Uitgevee !",
    addTextFirst: "Voeg eers teks by",
    writingEmail: "Skryf epos...",
    emailReady: "Epos gereed",
    needContextAndQuestion: "Plak konteks en voeg vraag by",
    buildingAnswer: "Bou antwoord...",
    answerReady: "Antwoord gereed",
    noAnswerToRefine: "Geen antwoord om te verfyn nie",
    refining: "Verfyn...",
    refinedDone: "Verfyn klaar",
    micUnavailable: "Mikrofoon is nie beskikbaar nie",
    listening: "Besig om te luister",
    transcribing: "Transkribeer...",
    transcribeTooShort:
      "Opname te kort of te stil — praat ’n volle sin en wag tot “Moeg gepraat” klaar is voordat jy weer begin.",
    noSpeechFound: "Geen spraak gevind",
    textAdded: "Teks bygevoeg",
    noTextToCopy: "Geen teks om te kopieer",
    copied: "Gekopieer",
    copyFailed: "Kopieer het misluk",
    pasteEmpty: "Niks in knipbord om te plak nie",
    pasteFailed: "Plak het misluk — gee asseblief knipbord-toegang",
    pasteIosHint: "Op iPhone: tik in die teksveld, hou vas, kies Plak",
    whatsappOpened: "WhatsApp oopgemaak",
    whatsappFallback: "WhatsApp nie beskikbaar nie, teks is gekopieer",
    diktafoonShareWhatsappAria: "Stuur teks na WhatsApp",
    diktafoonShareEmailAria: "Maak epos oop met teks uit die boks",
    diktafoonShareLetterAria: "Maak Google Docs oop vir brief met teks uit die boks",
    mailtoDefaultSubject: "Boodskap vanaf Dikta-Tor",
    letterOpened: "Google Docs oopgemaak",
    letterCopied: "Briefteks is gekopieer - plak in Google Docs",
    appShareOpened: "App-skakel oop in WhatsApp",
    appShareCopied: "App-skakel gekopieer",
    feedbackSubmitted: "Dankie vir jou terugvoer!",
    feedbackSaveFailed: "Terugvoer kon nie gestoor word nie",
    feedbackSaving: "Stoor terugvoer...",
    feedbackSelectPrompt: "Kies asseblief minstens een opsie",
    appInstalled: "Applikasie is geinstaller. 'n Ikoon sal nou deel wees van jou tuis-skerm",
    installUnavailable: "Installeer tans nie beskikbaar nie",
    installHowToIos: "Op iPhone: tik Deel in Safari en kies 'Add to Home Screen'.",
    installHowToAndroid:
      "Op Android: maak Chrome menu oop en kies 'Install app' of 'Add to Home screen'.",
    fallbackEnabled: "ElevenLabs geblokkeer. Gebruik nou tydelik foon spraakherkenning.",
    fallbackRetry: "Probeer weer: fallback is nou aan.",
    fallbackActive: "Fallback is aktief: gebruik foon spraakherkenning.",
    fallbackUnsupported: "Foon se spraakherkenning word nie in hierdie blaaier ondersteun nie.",
    rewritingMyWords: "Herskryf my woorde...",
    rewrittenMyWordsDone: "Teks is herskryf.",
    rewritingBestChoice: "Herskryf beste woordkeuse...",
    rewrittenBestChoiceDone: "Beste woordkeuse is klaar.",
    btnTtsListen: "Luister een keer",
    btnReadTextBox: "Voorlees teks in die boks",
    ttsLoading: "Laai stem…",
    ttsError: "Kon nie voorlees nie",
    raterTitle: "Dokument Gradering",
    raterLoading: "Besig om te gradeer...",
    raterFailed: "Gradeer misluk",
    raterCloseAria: "Sluit",
    raterAriaRate: "Gradeer dokument",
    raterOverallLabel: "Totaal",
    raterRecTitle: "Aanbevelings",
    raterDimAccuracy: "Akkuraatheid",
    raterDimLanguage: "Taal",
    raterDimTone: "Toon",
    raterDimGrammar: "Grammatika",
    raterDimNaturalness: "Natuurlikheid",
    raterDimCompleteness: "Volledigheid",
    outlookFetch: "📥 Haal uit Outlook",
    outlookDisconnect: "Ontkoppel Outlook",
    outlookModalTitle: "Kies ’n boodskap",
    outlookLoading: "Laai boodskappe…",
    outlookError: "Kon nie Outlook laai nie",
    outlookEmpty: "Geen boodskappe nie",
    outlookDisconnected: "Outlook ontkoppel",
    outlookPopupBlocked: "Pop-up geblokkeer — laat toe vir Outlook-aanmelding",
  },
  en: {
    writingEmail: "Writing email...",
    emailReady: "Email ready",
    writingWhatsapp: "Writing WhatsApp...",
    whatsappReady: "WhatsApp ready",
    writingLetter: "Writing letter...",
    letterReady: "Letter ready",
    addTextFirst: "Add text first",
    btnWhatsapp: "Copy to WhatsApp",
    whatsappOpened: "WhatsApp opened",
    whatsappFallback: "WhatsApp not available, text copied",
    diktafoonShareWhatsappAria: "Send text to WhatsApp",
    diktafoonShareEmailAria: "Open email with text from the box",
    diktafoonShareLetterAria: "Open Google Docs for a letter with text from the box",
    appShareOpened: "App link opened in WhatsApp",
    appShareCopied: "App link copied",
    raterTitle: "Document Rating",
    raterLoading: "Rating...",
    raterFailed: "Rating failed",
    raterCloseAria: "Close",
    raterAriaRate: "Rate document",
    raterOverallLabel: "Overall",
    raterRecTitle: "Recommendations",
    raterDimAccuracy: "Accuracy",
    raterDimLanguage: "Language",
    raterDimTone: "Tone",
    raterDimGrammar: "Grammar",
    raterDimNaturalness: "Naturalness",
    raterDimCompleteness: "Completeness",
    outlookFetch: "📥 Fetch from Outlook",
    outlookDisconnect: "Disconnect Outlook",
    outlookModalTitle: "Choose a message",
    outlookLoading: "Loading messages…",
    outlookError: "Could not load Outlook",
    outlookEmpty: "No messages",
    outlookDisconnected: "Outlook disconnected",
    outlookPopupBlocked: "Pop-up blocked — allow pop-ups to sign in to Outlook",
    installHowToIos: "On iPhone: tap Share in Safari and choose 'Add to Home Screen'.",
    installHowToAndroid:
      "On Android: open the Chrome menu and choose 'Install app' or 'Add to Home screen'.",
  },
};

let language = "af";
let serverTtsAvailable = false;
/* Start at 1 so non-AI dictation can use TTS; AI rewrites call markDiktafoonAiOutputForTts to bump. */
let diktafoonTtsGeneration = 1;
let diktafoonTtsPlayedGeneration = 0;
let diktafoonTtsBusy = false;
let diktafoonTtsAudio = null;
let documentRaterDiktafoonInput = "";
let documentRaterDiktafoonFormat = "dictation";
let documentRaterEposInput = "";
let documentRaterAntwoordInput = "";

const RATER_DIM_KEYS = ["accuracy", "language", "tone", "grammar", "naturalness", "completeness"];
const RATER_DIM_I18N = {
  accuracy: "raterDimAccuracy",
  language: "raterDimLanguage",
  tone: "raterDimTone",
  grammar: "raterDimGrammar",
  naturalness: "raterDimNaturalness",
  completeness: "raterDimCompleteness",
};
let activeInputId = "diktafoon-text";
let mediaRecorder = null;
let mediaStream = null;
let stopRecordingShouldReleaseStream = false;
/** Extra mic stream used only for the waveform when dictating via Web Speech (no MediaRecorder audio). */
let vizMeterStream = null;
let audioChunks = [];
/** Ensures each stop→transcribe finishes before the next recording clears buffers (avoids wrong/gibberish STT). */
let mediaTranscribeTail = Promise.resolve();
let recording = false;
const recordingLockPrevDisabled = new WeakMap();
let pingPlayed = false;
let toastTimer = null;
let activeStartButton = null;
let deferredInstallPrompt = null;
let speechRecognition = null;
/** Browser STT: textarea value at session start; finals accumulate here until Stop (Moeg gepraat). */
let speechSessionStartText = "";
let speechSessionBuffer = "";
const isDesktop = !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
let useBrowserSpeechFallback = false;
try {
  useBrowserSpeechFallback = localStorage.getItem("useBrowserSpeechFallback") === "1";
} catch (_storageError) {
  useBrowserSpeechFallback = false;
}
debug(`isDesktop=${isDesktop} useBrowserSpeechFallback=${useBrowserSpeechFallback}`);
let recordingStartedAtMs = 0;
let startPending = false;
let startAttemptId = 0;
/** iOS: browser STT session started via prefer-webkit path (stopRecording must treat like fallback). */
let iosBrowserSpeechSession = false;
/** 0 = Afrikaans logo, 1 = English — drives crossfade + slide */
let logoBlend = 0;
let logoLastTapAt = 0;

function trRater(key) {
  const pack = MESSAGES[language];
  return (pack && pack[key]) || MESSAGES.af[key] || key;
}

function scoreToBand(score) {
  const s = Number(score);
  if (!Number.isFinite(s)) {
    return "rater-band-mid";
  }
  if (s <= 4) {
    return "rater-band-low";
  }
  if (s <= 7) {
    return "rater-band-mid";
  }
  return "rater-band-high";
}

function buildRaterRowsIfNeeded() {
  const host = document.getElementById("rater-rows");
  if (!host || host.dataset.built === "1") {
    return;
  }
  host.dataset.built = "1";
  host.innerHTML = RATER_DIM_KEYS.map(
    (k) =>
      `<div class="rater-row" data-dim="${k}">` +
      `<span class="rater-dim-label"></span>` +
      `<div class="rater-bar-bg"><div class="rater-bar-fill"></div></div>` +
      `<span class="rater-dim-score">—/10</span>` +
      `</div>`,
  ).join("");
}

function syncDocumentRaterChrome() {
  document.querySelectorAll("[data-document-rater]").forEach((btn) => {
    btn.setAttribute("aria-label", trRater("raterAriaRate"));
  });
  const closeBtn = document.getElementById("rater-close");
  if (closeBtn) {
    closeBtn.setAttribute("aria-label", trRater("raterCloseAria"));
  }
  const titleEl = document.getElementById("rater-panel-title");
  if (titleEl) {
    titleEl.textContent = trRater("raterTitle");
  }
  const loadEl = document.getElementById("rater-loading");
  if (loadEl) {
    loadEl.textContent = trRater("raterLoading");
  }
  const overallLab = document.getElementById("rater-overall-label");
  if (overallLab) {
    overallLab.textContent = trRater("raterOverallLabel");
  }
  const recTitle = document.getElementById("rater-rec-title");
  if (recTitle) {
    recTitle.textContent = trRater("raterRecTitle");
  }
  RATER_DIM_KEYS.forEach((k) => {
    const row = document.querySelector(`#rater-rows .rater-row[data-dim="${k}"]`);
    const lab = row?.querySelector(".rater-dim-label");
    if (lab) {
      lab.textContent = trRater(RATER_DIM_I18N[k]);
    }
  });
}

function getInputForDocumentRater(scope) {
  if (scope === "epos") {
    const s = documentRaterEposInput.trim();
    return s || readInputValue("epos-text").trim();
  }
  if (scope === "antwoord") {
    const s = documentRaterAntwoordInput.trim();
    if (s) {
      return s;
    }
    const ctx = readInputValue("antwoord-context").trim();
    const q = readInputValue("antwoord-vraag").trim();
    if (language === "en") {
      return [ctx && `Context:\n${ctx}`, q && `Question:\n${q}`].filter(Boolean).join("\n\n");
    }
    return [ctx && `Konteks:\n${ctx}`, q && `Vraag:\n${q}`].filter(Boolean).join("\n\n");
  }
  return documentRaterDiktafoonInput.trim();
}

function getOutputForDocumentRater(scope) {
  if (scope === "epos") {
    return readInputValue("epos-output").trim();
  }
  if (scope === "antwoord") {
    return readInputValue("antwoord-output").trim();
  }
  return readInputValue("diktafoon-text").trim();
}

function getFormatForDocumentRater(scope) {
  if (scope === "epos") {
    return "email";
  }
  if (scope === "antwoord") {
    return "answer";
  }
  return documentRaterDiktafoonFormat;
}

function mountRaterPanelForScope(scope) {
  const panel = document.getElementById("rater-panel");
  if (!panel) {
    return;
  }
  let mount = null;
  if (scope === "epos") {
    mount = document.querySelector("#tab-epos .output-textarea-rater-wrap");
  } else if (scope === "antwoord") {
    mount = document.querySelector("#tab-antwoord .output-textarea-rater-wrap");
  } else {
    mount = document.querySelector("#tab-diktafoon .diktafoon-textarea-frame");
  }
  if (mount) {
    mount.appendChild(panel);
  }
}

function showRaterPanelLoading(scope) {
  const panel = document.getElementById("rater-panel");
  const loading = document.getElementById("rater-loading");
  const content = document.getElementById("rater-content");
  const err = document.getElementById("rater-error");
  if (!panel || !loading || !content || !err) {
    return;
  }
  mountRaterPanelForScope(scope);
  buildRaterRowsIfNeeded();
  syncDocumentRaterChrome();
  err.hidden = true;
  err.textContent = "";
  content.hidden = true;
  loading.hidden = false;
  panel.style.display = "flex";
  panel.setAttribute("aria-hidden", "false");
}

function showRaterPanelError(message) {
  const loading = document.getElementById("rater-loading");
  const content = document.getElementById("rater-content");
  const err = document.getElementById("rater-error");
  if (!loading || !content || !err) {
    return;
  }
  loading.hidden = true;
  content.hidden = true;
  err.hidden = false;
  err.textContent = message;
}

function renderDocumentRaterResult(data) {
  const loading = document.getElementById("rater-loading");
  const content = document.getElementById("rater-content");
  const err = document.getElementById("rater-error");
  const overallEl = document.getElementById("rater-overall-score");
  const ul = document.getElementById("rater-recommendations");
  if (!loading || !content || !err || !overallEl || !ul) {
    return;
  }
  loading.hidden = true;
  err.hidden = true;
  content.hidden = false;
  const scores = data.scores || {};
  RATER_DIM_KEYS.forEach((k) => {
    const row = document.querySelector(`#rater-rows .rater-row[data-dim="${k}"]`);
    if (!row) {
      return;
    }
    const fill = row.querySelector(".rater-bar-fill");
    const scoreEl = row.querySelector(".rater-dim-score");
    const sc = Number(scores[k]);
    const v = Number.isFinite(sc) ? sc : 0;
    const pct = Math.min(100, Math.max(0, (v / 10) * 100));
    if (fill) {
      fill.classList.remove("rater-band-low", "rater-band-mid", "rater-band-high");
      fill.classList.add(scoreToBand(v));
      fill.style.width = `${pct}%`;
    }
    if (scoreEl) {
      scoreEl.textContent = `${Math.round(v * 10) / 10}/10`;
    }
  });
  const ov = Number(data.overall);
  const overallVal = Number.isFinite(ov) ? ov : 0;
  overallEl.classList.remove("rater-band-low", "rater-band-mid", "rater-band-high");
  overallEl.classList.add(scoreToBand(overallVal));
  overallEl.textContent = `${Math.round(overallVal * 10) / 10}/10`;
  ul.innerHTML = "";
  const recs = Array.isArray(data.recommendations) ? data.recommendations : [];
  recs.forEach((line) => {
    const li = document.createElement("li");
    li.textContent = line;
    ul.appendChild(li);
  });
}

function hideRaterPanel() {
  const panel = document.getElementById("rater-panel");
  const shelf = document.getElementById("rater-panel-shelf");
  if (!panel) {
    return;
  }
  panel.style.display = "none";
  panel.setAttribute("aria-hidden", "true");
  if (shelf) {
    shelf.appendChild(panel);
  }
}

function bindDocumentRater() {
  buildRaterRowsIfNeeded();
  syncDocumentRaterChrome();
  document.querySelectorAll("[data-document-rater]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const scope = btn.getAttribute("data-document-rater");
      if (!scope) {
        return;
      }
      const output = getOutputForDocumentRater(scope);
      if (!output) {
        showToast(t("addTextFirst"));
        return;
      }
      const input = getInputForDocumentRater(scope);
      const format = getFormatForDocumentRater(scope);
      showRaterPanelLoading(scope);
      try {
        const data = await rateDocument({
          input,
          output,
          format,
          language,
        });
        renderDocumentRaterResult(data);
      } catch (e) {
        showRaterPanelError(trRater("raterFailed"));
      }
    });
  });
  document.getElementById("rater-close")?.addEventListener("click", () => {
    hideRaterPanel();
  });
}

setup();

function setup() {
  debug("app boot");
  debug(`ua: ${navigator.userAgent}`);
  debug(`speech api: ${Boolean(window.SpeechRecognition || window.webkitSpeechRecognition)}`);
  debug(`fallback preset: ${useBrowserSpeechFallback ? "on" : "off"}`);
  removeLegacyAddisioneleInstruksiesUi();
  bindTabs();
  maybeOpenOutlookAnswerTab();
  bindOutlookMail();
  bindGenericButtons();
  bindAiButtons();
  bindDocumentRater();
  bindLanguageToggle();
  autoGrowAll();
  let textareaResizeFitTimer = null;
  window.addEventListener("resize", () => {
    clearTimeout(textareaResizeFitTimer);
    textareaResizeFitTimer = window.setTimeout(() => {
      document.querySelectorAll("textarea").forEach((area) => {
        autoGrowTextarea(area);
      });
    }, 150);
  });
  setLanguage("af", false);
  setRecorderButtonState(false);
  updateClearButtonStates();
  setupInstallFlow();
  registerServiceWorker();
  probeHealth();
  probeMicPermission();
  bindInfoModal();
  animateInfoButtonOnOpen();
  bindFeedbackModal();
  bindFreeformFeedbackModal();
  bindPartnerFooterLinkTracking();
  knockWhiteBackgroundFromPartnerLogo();
  bindAdminStatsGesture();
  initAnalytics();
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && recording) {
      stopRecording();
    }
  });
  window.addEventListener("blur", () => {
    if (recording) {
      stopRecording();
    }
  });
  setReady();
}

/** Safety cleanup: remove obsolete "Addisionele instruksies" button if stale markup is served. */
function removeLegacyAddisioneleInstruksiesUi() {
  const byId = document.getElementById("addisionele-instruksies-btn");
  const byClass = Array.from(document.querySelectorAll(".addisionele-instruksies-btn"));
  if (byId) {
    byId.remove();
  }
  byClass.forEach((el) => {
    if (el && el.isConnected) {
      el.remove();
    }
  });
}

function bindAdminStatsGesture() {
  if (!appLogoStackEl) {
    return;
  }
  appLogoStackEl.addEventListener("dblclick", () => {
    openAdminStatsWithPassword();
  });
  appLogoStackEl.addEventListener("touchend", (event) => {
    const now = Date.now();
    if (now - logoLastTapAt < 360) {
      event.preventDefault();
      logoLastTapAt = 0;
      openAdminStatsWithPassword();
      return;
    }
    logoLastTapAt = now;
  }, { passive: false });
}

async function openAdminStatsWithPassword() {
  const providedPassword = window.prompt("Admin wagwoord:");
  if (!providedPassword) {
    return;
  }
  try {
    const response = await fetch(`/api/admin/stats?password=${encodeURIComponent(providedPassword)}`, {
      cache: "no-store",
    });
    if (!response.ok) {
      showToast("Verkeerde wagwoord");
      return;
    }
    const stats = await response.json().catch(() => ({}));
    renderAdminStats(stats);
    openAdminStatsModal();
  } catch (_error) {
    showToast("Kon nie statistiek laai nie");
  }
}

function renderAdminStats(stats) {
  if (!adminStatsList) {
    return;
  }
  const hist = stats.historical || {};
  const enabled = Boolean(hist.enabled);
  const totals = hist.totals || {};
  const last30 = hist.last30 || {};
  const byRoute = hist.byRoute || {};

  const usageCards = enabled
    ? `
    <section class="admin-section">
      <h3>Gebruik (histories)</h3>
      <div class="admin-average-card">
        <span>Totale treffers</span>
        <strong>${escapeHtml(String(totals.hits ?? "—"))}</strong>
      </div>
      <div class="admin-average-card">
        <span>Unieke gebruikers (daaglikse som)</span>
        <strong>${escapeHtml(String(totals.unique_visitors ?? "—"))}</strong>
      </div>
      <div class="admin-average-card">
        <span>OpenAI versoeke</span>
        <strong>${escapeHtml(String(totals.openai_requests ?? "—"))}</strong>
      </div>
      <div class="admin-average-card">
        <span>OpenAI tokens</span>
        <strong>${escapeHtml(String(totals.openai_tokens ?? "—"))}</strong>
      </div>
      <div class="admin-average-card">
        <span>ElevenLabs versoeke</span>
        <strong>${escapeHtml(String(totals.elevenlabs_requests ?? "—"))}</strong>
      </div>
      <div class="admin-average-card">
        <span>ElevenLabs klank (MB)</span>
        <strong>${escapeHtml(String(totals.elevenlabs_audio_mb ?? "—"))}</strong>
      </div>
      <div class="admin-average-card">
        <span>Laaste 30 dae: treffers</span>
        <strong>${escapeHtml(String(last30.hits ?? "—"))}</strong>
      </div>
      <div class="admin-average-card">
        <span>Laaste 30 dae: unieke (daaglikse som)</span>
        <strong>${escapeHtml(String(last30.unique_visitors ?? "—"))}</strong>
      </div>
    </section>
    <section class="admin-section">
      <h3>API breekdown (totale)</h3>
      <div class="admin-bars">
        ${Object.keys(byRoute)
          .sort()
          .map((k) => {
            const row = byRoute[k] || {};
            return `<div class="admin-bar-row"><span>${escapeHtml(k)}</span><div class="admin-bar"><i style="width:100%"></i></div><strong>${escapeHtml(String(row.hits ?? 0))}</strong></div>`;
          })
          .join("")}
      </div>
    </section>
  `
    : `
    <section class="admin-section">
      <h3>Gebruik (histories)</h3>
      <article class="admin-comment-card admin-freeform-unavailable">${escapeHtml(String(hist.reason || "Supabase statistiek nie beskikbaar nie."))}</article>
    </section>
  `;
  const partner = stats.partnerFooterClicks || {};
  let partnerClickDisplay = "—";
  if (partner.enabled && typeof partner.total === "number") {
    partnerClickDisplay = escapeHtml(String(partner.total));
  } else if (partner.reason) {
    partnerClickDisplay = escapeHtml(partner.reason);
  }

  const feedback = stats.feedback || {};
  const ratingCounts = feedback.ratingCounts || {};
  const problemCounts = feedback.problemCounts || {};
  const comments = Array.isArray(feedback.comments) ? feedback.comments : [];
  const freeformBlock = feedback.freeformFeedback || {};
  const freeformEntries = Array.isArray(freeformBlock.entries) ? freeformBlock.entries : [];

  const q1Average = feedback.averageRating == null ? "Geen data" : `${feedback.averageRating} / 5`;
  const q1Rows = ["1_1", "1_2", "1_3", "1_4", "1_5"];
  const q2Rows = ["2_1", "2_2", "2_3", "2_4", "2_5"];
  const maxQ1 = Math.max(1, ...q1Rows.map((key) => Number(ratingCounts[key] || 0)));
  const maxQ2 = Math.max(1, ...q2Rows.map((key) => Number(problemCounts[key] || 0)));

  const q1Bars = q1Rows
    .map((key) => {
      const count = Number(ratingCounts[key] || 0);
      const width = Math.max(5, Math.round((count / maxQ1) * 100));
      const scoreLabel = key.split("_")[1];
      return `<div class="admin-bar-row"><span>${scoreLabel}/5</span><div class="admin-bar"><i style="width:${width}%"></i></div><strong>${count}</strong></div>`;
    })
    .join("");

  const q2Bars = q2Rows
    .map((key) => {
      const count = Number(problemCounts[key] || 0);
      const width = Math.max(5, Math.round((count / maxQ2) * 100));
      return `<div class="admin-bar-row"><span>${key}</span><div class="admin-bar"><i style="width:${width}%"></i></div><strong>${count}</strong></div>`;
    })
    .join("");

  const commentsHtml = comments.length
    ? comments
        .map((entry) => `<article class="admin-comment-card">${escapeHtml(entry.text || "")}</article>`)
        .join("")
    : `<article class="admin-comment-card">Geen kommentaar beskikbaar nie.</article>`;

  let freeformSectionHtml = "";
  if (freeformBlock.enabled) {
    const freeformCards = freeformEntries.length
      ? freeformEntries
          .map((entry) => {
            const when = entry.createdAt ? escapeHtml(String(entry.createdAt).slice(0, 19).replace("T", " ")) : "";
            const meta = when ? `<div class="admin-freeform-meta">${when}</div>` : "";
            return `<article class="admin-comment-card admin-freeform-card">${meta}${escapeHtml(entry.text || "")}</article>`;
          })
          .join("")
      : `<article class="admin-comment-card">Nog geen vrye terugvoer nie.</article>`;
    freeformSectionHtml = `
    <section class="admin-section">
      <h3>Vrye terugvoer (Gee terugvoer)</h3>
      <div class="admin-comments">${freeformCards}</div>
    </section>`;
  } else if (freeformBlock.reason) {
    freeformSectionHtml = `
    <section class="admin-section">
      <h3>Vrye terugvoer</h3>
      <article class="admin-comment-card admin-freeform-unavailable">${escapeHtml(freeformBlock.reason)}</article>
    </section>`;
  }

  adminStatsList.innerHTML = `
    ${usageCards}
    <section class="admin-section">
      <h3>myAIpartner skakel (logo)</h3>
      <div class="admin-average-card">
        <span>Totale klikke</span>
        <strong>${partnerClickDisplay}</strong>
      </div>
    </section>
    <section class="admin-section">
      <h3>Vraag 1: Beoordeling</h3>
      <div class="admin-average-card">
        <span>Gemiddelde</span>
        <strong>${q1Average}</strong>
      </div>
      <div class="admin-bars">${q1Bars}</div>
    </section>
    <section class="admin-section">
      <h3>Vraag 2: Probleem kategorie</h3>
      <div class="admin-bars">${q2Bars}</div>
    </section>
    <section class="admin-section">
      <h3>Kommentaar</h3>
      <div class="admin-comments">${commentsHtml}</div>
    </section>
    ${freeformSectionHtml}
  `;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const OUTLOOK_TOKEN_KEY = "outlook_token";
let outlookMessagesCache = [];

function outlookBodyPreview100(body) {
  const t = String(body || "")
    .replace(/\s+/g, " ")
    .trim();
  if (t.length <= 100) return t;
  return `${t.slice(0, 100)}…`;
}

function maybeOpenOutlookAnswerTab() {
  try {
    const u = new URL(window.location.href);
    if (u.searchParams.get("outlook") === "1") {
      switchPanel("antwoord");
      u.searchParams.delete("outlook");
      const qs = u.searchParams.toString();
      const next = `${u.pathname}${qs ? `?${qs}` : ""}${u.hash}`;
      window.history.replaceState({}, "", next);
    }
  } catch (_err) {
    /* ignore */
  }
}

function bindOutlookMail() {
  const fetchBtn = document.getElementById("outlook-fetch-btn");
  const disconnect = document.getElementById("outlook-disconnect");
  const modal = document.getElementById("outlook-modal");
  const closeBtn = document.getElementById("outlook-modal-close");
  const listEl = document.getElementById("outlook-msg-list");
  const modalStatusEl = document.getElementById("outlook-modal-status");
  const modalPanel = modal?.querySelector(".outlook-modal-panel");

  if (!fetchBtn || !modal || !listEl) {
    return;
  }

  function openOutlookModal() {
    modal.classList.remove("hidden");
    modal.setAttribute("aria-hidden", "false");
  }

  function closeOutlookModal() {
    modal.classList.add("hidden");
    modal.setAttribute("aria-hidden", "true");
    if (modalStatusEl) modalStatusEl.textContent = "";
    listEl.innerHTML = "";
  }

  function setOutlookStatus(text) {
    if (modalStatusEl) modalStatusEl.textContent = text || "";
  }

  function openOutlookAuthPopup() {
    const url = `${window.location.origin}/api/outlook/auth?popup=1`;
    const features = "width=500,height=600,left=80,top=80,scrollbars=yes,resizable=yes";
    const w = window.open(url, "outlook_oauth", features);
    if (!w) {
      showToast(msg("outlookPopupBlocked"));
      return null;
    }
    try {
      w.focus();
    } catch (_e) {
      /* ignore */
    }
    return w;
  }

  async function loadOutlookMessagesIntoModal() {
    let tok = null;
    try {
      tok = localStorage.getItem(OUTLOOK_TOKEN_KEY);
    } catch (_e) {
      tok = null;
    }
    if (!tok) {
      openOutlookAuthPopup();
      return;
    }
    openOutlookModal();
    setOutlookStatus(msg("outlookLoading"));
    listEl.innerHTML = "";
    outlookMessagesCache = [];
    try {
      const r = await fetch(`/api/outlook/messages?token=${encodeURIComponent(tok)}`, { cache: "no-store" });
      if (r.status === 401) {
        try {
          localStorage.removeItem(OUTLOOK_TOKEN_KEY);
        } catch (_e2) {
          /* ignore */
        }
        closeOutlookModal();
        openOutlookAuthPopup();
        return;
      }
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        setOutlookStatus(j.error || msg("outlookError"));
        return;
      }
      const arr = await r.json();
      if (!Array.isArray(arr) || arr.length === 0) {
        setOutlookStatus(msg("outlookEmpty"));
        return;
      }
      outlookMessagesCache = arr;
      setOutlookStatus("");
      const frag = document.createDocumentFragment();
      arr.forEach((m, i) => {
        const li = document.createElement("li");
        li.className = "outlook-msg-row";
        li.dataset.index = String(i);
        li.setAttribute("role", "option");
        li.tabIndex = 0;
        const main = document.createElement("div");
        main.className = "outlook-msg-row-main";
        const from = escapeHtml(m.from || "—");
        const subj = escapeHtml(m.subject || "(no subject)");
        const dateStr = m.date ? new Date(m.date).toLocaleString() : "—";
        const dateEsc = escapeHtml(dateStr);
        main.innerHTML = `<span class="outlook-msg-cell outlook-msg-from">${from}</span><span class="outlook-msg-sep" aria-hidden="true">|</span><span class="outlook-msg-cell outlook-msg-subj">${subj}</span><span class="outlook-msg-sep" aria-hidden="true">|</span><span class="outlook-msg-cell outlook-msg-date">${dateEsc}</span>`;
        li.appendChild(main);
        const prevText = outlookBodyPreview100(m.body);
        if (prevText) {
          const preview = document.createElement("div");
          preview.className = "outlook-msg-preview";
          preview.setAttribute("aria-hidden", "true");
          preview.textContent = prevText;
          li.appendChild(preview);
        }
        frag.appendChild(li);
      });
      listEl.appendChild(frag);
    } catch (_err) {
      setOutlookStatus(msg("outlookError"));
    }
  }

  window.addEventListener("message", (e) => {
    if (e.origin !== window.location.origin) return;
    const d = e.data;
    if (!d || typeof d !== "object") return;
    if (d.type === "dikta_outlook_token" && typeof d.access_token === "string") {
      try {
        localStorage.setItem(OUTLOOK_TOKEN_KEY, d.access_token);
      } catch (_e) {
        /* ignore */
      }
      switchPanel("antwoord");
      void loadOutlookMessagesIntoModal();
      return;
    }
    if (d.type === "dikta_outlook_oauth_error" && d.error != null) {
      showToast(String(d.error));
    }
  });

  disconnect?.addEventListener("click", () => {
    try {
      localStorage.removeItem(OUTLOOK_TOKEN_KEY);
    } catch (_e) {
      /* ignore */
    }
    showToast(msg("outlookDisconnected"));
  });

  modal.addEventListener("click", (e) => {
    if (modalPanel && !modalPanel.contains(e.target)) {
      closeOutlookModal();
    }
  });

  closeBtn?.addEventListener("click", closeOutlookModal);

  listEl.addEventListener("click", (e) => {
    const row = e.target.closest(".outlook-msg-row");
    if (!row) return;
    const idx = Number(row.dataset.index);
    const picked = outlookMessagesCache[idx];
    if (!picked) return;
    setInputValue("antwoord-context", picked.body || "");
    const ta = document.getElementById("antwoord-context");
    if (ta) autoGrowTextarea(ta);
    closeOutlookModal();
  });

  fetchBtn.addEventListener("click", () => {
    void loadOutlookMessagesIntoModal();
  });
}

function openAdminStatsModal() {
  if (!adminStatsModal) {
    return;
  }
  adminStatsModal.classList.remove("hidden");
  adminStatsModal.setAttribute("aria-hidden", "false");
  adminStatsTitle?.focus();
}

function closeAdminStatsModal() {
  if (!adminStatsModal) {
    return;
  }
  adminStatsModal.classList.add("hidden");
  adminStatsModal.setAttribute("aria-hidden", "true");
}

function bindInfoModal() {
  if (!appInfoModal || !appInfoBtn) {
    return;
  }
  function openModal() {
    appInfoModal.classList.remove("hidden");
    appInfoModal.setAttribute("aria-hidden", "false");
    const panel = appInfoModal.querySelector(".info-modal-panel");
    if (panel) {
      panel.scrollTop = 0;
      requestAnimationFrame(() => {
        panel.scrollTop = 0;
      });
    }
    appInfoTitle?.focus();
  }
  function closeModal() {
    appInfoModal.classList.add("hidden");
    appInfoModal.setAttribute("aria-hidden", "true");
    appInfoBtn.focus();
  }
  appInfoBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    openModal();
  });
  appInfoClose?.addEventListener("click", closeModal);
  appInfoBackdrop?.addEventListener("click", closeModal);
  adminStatsClose?.addEventListener("click", closeAdminStatsModal);
  adminStatsBackdrop?.addEventListener("click", closeAdminStatsModal);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !appInfoModal.classList.contains("hidden")) {
      closeModal();
      return;
    }
    if (e.key === "Escape" && adminStatsModal && !adminStatsModal.classList.contains("hidden")) {
      closeAdminStatsModal();
      return;
    }
    if (e.key === "Escape" && freeformFeedbackModal && !freeformFeedbackModal.classList.contains("hidden")) {
      closeFreeformFeedbackModal();
      return;
    }
    if (e.key === "Escape" && feedbackModal && !feedbackModal.classList.contains("hidden")) {
      closeFeedbackModal();
    }
  });
}

function animateInfoButtonOnOpen() {
  if (!appInfoBtn) return;
  // Once per page load (app open)
  try {
    if (sessionStorage.getItem("dikta_tor_info_btn_intro_v1") === "1") return;
    sessionStorage.setItem("dikta_tor_info_btn_intro_v1", "1");
  } catch (_storageError) {
    /* ignore storage failures and continue rendering UI */
  }

  const originalHtml = appInfoBtn.innerHTML;
  appInfoBtn.textContent = "Lees hier as jy nog nie het";
  appInfoBtn.classList.add("info-btn-intro");

  window.setTimeout(() => {
    appInfoBtn.classList.remove("info-btn-intro");
    appInfoBtn.innerHTML = originalHtml || "i";
  }, 2700);
}

function bindFeedbackModal() {
  if (!feedbackModal) {
    return;
  }
  feedbackBackdrop?.addEventListener("click", closeFeedbackModal);
  feedbackBackBtn?.addEventListener("click", closeFeedbackModal);
  feedbackSubmitBtn?.addEventListener("click", submitFeedbackLocalOnly);
}

function bindFreeformFeedbackModal() {
  if (!freeformFeedbackModal) {
    return;
  }
  freeformFeedbackBackdrop?.addEventListener("click", closeFreeformFeedbackModal);
  freeformFeedbackBackBtn?.addEventListener("click", closeFreeformFeedbackModal);
  freeformFeedbackSubmitBtn?.addEventListener("click", submitFreeformFeedback);
}

function openFreeformFeedbackModal() {
  if (!freeformFeedbackModal) {
    return;
  }
  freeformFeedbackModal.classList.remove("hidden");
  freeformFeedbackModal.setAttribute("aria-hidden", "false");
  freeformFeedbackTitle?.focus();
}

function closeFreeformFeedbackModal() {
  if (!freeformFeedbackModal) {
    return;
  }
  freeformFeedbackModal.classList.add("hidden");
  freeformFeedbackModal.setAttribute("aria-hidden", "true");
}

async function submitFreeformFeedback() {
  const text = String(freeformFeedbackTextEl?.value || "").trim();
  if (!text) {
    showToast(t("freeformEmptyPrompt"));
    return;
  }
  try {
    if (freeformFeedbackSubmitBtn) {
      freeformFeedbackSubmitBtn.disabled = true;
    }
    setBusy(t("feedbackSaving"));
    const response = await fetch("/api/feedback/freeform", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text, language }),
    });
    if (!response.ok) {
      const errorBody = await response.json().catch(() => ({}));
      throw new Error(errorBody?.error || `freeform feedback failed (${response.status})`);
    }
    if (freeformFeedbackTextEl) {
      freeformFeedbackTextEl.value = "";
      freeformFeedbackTextEl.dispatchEvent(new Event("input"));
    }
    showToast(t("feedbackSubmitted"));
    closeFreeformFeedbackModal();
  } catch (error) {
    showToast(`${t("feedbackSaveFailed")}: ${error?.message || "onbekend"}`);
  } finally {
    if (freeformFeedbackSubmitBtn) {
      freeformFeedbackSubmitBtn.disabled = false;
    }
    setReady();
  }
}

/** Replace near-white JPEG background with transparency so the black tile shows through. */
function knockWhiteBackgroundFromPartnerLogo() {
  const link = document.getElementById("myaipartner-footer-link");
  const imgEl = link?.querySelector("img");
  if (!link || !imgEl) {
    return;
  }

  function process() {
    if (!imgEl.naturalWidth) {
      return;
    }
    try {
      const w = imgEl.naturalWidth;
      const h = imgEl.naturalHeight;
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        return;
      }
      ctx.drawImage(imgEl, 0, 0);
      const imageData = ctx.getImageData(0, 0, w, h);
      const d = imageData.data;
      const thr = 248;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i] >= thr && d[i + 1] >= thr && d[i + 2] >= thr) {
          d[i + 3] = 0;
        }
      }
      ctx.putImageData(imageData, 0, 0);
      imgEl.src = canvas.toDataURL("image/png");
      link.classList.add("partner-logo-knockout-done");
    } catch (_e) {
      link.classList.add("partner-logo-knockout-failed");
    }
  }

  if (imgEl.complete && imgEl.naturalWidth) {
    process();
  } else {
    imgEl.addEventListener("load", () => process(), { once: true });
    imgEl.addEventListener("error", () => link.classList.add("partner-logo-knockout-failed"), { once: true });
  }
}

function bindPartnerFooterLinkTracking() {
  const link = document.getElementById("myaipartner-footer-link");
  if (!link) {
    return;
  }
  link.addEventListener("click", () => {
    if (typeof window.gtag === "function") {
      window.gtag("event", "partner_site_click", {
        link_url: "https://www.myaipartner.co.za",
        event_category: "outbound",
      });
    }
    fetch("/api/track/partner-link", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slug: "footer_logo" }),
      keepalive: true,
    }).catch(() => {});
  });
}

function openFeedbackModal() {
  if (!feedbackModal) {
    return;
  }
  feedbackModal.classList.remove("hidden");
  feedbackModal.setAttribute("aria-hidden", "false");
  feedbackTitle?.focus();
}

function closeFeedbackModal() {
  if (!feedbackModal) {
    return;
  }
  feedbackModal.classList.add("hidden");
  feedbackModal.setAttribute("aria-hidden", "true");
}

async function submitFeedbackLocalOnly() {
  const selectedRating = document.querySelector('input[name="feedback-rating"]:checked');
  const selectedProblem = document.querySelector('input[name="feedback-problem"]:checked');
  const notes = String(feedbackTextEl?.value || "").trim();
  if (!selectedRating && !selectedProblem) {
    showToast(t("feedbackSelectPrompt"));
    return;
  }
  debug(
    `feedback local submit: rating=${selectedRating?.value || "none"} problem=${selectedProblem?.value || "none"} chars=${notes.length}`,
  );
  try {
    if (feedbackSubmitBtn) {
      feedbackSubmitBtn.disabled = true;
    }
    setBusy(t("feedbackSaving"));
    const response = await fetch("/api/feedback", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ratingChoice: selectedRating?.value || null,
        problemChoice: selectedProblem?.value || null,
        notes,
      }),
    });
    if (!response.ok) {
      const errorBody = await response.json().catch(() => ({}));
      throw new Error(errorBody?.error || `feedback save failed (${response.status})`);
    }
    const checkedInputs = Array.from(document.querySelectorAll('input[name="feedback-rating"], input[name="feedback-problem"]'));
    checkedInputs.forEach((input) => {
      input.checked = false;
    });
    if (feedbackTextEl) {
      feedbackTextEl.value = "";
      feedbackTextEl.dispatchEvent(new Event("input"));
    }
    showToast(t("feedbackSubmitted"));
    closeFeedbackModal();
  } catch (error) {
    showToast(`${t("feedbackSaveFailed")}: ${error?.message || "onbekend"}`);
  } finally {
    if (feedbackSubmitBtn) {
      feedbackSubmitBtn.disabled = false;
    }
    setReady();
  }
}

/** GA4 when GA_MEASUREMENT_ID is set on the server (see /api/config). No login; anonymous page metrics. */
function initAnalytics() {
  fetch("/api/config", { cache: "no-store" })
    .then((r) => r.json().catch(() => ({})))
    .then((config) => {
      const id = config?.gaMeasurementId;
      if (!id || typeof id !== "string" || !/^G-[A-Z0-9]+$/i.test(id)) {
        return;
      }
      const ext = document.createElement("script");
      ext.async = true;
      ext.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
      document.head.appendChild(ext);
      const inline = document.createElement("script");
      inline.textContent = [
        "window.dataLayer=window.dataLayer||[];",
        "function gtag(){dataLayer.push(arguments);}",
        "gtag('js',new Date());",
        `gtag('config','${id.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}');`,
      ].join("");
      document.head.appendChild(inline);
    })
    .catch(() => {});
}

async function probeHealth() {
  try {
    const response = await fetch("/api/health", { cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    serverTtsAvailable = Boolean(data.ttsAvailable ?? data.googleTtsAvailable);
    diktafoonTtsButtons.forEach((btn) => {
      btn.classList.toggle("hidden", !serverTtsAvailable);
      btn.setAttribute("aria-label", t("btnReadTextBox"));
    });
    updateDiktafoonTtsButton();
    debug(`health ${response.status}: ${JSON.stringify(data)}`);
  } catch (error) {
    debug(`health failed: ${error?.message || "unknown error"}`);
  }
}

function markDiktafoonAiOutputForTts() {
  diktafoonTtsGeneration += 1;
  if (diktafoonTtsAudio) {
    try {
      diktafoonTtsAudio.pause();
    } catch (_e) {
      /* ignore */
    }
    diktafoonTtsAudio = null;
  }
  diktafoonTtsBusy = false;
  updateDiktafoonTtsButton();
}

function updateDiktafoonTtsButton() {
  if (diktafoonTtsButtons.length === 0 || !serverTtsAvailable) {
    return;
  }
  const text = readInputValue("diktafoon-text").trim();
  const eligible = text.length > 0 && !diktafoonTtsBusy;
  diktafoonTtsButtons.forEach((btn) => {
    btn.disabled = !eligible;
  });
}

async function playDiktafoonTtsOnce() {
  if (!serverTtsAvailable) {
    return;
  }
  const text = readInputValue("diktafoon-text").trim();
  if (!text) {
    showToast(t("addTextFirst"));
    return;
  }
  if (diktafoonTtsBusy) {
    return;
  }
  diktafoonTtsBusy = true;
  updateDiktafoonTtsButton();
  showToast(t("ttsLoading"), 1800);
  let objectUrl = null;
  try {
    const blob = await fetchTtsMpeg(text, language);
    objectUrl = URL.createObjectURL(blob);
    const audio = new Audio(objectUrl);
    diktafoonTtsAudio = audio;
    const cleanup = () => {
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
        objectUrl = null;
      }
      diktafoonTtsAudio = null;
      diktafoonTtsBusy = false;
      updateDiktafoonTtsButton();
    };
    audio.addEventListener("ended", () => {
      diktafoonTtsPlayedGeneration = diktafoonTtsGeneration;
      cleanup();
    });
    audio.addEventListener("error", () => {
      showToast(t("ttsError"));
      cleanup();
    });
    await audio.play();
  } catch (error) {
    showToast(error?.message || t("ttsError"));
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
    diktafoonTtsBusy = false;
    diktafoonTtsAudio = null;
    updateDiktafoonTtsButton();
  }
}

async function probeMicPermission() {
  try {
    if (!navigator.permissions || !navigator.permissions.query) {
      debug("mic permission api: unsupported");
      return;
    }
    const result = await navigator.permissions.query({ name: "microphone" });
    debug(`mic permission: ${result.state}`);
  } catch (error) {
    debug(`mic permission check failed: ${error?.message || "unknown error"}`);
  }
}

function buildInstallInstructionModal() {
  if (document.getElementById("__install-modal")) return;
  const isIos = /iPhone|iPad|iPod/i.test(navigator.userAgent);
  const isAndroid = /Android/i.test(navigator.userAgent);
  let steps = [];
  if (isIos) {
    steps = [
      "1. Tik die <strong>Deel</strong>-knoppie (□↑) onderaan Safari",
      "2. Rol af en tik <strong>\"Voeg by tuisskerm\"</strong>",
      "3. Tik <strong>Voeg by</strong> regs bo",
    ];
  } else if (isAndroid) {
    steps = [
      "1. Tik die <strong>drie kolletjies ⋮</strong> regs bo in Chrome",
      "2. Tik <strong>\"Voeg by tuisskerm\"</strong> of <strong>\"Installeer app\"</strong>",
      "3. Tik <strong>Installeer</strong> om te bevestig",
    ];
  } else {
    steps = [
      "1. Klik die <strong>installeer-ikoon ⊕</strong> in die adresbalk",
      "2. Klik <strong>\"Installeer\"</strong> om te bevestig",
    ];
  }
  const modal = document.createElement("div");
  modal.id = "__install-modal";
  modal.style.cssText = "position:fixed;inset:0;z-index:99998;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,0.75);padding:1rem;";
  modal.innerHTML = `
    <div style="background:#111;border:1px solid #2a2a2a;border-radius:16px;padding:1.5rem;max-width:380px;width:100%;color:#eee;font-family:sans-serif;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:1rem;">
        <strong style="font-size:1rem;color:#4ade80;">📲 Installeer Dikta-Tor</strong>
        <button id="__install-modal-close" style="background:none;border:none;color:#888;font-size:1.5rem;cursor:pointer;line-height:1;padding:0 4px;">×</button>
      </div>
      <p style="margin:0 0 1rem;font-size:0.85rem;color:#aaa;">Voeg Dikta-Tor by jou tuisskerm — geen app-winkel nodig nie.</p>
      <div style="font-size:0.9rem;line-height:2;">${steps.map((s) => `<div>${s}</div>`).join("")}</div>
      <button id="__install-modal-done" style="margin-top:1.2rem;width:100%;padding:0.75rem;background:#4ade80;color:#000;border:none;border-radius:8px;font-size:0.95rem;font-weight:700;cursor:pointer;">Klaar gedoen ✓</button>
    </div>`;
  document.body.appendChild(modal);
  const close = () => modal.remove();
  document.getElementById("__install-modal-close").addEventListener("click", close);
  document.getElementById("__install-modal-done").addEventListener("click", close);
  modal.addEventListener("click", (e) => { if (e.target === modal) close(); });
}

function setupInstallFlow() {
  if (!installBtn) return;

  // Hide if already installed as PWA
  if (isStandaloneMode()) {
    installBtn.classList.add("hidden");
    return;
  }

  // Default hidden: only show when browser exposes native install prompt.
  installBtn.classList.add("hidden");

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    installBtn.classList.remove("hidden");
  });

  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    installBtn.classList.add("hidden");
    window.setTimeout(() => showToast(t("appInstalled"), 4000), 1000);
  });

  installBtn.addEventListener("click", async () => {
    if (deferredInstallPrompt) {
      try {
        deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        if (choice?.outcome === "accepted") {
          installBtn.classList.add("hidden");
        }
      } finally {
        deferredInstallPrompt = null;
      }
    } else {
      // No fallback modal/toast: if prompt is unavailable, do nothing.
    }
  });

  // First-visit nudge: pulse install button after 8s to draw attention
  const NUDGE_KEY = "dikta_install_nudge_v1";
  let nudgeSeen = false;
  try {
    nudgeSeen = sessionStorage.getItem(NUDGE_KEY) === "1";
    if (!nudgeSeen) {
      sessionStorage.setItem(NUDGE_KEY, "1");
    }
  } catch (_storageError) {
    nudgeSeen = false;
  }
  if (!nudgeSeen) {
    setTimeout(() => {
      if (!isStandaloneMode() && installBtn && !installBtn.classList.contains("hidden")) {
        if (!document.getElementById("__pulse-style")) {
          const s = document.createElement("style");
          s.id = "__pulse-style";
          s.textContent = "@keyframes pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.06)}}";
          document.head.appendChild(s);
        }
        installBtn.style.animation = "pulse 0.8s ease-in-out 3";
      }
    }, 8000);
  }
}

function isStandaloneMode() {
  return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
}

async function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) {
    return;
  }
  try {
    await navigator.serviceWorker.register("/sw.js");
    debug("service worker registered");
  } catch (error) {
    debug(`service worker register failed: ${error?.message || "unknown error"}`);
  }
}

function bindTabs() {
  switchPanel("diktafoon");
}

function switchPanel(tabKey) {
  tabPanels.forEach((panel) => {
    panel.classList.toggle("active", panel.id === `tab-${tabKey}`);
  });
}

function bindLanguageToggle() {
  if (!languageToggleEl || langOptionEls.length === 0) {
    return;
  }

  function blendFromClientX(clientX) {
    const r = languageToggleEl.getBoundingClientRect();
    if (r.width <= 0) {
      return logoBlend;
    }
    return Math.max(0, Math.min(1, (clientX - r.left) / r.width));
  }

  function applyBlendFromClientX(clientX) {
    setLogoBlend(blendFromClientX(clientX));
  }

  let sliderPointerId = null;

  languageToggleEl.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) {
      return;
    }
    sliderPointerId = e.pointerId;
    languageToggleEl.classList.add("is-dragging");
    try {
      languageToggleEl.setPointerCapture(e.pointerId);
    } catch (_err) {
      /* ignore */
    }
    applyBlendFromClientX(e.clientX);
  });

  languageToggleEl.addEventListener("pointermove", (e) => {
    if (sliderPointerId !== e.pointerId) {
      return;
    }
    applyBlendFromClientX(e.clientX);
  });

  languageToggleEl.addEventListener("pointerup", (e) => {
    if (sliderPointerId !== e.pointerId) {
      return;
    }
    sliderPointerId = null;
    languageToggleEl.classList.remove("is-dragging");
    try {
      languageToggleEl.releasePointerCapture(e.pointerId);
    } catch (_err) {
      /* ignore */
    }
    applyBlendFromClientX(e.clientX);
    const next = logoBlend < 0.5 ? "af" : "en";
    setLanguage(next, false);
  });

  languageToggleEl.addEventListener("pointercancel", () => {
    sliderPointerId = null;
    languageToggleEl.classList.remove("is-dragging");
    setLanguage(logoBlend < 0.5 ? "af" : "en", false);
  });

  updateLanguageToggleVisuals();
}

function syncLangButtonsToBlend(blend) {
  if (langOptionEls.length === 0) {
    return;
  }
  langOptionEls.forEach((btn) => {
    const isAf = btn.dataset.lang === "af";
    const on = isAf ? blend < 0.5 : blend >= 0.5;
    btn.classList.toggle("active", on);
    btn.classList.toggle("inactive", !on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  });
}

function setLogoBlend(value) {
  const blend = Math.max(0, Math.min(1, value));
  logoBlend = blend;
  if (languageToggleEl) {
    languageToggleEl.style.setProperty("--blend", String(blend));
  }
  const slidePx = 14;
  const vertNudge = 4;
  if (appLogoAfEl) {
    appLogoAfEl.style.opacity = String(1 - blend);
    appLogoAfEl.style.transform = `translate(${-blend * slidePx}px, ${blend * vertNudge}px)`;
  }
  if (appLogoEnEl) {
    appLogoEnEl.style.opacity = String(blend);
    appLogoEnEl.style.transform = `translate(${(1 - blend) * slidePx}px, ${(1 - blend) * vertNudge}px)`;
  }

  // If only one layer exists (e.g. user removed the AF logo), keep the remaining layer fully visible.
  if (!appLogoAfEl && appLogoEnEl) {
    appLogoEnEl.style.opacity = "1";
    appLogoEnEl.style.transform = "translate(0, 0)";
  }
  if (appLogoAfEl && !appLogoEnEl) {
    appLogoAfEl.style.opacity = "1";
    appLogoAfEl.style.transform = "translate(0, 0)";
  }

  // If these elements are videos, resume playback only when visible to avoid blank/autoplay edge cases.
  if (appLogoAfEl && typeof appLogoAfEl.play === "function" && typeof appLogoAfEl.pause === "function") {
    if (blend < 0.5) {
      appLogoAfEl.play().catch(() => {});
    } else {
      appLogoAfEl.pause();
    }
  }
  if (appLogoEnEl && typeof appLogoEnEl.play === "function" && typeof appLogoEnEl.pause === "function") {
    if (blend >= 0.5) {
      appLogoEnEl.play().catch(() => {});
    } else {
      appLogoEnEl.pause();
    }
  }
  syncLangButtonsToBlend(blend);
}

function updateLanguageToggleVisuals() {
  setLogoBlend(language === "af" ? 0 : 1);
  if (appLogoStackEl) {
    appLogoStackEl.classList.toggle("lang-en", language === "en");
  }
}

function bindLanguage() {
  if (!langAfBtn || !langEnBtn) {
    return;
  }
  langAfBtn.addEventListener("click", () => setLanguage("af"));
  langEnBtn.addEventListener("click", () => setLanguage("en"));
}

function setLanguage(nextLanguage, showToastMessage = true) {
  language = nextLanguage;
  if (langAfBtn && langEnBtn) {
    langAfBtn.classList.toggle("active", language === "af");
    langEnBtn.classList.toggle("active", language === "en");
    langEnBtn.classList.toggle("force-depressed", language === "af");
    langAfBtn.classList.toggle("force-depressed", language === "en");
  }
  applyTranslations();
  updateLanguageToggleVisuals();
  syncDocumentRaterChrome();
  if (!showToastMessage) {
    return;
  }
}

function bindGenericButtons() {
  const allButtons = Array.from(document.querySelectorAll("[data-action]"));
  allButtons.forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      const action = btn.dataset.action;
      const target = btn.dataset.target;
      if (action === "start") {
        activeInputId = target;
        try {
          await startRecording(btn);
        } catch (err) {
          debug(`startRecording error: ${err?.message || err}`);
          startPending = false;
          setRecorderButtonState(false);
          setReady();
        }
        return;
      }
      if (action === "stop") {
        stopRecording();
        return;
      }
      if (action === "clear") {
        setInputValue(target, "");
        showToast(t("cleared"));
        updateClearButtonStates();
        return;
      }
      if (action === "copy") {
        await copyFrom(target);
        return;
      }
      if (action === "paste") {
        await pasteTo(target);
        return;
      }
      if (action === "diktafoon-external-share") {
        const variant = (btn.dataset.shareVariant || "whatsapp").toLowerCase();
        if (variant === "email") {
          pulseDiktafoonShareIcon(btn, "email");
          openDiktafoonMailto(target);
        } else if (variant === "letter") {
          pulseDiktafoonShareIcon(btn, "letter");
          await openDiktafoonLetterTarget(target);
        } else {
          pulseDiktafoonShareIcon(btn, "whatsapp");
          await sendToWhatsapp(target);
        }
        return;
      }
      if (action === "share-app") {
        await shareAppOnWhatsapp();
        return;
      }
      if (action === "open-email") {
        switchPanel("epos");
        return;
      }
      if (action === "open-answer") {
        switchPanel("antwoord");
        return;
      }
      if (action === "open-question") {
        const questionText = readInputValue("diktafoon-text").trim();
        if (!questionText) {
          showToast(t("addTextFirst"));
          return;
        }
        setBusy(t("buildingAnswer"));
        try {
          const answer = await getAnswerFromText("", questionText, language);
          documentRaterDiktafoonInput = answer;
          documentRaterDiktafoonFormat = "answer_direct";
          setInputValue("diktafoon-text", answer);
          showToast(t("answerReady"));
        } catch (error) {
          showToast(error.message);
        } finally {
          setReady();
        }
        return;
      }
      if (action === "open-diktafoon") {
        switchPanel("diktafoon");
        return;
      }
      if (action === "feedback") {
        openFeedbackModal();
        return;
      }
      if (action === "freeform-feedback") {
        openFreeformFeedbackModal();
      }
    });
  });
}

function bindAiButtons() {
  const formatPills = Array.from(document.querySelectorAll(".format-pill"));
  const makeTidyBtn = document.getElementById("make-tidy-btn");
  const rewriteProBtn = document.getElementById("rewrite-pro-btn");

  async function runWriteForMe(type, btn) {
    const source = readInputValue("diktafoon-text").trim();
    if (!source) {
      showToast(t("addTextFirst"));
      return;
    }
    if (btn) {
      btn.disabled = true;
      btn.classList.add("is-latched");
    }
    const mapped = type === "whatsapp" ? "whatsapp" : type === "brief" ? "letter" : "email";
    const busyKey = mapped === "whatsapp" ? "writingWhatsapp" : mapped === "letter" ? "writingLetter" : "writingEmail";
    const readyKey = mapped === "whatsapp" ? "whatsappReady" : mapped === "letter" ? "letterReady" : "emailReady";
    setBusy(t(busyKey));
    try {
      documentRaterDiktafoonInput = source;
      documentRaterDiktafoonFormat = mapped;
      const out = await writeEmailFromText(source, language, mapped);
      setInputValue("diktafoon-text", out);
      markDiktafoonAiOutputForTts();
      startDiktafoonShareLogoPulse();
      showToast(t(readyKey));
    } catch (error) {
      showToast(error.message);
    } finally {
      if (btn) {
        btn.classList.remove("is-latched");
      }
      setReady();
      updateDiktafoonExportButtons();
    }
  }

  // Pills fire immediately on tap
  formatPills.forEach((pill) => {
    pill.addEventListener("click", () => {
      const fmt = pill.dataset.format || "whatsapp";
      const source = readInputValue("diktafoon-text").trim();
      const shareBtn = document.getElementById("diktafoon-external-share-btn");
      if (source) {
        if (fmt === "epos") {
          setDiktafoonShareVariant("email");
          if (shareBtn) {
            pulseDiktafoonShareIcon(shareBtn, "email");
          }
        } else if (fmt === "brief") {
          setDiktafoonShareVariant("letter");
          if (shareBtn) {
            pulseDiktafoonShareIcon(shareBtn, "letter");
          }
        } else {
          setDiktafoonShareVariant("whatsapp");
        }
      }
      runWriteForMe(fmt, pill);
    });
  });

  makeTidyBtn?.addEventListener("click", async () => {
    const source = readInputValue("diktafoon-text").trim();
    if (!source) {
      showToast(t("addTextFirst"));
      return;
    }
    setBusy(t("rewritingMyWords"));
    try {
      documentRaterDiktafoonInput = source;
      documentRaterDiktafoonFormat = "rewrite_my_words";
      const rewritten = await rewriteMyWordsText(source, language);
      setInputValue("diktafoon-text", rewritten);
      markDiktafoonAiOutputForTts();
      showToast(t("rewrittenMyWordsDone"));
    } catch (error) {
      showToast(error.message);
    } finally {
      setReady();
    }
  });

  rewriteProBtn?.addEventListener("click", async () => {
    const source = readInputValue("diktafoon-text").trim();
    if (!source) {
      showToast(t("addTextFirst"));
      return;
    }
    setBusy(t("rewritingBestChoice"));
    try {
      documentRaterDiktafoonInput = source;
      documentRaterDiktafoonFormat = "rewrite_best_choice";
      const rewritten = await rewriteBestChoiceText(source, language);
      setInputValue("diktafoon-text", rewritten);
      markDiktafoonAiOutputForTts();
      showToast(t("rewrittenBestChoiceDone"));
    } catch (error) {
      showToast(error.message);
    } finally {
      setReady();
    }
  });

  rewriteMyWordsBtn?.addEventListener("click", async () => {
    const source = readInputValue("diktafoon-text").trim();
    if (!source) {
      showToast(t("addTextFirst"));
      return;
    }
    const latchStartMs = Date.now();
    rewriteMyWordsBtn.classList.add("is-latched");
    rewriteMyWordsBtn.disabled = true;
    setBusy(t("rewritingMyWords"));
    try {
      documentRaterDiktafoonInput = source;
      documentRaterDiktafoonFormat = "rewrite_my_words";
      const rewritten = await rewriteMyWordsText(source, language);
      setInputValue("diktafoon-text", rewritten);
      markDiktafoonAiOutputForTts();
      showToast(t("rewrittenMyWordsDone"));
    } catch (error) {
      showToast(error.message);
    } finally {
      const minLatchMs = 700;
      const elapsedMs = Date.now() - latchStartMs;
      if (elapsedMs < minLatchMs) {
        await new Promise((resolve) => setTimeout(resolve, minLatchMs - elapsedMs));
      }
      rewriteMyWordsBtn.disabled = false;
      rewriteMyWordsBtn.classList.remove("is-latched");
      setReady();
    }
  });

  rewriteBestChoiceBtn?.addEventListener("click", async () => {
    const source = readInputValue("diktafoon-text").trim();
    if (!source) {
      showToast(t("addTextFirst"));
      return;
    }
    const latchStartMs = Date.now();
    rewriteBestChoiceBtn.classList.add("is-latched");
    rewriteBestChoiceBtn.disabled = true;
    setBusy(t("rewritingBestChoice"));
    try {
      documentRaterDiktafoonInput = source;
      documentRaterDiktafoonFormat = "rewrite_best_choice";
      const rewritten = await rewriteBestChoiceText(source, language);
      setInputValue("diktafoon-text", rewritten);
      markDiktafoonAiOutputForTts();
      showToast(t("rewrittenBestChoiceDone"));
    } catch (error) {
      showToast(error.message);
    } finally {
      const minLatchMs = 700;
      const elapsedMs = Date.now() - latchStartMs;
      if (elapsedMs < minLatchMs) {
        await new Promise((resolve) => setTimeout(resolve, minLatchMs - elapsedMs));
      }
      rewriteBestChoiceBtn.disabled = false;
      rewriteBestChoiceBtn.classList.remove("is-latched");
      setReady();
    }
  });

  writeEmailBtn.addEventListener("click", async () => {
    const text = readInputValue("epos-text").trim();
    if (!text) {
      showToast(t("addTextFirst"));
      return;
    }
    setBusy(t("writingEmail"));
    try {
      documentRaterEposInput = text;
      const email = await writeEmailFromText(text, language, "email");
      setInputValue("epos-output", email);
      showToast(t("emailReady"));
    } catch (error) {
      showToast(error.message);
    } finally {
      setReady();
    }
  });

  answerBtn.addEventListener("click", async () => {
    const contextText = readInputValue("antwoord-context").trim();
    const questionText = readInputValue("antwoord-vraag").trim();
    if (!contextText || !questionText) {
      showToast(t("needContextAndQuestion"));
      return;
    }
    setBusy(t("buildingAnswer"));
    try {
      documentRaterAntwoordInput =
        language === "en"
          ? [contextText && `Context:\n${contextText}`, questionText && `Question:\n${questionText}`]
              .filter(Boolean)
              .join("\n\n")
          : [contextText && `Konteks:\n${contextText}`, questionText && `Vraag:\n${questionText}`]
              .filter(Boolean)
              .join("\n\n");
      const answer = await getAnswerFromText(contextText, questionText, language);
      setInputValue("antwoord-output", answer);
      showToast(t("answerReady"));
    } catch (error) {
      showToast(error.message);
    } finally {
      setReady();
    }
  });

  refineBtn.addEventListener("click", async () => {
    const current = readInputValue("antwoord-output").trim();
    if (!current) {
      showToast(t("noAnswerToRefine"));
      return;
    }
    setBusy(t("refining"));
    try {
      const refined = await refineAnswer(current, language);
      setInputValue("antwoord-output", refined);
      showToast(t("refinedDone"));
    } catch (error) {
      showToast(error.message);
    } finally {
      setReady();
    }
  });
}

function isIOS() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent);
}

async function startRecording(startBtn) {
  if (recording) {
    if (activeStartButton === startBtn) {
      const elapsed = Date.now() - recordingStartedAtMs;
      // Prevent immediate self-stop from the same tap sequence on mobile.
      if (elapsed > 700) {
        stopRecording();
      }
    }
    return;
  }

  const hasBrowserSpeechGlobal = Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  if (isIOS() && hasBrowserSpeechGlobal) {
    const attemptId = ++startAttemptId;
    startPending = true;
    activeStartButton = startBtn || null;
    setRecorderButtonState(true);
    setBusy(t("listening"));
    const started = startBrowserRecognition(startBtn, attemptId);
    if (started) {
      iosBrowserSpeechSession = true;
    } else {
      iosBrowserSpeechSession = false;
      startPending = false;
      setRecorderButtonState(false);
      setReady();
    }
    return;
  }

  if (useBrowserSpeechFallback) {
    const hasBrowserSpeech = Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
    if (hasBrowserSpeech) {
      const attemptId = ++startAttemptId;
      startPending = true;
      activeStartButton = startBtn || null;
      setRecorderButtonState(true);
      setBusy(t("listening"));
      showToast(t("fallbackActive"));
      const started = startBrowserRecognition(startBtn, attemptId);
      if (!started) {
        startPending = false;
        setRecorderButtonState(false);
        setReady();
      }
      return;
    }
    // If browser STT is unavailable, transparently fall back to ElevenLabs path.
    useBrowserSpeechFallback = false;
    localStorage.setItem("useBrowserSpeechFallback", "0");
  }

  const attemptId = ++startAttemptId;
  startPending = true;
  activeStartButton = startBtn || null;
  setRecorderButtonState(true);
  setBusy(t("listening"));

  const ready = await ensureRecorder();
  if (attemptId !== startAttemptId) {
    return;
  }
  if (!ready) {
    startPending = false;
    debug("recorder init failed");
    setRecorderButtonState(false);
    setReady();
    showToast(t("micUnavailable"));
    return;
  }
  try {
    await mediaTranscribeTail;
  } catch (_e) {
    /* prior job already logged */
  }
  audioChunks = [];
  try {
    mediaRecorder.start();
  } catch (error) {
    if (attemptId !== startAttemptId) {
      return;
    }
    debug(`media recorder start failed: ${error?.message || "unknown error"}`);
    // Reset and retry once with a fresh recorder so the next tap does not dead-end.
    mediaRecorder = null;
    const retryReady = await ensureRecorder();
    if (attemptId !== startAttemptId) {
      return;
    }
    if (!retryReady) {
      startPending = false;
      setRecorderButtonState(false);
      setReady();
      showToast(t("micUnavailable"));
      return;
    }
    audioChunks = [];
    try {
      mediaRecorder.start();
    } catch (retryError) {
      if (attemptId !== startAttemptId) {
        return;
      }
      startPending = false;
      debug(`media recorder retry start failed: ${retryError?.message || "unknown error"}`);
      setRecorderButtonState(false);
      setReady();
      showToast(t("micUnavailable"));
      return;
    }
  }
  if (attemptId !== startAttemptId) {
    return;
  }
  startPending = false;
  recording = true;
  recordingStartedAtMs = Date.now();
  stopVisualizer();
  startVisualizer(mediaStream);
  activeStartButton = startBtn || null;
  setRecorderButtonState(true);
  setBusy(t("listening"));
  if (!pingPlayed) {
    pingPlayed = true;
    // play the sound here
  }
  showToast(t("listening"));
  debug(`recording started on ${activeInputId}`);
}

function stopRecording() {
  pingPlayed = false;
  stopVisualizer();
  if (startPending) {
    startAttemptId += 1;
    startPending = false;
    recording = false;
    if ((useBrowserSpeechFallback || iosBrowserSpeechSession) && speechRecognition) {
      try {
        speechRecognition.abort();
      } catch (_error) {
        /* ignore */
      }
    }
    iosBrowserSpeechSession = false;
    setRecorderButtonState(false);
    setReady();
    releaseRecordingStream();
    debug("stop pressed during pending start");
    return;
  }
  if (!recording) {
    setRecorderButtonState(false);
    setReady();
    releaseRecordingStream();
    debug("stop pressed while idle; UI reset");
    return;
  }
  if ((useBrowserSpeechFallback || iosBrowserSpeechSession) && speechRecognition) {
    // Mark stopped before stop() so onend can tell user intent from silence-driven end.
    recording = false;
    try {
      speechRecognition.stop();
    } catch (_error) {
      iosBrowserSpeechSession = false;
      setRecorderButtonState(false);
      setReady();
    }
    releaseRecordingStream();
    return;
  }
  recording = false;
  setRecorderButtonState(false);
  if (mediaRecorder && mediaRecorder.state !== "inactive") {
    stopRecordingShouldReleaseStream = true;
    debug("recording stop requested");
    mediaRecorder.stop();
  } else {
    debug("recording stop fallback");
    setReady();
    releaseRecordingStream();
  }
}

function releaseRecordingStream() {
  if (mediaStream) {
    try {
      mediaStream.getTracks().forEach((track) => track.stop());
    } catch (_error) {
      /* ignore */
    }
    mediaStream = null;
  }
  mediaRecorder = null;
}

function flushSpeechSessionToInput() {
  const chunk = speechSessionBuffer.trim();
  const base = speechSessionStartText.trim();
  speechSessionBuffer = "";
  speechSessionStartText = "";
  if (!chunk) {
    return;
  }
  const spacer = base ? " " : "";
  setInputValue(activeInputId, `${base}${spacer}${chunk}`.trim());
  showToast(t("textAdded"));
}

function startBrowserRecognition(startBtn, attemptId = 0) {
  const RecognitionClass = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!RecognitionClass) {
    debug("browser speech unsupported");
    showToast(t("fallbackUnsupported"));
    return false;
  }

  if (!speechRecognition) {
    speechRecognition = new RecognitionClass();
    debug("browser speech instance created");
    speechRecognition.continuous = true;
    speechRecognition.interimResults = false;

    speechRecognition.onresult = (event) => {
      let transcript = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        if (event.results[i].isFinal) {
          transcript += `${event.results[i][0].transcript} `;
        }
      }
      const finalText = transcript.trim();
      if (!finalText) {
        return;
      }
      speechSessionBuffer = speechSessionBuffer ? `${speechSessionBuffer} ${finalText}`.trim() : finalText;
    };

    speechRecognition.onerror = (event) => {
      const err = event?.error || "unknown";
      debug(`browser speech error: ${err}`);
      // Silence / no input — session ends but user may still be dictating; onend will restart.
      if (err === "no-speech") {
        return;
      }
      if (err === "aborted") {
        return;
      }
      recording = false;
      iosBrowserSpeechSession = false;
      speechRecognition = null;
      setRecorderButtonState(false);
      setReady();
    };

    speechRecognition.onend = () => {
      debug("browser speech ended");
      if (!recording) {
        iosBrowserSpeechSession = false;
        flushSpeechSessionToInput();
        setRecorderButtonState(false);
        setReady();
        return;
      }
      // Browsers often end recognition after a quiet stretch even with continuous=true.
      // Keep dictating until the user presses Stop.
      const restartDelayMs = 250;
      setTimeout(() => {
        if (!recording) {
          return;
        }
        const savedBuffer = speechSessionBuffer;
        const savedStartText = speechSessionStartText;
        speechRecognition = null;
        debug("browser speech restarting with fresh instance");
        startBrowserRecognition(activeStartButton, startAttemptId);
        speechSessionBuffer = savedBuffer;
        speechSessionStartText = savedStartText;
      }, restartDelayMs);
    };
  }

  // Dictation input is Afrikaans-only.
  speechRecognition.lang = language === "en" ? "en-US" : "af-ZA";
  debug(`browser speech lang=${speechRecognition.lang}`);
  if (attemptId && attemptId !== startAttemptId) {
    return false;
  }
  activeInputId = startBtn?.dataset?.target || activeInputId;
  activeStartButton = startBtn || null;
  speechSessionStartText = readInputValue(activeInputId);
  speechSessionBuffer = "";
  recording = true;
  recordingStartedAtMs = Date.now();
  startPending = false;
  setRecorderButtonState(true);
  setBusy(t("listening"));
  showToast(t("listening"));
  debug(`browser speech started on ${activeInputId}`);
  try {
    speechRecognition.start();
    if (!vizMeterStream) {
      void startVizMeterFromMic();
    }
    if (!pingPlayed) {
      pingPlayed = true;
      // play the sound here
    }
    return true;
  } catch (error) {
    debug(`browser speech start failed: ${error?.message || "unknown error"}`);
    showToast(t("fallbackUnsupported"));
    recording = false;
    startPending = false;
    stopVisualizer();
    setRecorderButtonState(false);
    setReady();
    return false;
  }
}

function getSupportedMimeType() {
  const candidates = ["audio/mp4", "audio/aac", "audio/webm", "audio/ogg", ""];
  for (const type of candidates) {
    if (type === "") {
      return "";
    }
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(type)) {
      return type;
    }
  }
  return "";
}

function heatColor(v, alpha) {
  const val = Math.min(1, v);
  let r;
  let g;
  let b;
  if (val < 0.33) {
    const p = val / 0.33;
    r = Math.floor(20 + p * 235);
    g = 175;
    b = Math.floor(80 * (1 - p));
  } else if (val < 0.66) {
    const p = (val - 0.33) / 0.33;
    r = 255;
    g = Math.floor(175 - p * 75);
    b = 0;
  } else {
    const p = (val - 0.66) / 0.34;
    r = 255;
    g = Math.floor(100 - p * 100);
    b = 0;
  }
  return `rgba(${r},${g},${b},${alpha})`;
}

let vizAnimFrame = null;
let vizAudioCtx = null;
let vizAnalyser = null;

function startVisualizer(stream) {
  const canvas = document.getElementById("audio-visualizer");
  if (!canvas || !stream) return;

  if (vizAnimFrame) {
    cancelAnimationFrame(vizAnimFrame);
    vizAnimFrame = null;
  }

  canvas.style.display = "block";

  const measureAndStart = () => {
    const wrap = canvas.closest(".input-box-visualizer-wrap");
    const ta = document.getElementById("diktafoon-text");
    const ref = wrap || ta;
    let W = 0;
    let H = 0;
    if (ref) {
      const r = ref.getBoundingClientRect();
      W = Math.round(r.width);
      H = Math.round(r.height);
    }
    if (W < 8 || H < 8) {
      W = Math.max(8, Math.round(ta?.offsetWidth || 280));
      H = Math.max(8, Math.round(ta?.offsetHeight || 140));
    }
    if (!Number.isFinite(W) || !Number.isFinite(H)) {
      W = 280;
      H = 140;
    }

    const DPR = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.floor(W * DPR));
    canvas.height = Math.max(1, Math.floor(H * DPR));
    canvas.style.width = `${W}px`;
    canvas.style.height = `${H}px`;

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      canvas.style.display = "none";
      debug("audio visualizer: no 2d context");
      return;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.scale(DPR, DPR);

    const CY = H / 2;
    const history = new Float32Array(W);

    let vizStream = stream;
    try {
      if (typeof stream.clone === "function") {
        vizStream = stream.clone();
      }
    } catch (_cloneErr) {
      vizStream = stream;
    }

    try {
      vizAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
      vizAudioCtx.resume();
      vizAnalyser = vizAudioCtx.createAnalyser();
      vizAnalyser.fftSize = 1024;
      vizAnalyser.smoothingTimeConstant = 0.6;
      const source = vizAudioCtx.createMediaStreamSource(vizStream);
      source.connect(vizAnalyser);
    } catch (e) {
      console.warn("Visualizer setup failed:", e);
      if (vizAudioCtx) {
        vizAudioCtx.close();
        vizAudioCtx = null;
      }
      vizAnalyser = null;
      canvas.style.display = "none";
      debug(`audio visualizer setup failed: ${e?.message || e}`);
      return;
    }

    const dataArray = new Uint8Array(vizAnalyser.fftSize);

    function drawFrame() {
      if (!vizAnalyser) {
        vizAnimFrame = null;
        return;
      }
      vizAnimFrame = requestAnimationFrame(drawFrame);
      vizAnalyser.getByteTimeDomainData(dataArray);
      let sum = 0;
      for (let i = 0; i < dataArray.length; i += 1) {
        sum += Math.abs(dataArray[i] - 128);
      }
      const raw = sum / dataArray.length / 28;
      const newVal = Math.min(1.3, raw * raw * 3 + raw * 0.6);
      for (let i = 0; i < W - 1; i += 1) {
        history[i] = history[i + 1];
      }
      history[W - 1] = newVal;

      ctx.fillStyle = "rgba(10,10,10,0.82)";
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = "rgba(76,175,80,0.07)";
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      ctx.moveTo(0, CY);
      ctx.lineTo(W, CY);
      ctx.stroke();

      for (let x = 1; x < W; x += 1) {
        const v = history[x];
        const pv = history[x - 1];
        const age = x / W;
        const y = CY - v * CY * 1.4;
        const py = CY - pv * CY * 1.4;
        const my = CY + v * CY * 1.4;
        const pmy = CY + pv * CY * 1.4;

        ctx.beginPath();
        ctx.moveTo(x - 1, py);
        ctx.lineTo(x, y);
        ctx.strokeStyle = heatColor(v, 0.3 + age * 0.7);
        ctx.lineWidth = v > 0.7 ? 2.2 : v > 0.4 ? 1.8 : 1.4;
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(x - 1, pmy);
        ctx.lineTo(x, my);
        ctx.strokeStyle = heatColor(v, (0.3 + age * 0.7) * 0.4);
        ctx.lineWidth = v > 0.7 ? 1.5 : 1;
        ctx.stroke();

        if (v > 0.2) {
          const fillAlpha = (v - 0.2) * 0.22 * age;
          const topY = Math.min(y, py);
          const botY = Math.max(my, pmy);
          const grad = ctx.createLinearGradient(0, topY, 0, botY);
          grad.addColorStop(0, heatColor(v, fillAlpha * 1.2));
          grad.addColorStop(0.5, heatColor(v * 0.5, fillAlpha * 0.3));
          grad.addColorStop(1, heatColor(v, fillAlpha * 1.2));
          ctx.fillStyle = grad;
          ctx.fillRect(x - 1, topY, 2, botY - topY);
        }
      }

      const av = history[W - 1];
      const ah = av * CY * 1.4;
      ctx.fillStyle = heatColor(av, 0.95);
      ctx.fillRect(W - 2, CY - ah, 2, ah * 2);

      const fg = ctx.createLinearGradient(0, 0, W * 0.12, 0);
      fg.addColorStop(0, "rgba(10,10,10,1)");
      fg.addColorStop(1, "rgba(10,10,10,0)");
      ctx.fillStyle = fg;
      ctx.fillRect(0, 0, W * 0.12, H);
    }

    drawFrame();
  };

  requestAnimationFrame(() => {
    requestAnimationFrame(measureAndStart);
  });
}

function stopVizMeterStream() {
  if (!vizMeterStream) {
    return;
  }
  try {
    vizMeterStream.getTracks().forEach((tr) => tr.stop());
  } catch (_e) {
    /* ignore */
  }
  vizMeterStream = null;
}

/** Open mic for waveform only (browser STT path has no MediaRecorder stream). */
async function startVizMeterFromMic() {
  stopVizMeterStream();
  try {
    vizMeterStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    startVisualizer(vizMeterStream);
  } catch (err) {
    debug(`viz-only mic failed: ${err?.message || err}`);
    vizMeterStream = null;
  }
}

function stopVisualizer() {
  stopVizMeterStream();
  if (vizAnimFrame) {
    cancelAnimationFrame(vizAnimFrame);
    vizAnimFrame = null;
  }
  if (vizAudioCtx) {
    vizAudioCtx.close();
    vizAudioCtx = null;
  }
  vizAnalyser = null;
  const canvas = document.getElementById("audio-visualizer");
  if (canvas) {
    canvas.style.display = "none";
    canvas.style.width = "";
    canvas.style.height = "";
    const ctx = canvas.getContext("2d");
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
}

async function ensureRecorder() {
  if (mediaRecorder && isRecorderUsable()) {
    debug("media recorder reused");
    return true;
  }
  if (mediaStream) {
    try {
      mediaStream.getTracks().forEach((track) => track.stop());
    } catch (_error) {
      /* ignore */
    }
  }
  mediaRecorder = null;
  mediaStream = null;
  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mimeType = getSupportedMimeType();
    mediaRecorder = mimeType
      ? new MediaRecorder(mediaStream, { mimeType })
      : new MediaRecorder(mediaStream);

    mediaRecorder.ondataavailable = (event) => {
      if (event.data.size > 0) {
        audioChunks.push(event.data);
      }
    };

    mediaRecorder.onstop = async () => {
      const chunksSnapshot = audioChunks.slice();
      audioChunks.length = 0;
      const blobType = mediaRecorder?.mimeType || mimeType || "audio/webm";
      const blob = new Blob(chunksSnapshot, { type: blobType });
      debug(`recording stopped, blob bytes=${blob.size}`);
      const job = mediaTranscribeTail.then(() => appendTranscription(blob));
      mediaTranscribeTail = job.catch((err) => {
        debug(`mediaTranscribeTail: ${err?.message || err}`);
      });
      try {
        await job;
      } finally {
        if (stopRecordingShouldReleaseStream) {
          stopRecordingShouldReleaseStream = false;
          releaseRecordingStream();
        }
        setReady();
      }
    };
    mediaRecorder.onerror = (event) => {
      debug(`media recorder error: ${event?.error?.name || "unknown"}`);
    };
    debug(`media recorder ready (mime=${mediaRecorder.mimeType || "default"})`);
    return true;
  } catch (error) {
    debug(`getUserMedia failed: ${error?.message || "unknown error"}`);
    return false;
  }
}

function isRecorderUsable() {
  if (!mediaRecorder || !mediaStream) {
    return false;
  }
  if (mediaRecorder.state !== "inactive") {
    return false;
  }
  const tracks = mediaStream.getAudioTracks();
  if (!tracks || tracks.length === 0) {
    return false;
  }
  return tracks.some((track) => track.readyState === "live");
}

const MIN_TRANSCRIBE_BYTES = 1800;

async function appendTranscription(blob) {
  if (!blob || blob.size < MIN_TRANSCRIBE_BYTES) {
    debug(`transcribe skipped: blob too small (${blob?.size || 0} B)`);
    showToast(t("transcribeTooShort"));
    return;
  }
  setBusy(t("transcribing"));
  debug("sending audio to /api/transcribe");
  try {
    const rawText = await transcribeAudio(blob);
    const text = normalizeTranscriptionText(rawText);
    if (isGarbageTranscription(text)) {
      showToast(t("noSpeechFound"));
      debug("transcribe filtered as background/noise");
      return;
    }
    debug(`transcribe ok, chars=${text.length}`);
    if (!text.trim()) {
      showToast(t("noSpeechFound"));
      debug("transcribe returned empty text");
      return;
    }
    const current = readInputValue(activeInputId);
    const spacer = current.trim() ? " " : "";
    setInputValue(activeInputId, `${current}${spacer}${text}`.trim());
    showToast(t("textAdded"));
  } catch (error) {
    debug(`transcribe failed: ${error?.message || "unknown error"}`);
    // Never re-enable browser speech fallback — ElevenLabs Scribe is the only STT path.
    showToast(error.message);
  }
}

function normalizeTranscriptionText(text) {
  const input = String(text || "");
  const backgroundOnlyPattern = /^(\s*\(achtergrond ?muziek\)\s*)+$/i;
  if (backgroundOnlyPattern.test(input)) {
    return "Ek hoor net klanke in die agtergrond....";
  }
  return input;
}

function isGarbageTranscription(text) {
  const input = String(text || "").trim();
  if (!input) {
    return true;
  }

  // Pure "(...)" blocks are usually background event labels, not speech.
  const parenBlocksOnly = /^(\s*\([^)]*\)\s*)+$/;
  if (!parenBlocksOnly.test(input)) {
    return false;
  }

  const knownNoiseWords = [
    "achtergrondmuziek",
    "achtergrond muziek",
    "automaat-spoelgeluid",
    "automaan sluit",
    "geratel",
    "magnetron",
    "muziek",
    "music",
    "background",
    "noise",
    "klank",
  ];
  const lower = input.toLowerCase();
  return knownNoiseWords.some((word) => lower.includes(word));
}

async function copyFrom(id) {
  const text = readInputValue(id).trim();
  if (!text) {
    showToast(t("noTextToCopy"));
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    showToast(t("copied"));
  } catch (_error) {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      showToast(ok ? t("copied") : t("copyFailed"));
    } catch (_e2) {
      showToast(t("copyFailed"));
    }
  }
}

async function pasteTo(id) {
  const target = document.getElementById(id);
  if (!target) return;
  target.focus();
  if (isIOS()) {
    showToast(t("pasteIosHint"));
    return;
  }
  try {
    if (!navigator.clipboard || typeof navigator.clipboard.readText !== "function") {
      showToast(t("pasteFailed"));
      return;
    }
    const pastedText = await navigator.clipboard.readText();
    if (pastedText == null || pastedText === "") {
      showToast(t("pasteEmpty"));
      return;
    }
    const next = target.value ? `${target.value}\n${pastedText}` : pastedText;
    setInputValue(id, next);
    updateClearButtonStates();
    showToast(t("textAdded"));
  } catch (_err) {
    showToast(t("pasteFailed"));
  }
}

function pulseDiktafoonShareIcon(triggerBtn, variant) {
  const icon = triggerBtn?.querySelector?.(".textbox-action-icon");
  if (!icon) {
    return;
  }
  stopDiktafoonShareLogoPulse(triggerBtn);
  const emailCls = "email-logo-pulsing";
  const letterCls = "word-logo-pulsing";
  const waCls = "whatsapp-logo-pulsing";
  const pulseClass = variant === "email" ? emailCls : variant === "letter" ? letterCls : waCls;
  icon.classList.remove(waCls, emailCls, letterCls, pulseClass);
  void icon.offsetWidth;
  icon.classList.add(pulseClass);
  const stop = () => {
    icon.classList.remove(pulseClass);
  };
  icon.addEventListener("animationend", stop, { once: true });
  window.setTimeout(stop, 3200);
}

function startDiktafoonShareLogoPulse(triggerBtn) {
  const btn = triggerBtn || document.getElementById("diktafoon-external-share-btn");
  const icon = btn?.querySelector?.(".textbox-action-icon");
  if (!btn || !icon) {
    return;
  }
  const v = (btn.dataset.shareVariant || "whatsapp").toLowerCase();
  const cls =
    v === "email"
      ? "email-logo-pulsing-persistent"
      : v === "letter"
        ? "word-logo-pulsing-persistent"
        : "whatsapp-logo-pulsing-persistent";
  icon.classList.remove(
    "whatsapp-logo-pulsing-persistent",
    "email-logo-pulsing-persistent",
    "word-logo-pulsing-persistent",
  );
  icon.classList.add(cls);
}

function stopDiktafoonShareLogoPulse(triggerBtn) {
  const btn = triggerBtn || document.getElementById("diktafoon-external-share-btn");
  const icon = btn?.querySelector?.(".textbox-action-icon");
  if (!icon) {
    return;
  }
  icon.classList.remove(
    "whatsapp-logo-pulsing-persistent",
    "email-logo-pulsing-persistent",
    "word-logo-pulsing-persistent",
  );
}

function setDiktafoonShareVariant(variant) {
  const btn = document.getElementById("diktafoon-external-share-btn");
  if (!btn) {
    return;
  }
  const v = variant === "email" ? "email" : variant === "letter" ? "letter" : "whatsapp";
  btn.dataset.shareVariant = v;
  const img = btn.querySelector(".textbox-action-icon");
  if (img) {
    img.src = v === "email" ? "/emaillogo.png" : v === "letter" ? "/wordlogo.png" : "/walogo1.png";
  }
  stopDiktafoonShareLogoPulse(btn);
  btn.setAttribute(
    "aria-label",
    v === "email"
      ? t("diktafoonShareEmailAria")
      : v === "letter"
        ? t("diktafoonShareLetterAria")
        : t("diktafoonShareWhatsappAria"),
  );
}

function extractSubjectFromDiktafoonText(body) {
  const lines = String(body || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const subjectLine = lines.find((line) => /^(onderwerp|subject)\s*:/i.test(line));
  if (!subjectLine) {
    return "";
  }
  return subjectLine.replace(/^(onderwerp|subject)\s*:\s*/i, "").trim();
}

function openDiktafoonMailto(id) {
  const body = readInputValue(id).trim();
  if (!body) {
    showToast(t("noTextToCopy"));
    return;
  }
  const subject = extractSubjectFromDiktafoonText(body) || t("mailtoDefaultSubject");
  window.location.href = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

async function openDiktafoonLetterTarget(id) {
  const body = readInputValue(id).trim();
  if (!body) {
    showToast(t("noTextToCopy"));
    return;
  }
  try {
    await navigator.clipboard.writeText(body);
    showToast(t("letterCopied"), 2600);
  } catch (_error) {
    showToast(t("copyFailed"));
  }
  const opened = window.open("https://docs.new", "_blank");
  if (opened) {
    showToast(t("letterOpened"));
  }
}

async function sendToWhatsapp(id) {
  const text = readInputValue(id).trim();
  if (!text) {
    showToast(t("noTextToCopy"));
    return;
  }
  const url = `https://wa.me/?text=${encodeURIComponent(text)}`;
  const opened = window.open(url, "_blank");
  if (opened) {
    showToast(t("whatsappOpened"));
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    showToast(t("whatsappFallback"));
  } catch (_error) {
    showToast(t("copyFailed"));
  }
}

async function shareAppOnWhatsapp() {
  const appUrl = window.location.href;
  const text = `${t("appTitle")} - ${appUrl}`;
  const url = `https://wa.me/?text=${encodeURIComponent(text)}`;
  const opened = window.open(url, "_blank");
  if (opened) {
    showToast(t("appShareOpened"));
    return;
  }
  try {
    await navigator.clipboard.writeText(appUrl);
    showToast(t("appShareCopied"));
  } catch (_error) {
    showToast(t("copyFailed"));
  }
}

const TEXTAREA_FIT_MIN_FONT_PX = 15;

function parseCssLengthPx(value) {
  if (!value || value === "none" || value === "auto") {
    return null;
  }
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : null;
}

function getResolvedMaxHeightPx(el) {
  const v = parseCssLengthPx(getComputedStyle(el).maxHeight);
  return v == null ? Number.POSITIVE_INFINITY : v;
}

function getResolvedMinHeightPx(el) {
  const v = parseCssLengthPx(getComputedStyle(el).minHeight);
  return v == null ? 96 : v;
}

function autoGrowTextarea(area) {
  if (!area.dataset.baseFontSize) {
    const initial = parseFloat(getComputedStyle(area).fontSize);
    area.dataset.baseFontSize = String(Number.isFinite(initial) ? initial : 18);
  }
  const baseFont = Number(area.dataset.baseFontSize) || 18;
  const maxH = getResolvedMaxHeightPx(area);
  const minH = getResolvedMinHeightPx(area);
  // Keep a readable, stable font size; long content should scroll instead of shrinking text.
  area.style.fontSize = `${baseFont}px`;
  area.style.height = "auto";
  let targetH = Math.max(area.scrollHeight, minH);
  if (Number.isFinite(maxH)) {
    targetH = Math.min(targetH, maxH);
  }
  area.style.height = `${targetH}px`;
}

function autoGrowAll() {
  const textareas = Array.from(document.querySelectorAll("textarea"));
  textareas.forEach((area) => {
    const grow = () => {
      if (area.id === "diktafoon-text") {
        stopDiktafoonShareLogoPulse();
      }
      autoGrowTextarea(area);
      updateClearButtonStates();
      if (area.id === "diktafoon-text") {
        if (diktafoonTtsPlayedGeneration >= diktafoonTtsGeneration) {
          diktafoonTtsGeneration = diktafoonTtsPlayedGeneration + 1;
        }
        updateDiktafoonTtsButton();
      }
    };
    area.addEventListener("input", grow);
    grow();
  });
}

function readInputValue(id) {
  return document.getElementById(id).value || "";
}

function setInputValue(id, value) {
  const el = document.getElementById(id);
  el.value = value;
  el.dispatchEvent(new Event("input"));
  updateClearButtonStates();
  if (id === "diktafoon-text") {
    updateDiktafoonTtsButton();
  }
}

function setBusy(label) {
  statusEl.textContent = label;
}

function setReady() {
  statusEl.textContent = t("ready");
}

/** While recording: only green `.btn` controls are disabled except Moeg gepraat (`data-action="stop"`). */
function applyRecordingGlobalButtonLock(isRecording) {
  document.querySelectorAll("button.btn").forEach((btn) => {
    const action = (btn.getAttribute("data-action") || "").trim().toLowerCase();
    if (action === "stop") {
      return;
    }
    if (isRecording) {
      if (!recordingLockPrevDisabled.has(btn)) {
        recordingLockPrevDisabled.set(btn, btn.disabled);
      }
      btn.disabled = true;
    } else if (recordingLockPrevDisabled.has(btn)) {
      btn.disabled = recordingLockPrevDisabled.get(btn);
      recordingLockPrevDisabled.delete(btn);
    }
  });
}

function setRecorderButtonState(isRecording) {
  startButtons.forEach((btn) => {
    const isActiveStart = btn === activeStartButton && isRecording;
    btn.classList.toggle("is-latched", isActiveStart);
    btn.setAttribute("aria-pressed", isActiveStart ? "true" : "false");
    const labelEl = btn.querySelector(".btn-label");
    if (labelEl) {
      labelEl.textContent = isActiveStart ? t("btnStartListening") : t("btnStart");
    } else {
      btn.textContent = isActiveStart ? t("btnStartListening") : t("btnStart");
    }
  });
  if (!isRecording) {
    activeStartButton = null;
  }
  document.body.classList.toggle("is-recording", isRecording);
  /* Mute other green buttons; never .is-recording-locked on Stop or the active Start — locked uses
     transform:none !important which would kill .is-latched depression + confuses press feedback. */
  document.querySelectorAll("button.btn").forEach((btn) => {
    const action = (btn.getAttribute("data-action") || "").trim().toLowerCase();
    const locked =
      Boolean(isRecording) &&
      action !== "stop" &&
      !(action === "start" && btn === activeStartButton);
    btn.classList.toggle("is-recording-locked", locked);
  });
  applyRecordingGlobalButtonLock(isRecording);
  /* After lock: Moeg gepraat must stay enabled while recording (lock must never win over this). */
  stopButtons.forEach((btn) => {
    btn.disabled = !isRecording;
    btn.classList.toggle("is-enabled", isRecording);
  });
  if (!isRecording) {
    document.querySelectorAll("button.btn").forEach((btn) => {
      btn.classList.remove("is-recording-locked");
      btn.style.removeProperty("pointer-events");
    });
    updateDiktafoonTtsButton();
  }
  updateDiktafoonExportButtons();
}

function updateClearButtonStates() {
  clearButtons.forEach((btn) => {
    const target = btn.dataset.target;
    const hasText = Boolean(readInputValue(target).trim());
    btn.classList.toggle("has-text", hasText);
  });
  updateDiktafoonExportButtons();
}

/** WhatsApp toolbar + format pills (WhatsApp / e-pos / brief): only when not recording and diktafoon has text. */
function updateDiktafoonExportButtons() {
  const dikta = document.getElementById("diktafoon-text");
  if (!dikta) {
    return;
  }
  const hasText = Boolean((dikta.value || "").trim());
  const enable = !recording && hasText;
  document.querySelectorAll('[data-action="diktafoon-external-share"]').forEach((btn) => {
    btn.disabled = !enable;
  });
  document
    .querySelectorAll('.format-pill[data-format="whatsapp"], .format-pill[data-format="epos"], .format-pill[data-format="brief"]')
    .forEach((btn) => {
      btn.disabled = !enable;
    });
}

function showToast(message, durationMs = 3600) {
  toastEl.textContent = message;
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.remove("show"), durationMs);
}

function debug(message) {
  if (typeof console !== "undefined" && console.debug) {
    console.debug(`[dikta-tor] ${message}`);
  }
}

function t(key) {
  const pack = MESSAGES[language] || MESSAGES.af;
  return pack[key] || MESSAGES.af[key] || key;
}

function applyTranslations() {
  document.documentElement.lang = language;
  document.title = t("appTitle");
  diktafoonTtsButtons.forEach((btn) => {
    btn.setAttribute("aria-label", t("btnReadTextBox"));
  });
  i18nTextEls.forEach((el) => {
    const key =
      el.getAttribute("data-action")?.trim() === "start" && el.classList.contains("is-latched")
        ? "btnStartListening"
        : el.dataset.i18n;
    if (!key) {
      return;
    }
    const label = el.querySelector(".btn-label");
    if (label) {
      label.textContent = t(key);
    } else {
      el.textContent = t(key);
    }
  });
  i18nPlaceholderEls.forEach((el) => {
    const key = el.dataset.i18nPlaceholder;
    el.placeholder = t(key);
  });
  const shareBtn = document.getElementById("diktafoon-external-share-btn");
  if (shareBtn) {
    const raw = (shareBtn.dataset.shareVariant || "whatsapp").toLowerCase();
    const v = raw === "email" ? "email" : raw === "letter" ? "letter" : "whatsapp";
    shareBtn.setAttribute(
      "aria-label",
      v === "email"
        ? t("diktafoonShareEmailAria")
        : v === "letter"
          ? t("diktafoonShareLetterAria")
          : t("diktafoonShareWhatsappAria"),
    );
  }
}
