import { rewriteMyWordsText, writeEmailFromText, fetchTtsMpeg } from "./api.js?v=20260421c";

const dictationOptionsEl = document.getElementById("dictation-options");
const outputOptionsEl = document.getElementById("output-options");

const startBtn = document.getElementById("start-btn");
const formatActionsCardEl = document.getElementById("format-actions-card");
const formatLegendEl = document.getElementById("format-legend");
const sendSelectedBtn = document.getElementById("send-selected-btn");
const infoBtn = document.getElementById("info-btn");
const copyBtn = document.getElementById("copy-btn");
const pasteBtn = document.getElementById("paste-btn");
const clearBtn = document.getElementById("clear-btn");
const shareBtn = document.getElementById("share-btn");
const rawTextEl = document.getElementById("raw-text");
const dictatedTextEl = document.getElementById("dictated-text");
const outputTextEl = document.getElementById("output-text");
const speakOutputBtn = document.getElementById("speak-output-btn");
const statusEl = document.getElementById("status");
const infoModalEl = document.getElementById("info-modal");
const infoCloseBackdropEl = document.getElementById("info-close-backdrop");
const infoCloseXBtn = document.getElementById("info-close-x");
const infoCloseBtnEl = document.getElementById("info-close-btn");
const infoTitleEl = document.getElementById("info-title");
const infoBodyEl = document.getElementById("info-body");
const installBtn = document.getElementById("install-btn");
const installModalEl = document.getElementById("install-modal");
const installCloseBackdropEl = document.getElementById("install-close-backdrop");
const installCloseXBtn = document.getElementById("install-close-x");
const installCloseBtnEl = document.getElementById("install-close-btn");
const installIosTitleEl = document.getElementById("install-ios-title");
const installIosBodyEl = document.getElementById("install-ios-body");
const installIosNoteEl = document.getElementById("install-ios-note");
const shareModalEl = document.getElementById("share-modal");
const shareCloseBackdropEl = document.getElementById("share-close-backdrop");
const shareCloseXBtn = document.getElementById("share-close-x");
const shareCloseBtnEl = document.getElementById("share-close-btn");
const shareModalTitleEl = document.getElementById("share-modal-title");
const shareModalIntroEl = document.getElementById("share-modal-intro");
const shareAppWhatsappBtn = document.getElementById("share-app-whatsapp-btn");
const shareAppNativeBtn = document.getElementById("share-app-native-btn");
const shareWorkNativeBtn = document.getElementById("share-work-native-btn");
const shareWorkCopyBtn = document.getElementById("share-work-copy-btn");
const shareAppCopyLinkBtn = document.getElementById("share-app-copy-link-btn");
const textboxActionsCardEl = document.getElementById("textbox-actions-card");

const dictationLegendEl = document.getElementById("dictation-legend");
const outputLegendEl = document.getElementById("output-legend");
const rawLabelEl = document.getElementById("raw-label");
const dictatedLabelEl = document.getElementById("dictated-label");
const outputLabelEl = document.getElementById("output-label");

const SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition = null;
let isRecording = false;
let latestRequestId = 0;
let requestInFlight = false;
let rateLimitedUntil = 0;
let shouldGenerateAfterStop = false;
let lastGenerateAt = 0;
let finalizedRecognitionIndices = new Set();
let lastFinalChunk = "";
/** Set by `beforeinstallprompt` on Chromium; consumed after `prompt()`. */
let deferredInstallPrompt = null;
let speakAudio = null;
let speakObjectUrl = null;
let wakeLock = null;

/** Loaded from `/locales/sa.json` */
let LOCALES = null;

function uiTrace(requestId, step, label, details = null) {
  const prefix = `[ui][req-${requestId}] step_${String(step).padStart(2, "0")} ${label}`;
  if (details == null) {
    console.log(prefix);
    return;
  }
  console.log(prefix, details);
}

const RECOGNITION_LOCALE = {
  af: "af-ZA",
  en: "en-ZA",
  xh: "xh-ZA",
  zu: "zu-ZA",
  nso: "nso-ZA",
  st: "st-ZA"
};
const DEFAULT_SUPPORTED_LANGUAGES = ["af", "en", "xh", "zu", "nso", "st"];

function getRadios(name) {
  return Array.from(document.querySelectorAll(`input[name="${name}"]`));
}

function selectedValue(radios, fallback) {
  return radios.find((radio) => radio.checked)?.value || fallback;
}

function defaultOutputLanguage() {
  return LOCALES?.meta?.defaultOutputLanguage || "en";
}

function currentUiLanguage() {
  const fallback = LOCALES?.meta?.defaultUiLanguage || "en";
  const chosen = selectedValue(getRadios("dictation-language"), fallback);
  return LOCALES?.ui?.[chosen] ? chosen : "en";
}

function t() {
  const lang = currentUiLanguage();
  return LOCALES?.ui?.[lang] || LOCALES?.ui?.en;
}

function tt(key, fallback) {
  const text = t() || {};
  return text[key] || fallback;
}

/** Native tooltip + screen reader name (same string is fine for these controls). */
function setAriaAndTitle(el, text) {
  if (!el || text == null) return;
  const s = String(text);
  el.setAttribute("aria-label", s);
  el.title = s;
}

/** Tooltip only (visible label is separate, e.g. compose format buttons). */
function setTitleOnly(el, text) {
  if (!el || text == null) return;
  el.title = String(text);
}

function syncTitleWithVisibleLabel(el) {
  if (!el) return;
  el.title = String(el.textContent || "").trim();
}

function setButtonVisibleLabel(el, text) {
  if (!el || text == null) return;
  const labelNode = el.querySelector(".textbox-action-label");
  if (labelNode) {
    labelNode.textContent = String(text);
    return;
  }
  el.textContent = String(text);
}

