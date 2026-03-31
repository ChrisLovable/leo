import {
  getAnswerFromText,
  refineAnswer,
  transcribeAudio,
  writeEmailFromText,
} from "./api.js";

const statusEl = document.getElementById("status-line");
const toastEl = document.getElementById("toast");
const tabButtons = Array.from(document.querySelectorAll(".tab-btn"));
const tabPanels = Array.from(document.querySelectorAll(".tab-panel"));
const langAfBtn = document.getElementById("lang-af");
const langEnBtn = document.getElementById("lang-en");
const installBtn = document.getElementById("install-btn");
const writeEmailBtn = document.getElementById("write-email-btn");
const answerBtn = document.getElementById("answer-btn");
const refineBtn = document.getElementById("refine-btn");
const i18nTextEls = Array.from(document.querySelectorAll("[data-i18n]"));
const i18nPlaceholderEls = Array.from(document.querySelectorAll("[data-i18n-placeholder]"));
const startButtons = Array.from(document.querySelectorAll('[data-action="start"]'));
const stopButtons = Array.from(document.querySelectorAll('[data-action="stop"]'));
const clearButtons = Array.from(document.querySelectorAll('[data-action="clear"]'));

const MESSAGES = {
  af: {
    headerTitle: "Afrikaans Dikteer",
    appTitle: "Praat in enige taal. Resultate in Afrikaans.",
    langAfr: "Afr",
    langEng: "Eng",
    tabDictation: "Diktafoon",
    tabEmail: "Skryf 'n epos",
    tabAnswer: "Antwoord 'n epos",
    btnStart: "Begin praat",
    btnStop: "Stop praat",
    btnClear: "Vee teks uit",
    btnCopy: "Kopieer teks",
    modeMyWords: "Herskryf : My woorde",
    modeBestChoice: "Herskryf : Beste woordkeuse",
    btnWriteEmail: "Skryf epos",
    btnCopyEmail: "Kopieer epos",
    btnAnswer: "Gee antwoord",
    btnRefine: "Verfyn antwoord",
    btnCopyAnswer: "Kopieer antwoord",
    btnWhatsapp: "Kopieer na WhatsApp",
    btnShareAppWhatsapp: "Deel app",
    installApp: "Installeer app",
    dictationPlaceholder: "Praat of tik hier...",
    emailInputPlaceholder: "Dikteer of tik jou notas vir die epos...",
    emailOutputPlaceholder: "AI epos verskyn hier...",
    answerContextPlaceholder: "Plak konteks / bron-teks hier...",
    answerQuestionPlaceholder: "Praat of tik jou vraag hier...",
    answerOutputPlaceholder: "AI antwoord verskyn hier...",
    ready: "Gereed",
    selectedAfr: "Afrikaans gekies",
    selectedEng: "Engels gekies",
    cleared: "Skoon",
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
    noSpeechFound: "Geen spraak gevind",
    textAdded: "Teks bygevoeg",
    noTextToCopy: "Geen teks om te kopieer",
    copied: "Gekopieer",
    copyFailed: "Kopieer het misluk",
    whatsappOpened: "WhatsApp oopgemaak",
    whatsappFallback: "WhatsApp nie beskikbaar nie, teks is gekopieer",
    appShareOpened: "App-skakel oop in WhatsApp",
    appShareCopied: "App-skakel gekopieer",
    appInstalled: "App is geinstalleer",
    installUnavailable: "Installeer tans nie beskikbaar nie",
    backendUnavailableUsingBrowser: "Bediener-STT nie beskikbaar nie. Gebruik foon se stemherkenning.",
  },
  en: {
    headerTitle: "Afrikaans Dictation",
    appTitle: "Speak in any language. Results in English.",
    langAfr: "Afr",
    langEng: "Eng",
    tabDictation: "Dictation",
    tabEmail: "Write an email",
    tabAnswer: "Reply to an email",
    btnStart: "Start speaking",
    btnStop: "Stop speaking",
    btnClear: "Clear text",
    btnCopy: "Copy text",
    modeMyWords: "Rewrite: My words",
    modeBestChoice: "Rewrite: Best wording",
    btnWriteEmail: "Write email",
    btnCopyEmail: "Copy email",
    btnAnswer: "Get answer",
    btnRefine: "Refine answer",
    btnCopyAnswer: "Copy answer",
    btnWhatsapp: "Copy to WhatsApp",
    btnShareAppWhatsapp: "Share app",
    installApp: "Install app",
    dictationPlaceholder: "Speak or type here...",
    emailInputPlaceholder: "Dictate or type your email notes here...",
    emailOutputPlaceholder: "AI email appears here...",
    answerContextPlaceholder: "Paste context/source text here...",
    answerQuestionPlaceholder: "Speak or type your question here...",
    answerOutputPlaceholder: "AI answer appears here...",
    ready: "Ready",
    selectedAfr: "Afrikaans selected",
    selectedEng: "English selected",
    cleared: "Cleared",
    addTextFirst: "Add text first",
    writingEmail: "Writing email...",
    emailReady: "Email ready",
    needContextAndQuestion: "Paste context and add a question",
    buildingAnswer: "Building answer...",
    answerReady: "Answer ready",
    noAnswerToRefine: "No answer to refine",
    refining: "Refining...",
    refinedDone: "Refine complete",
    micUnavailable: "Microphone is not available",
    listening: "Busy listening",
    transcribing: "Transcribing...",
    noSpeechFound: "No speech found",
    textAdded: "Text added",
    noTextToCopy: "No text to copy",
    copied: "Copied",
    copyFailed: "Copy failed",
    whatsappOpened: "WhatsApp opened",
    whatsappFallback: "WhatsApp unavailable, text copied",
    appShareOpened: "App link opened in WhatsApp",
    appShareCopied: "App link copied",
    appInstalled: "App installed",
    installUnavailable: "Install is not available yet",
    backendUnavailableUsingBrowser: "Server STT unavailable. Using phone speech recognition.",
  },
};

