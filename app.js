import {
  getAnswerFromText,
  refineAnswer,
  rewriteBestChoiceText,
  rewriteMyWordsText,
  transcribeAudio,
  writeEmailFromText,
} from "./api.js";

const statusEl = document.getElementById("status-line");
const toastEl = document.getElementById("toast");
const debugLogEl = document.getElementById("debug-log");
const debugToggleEl = document.getElementById("debug-toggle");
const viewSwitchEl = document.getElementById("view-switch");
const viewSwitchThumbEl = document.getElementById("view-switch-thumb");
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

const MESSAGES = {
  af: {
    headerTitle: "Afrikaans Dikteer",
    appTitle: "Dikta-Tor: Ons taal. Ons tor. Hy sit jou tor weer terug!",
    langAfr: "Afr",
    langEng: "Eng",
    tabDictation: "Diktafoon",
    tabEmail: "Skryf 'n epos",
    tabAnswer: "Antwoord 'n epos",
    backToDictation: "Terug na Diktafoon",
    btnStart: "Gesels met Dikta-Tor",
    btnStartListening: "Dikta-Tor luister aandagtig......",
    btnStop: "Moeg gepraat",
    btnClear: "Vee teks uit",
    btnCopy: "Kopieer teks",
    modeMyWords: "Herskryf in my woorde",
    modeBestChoice: "Herskryf in Dikta-Tor woorde",
    btnWriteEmail: "Vra Dikta-Tor om epos te skryf.",
    btnCopyEmail: "Kopieer epos",
    btnAnswer: "Vra Dikta-Tor om te antwoord.",
    btnRefine: "Vra Dikta-Tor om antwoord te verfyn.",
    btnCopyAnswer: "Kopieer antwoord",
    btnWhatsapp: "Kopieer na WhatsApp",
    btnShareAppWhatsapp: "Deel Dikta-Tor",
    installApp: "Installeer Dikta-Tor",
    dictationPlaceholder: "Tik of praat jou hart uit met Dikta-Tor, jou Afrikaanse diktafoon",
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
    fallbackEnabled: "ElevenLabs geblokkeer. Gebruik nou tydelik foon spraakherkenning.",
    fallbackRetry: "Probeer weer: fallback is nou aan.",
    fallbackActive: "Fallback is aktief: gebruik foon spraakherkenning.",
    fallbackUnsupported: "Foon se spraakherkenning word nie in hierdie blaaier ondersteun nie.",
    rewritingMyWords: "Herskryf my woorde...",
    rewrittenMyWordsDone: "Teks is herskryf.",
    rewritingBestChoice: "Herskryf beste woordkeuse...",
    rewrittenBestChoiceDone: "Beste woordkeuse is klaar.",
  },
  en: {},
};

let language = "af";
const uiLanguage = "af";
let activeInputId = "diktafoon-text";
let mediaRecorder = null;
let mediaStream = null;
let audioChunks = [];
let recording = false;
let toastTimer = null;
let activeStartButton = null;
let deferredInstallPrompt = null;
let speechRecognition = null;
let useBrowserSpeechFallback = localStorage.getItem("useBrowserSpeechFallback") === "1";
let recordingStartedAtMs = 0;

setup();

function setup() {
  debug("app boot");
  debug(`ua: ${navigator.userAgent}`);
  debug(`speech api: ${Boolean(window.SpeechRecognition || window.webkitSpeechRecognition)}`);
  debug(`fallback preset: ${useBrowserSpeechFallback ? "on" : "off"}`);
  bindTabs();
  bindGenericButtons();
  bindAiButtons();
  bindViewSwitch();
  autoGrowAll();
  setLanguage("af", false);
  setRecorderButtonState(false);
  updateClearButtonStates();
  setupInstallFlow();
  registerServiceWorker();
  probeHealth();
  probeMicPermission();
  bindDebugToggle();
  setReady();
}

function bindDebugToggle() {
  if (!debugToggleEl || !debugLogEl) {
    return;
  }
  debugToggleEl.addEventListener("click", () => {
    const hidden = debugLogEl.classList.toggle("hidden");
    debugToggleEl.textContent = hidden ? "Debug" : "Hide";
  });
}