function uiButtonLabelsByLang(lang) {
  const labels = {
    en: { send: "Send", copy: "Copy", paste: "Paste", clear: "Clear", share: "Share app", install: "Install" },
    af: { send: "Stuur", copy: "Kopieer", paste: "Plak", clear: "Vee uit", share: "Deel app", install: "Installeer" },
    xh: { send: "Thumela", copy: "Kopa", paste: "Ncamathelisa", clear: "Cima", share: "Yabelana nge-app", install: "Faka" },
    zu: { send: "Thumela", copy: "Kopisha", paste: "Namathisela", clear: "Sula", share: "Yabelana nge-app", install: "Faka" },
    nso: { send: "Romela", copy: "Kopiša", paste: "Kgomaretša", clear: "Phumola", share: "Abelana ka app", install: "Tsenya" },
    st: { send: "Romela", copy: "Kopitsa", paste: "Manamisa", clear: "Hlakola", share: "Arolelana app", install: "Kenya" },
  };
  return labels[lang] || labels.en;
}

function stopSpeakOutput() {
  if (speakAudio) {
    try {
      speakAudio.pause();
    } catch {
      /* ignore */
    }
    speakAudio = null;
  }
  if (speakObjectUrl) {
    try {
      URL.revokeObjectURL(speakObjectUrl);
    } catch {
      /* ignore */
    }
    speakObjectUrl = null;
  }
  if (speakOutputBtn) speakOutputBtn.setAttribute("aria-pressed", "false");
  updateSpeakOutputButtonState();
}

async function requestWakeLock() {
  try {
    if ("wakeLock" in navigator) {
      wakeLock = await navigator.wakeLock.request("screen");
    }
  } catch (err) {
    console.log("Wake lock failed:", err);
  }
}

async function releaseWakeLock() {
  if (wakeLock) {
    await wakeLock.release();
    wakeLock = null;
  }
}

async function triggerTTS(text) {
  const value = String(text || "").trim();
  if (!value) return;
  stopSpeakOutput();
  const outputLang = selectedValue(getRadios("output-language"), defaultOutputLanguage());
  setStatus(tt("ttsPlaying", "Generating speech…"));
  try {
    const blob = await fetchTtsMpeg(value, outputLang);
    speakObjectUrl = URL.createObjectURL(blob);
    speakAudio = new Audio(speakObjectUrl);
    speakAudio.addEventListener("play", () => {
      if (speakOutputBtn) speakOutputBtn.setAttribute("aria-pressed", "true");
      syncSpeakOutputButtonLabels();
      updateSpeakOutputButtonState();
      setStatus("");
    });
    speakAudio.addEventListener("pause", () => {
      if (speakOutputBtn) speakOutputBtn.setAttribute("aria-pressed", "false");
      syncSpeakOutputButtonLabels();
      updateSpeakOutputButtonState();
    });
    speakAudio.addEventListener("ended", () => {
      stopSpeakOutput();
      syncSpeakOutputButtonLabels();
    });
    speakAudio.addEventListener("error", () => {
      setStatus(tt("ttsFailed", "Could not play audio."));
      stopSpeakOutput();
      syncSpeakOutputButtonLabels();
    });
    await speakAudio.play();
  } catch (err) {
    setStatus(String(err?.message || tt("ttsFailed", "Could not play audio.")));
    stopSpeakOutput();
    syncSpeakOutputButtonLabels();
  }
}

function handleSharedContent() {
  const params = new URLSearchParams(window.location.search);
  const shared = params.get("shared");
  if (!shared || !shared.trim()) return;

  window.history.replaceState({}, "", window.location.pathname);

  const rawEl = document.getElementById("raw-text");
  if (rawEl) {
    let value = shared;
    try {
      value = decodeURIComponent(shared);
    } catch {
      value = shared;
    }
    rawEl.value = value;
    rawEl.dataset.finalText = value;
    if (typeof autoSizeTextarea === "function") autoSizeTextarea(rawEl);
  }

  if (typeof setStatus === "function") {
    setStatus("📨 Boodskap ontvang van WhatsApp");
  }

  setTimeout(() => {
    const generateBtn = document.getElementById("start-btn");
    if (generateBtn && !generateBtn.disabled) {
      generateBtn.click();
    }
  }, 1000);
}

function updateSpeakOutputButtonState() {
  if (!speakOutputBtn) return;
  const hasText = outputTextEl.value.trim().length > 0;
  const playing = Boolean(speakAudio && !speakAudio.paused);
  speakOutputBtn.disabled = !hasText && !playing;
}

function syncSpeakOutputButtonLabels() {
  if (!speakOutputBtn) return;
  const playing = Boolean(speakAudio && !speakAudio.paused);
  const label = playing ? tt("speakOutputStop", "Stop playback") : tt("speakOutputButton", "Listen to result");
  setAriaAndTitle(speakOutputBtn, label);
}

function setStatus(message) {
  statusEl.textContent = message || "";
}

function getOutputFormatRadios() {
  return Array.from(document.querySelectorAll('input[name="output-format"]'));
}

function selectedOutputFormat() {
  return selectedValue(getOutputFormatRadios(), "direct");
}

function setFormatRadiosDisabled(disabled) {
  for (const radio of getOutputFormatRadios()) {
    radio.disabled = disabled;
  }
}

function isRunningAsInstalledApp() {
  try {
    if (window.matchMedia("(display-mode: standalone)").matches) return true;
    if (window.matchMedia("(display-mode: fullscreen)").matches) return true;
    if (window.matchMedia("(display-mode: window-controls-overlay)").matches) return true;
  } catch {
    /* ignore */
  }
  if (window.navigator.standalone === true) return true;
  return false;
}

function isIosLikeDevice() {
  const ua = navigator.userAgent || "";
  if (/iPad|iPhone|iPod/i.test(ua)) return true;
  if (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) return true;
  return false;
}

function isIosSafari() {
  const ua = navigator.userAgent || "";
  const isIOS = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isSafari = /^((?!chrome|android).)*safari/i.test(ua);
  return isIOS && isSafari;
}

function renderInstallIosBody() {
  if (!installIosBodyEl) return;
  installIosBodyEl.innerHTML = "";
  const steps = t()?.installIosSteps;
  if (Array.isArray(steps) && steps.length) {
    const ol = document.createElement("ol");
    ol.className = "install-ios-steps";
    for (const line of steps) {
      const li = document.createElement("li");
      li.textContent = line;
      ol.appendChild(li);
    }
    installIosBodyEl.appendChild(ol);
    return;
  }
  const p = document.createElement("p");
  p.textContent = tt(
    "installIosFallback",
    "Use Share, then Add to Home Screen, then confirm with Add."
  );
  installIosBodyEl.appendChild(p);
}