let language = "af";
let activeInputId = "diktafoon-text";
let mediaRecorder = null;
let mediaStream = null;
let audioChunks = [];
let recording = false;
let toastTimer = null;
let activeStartButton = null;
let deferredInstallPrompt = null;
let speechRecognition = null;
let useBrowserSttFallback = false;

setup();

function setup() {
  bindTabs();
  bindLanguage();
  bindGenericButtons();
  bindAiButtons();
  autoGrowAll();
  setLanguage("af", false);
  setRecorderButtonState(false);
  updateClearButtonStates();
  setupInstallFlow();
  registerServiceWorker();
  detectTranscriptionMode();
  setReady();
}

async function detectTranscriptionMode() {
  try {
    const response = await fetch("/api/health", { cache: "no-store" });
    if (!response.ok) {
      useBrowserSttFallback = true;
      showToast(t("backendUnavailableUsingBrowser"));
    }
  } catch (_error) {
    useBrowserSttFallback = true;
    showToast(t("backendUnavailableUsingBrowser"));
  }
}

function setupInstallFlow() {
  if (!installBtn) {
    return;
  }

  installBtn.classList.add("hidden");
  if (isStandaloneMode()) {
    return;
  }

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    installBtn.classList.remove("hidden");
  });

  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    installBtn.classList.add("hidden");
    showToast(t("appInstalled"));
  });

  installBtn.addEventListener("click", async () => {
    if (!deferredInstallPrompt) {
      showToast(t("installUnavailable"));
      return;
    }

    deferredInstallPrompt.prompt();
    try {
      await deferredInstallPrompt.userChoice;
    } finally {
      deferredInstallPrompt = null;
      installBtn.classList.add("hidden");
    }
  });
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
  } catch (_error) {
    // Keep the app functional even if service worker registration fails.
  }
}

function bindTabs() {
  tabButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const tabKey = btn.dataset.tab;
      tabButtons.forEach((b) => b.classList.toggle("active", b === btn));
      tabPanels.forEach((panel) => {
        panel.classList.toggle("active", panel.id === `tab-${tabKey}`);
      });
    });
  });
}

function bindLanguage() {
  langAfBtn.addEventListener("click", () => setLanguage("af"));
  langEnBtn.addEventListener("click", () => setLanguage("en"));
}

function setLanguage(nextLanguage, showToastMessage = true) {
  language = nextLanguage;
  langAfBtn.classList.toggle("active", language === "af");
  langEnBtn.classList.toggle("active", language === "en");
  langEnBtn.classList.toggle("force-depressed", language === "af");
  langAfBtn.classList.toggle("force-depressed", language === "en");
  applyTranslations();
  if (!showToastMessage) {
    return;
  }
}