async function probeHealth() {
  try {
    const response = await fetch("/api/health", { cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    debug(`health ${response.status}: ${JSON.stringify(data)}`);
  } catch (error) {
    debug(`health failed: ${error?.message || "unknown error"}`);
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
  // Disable service worker caching during active debug/deploy cycles.
  if (!("serviceWorker" in navigator)) {
    return;
  }
  try {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(registrations.map((registration) => registration.unregister()));
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    }
    debug("service worker/cache cleared");
  } catch (error) {
    debug(`service worker clear failed: ${error?.message || "unknown error"}`);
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

function bindViewSwitch() {
  if (!viewSwitchEl || !viewSwitchThumbEl) {
    return;
  }
  let dragging = false;
  let startX = 0;
  let deltaX = 0;
  let edgeOffsetPx = 70;
  let startOffsetPx = 0;
  let dragPosPx = 0;

  const getEdgeOffset = () => {
    const track = viewSwitchEl.querySelector(".view-switch-track");
    if (!track) {
      return 70;
    }
    const trackWidth = track.clientWidth;
    const thumbWidth = viewSwitchThumbEl.clientWidth || 0;
    const offset = Math.max(10, Math.round((trackWidth - thumbWidth) / 2 - 10));
    return offset;
  };

  const resetThumb = () => {
    viewSwitchThumbEl.classList.remove("dragging");
    updateSwitchVisuals();
    deltaX = 0;
  };

  const applyLanguageByDelta = (swipeDelta) => {
    if (swipeDelta > 0) {
      setLanguage("en", false);
    } else if (swipeDelta < 0) {
      setLanguage("af", false);
    }
  };

  viewSwitchThumbEl.addEventListener("pointerdown", (event) => {
    dragging = true;
    edgeOffsetPx = getEdgeOffset();
    startOffsetPx = language === "af" ? -edgeOffsetPx : edgeOffsetPx;
    dragPosPx = startOffsetPx;
    startX = event.clientX;
    deltaX = 0;
    viewSwitchThumbEl.classList.add("dragging");
    viewSwitchThumbEl.setPointerCapture(event.pointerId);
  });

  viewSwitchThumbEl.addEventListener("pointermove", (event) => {
    if (!dragging) {
      return;
    }
    deltaX = event.clientX - startX;
    dragPosPx = Math.max(-edgeOffsetPx, Math.min(edgeOffsetPx, startOffsetPx + deltaX));
    viewSwitchThumbEl.style.transform = `translateX(calc(-50% + ${dragPosPx}px))`;
    const blend = (dragPosPx + edgeOffsetPx) / (2 * edgeOffsetPx);
    setLogoBlend(blend);
  });

  viewSwitchThumbEl.addEventListener("pointerup", (event) => {
    if (!dragging) {
      return;
    }
    dragging = false;
    viewSwitchThumbEl.releasePointerCapture(event.pointerId);
    applyLanguageByDelta(dragPosPx);
    resetThumb();
  });

  viewSwitchThumbEl.addEventListener("pointercancel", () => {
    dragging = false;
    resetThumb();
  });

  window.addEventListener("resize", () => {
    edgeOffsetPx = getEdgeOffset();
    updateSwitchVisuals();
  });

  updateSwitchVisuals();
}

function setLogoBlend(value) {
  if (!appLogoAfEl || !appLogoEnEl) {
    return;
  }
  const blend = Math.max(0, Math.min(1, value));
  appLogoAfEl.style.opacity = String(1 - blend);
  appLogoEnEl.style.opacity = String(blend);
}

function updateSwitchVisuals() {
  if (!viewSwitchThumbEl) {
    return;
  }
  const track = viewSwitchEl?.querySelector(".view-switch-track");
  const trackWidth = track?.clientWidth || 0;
  const thumbWidth = viewSwitchThumbEl.clientWidth || 0;
  const edgeOffsetPx = Math.max(10, Math.round((trackWidth - thumbWidth) / 2 - 10));
  viewSwitchThumbEl.style.transform =
    language === "af"
      ? `translateX(calc(-50% - ${edgeOffsetPx}px))`
      : `translateX(calc(-50% + ${edgeOffsetPx}px))`;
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
  updateSwitchVisuals();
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
      if (action === "open-diktafoon") {
        switchPanel("diktafoon");
      }
    });
  });
}