function updateInstallButtonVisibility() {
  if (!installBtn) return;
  if (isRunningAsInstalledApp()) {
    installBtn.hidden = true;
    return;
  }
  // Keep install button visible whenever app is not installed.
  installBtn.hidden = false;
}

function openInstallIosModal() {
  if (!installModalEl) return;
  renderInstallIosBody();
  installModalEl.classList.remove("hidden");
}

function closeInstallIosModal() {
  if (!installModalEl) return;
  installModalEl.classList.add("hidden");
}

async function registerServiceWorkerForInstall() {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) {
    updateInstallButtonVisibility();
    return;
  }
  try {
    await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  } catch {
    /* non-fatal — installability may be reduced */
  }
  updateInstallButtonVisibility();
}

function bindDisplayModeInstallListeners() {
  const queries = [
    "(display-mode: standalone)",
    "(display-mode: fullscreen)",
    "(display-mode: window-controls-overlay)",
  ];
  for (const q of queries) {
    const mq = window.matchMedia(q);
    const onChange = () => updateInstallButtonVisibility();
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", onChange);
    } else if (typeof mq.addListener === "function") {
      mq.addListener(onChange);
    }
  }
}

function initPwaInstall() {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    if (installBtn) installBtn.style.display = "block";
    updateInstallButtonVisibility();
  });
  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    updateInstallButtonVisibility();
    setStatus(tt("installAccepted", "Installed. Open Leo from your home screen anytime."));
  });
  bindDisplayModeInstallListeners();
  void registerServiceWorkerForInstall();
  updateInstallButtonVisibility();
}

async function onInstallButtonClick() {
  if (installBtn.hidden) return;
  if (deferredInstallPrompt) {
    try {
      await deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      if (choice?.outcome === "accepted") {
        setStatus(tt("installAccepted", "Installed. Open Leo from your home screen anytime."));
      } else {
        setStatus(tt("installDismissed", "Install was cancelled. You can try again from the browser menu when it appears."));
      }
    } catch {
      deferredInstallPrompt = null;
      setStatus(tt("installFailed", "Install could not start. Use your browser’s Install or Add to Home Screen option."));
    }
    updateInstallButtonVisibility();
    return;
  }
  if (isIosSafari()) {
    openInstallIosModal();
    return;
  }
  setStatus(tt("installFailed", "Install could not start. Use your browser’s Install option when available."));
}

function setRecordingUi(recording) {
  isRecording = recording;
  startBtn.classList.toggle("recording", recording);
  startBtn.setAttribute("aria-pressed", recording ? "true" : "false");
  startBtn.textContent = recording ? tt("tapToStop", "Stop speaking") : tt("start", "Start speaking");
  setAriaAndTitle(startBtn, startBtn.textContent);
  setFormatRadiosDisabled(recording);
}

function autoSizeTextarea(textarea) {
  if (!textarea) return;
  const isSecondary = textarea.classList.contains("secondary-box");
  const minHeight = isSecondary ? 42 : 64;
  textarea.style.height = "auto";
  const nextHeight = Math.max(minHeight, textarea.scrollHeight);
  textarea.style.height = `${nextHeight}px`;
  textarea.style.overflowY = "hidden";
}

function autoSizeAll() {
  autoSizeTextarea(rawTextEl);
  autoSizeTextarea(dictatedTextEl);
  autoSizeTextarea(outputTextEl);
}

function recognitionLocaleFor(code) {
  return RECOGNITION_LOCALE[code] || "en-ZA";
}

function renderInfoBody() {
  infoBodyEl.innerHTML = "";
  const blocks = t()?.infoContent;
  if (!Array.isArray(blocks) || blocks.length === 0) {
    const p = document.createElement("p");
    p.textContent = tt(
      "infoBodyFallback",
      "Tap Start to dictate (the button turns red while listening). Tap again to stop and generate the middle and bottom boxes. Use Email, WhatsApp, or Letter for the original layout-specific composers. This help follows your dictation (input) language."
    );
    infoBodyEl.appendChild(p);
    return;
  }
  for (const block of blocks) {
    const type = block?.type;
    if (type === "h") {
      const h = document.createElement("h3");
      h.textContent = block.text || "";
      infoBodyEl.appendChild(h);
    } else if (type === "p") {
      const p = document.createElement("p");
      p.textContent = block.text || "";
      infoBodyEl.appendChild(p);
    } else if (type === "ul") {
      const items = Array.isArray(block.items) ? block.items : [];
      if (!items.length) continue;
      const ul = document.createElement("ul");
      for (const item of items) {
        const li = document.createElement("li");
        li.textContent = item;
        ul.appendChild(li);
      }
      infoBodyEl.appendChild(ul);
    }
  }
}

function applyFormatRadiosLabels() {
  if (formatLegendEl) {
    formatLegendEl.textContent = tt("formatLegend", "Output layout");
  }
  if (!formatActionsCardEl) return;
  const specs = [
    ["direct", "composeDirect", "composeDirectTitle"],
    ["email", "composeEmail", "composeEmailTitle"],
    ["whatsapp", "composeWhatsapp", "composeWhatsappTitle"],
    ["letter", "composeLetter", "composeLetterTitle"],
  ];
  for (const [dataFormat, shortKey, titleKey] of specs) {
    const label = formatActionsCardEl.querySelector(`label[data-format="${dataFormat}"]`);
    if (!label) continue;
    const input = label.querySelector("input");
    if (!(input instanceof HTMLInputElement)) continue;
    const short = tt(shortKey, dataFormat);
    const hint = tt(titleKey, "");
    input.removeAttribute("aria-label");
    label.title = hint || short;
    const textSpan = label.querySelector(".format-radio-text");
    if (textSpan) textSpan.textContent = short;
  }
}