function bindGenericButtons() {
  const allButtons = Array.from(document.querySelectorAll("[data-action]"));
  allButtons.forEach((btn) => {
    btn.addEventListener("click", async () => {
      const action = btn.dataset.action;
      const target = btn.dataset.target;
      if (action === "start") {
        activeInputId = target;
        await startRecording(btn);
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
      if (action === "whatsapp") {
        await sendToWhatsapp(target);
        return;
      }
      if (action === "share-app") {
        await shareAppOnWhatsapp();
      }
    });
  });
}

function bindAiButtons() {
  writeEmailBtn.addEventListener("click", async () => {
    const text = readInputValue("epos-text").trim();
    if (!text) {
      showToast(t("addTextFirst"));
      return;
    }
    setBusy(t("writingEmail"));
    try {
      const email = await writeEmailFromText(text, language);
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

async function startRecording(startBtn) {
  if (recording) {
    return;
  }

  if (useBrowserSttFallback) {
    startBrowserRecognition(startBtn);
    return;
  }

  const ready = await ensureRecorder();
  if (!ready) {
    startBrowserRecognition(startBtn);
    return;
  }
  audioChunks = [];
  mediaRecorder.start();
  recording = true;
  activeStartButton = startBtn || null;
  setRecorderButtonState(true);
  setBusy(t("listening"));
  showToast(t("listening"));
}

function stopRecording() {
  if (!recording) {
    return;
  }
  if (speechRecognition) {
    speechRecognition.stop();
    return;
  }
  recording = false;
  setRecorderButtonState(false);
  if (mediaRecorder && mediaRecorder.state !== "inactive") {
    mediaRecorder.stop();
  } else {
    setReady();
  }
}

function startBrowserRecognition(startBtn) {
  const RecognitionClass = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!RecognitionClass) {
    showToast(t("micUnavailable"));
    return;
  }

  if (!speechRecognition) {
    speechRecognition = new RecognitionClass();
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
      const current = readInputValue(activeInputId);
      const spacer = current.trim() ? " " : "";
      setInputValue(activeInputId, `${current}${spacer}${finalText}`.trim());
      showToast(t("textAdded"));
    };

    speechRecognition.onerror = () => {
      recording = false;
      setRecorderButtonState(false);
      setReady();
    };

    speechRecognition.onend = () => {
      recording = false;
      setRecorderButtonState(false);
      setReady();
    };
  }

  speechRecognition.lang = language === "af" ? "af-ZA" : "en-US";
  activeInputId = startBtn?.dataset.target || activeInputId;
  activeStartButton = startBtn || null;
  recording = true;
  setRecorderButtonState(true);
  setBusy(t("listening"));
  showToast(t("listening"));
  speechRecognition.start();
}

async function ensureRecorder() {
  if (mediaRecorder) {
    return true;
  }
  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    mediaRecorder = MediaRecorder.isTypeSupported("audio/webm")
      ? new MediaRecorder(mediaStream, { mimeType: "audio/webm" })
      : new MediaRecorder(mediaStream);

    mediaRecorder.ondataavailable = (event) => {
      if (event.data.size > 0) {
        audioChunks.push(event.data);
      }
    };

    mediaRecorder.onstop = async () => {
      const blob = new Blob(audioChunks, { type: "audio/webm" });
      await appendTranscription(blob);
      setReady();
    };
    return true;
  } catch (_error) {
    return false;
  }
}

async function appendTranscription(blob) {
  setBusy(t("transcribing"));
  try {
    const text = await transcribeAudio(blob);
    if (!text.trim()) {
      showToast(t("noSpeechFound"));
      return;
    }
    const current = readInputValue(activeInputId);
    const spacer = current.trim() ? " " : "";
    setInputValue(activeInputId, `${current}${spacer}${text}`.trim());
    showToast(t("textAdded"));
  } catch (error) {
    showToast(error.message);
  }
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
    showToast(t("copyFailed"));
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

function autoGrowAll() {
  const textareas = Array.from(document.querySelectorAll("textarea"));
  textareas.forEach((area) => {
    const grow = () => {
      area.style.height = "auto";
      area.style.height = `${Math.max(area.scrollHeight, 140)}px`;
      updateClearButtonStates();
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
}

function setBusy(label) {
  statusEl.textContent = label;
}

function setReady() {
  statusEl.textContent = t("ready");
}

function setRecorderButtonState(isRecording) {
  startButtons.forEach((btn) => {
    const isActiveStart = btn === activeStartButton && isRecording;
    btn.classList.toggle("is-latched", isActiveStart);
    btn.setAttribute("aria-pressed", isActiveStart ? "true" : "false");
  });
  stopButtons.forEach((btn) => {
    btn.disabled = !isRecording;
    btn.classList.toggle("is-enabled", isRecording);
  });
  if (!isRecording) {
    activeStartButton = null;
  }
}

function updateClearButtonStates() {
  clearButtons.forEach((btn) => {
    const target = btn.dataset.target;
    const hasText = Boolean(readInputValue(target).trim());
    btn.classList.toggle("has-text", hasText);
  });
}

function showToast(message) {
  toastEl.textContent = message;
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.remove("show"), 2200);
}

function t(key) {
  return MESSAGES[language][key] || key;
}

function applyTranslations() {
  document.documentElement.lang = language;
  document.title = t("appTitle");
  i18nTextEls.forEach((el) => {
    const key = el.dataset.i18n;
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
}