function bindAiButtons() {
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
      const rewritten = await rewriteMyWordsText(source, language);
      setInputValue("diktafoon-text", rewritten);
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
      const rewritten = await rewriteBestChoiceText(source, language);
      setInputValue("diktafoon-text", rewritten);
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
    if (activeStartButton === startBtn) {
      const elapsed = Date.now() - recordingStartedAtMs;
      // Prevent immediate self-stop from the same tap sequence on mobile.
      if (elapsed > 700) {
        stopRecording();
      }
    }
    return;
  }

  if (useBrowserSpeechFallback) {
    showToast(t("fallbackActive"));
    startBrowserRecognition(startBtn);
    return;
  }

  const ready = await ensureRecorder();
  if (!ready) {
    debug("recorder init failed");
    showToast(t("micUnavailable"));
    return;
  }
  audioChunks = [];
  mediaRecorder.start();
  recording = true;
  recordingStartedAtMs = Date.now();
  activeStartButton = startBtn || null;
  setRecorderButtonState(true);
  setBusy(t("listening"));
  showToast(t("listening"));
  debug(`recording started on ${activeInputId}`);
}

function stopRecording() {
  if (!recording) {
    setRecorderButtonState(false);
    setReady();
    debug("stop pressed while idle; UI reset");
    return;
  }
  if (useBrowserSpeechFallback && speechRecognition) {
    speechRecognition.stop();
    return;
  }
  recording = false;
  setRecorderButtonState(false);
  if (mediaRecorder && mediaRecorder.state !== "inactive") {
    debug("recording stop requested");
    mediaRecorder.stop();
  } else {
    debug("recording stop fallback");
    setReady();
  }
}

function startBrowserRecognition(startBtn) {
  const RecognitionClass = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!RecognitionClass) {
    debug("browser speech unsupported");
    showToast(t("fallbackUnsupported"));
    return;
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
      const current = readInputValue(activeInputId);
      const spacer = current.trim() ? " " : "";
      setInputValue(activeInputId, `${current}${spacer}${finalText}`.trim());
      showToast(t("textAdded"));
    };

    speechRecognition.onerror = (event) => {
      debug(`browser speech error: ${event?.error || "unknown"}`);
      recording = false;
      setRecorderButtonState(false);
      setReady();
    };

    speechRecognition.onend = () => {
      debug("browser speech ended");
      recording = false;
      setRecorderButtonState(false);
      setReady();
    };
  }

  // Dictation input is Afrikaans-only.
  speechRecognition.lang = "af-ZA";
  debug(`browser speech lang=${speechRecognition.lang}`);
  activeInputId = startBtn?.dataset?.target || activeInputId;
  activeStartButton = startBtn || null;
  recording = true;
  setRecorderButtonState(true);
  setBusy(t("listening"));
  showToast(t("listening"));
  debug(`browser speech started on ${activeInputId}`);
  try {
    speechRecognition.start();
  } catch (error) {
    debug(`browser speech start failed: ${error?.message || "unknown error"}`);
    showToast(t("fallbackUnsupported"));
    recording = false;
    setRecorderButtonState(false);
    setReady();
  }
}

async function ensureRecorder() {
  if (mediaRecorder) {
    debug("media recorder reused");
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
      debug(`recording stopped, blob bytes=${blob.size}`);
      await appendTranscription(blob);
      setReady();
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

async function appendTranscription(blob) {
  setBusy(t("transcribing"));
  debug("sending audio to /api/transcribe");
  try {
    const text = await transcribeAudio(blob);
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
    const rawMessage = String(error?.message || "").toLowerCase();
    if (!useBrowserSpeechFallback) {
      useBrowserSpeechFallback = true;
      localStorage.setItem("useBrowserSpeechFallback", "1");
      debug("switched to browser speech fallback after transcription error");
      if (
        rawMessage.includes("unusual") ||
        rawMessage.includes("free tier") ||
        rawMessage.includes("abuse")
      ) {
        showToast(t("fallbackEnabled"));
      } else {
        showToast(t("fallbackRetry"));
      }
      return;
    }
    if (
      rawMessage.includes("unusual") ||
      rawMessage.includes("free tier") ||
      rawMessage.includes("abuse")
    ) {
      showToast(t("fallbackEnabled"));
    }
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
    btn.textContent = isActiveStart ? t("btnStartListening") : t("btnStart");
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
  toastTimer = window.setTimeout(() => toastEl.classList.remove("show"), 3600);
}

function debug(message) {
  if (!debugLogEl) {
    return;
  }
  const now = new Date();
  const ts = now.toLocaleTimeString([], { hour12: false });
  const line = `[${ts}] ${message}`;
  const current = debugLogEl.textContent || "";
  const lines = `${line}\n${current}`.split("\n").slice(0, 18).join("\n");
  debugLogEl.textContent = lines;
}

function t(key) {
  return MESSAGES[uiLanguage][key] || key;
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