function applyUiLanguage() {
  const lang = currentUiLanguage();
  document.documentElement.lang = lang;
  document.title = tt("appTitle", "Leo");

  dictationLegendEl.textContent = tt("dictationLegend", "I'm speaking in");
  outputLegendEl.textContent = tt("outputLegend", "Result in this language");

  startBtn.textContent = isRecording ? tt("tapToStop", "Stop speaking") : tt("start", "Start speaking");
  setAriaAndTitle(startBtn, startBtn.textContent);
  applyFormatRadiosLabels();
  if (textboxActionsCardEl) {
    textboxActionsCardEl.setAttribute(
      "aria-label",
      tt("textActionsGroup", "Actions for your text and for sharing Leo.")
    );
  }
  if (sendSelectedBtn) {
    const short = uiButtonLabelsByLang(lang).send;
    sendSelectedBtn.textContent = short;
    setAriaAndTitle(sendSelectedBtn, tt("sendButton", "Send"));
  }
  if (infoBtn) setAriaAndTitle(infoBtn, tt("infoButton", "Info"));
  setAriaAndTitle(copyBtn, tt("copyButton", "Copy text"));
  setAriaAndTitle(pasteBtn, tt("pasteButton", "Paste into top box"));
  setAriaAndTitle(clearBtn, tt("clearButton", "Clear"));
  setAriaAndTitle(shareBtn, tt("shareButton", "Share"));
  const actionLabels = uiButtonLabelsByLang(lang);
  setButtonVisibleLabel(copyBtn, actionLabels.copy);
  setButtonVisibleLabel(pasteBtn, actionLabels.paste);
  setButtonVisibleLabel(clearBtn, actionLabels.clear);
  setButtonVisibleLabel(shareBtn, actionLabels.share);
  setButtonVisibleLabel(installBtn, actionLabels.install);
  if (shareModalTitleEl) {
    shareModalTitleEl.textContent = tt("shareModalTitle", "Share");
  }
  if (shareModalIntroEl) {
    shareModalIntroEl.textContent = tt(
      "shareModalIntro",
      "Send your text elsewhere, or invite someone to try Leo — WhatsApp opens with a message and link ready to send."
    );
  }
  if (shareAppWhatsappBtn) {
    shareAppWhatsappBtn.textContent = tt("shareAppWhatsapp", "Invite on WhatsApp");
    syncTitleWithVisibleLabel(shareAppWhatsappBtn);
  }
  if (shareAppNativeBtn) {
    shareAppNativeBtn.textContent = tt("shareAppNative", "Share app (system menu)");
    syncTitleWithVisibleLabel(shareAppNativeBtn);
  }
  if (shareWorkNativeBtn) {
    shareWorkNativeBtn.textContent = tt("shareWorkNative", "Share my text");
    syncTitleWithVisibleLabel(shareWorkNativeBtn);
  }
  if (shareWorkCopyBtn) {
    shareWorkCopyBtn.textContent = tt("shareWorkCopy", "Copy my text");
    syncTitleWithVisibleLabel(shareWorkCopyBtn);
  }
  if (shareAppCopyLinkBtn) {
    shareAppCopyLinkBtn.textContent = tt("shareAppCopyLink", "Copy app link");
    syncTitleWithVisibleLabel(shareAppCopyLinkBtn);
  }
  if (shareCloseBtnEl) {
    shareCloseBtnEl.textContent = tt("shareModalClose", "Close");
    syncTitleWithVisibleLabel(shareCloseBtnEl);
  }
  if (shareCloseXBtn) {
    const shareCloseHint = tt("infoCloseXAria", "Close and return");
    shareCloseXBtn.setAttribute("aria-label", shareCloseHint);
    setTitleOnly(shareCloseXBtn, shareCloseHint);
  }
  if (installBtn) {
    setAriaAndTitle(installBtn, tt("installAria", "Install Leo on this device"));
  }
  syncSpeakOutputButtonLabels();
  if (installIosTitleEl) {
    installIosTitleEl.textContent = tt("installIosTitle", "Add Leo to your home screen");
  }
  if (installIosNoteEl) {
    installIosNoteEl.textContent = tt(
      "installIosNote",
      "Use Safari or Chrome on iPhone or iPad. If you do not see Share, open this page in Safari first."
    );
  }
  if (installCloseBtnEl) {
    installCloseBtnEl.textContent = tt("closeButton", "BACK");
    syncTitleWithVisibleLabel(installCloseBtnEl);
  }
  if (installCloseXBtn) {
    const installCloseHint = tt("infoCloseXAria", "Close and return");
    installCloseXBtn.setAttribute("aria-label", installCloseHint);
    setTitleOnly(installCloseXBtn, installCloseHint);
  }
  renderInstallIosBody();

  rawLabelEl.textContent = tt("rawLabel", "What was said");
  dictatedLabelEl.textContent = tt("dictatedLabel", "What it looks like in dictated language");
  outputLabelEl.textContent = tt("outputLabel", "Result in this language");

  rawTextEl.placeholder = tt("rawPlaceholder", "Raw dictated text...");
  dictatedTextEl.placeholder = tt("dictatedPlaceholder", "Cleaned text in dictated language...");
  outputTextEl.placeholder = tt("outputPlaceholder", "Output text...");

  infoTitleEl.textContent = tt("infoTitle", "Info");
  renderInfoBody();
  infoCloseBtnEl.textContent = tt("closeButton", "BACK");
  syncTitleWithVisibleLabel(infoCloseBtnEl);
  const infoCloseHint = tt("infoCloseXAria", "Close and return");
  infoCloseXBtn.setAttribute("aria-label", infoCloseHint);
  setTitleOnly(infoCloseXBtn, infoCloseHint);

  updateInstallButtonVisibility();
  if (shareModalEl && !shareModalEl.classList.contains("hidden")) {
    refreshShareModalWorkState();
  }
}

function renderRadioGroup(containerEl, groupName, selectedCode, onChange) {
  containerEl.innerHTML = "";
  const supported = getSupportedLanguages();
  for (const code of supported) {
    const endonym = LOCALES?.languageEndonyms?.[code] || code;
    const label = document.createElement("label");
    label.innerHTML = `<input type="radio" name="${groupName}" value="${code}"> <span>${endonym}</span>`;
    const input = label.querySelector("input");
    input.checked = code === selectedCode;
    input.addEventListener("change", onChange);
    containerEl.appendChild(label);
  }
}

function getSupportedLanguages() {
  const localeSupported = Array.isArray(LOCALES?.meta?.supportedLanguages)
    ? LOCALES.meta.supportedLanguages
    : [];
  const merged = [...localeSupported, ...DEFAULT_SUPPORTED_LANGUAGES]
    .map((code) => String(code || "").trim().toLowerCase())
    .filter((code) => DEFAULT_SUPPORTED_LANGUAGES.includes(code));
  const unique = [...new Set(merged)];
  // Keep base language order stable and predictable for users.
  return DEFAULT_SUPPORTED_LANGUAGES.filter((code) => unique.includes(code));
}

function rerenderLanguageControls() {
  const dictationSelected = selectedValue(getRadios("dictation-language"), "af");
  const outputSelected = selectedValue(getRadios("output-language"), defaultOutputLanguage());

  renderRadioGroup(dictationOptionsEl, "dictation-language", dictationSelected, () => {
    applyUiLanguage();
    setStatus(t().ready);
  });

  renderRadioGroup(outputOptionsEl, "output-language", outputSelected, () => {
    const existingText = rawTextEl?.value?.trim();
    if (existingText) {
      void generateFormattedOutput(selectedOutputFormat());
    }
  });
}

function setupRecognition() {
  if (!SpeechRecognitionCtor) {
    setStatus(t().unsupported);
    startBtn.disabled = true;
    return;
  }

  // Kill old instance before creating a new one.
  if (recognition) {
    recognition.onresult = null;
    recognition.onend = null;
    recognition.onerror = null;
    try {
      recognition.abort();
    } catch {
      /* ignore */
    }
  }

  recognition = new SpeechRecognitionCtor();
  recognition.continuous = true;
  recognition.interimResults = true;

  recognition.onresult = (event) => {
    let interim = "";
    let appendedFinal = "";

    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const segment = event.results[i][0].transcript || "";
      if (event.results[i].isFinal) {
        if (!finalizedRecognitionIndices.has(i)) {
          const cleanSeg = String(segment || "").trim();
          // Guard against duplicated final chunks replayed by some engines
          // across quick restarts.
          if (cleanSeg && cleanSeg.toLowerCase() === lastFinalChunk.toLowerCase()) {
            finalizedRecognitionIndices.add(i);
            continue;
          }
          appendedFinal += `${segment} `;
          lastFinalChunk = cleanSeg;
          finalizedRecognitionIndices.add(i);
        }
      } else {
        interim += segment;
      }
    }

    const base = rawTextEl.dataset.finalText || "";
    const combined = `${base}${appendedFinal}${interim}`.trim();
    rawTextEl.value = combined;
    rawTextEl.dataset.finalText = `${base}${appendedFinal}`;
  };

  recognition.onend = () => {
    void releaseWakeLock();
    if (!isRecording) return;

    if (shouldGenerateAfterStop) {
      setRecordingUi(false);
      setStatus(t().recordingStopped);
      autoSizeTextarea(rawTextEl);
      shouldGenerateAfterStop = false;
      void generateFormattedOutput(selectedOutputFormat());
      return;
    }

    // Browser speech engines may end recognition unexpectedly; keep listening
    // until the user explicitly taps stop.
    finalizedRecognitionIndices = new Set();
    try {
      recognition.start();
      void requestWakeLock();
      setStatus(t().listening);
    } catch {
      setRecordingUi(false);
      setStatus(t().recordingStopped);
    }
  };

  recognition.onerror = (event) => {
    void releaseWakeLock();
    if (event.error === "no-speech" || event.error === "audio-capture") {
      return;
    }
    setRecordingUi(false);
    shouldGenerateAfterStop = false;
    setStatus(`${t().dictationError}: ${event.error}`);
  };
}

function startRecording() {
  if (!recognition || isRecording) return;
  const dictationLanguage = selectedValue(getRadios("dictation-language"), "af");
  recognition.lang = recognitionLocaleFor(dictationLanguage);
  finalizedRecognitionIndices = new Set();
  lastFinalChunk = "";
  rawTextEl.dataset.finalText = rawTextEl.value ? `${rawTextEl.value} ` : "";
  recognition.start();
  void requestWakeLock();
  setRecordingUi(true);
  setStatus(t().listening);
}

function onRecordToggleClick() {
  if (!recognition) return;
  if (isRecording) {
    stopRecording();
  } else {
    startRecording();
  }
}

function stopRecording() {
  if (!recognition || !isRecording) return;
  shouldGenerateAfterStop = true;
  recognition.stop();
  void releaseWakeLock();
}

async function generateFormattedOutput(formatType) {
  const now = Date.now();
  if (now - lastGenerateAt < 1200) {
    return;
  }
  if (requestInFlight) {
    return;
  }
  if (Date.now() < rateLimitedUntil) {
    return;
  }

  const raw = rawTextEl.value.trim();
  if (!raw) {
    setStatus(t().promptInput);
    return;
  }

  const requestId = ++latestRequestId;
  const dictatedLang = selectedValue(getRadios("dictation-language"), "af");
  const outputLang = selectedValue(getRadios("output-language"), defaultOutputLanguage());
  let step = 1;
  uiTrace(requestId, step++, "start", {
    formatType,
    dictatedLang,
    outputLang,
    rawLength: raw.length,
    rawPreview: raw.slice(0, 120),
  });

  requestInFlight = true;
  lastGenerateAt = now;
  startBtn.disabled = true;
  setFormatRadiosDisabled(true);
  setStatus(t().generating);

  try {
    uiTrace(requestId, step++, "dictated_format_call_start", { formatType });
    const dictatedVersion = await writeEmailFromText(
      raw,
      dictatedLang,
      formatType,
      dictatedLang,
    );
    if (requestId !== latestRequestId) return;
    uiTrace(requestId, step++, "dictated_format_call_done", {
      dictatedLength: String(dictatedVersion || "").length,
      dictatedPreview: String(dictatedVersion || "").slice(0, 120),
    });
    dictatedTextEl.value = dictatedVersion || "";
    autoSizeTextarea(dictatedTextEl);

    let finalOutput = String(dictatedVersion || "").trim() || raw;
    if (dictatedLang !== outputLang && finalOutput.trim()) {
      uiTrace(requestId, step++, "final_translation_call_start", {
        from: dictatedLang,
        to: outputLang,
        sourcePreview: finalOutput.slice(0, 120),
      });
      finalOutput = await rewriteMyWordsText(finalOutput, {
        inputLanguage: dictatedLang,
        language: dictatedLang,
        outputLanguage: outputLang,
        format: "direct",
      });
      if (requestId !== latestRequestId) return;
      uiTrace(requestId, step++, "final_translation_call_done", {
        outputLength: String(finalOutput || "").length,
        outputPreview: String(finalOutput || "").slice(0, 120),
      });
    }
    outputTextEl.value = finalOutput || "";
    autoSizeTextarea(outputTextEl);
    updateSpeakOutputButtonState();

    setStatus(tt("done", "Done."));
    uiTrace(requestId, step++, "done");
  } catch (error) {
    const message = String(error?.message || error || "");
    uiTrace(requestId, step++, "failed", { message });
    if (message.includes("429")) {
      rateLimitedUntil = Date.now() + 15000;
      setStatus(tt("rateLimited", "Rate limit reached. Waiting 15s before retrying."));
      return;
    }
    setStatus(`${tt("failed", "Generation failed")}: ${error.message || String(error)}`);
  } finally {
    requestInFlight = false;
    startBtn.disabled = false;
    setFormatRadiosDisabled(isRecording);
  }
}

startBtn.addEventListener("click", onRecordToggleClick);
if (formatActionsCardEl) {
  formatActionsCardEl.addEventListener("change", (event) => {
    const t = event.target;
    if (!(t instanceof HTMLInputElement) || t.name !== "output-format") return;
    void generateFormattedOutput(t.value);
  });
}

function closeInfoModal() {
  infoModalEl.classList.add("hidden");
}

if (infoBtn) {
  infoBtn.addEventListener("click", () => {
    infoModalEl.classList.remove("hidden");
  });
}
infoCloseBackdropEl.addEventListener("click", closeInfoModal);
infoCloseXBtn.addEventListener("click", closeInfoModal);
infoCloseBtnEl.addEventListener("click", closeInfoModal);

if (installBtn) {
  installBtn.addEventListener("click", () => {
    void onInstallButtonClick();
  });
}
if (installCloseBackdropEl) {
  installCloseBackdropEl.addEventListener("click", closeInstallIosModal);
}
if (installCloseXBtn) {
  installCloseXBtn.addEventListener("click", closeInstallIosModal);
}
if (installCloseBtnEl) {
  installCloseBtnEl.addEventListener("click", closeInstallIosModal);
}

if (shareCloseBackdropEl) {
  shareCloseBackdropEl.addEventListener("click", closeShareModal);
}
if (shareCloseXBtn) {
  shareCloseXBtn.addEventListener("click", closeShareModal);
}
if (shareCloseBtnEl) {
  shareCloseBtnEl.addEventListener("click", closeShareModal);
}
if (shareAppWhatsappBtn) {
  shareAppWhatsappBtn.addEventListener("click", () => {
    void shareAppOnWhatsApp();
  });
}
if (shareAppNativeBtn) {
  shareAppNativeBtn.addEventListener("click", () => {
    void shareAppViaSystemSheet();
  });
}
if (shareWorkNativeBtn) {
  shareWorkNativeBtn.addEventListener("click", () => {
    void shareWorkViaSystemSheet();
  });
}
if (shareWorkCopyBtn) {
  shareWorkCopyBtn.addEventListener("click", () => {
    void copyWorkTextOnly();
  });
}
if (shareAppCopyLinkBtn) {
  shareAppCopyLinkBtn.addEventListener("click", () => {
    void copyAppLinkOnly();
  });
}

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (shareModalEl && !shareModalEl.classList.contains("hidden")) {
    closeShareModal();
    return;
  }
  if (installModalEl && !installModalEl.classList.contains("hidden")) {
    closeInstallIosModal();
  }
});

function bestShareText() {
  return String(outputTextEl.value || dictatedTextEl.value || rawTextEl.value || "").trim();
}

function getAppShareUrl() {
  try {
    const u = new URL(window.location.href);
    u.hash = "";
    if (u.pathname === "/index.html") {
      u.pathname = "/";
    }
    return u.toString();
  } catch {
    return `${window.location.origin}/`;
  }
}

function getAppShareMessage() {
  const url = getAppShareUrl();
  const blurb = tt(
    "shareAppBlurb",
    "Try Leo — voice dictation and smart writing in your language."
  );
  return `${blurb}\n${url}`;
}

/** @returns {"ok" | "abort" | "fail"} */
async function tryNativeShare(data) {
  if (!navigator.share) {
    return "fail";
  }
  const candidates = [];
  candidates.push({ ...data });
  if (data.url && data.text) {
    candidates.push({ title: data.title, text: data.text });
  }
  if (data.text && !data.url) {
    candidates.push({ title: data.title, text: data.text });
  }
  for (const payload of candidates) {
    if (typeof navigator.canShare === "function" && !navigator.canShare(payload)) {
      continue;
    }
    try {
      await navigator.share(payload);
      return "ok";
    } catch (e) {
      const name = e && e.name;
      if (name === "AbortError") {
        return "abort";
      }
    }
  }
  return "fail";
}

function refreshShareModalWorkState() {
  const has = bestShareText().length > 0;
  if (shareWorkNativeBtn) {
    shareWorkNativeBtn.disabled = !has;
  }
  if (shareWorkCopyBtn) {
    shareWorkCopyBtn.disabled = !has;
  }
}

function openShareModal() {
  if (!shareModalEl) return;
  refreshShareModalWorkState();
  shareModalEl.classList.remove("hidden");
}

function closeShareModal() {
  if (!shareModalEl) return;
  shareModalEl.classList.add("hidden");
}

async function shareAppOnWhatsApp() {
  const msg = encodeURIComponent(getAppShareMessage());
  window.open(`https://wa.me/?text=${msg}`, "_blank", "noopener");
  setStatus(tt("shareAppWhatsappOpened", "WhatsApp opened with a ready-to-send invite."));
  closeShareModal();
}

async function shareAppViaSystemSheet() {
  const url = getAppShareUrl();
  const title = tt("appTitle", "Leo");
  const text = getAppShareMessage();
  const result = await tryNativeShare({ title, text, url });
  if (result === "ok") {
    setStatus(tt("shared", "Shared."));
    closeShareModal();
    return;
  }
  if (result === "abort") {
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    setStatus(tt("shareAppLinkCopied", "App link and message copied."));
    closeShareModal();
  } catch {
    setStatus(tt("shareNativeUnavailable", "Sharing isn’t available here — use WhatsApp or Copy app link."));
  }
}

async function shareWorkViaSystemSheet() {
  const text = bestShareText();
  if (!text) {
    setStatus(tt("shareWorkEmpty", "There’s no text in the boxes yet."));
    return;
  }
  const result = await tryNativeShare({
    title: tt("appTitle", "Leo"),
    text,
  });
  if (result === "ok") {
    setStatus(tt("shared", "Shared."));
    closeShareModal();
    return;
  }
  if (result === "abort") {
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    setStatus(tt("copied", "Copied."));
    closeShareModal();
  } catch {
    setStatus(tt("failed", "Generation failed"));
  }
}

async function copyAppLinkOnly() {
  try {
    await navigator.clipboard.writeText(getAppShareUrl());
    setStatus(tt("shareAppLinkCopied", "App link copied."));
    closeShareModal();
  } catch {
    setStatus(tt("failed", "Generation failed"));
  }
}

async function copyWorkTextOnly() {
  const text = bestShareText();
  if (!text) {
    setStatus(tt("shareWorkEmpty", "There’s no text in the boxes yet."));
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    setStatus(tt("copied", "Copied."));
    closeShareModal();
  } catch {
    setStatus(tt("failed", "Generation failed"));
  }
}

const MAILTO_EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;

/** First email in the dictated-language box only (middle textarea). */
function extractToFromDictated() {
  const s = String(dictatedTextEl.value || "");
  const m = s.match(MAILTO_EMAIL_RE);
  return m ? m[0] : "";
}

/** Parse Subject / Onderwerp / Re / … line (first match in block). */
function extractSubjectFromText(block) {
  if (!block) return "";
  const m = String(block).match(/^\s*(subject|onderwerp|betreff|saak|tema|re)\s*:\s*(.+)$/im);
  if (!m || !m[2]) return "";
  const label = String(m[1] || "").toLowerCase();
  let sub = m[2].trim().replace(/\s+/g, " ");
  if (label === "re") {
    sub = `Re: ${sub}`;
  }
  return sub.slice(0, 500);
}

/** Remove To/Recipient/Subject-style lines so they are not duplicated in the body. */
function stripMailtoHeaderLinesFromBody(body) {
  const lines = String(body || "").split(/\r?\n/);
  const kept = [];
  for (const line of lines) {
    const t = line.trim();
    if (!t) {
      kept.push(line);
      continue;
    }
    if (/^(to|aan|na|recipient|ontvanger|from|van)\s*:\s*/i.test(t)) {
      continue;
    }
    if (/^(subject|onderwerp|betreff|saak|tema|re)\s*:\s*/i.test(t)) {
      continue;
    }
    kept.push(line);
  }
  return kept.join("\n").replace(/^\n+/, "").trim();
}

function sendViaEmail() {
  const text = bestShareText();
  if (!text) {
    setStatus(tt("promptInput", "Please dictate or type something first."));
    return;
  }
  const dictated = String(dictatedTextEl.value || "");
  const output = String(outputTextEl.value || "");
  const raw = String(rawTextEl.value || "");

  const to = extractToFromDictated();
  const subjectRaw =
    extractSubjectFromText(dictated) ||
    extractSubjectFromText(output) ||
    extractSubjectFromText(raw) ||
    extractSubjectFromText(text);

  const bodyStripped = stripMailtoHeaderLinesFromBody(text);
  const body = bodyStripped.length ? bodyStripped : text;

  const subjectEnc = encodeURIComponent(subjectRaw);
  const bodyEnc = encodeURIComponent(body);

  let href = "mailto:";
  if (to) {
    href += /[\s?"<>]/.test(to) ? encodeURIComponent(to) : to;
  }
  href += `?subject=${subjectEnc}&body=${bodyEnc}`;
  window.location.href = href;
}

function sendViaWhatsapp() {
  const text = bestShareText();
  if (!text) {
    setStatus(tt("promptInput", "Please dictate or type something first."));
    return;
  }
  const msg = encodeURIComponent(text);
  window.open(`https://wa.me/?text=${msg}`, "_blank", "noopener");
}

function escapeHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function sendViaLetterDoc() {
  const text = bestShareText();
  if (!text) {
    setStatus(tt("promptInput", "Please dictate or type something first."));
    return;
  }
  const body = escapeHtml(text).replace(/\r?\n/g, "<br>");
  const doc = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Letter</title></head><body>${body}</body></html>`;
  const blob = new Blob([doc], { type: "application/msword" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "letter.doc";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  setStatus(tt("downloaded", "Downloaded."));
}

function sendUsingSelectedFormat() {
  const format = selectedOutputFormat();
  if (format === "whatsapp") {
    sendViaWhatsapp();
    return;
  }
  if (format === "letter") {
    sendViaLetterDoc();
    return;
  }
  if (format === "direct") {
    const text = bestShareText();
    if (!text) {
      setStatus(tt("promptInput", "Please dictate or type something first."));
      return;
    }
    navigator.clipboard.writeText(text)
      .then(() => setStatus(tt("copied", "Copied.")))
      .catch(() => setStatus(tt("failed", "Generation failed")));
    return;
  }
  sendViaEmail();
}

if (sendSelectedBtn) {
  sendSelectedBtn.addEventListener("click", sendUsingSelectedFormat);
}

copyBtn.addEventListener("click", async () => {
  const text = bestShareText();
  if (!text) {
    setStatus(tt("promptInput", "Please dictate or type something first."));
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    setStatus(tt("copied", "Copied."));
  } catch {
    setStatus(tt("failed", "Generation failed"));
  }
});

pasteBtn.addEventListener("click", async () => {
  try {
    const clip = await navigator.clipboard.readText();
    if (clip == null || String(clip).length === 0) {
      setStatus(tt("pasteEmpty", "Clipboard is empty."));
      return;
    }
    const text = String(clip);
    rawTextEl.focus();
    const start = rawTextEl.selectionStart ?? rawTextEl.value.length;
    const end = rawTextEl.selectionEnd ?? rawTextEl.value.length;
    const v = rawTextEl.value;
    rawTextEl.value = `${v.slice(0, start)}${text}${v.slice(end)}`;
    const caret = start + text.length;
    rawTextEl.selectionStart = rawTextEl.selectionEnd = caret;
    rawTextEl.dataset.finalText = rawTextEl.value;
    autoSizeTextarea(rawTextEl);
    setStatus(tt("pasted", "Pasted."));
  } catch {
    setStatus(tt("pasteDenied", "Could not read clipboard. Allow paste permission if your browser asks."));
  }
});

clearBtn.addEventListener("click", () => {
  stopSpeakOutput();
  rawTextEl.value = "";
  dictatedTextEl.value = "";
  outputTextEl.value = "";
  rawTextEl.dataset.finalText = "";
  autoSizeAll();
  updateSpeakOutputButtonState();
  setStatus(tt("cleared", "Cleared."));
});

if (speakOutputBtn) {
  speakOutputBtn.addEventListener("click", async () => {
    if (speakAudio && !speakAudio.paused) {
      stopSpeakOutput();
      syncSpeakOutputButtonLabels();
      return;
    }
    const text = outputTextEl.value.trim();
    if (!text) {
      setStatus(tt("ttsNoText", "There is nothing to read in the result box yet."));
      return;
    }
    await triggerTTS(text);
  });
}

shareBtn.addEventListener("click", () => {
  openShareModal();
});

rawTextEl.addEventListener("input", () => {
  autoSizeTextarea(rawTextEl);
  // No auto-send on typing.
});

initPwaInstall();
bootstrap();

async function bootstrap() {
  const fallback = {
    meta: { defaultUiLanguage: "en", defaultOutputLanguage: "en", supportedLanguages: DEFAULT_SUPPORTED_LANGUAGES },
    languageEndonyms: {
      af: "Afrikaans",
      en: "English",
      xh: "isiXhosa",
      zu: "isiZulu",
      nso: "Sepedi",
      st: "Southern Sotho",
    },
    ui: {
      en: {
        appTitle: "Leo",
        dictationLegend: "",
        outputLegend: "",
        uiLegend: "",
        start: "",
        tapToStop: "",
        composeEmail: "",
        composeDirect: "Direct words",
        composeWhatsapp: "",
        composeLetter: "",
        composeDirectTitle: "Use your words exactly as dictated.",
        composeEmailTitle: "Create an email layout with subject and paragraphs from your text.",
        composeWhatsappTitle: "Create a short WhatsApp-style message from your text.",
        composeLetterTitle: "Create a formal letter layout from your text.",
        textActionsGroup: "Actions for your text and for sharing Leo.",
        formatLegend: "Output layout — pick one",
        stop: "",
        refresh: "",
        rawLabel: "",
        dictatedLabel: "",
        outputLabel: "",
        rawPlaceholder: "",
        dictatedPlaceholder: "",
        outputPlaceholder: "",
        ready: "",
        listening: "",
        recordingStopped: "",
        unsupported: "",
        dictationError: "",
        promptInput: "",
        generating: "",
        done: "",
        failed: "",
        infoButton: "Info",
        infoTitle: "How Leo works",
        closeButton: "BACK",
        infoCloseXAria: "Close and return",
        infoBodyFallback: "",
        infoContent: [],
        installAria: "Install Leo on this device",
        installIosTitle: "Add Leo to your home screen",
        installIosSteps: [
          "Tap the Share icon in the toolbar (square with an arrow). On iPhone it is often at the bottom; on iPad, at the top.",
          "Scroll in the sheet and tap Add to Home Screen.",
          "Tap Add to finish.",
        ],
        installIosNote:
          "Use Safari or Chrome on iPhone or iPad. If you do not see Share, open this page in Safari first.",
        installIosFallback: "Use Share, then Add to Home Screen, then confirm with Add.",
        installAccepted: "Installed. Open Leo from your home screen anytime.",
        installDismissed:
          "Install was cancelled. You can try again from the browser menu when it offers Install or Add to Home Screen.",
        installFailed: "Install could not start. Use your browser’s Install or Add to Home Screen option.",
        shareModalTitle: "Share",
        shareModalIntro:
          "Send your text elsewhere, or invite someone to try Leo — WhatsApp opens with a message and link ready to send.",
        shareAppWhatsapp: "Invite on WhatsApp",
        shareAppNative: "Share app (system menu)",
        shareWorkNative: "Share my text",
        shareWorkCopy: "Copy my text",
        shareAppCopyLink: "Copy app link",
        shareModalClose: "Close",
        shareAppBlurb: "Try Leo — voice dictation and smart writing in your language.",
        shareWorkEmpty: "There’s no text in the boxes yet.",
        shareAppWhatsappOpened: "WhatsApp opened with a ready-to-send invite.",
        shareAppLinkCopied: "App link copied.",
        shareNativeUnavailable: "Sharing isn’t available here — use WhatsApp or Copy app link.",
        sendButton: "Send",
        speakOutputButton: "Listen to result",
        speakOutputStop: "Stop playback",
        ttsNoText: "There is nothing to read in the result box yet.",
        ttsPlaying: "Generating speech…",
        ttsFailed: "Could not play audio.",
        downloaded: "Downloaded.",
      }
    }
  };

  try {
    const response = await fetch("/locales/sa.json?v=20260421e", { cache: "no-store" });
    LOCALES = await response.json();
  } catch {
    LOCALES = fallback;
  }

  rerenderLanguageControls();
  applyUiLanguage();
  setupRecognition();
  autoSizeAll();
  updateSpeakOutputButtonState();
  setStatus(t().ready);
  handleSharedContent();
}

