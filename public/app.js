import { refineWithInstructions, rewriteBestChoiceText, rewriteMyWordsText, writeEmailFromText } from "./api.js";
import { detectRequestedFormatFromTranscript } from "./formatDetect.js";

const dictationOptionsEl = document.getElementById("dictation-options");
const outputOptionsEl = document.getElementById("output-options");

const startBtn = document.getElementById("start-btn");
const composeEmailBtn = document.getElementById("compose-email-btn");
const composeWhatsappBtn = document.getElementById("compose-whatsapp-btn");
const composeLetterBtn = document.getElementById("compose-letter-btn");
const infoBtn = document.getElementById("info-btn");
const emailBtn = document.getElementById("email-btn");
const whatsappBtn = document.getElementById("whatsapp-btn");
const copyBtn = document.getElementById("copy-btn");
const pasteBtn = document.getElementById("paste-btn");
const clearBtn = document.getElementById("clear-btn");
const shareBtn = document.getElementById("share-btn");
const rawTextEl = document.getElementById("raw-text");
const dictatedTextEl = document.getElementById("dictated-text");
const outputTextEl = document.getElementById("output-text");
const statusEl = document.getElementById("status");
const infoModalEl = document.getElementById("info-modal");
const infoCloseBackdropEl = document.getElementById("info-close-backdrop");
const infoCloseXBtn = document.getElementById("info-close-x");
const infoCloseBtnEl = document.getElementById("info-close-btn");
const infoTitleEl = document.getElementById("info-title");
const infoBodyEl = document.getElementById("info-body");
const redoBtn = document.getElementById("redo-btn");
const redoModalEl = document.getElementById("redo-modal");
const redoCloseBackdropEl = document.getElementById("redo-close-backdrop");
const redoCloseXBtn = document.getElementById("redo-close-x");
const redoTitleEl = document.getElementById("redo-title");
const redoInstructionsLabelEl = document.getElementById("redo-instructions-label");
const redoInstructionsEl = document.getElementById("redo-instructions");
const redoCancelBtn = document.getElementById("redo-cancel-btn");
const redoApplyBtn = document.getElementById("redo-apply-btn");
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
/** Set by `beforeinstallprompt` on Chromium; consumed after `prompt()`. */
let deferredInstallPrompt = null;

/** Loaded from `/locales/sa.json` */
let LOCALES = null;

const RECOGNITION_LOCALE = {
  af: "af-ZA",
  en: "en-ZA",
  xh: "xh-ZA",
  zu: "zu-ZA",
  nso: "nso-ZA",
  st: "st-ZA"
};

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

function setStatus(message) {
  statusEl.textContent = message || "";
}

function setFormatButtonsDisabled(disabled) {
  composeEmailBtn.disabled = disabled;
  composeWhatsappBtn.disabled = disabled;
  composeLetterBtn.disabled = disabled;
}

function inferOutputFormatHint(text) {
  const s = String(text || "").trim();
  if (!s) return "prose";
  const lower = s.toLowerCase();
  if (/\b(to:|message:|aan:|boodskap:)\b/i.test(s)) return "whatsapp";
  if (/\b(recipient:|subject:|body:|onderwerp:|ontvanger:)\b/i.test(s)) return "email";
  if (/\b(dear |yours sincerely|geagte |best regards|kind regards|yours faithfully)\b/i.test(lower)) return "letter";
  return "prose";
}

function updateRedoButtonState() {
  if (!redoBtn) return;
  const hasOutput = String(outputTextEl?.value || "").trim().length > 0;
  const cooling = Date.now() - lastGenerateAt < 1200;
  redoBtn.disabled =
    isRecording || requestInFlight || Date.now() < rateLimitedUntil || cooling || !hasOutput;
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

function canShowIosAddToHomeHints() {
  if (!isIosLikeDevice()) return false;
  if (deferredInstallPrompt) return false;
  return true;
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
  if (deferredInstallPrompt) {
    installBtn.hidden = false;
    return;
  }
  if (canShowIosAddToHomeHints()) {
    installBtn.hidden = false;
    return;
  }
  installBtn.hidden = true;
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
  if (canShowIosAddToHomeHints()) {
    openInstallIosModal();
  }
}

function setRecordingUi(recording) {
  isRecording = recording;
  startBtn.classList.toggle("recording", recording);
  startBtn.setAttribute("aria-pressed", recording ? "true" : "false");
  startBtn.textContent = recording ? tt("tapToStop", "Stop speaking") : tt("start", "Start speaking");
  startBtn.setAttribute("aria-label", startBtn.textContent);
  setFormatButtonsDisabled(recording);
  updateRedoButtonState();
}

function autoSizeTextarea(textarea) {
  if (!textarea) return;
  const isSecondary = textarea.classList.contains("secondary-box");
  const minHeight = isSecondary ? 42 : 64;
  const maxHeight = isSecondary ? 180 : 260;
  textarea.style.height = "auto";
  const nextHeight = Math.max(minHeight, Math.min(textarea.scrollHeight, maxHeight));
  textarea.style.height = `${nextHeight}px`;
  textarea.style.overflowY = textarea.scrollHeight > maxHeight ? "auto" : "hidden";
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

function applyUiLanguage() {
  const lang = currentUiLanguage();
  document.documentElement.lang = lang;
  document.title = tt("appTitle", "Leo");

  dictationLegendEl.textContent = tt("dictationLegend", "I'm speaking in");
  outputLegendEl.textContent = tt("outputLegend", "Result in this language");

  startBtn.textContent = isRecording ? tt("tapToStop", "Stop speaking") : tt("start", "Start speaking");
  startBtn.setAttribute("aria-label", startBtn.textContent);
  composeEmailBtn.textContent = tt("composeEmail", "Email");
  composeWhatsappBtn.textContent = tt("composeWhatsapp", "WhatsApp");
  composeLetterBtn.textContent = tt("composeLetter", "Letter");
  composeEmailBtn.setAttribute("aria-label", tt("composeEmail", "Email"));
  composeWhatsappBtn.setAttribute("aria-label", tt("composeWhatsapp", "WhatsApp"));
  composeLetterBtn.setAttribute("aria-label", tt("composeLetter", "Letter"));
  infoBtn.setAttribute("aria-label", tt("infoButton", "Info"));
  emailBtn.setAttribute("aria-label", tt("emailButton", "Email"));
  whatsappBtn.setAttribute("aria-label", tt("whatsappButton", "WhatsApp"));
  copyBtn.setAttribute("aria-label", tt("copyButton", "Copy text"));
  pasteBtn.setAttribute("aria-label", tt("pasteButton", "Paste into top box"));
  clearBtn.setAttribute("aria-label", tt("clearButton", "Clear"));
  shareBtn.setAttribute("aria-label", tt("shareButton", "Share"));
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
  }
  if (shareAppNativeBtn) {
    shareAppNativeBtn.textContent = tt("shareAppNative", "Share app (system menu)");
  }
  if (shareWorkNativeBtn) {
    shareWorkNativeBtn.textContent = tt("shareWorkNative", "Share my text");
  }
  if (shareWorkCopyBtn) {
    shareWorkCopyBtn.textContent = tt("shareWorkCopy", "Copy my text");
  }
  if (shareAppCopyLinkBtn) {
    shareAppCopyLinkBtn.textContent = tt("shareAppCopyLink", "Copy app link");
  }
  if (shareCloseBtnEl) {
    shareCloseBtnEl.textContent = tt("shareModalClose", "Close");
  }
  if (shareCloseXBtn) {
    shareCloseXBtn.setAttribute("aria-label", tt("infoCloseXAria", "Close and return"));
  }
  if (installBtn) {
    installBtn.setAttribute("aria-label", tt("installAria", "Install Leo on this device"));
  }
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
  }
  if (installCloseXBtn) {
    installCloseXBtn.setAttribute("aria-label", tt("infoCloseXAria", "Close and return"));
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
  infoCloseXBtn.setAttribute("aria-label", tt("infoCloseXAria", "Close and return"));

  redoBtn.textContent = tt("redoButton", "Adjust with instructions");
  redoBtn.setAttribute("aria-label", redoBtn.textContent);
  redoTitleEl.textContent = tt("redoTitle", "Redo AI result");
  redoInstructionsLabelEl.textContent = tt("redoInstructionsLabel", "What should change?");
  redoInstructionsEl.placeholder = tt(
    "redoInstructionsPlaceholder",
    "e.g. Shorter, more formal, fix the greeting…"
  );
  redoCancelBtn.textContent = tt("redoCancel", "Cancel");
  redoApplyBtn.textContent = tt("redoApply", "Apply");
  redoCloseXBtn.setAttribute("aria-label", tt("redoCloseXAria", tt("infoCloseXAria", "Close")));
  updateRedoButtonState();
  updateInstallButtonVisibility();
  if (shareModalEl && !shareModalEl.classList.contains("hidden")) {
    refreshShareModalWorkState();
  }
}

function renderRadioGroup(containerEl, groupName, selectedCode, onChange) {
  containerEl.innerHTML = "";
  const supported = LOCALES?.meta?.supportedLanguages || [];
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
      generateOutputs();
    }
  });
}

function setupRecognition() {
  if (!SpeechRecognitionCtor) {
    setStatus(t().unsupported);
    startBtn.disabled = true;
    return;
  }

  recognition = new SpeechRecognitionCtor();
  recognition.continuous = true;
  recognition.interimResults = true;

  recognition.onresult = (event) => {
    let interim = "";
    let finalText = "";

    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const segment = event.results[i][0].transcript || "";
      if (event.results[i].isFinal) {
        finalText += `${segment} `;
      } else {
        interim += segment;
      }
    }

    const base = rawTextEl.dataset.finalText || "";
    const combined = `${base}${finalText}${interim}`.trim();
    rawTextEl.value = combined;
    rawTextEl.dataset.finalText = `${base}${finalText}`;
  };

  recognition.onend = () => {
    if (isRecording) {
      setRecordingUi(false);
      setStatus(t().recordingStopped);
      autoSizeTextarea(rawTextEl);
      if (shouldGenerateAfterStop) {
        shouldGenerateAfterStop = false;
        generateOutputs();
      }
    }
  };

  recognition.onerror = (event) => {
    setRecordingUi(false);
    shouldGenerateAfterStop = false;
    setStatus(`${t().dictationError}: ${event.error}`);
  };
}

function startRecording() {
  if (!recognition || isRecording) return;
  const dictationLanguage = selectedValue(getRadios("dictation-language"), "af");
  recognition.lang = recognitionLocaleFor(dictationLanguage);
  rawTextEl.dataset.finalText = rawTextEl.value ? `${rawTextEl.value} ` : "";
  recognition.start();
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
}

async function generateOutputs() {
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

  requestInFlight = true;
  lastGenerateAt = now;
  startBtn.disabled = true;
  setFormatButtonsDisabled(true);
  setStatus(t().generating);

  try {
    const dictatedVersion = await rewriteMyWordsText(raw, dictatedLang);
    if (requestId !== latestRequestId) return;
    dictatedTextEl.value = dictatedVersion || "";
    autoSizeTextarea(dictatedTextEl);

    // Third box: interpret + translate from dictated-language text (box 2), not raw (box 1),
    // so INPUT LANGUAGE matches the actual text sent to the model.
    const sourceForOutput = String(dictatedVersion || "").trim() || raw;

    const spokenFormat = detectRequestedFormatFromTranscript(raw);
    const outputVersion = spokenFormat
      ? await writeEmailFromText(sourceForOutput, outputLang, spokenFormat)
      : await rewriteBestChoiceText(sourceForOutput, {
          inputLanguage: dictatedLang,
          outputLanguage: outputLang,
        });
    if (requestId !== latestRequestId) return;
    outputTextEl.value = outputVersion || "";
    autoSizeTextarea(outputTextEl);

    setStatus(tt("done", "Done."));
  } catch (error) {
    const message = String(error?.message || error || "");
    if (message.includes("429")) {
      rateLimitedUntil = Date.now() + 15000;
      setStatus(tt("rateLimited", "Rate limit reached. Waiting 15s before retrying."));
      window.setTimeout(updateRedoButtonState, 15100);
      return;
    }
    setStatus(`${tt("failed", "Generation failed")}: ${error.message || String(error)}`);
  } finally {
    requestInFlight = false;
    startBtn.disabled = false;
    setFormatButtonsDisabled(isRecording);
    updateRedoButtonState();
    window.setTimeout(updateRedoButtonState, 1210);
  }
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

  requestInFlight = true;
  lastGenerateAt = now;
  startBtn.disabled = true;
  setFormatButtonsDisabled(true);
  setStatus(t().generating);

  try {
    const dictatedVersion = await rewriteMyWordsText(raw, dictatedLang);
    if (requestId !== latestRequestId) return;
    dictatedTextEl.value = dictatedVersion || "";
    autoSizeTextarea(dictatedTextEl);

    const sourceForOutput = String(dictatedVersion || "").trim() || raw;
    const formatted = await writeEmailFromText(sourceForOutput, outputLang, formatType);
    if (requestId !== latestRequestId) return;
    outputTextEl.value = formatted || "";
    autoSizeTextarea(outputTextEl);

    setStatus(tt("done", "Done."));
  } catch (error) {
    const message = String(error?.message || error || "");
    if (message.includes("429")) {
      rateLimitedUntil = Date.now() + 15000;
      setStatus(tt("rateLimited", "Rate limit reached. Waiting 15s before retrying."));
      window.setTimeout(updateRedoButtonState, 15100);
      return;
    }
    setStatus(`${tt("failed", "Generation failed")}: ${error.message || String(error)}`);
  } finally {
    requestInFlight = false;
    startBtn.disabled = false;
    setFormatButtonsDisabled(isRecording);
    updateRedoButtonState();
    window.setTimeout(updateRedoButtonState, 1210);
  }
}

function openRedoModal() {
  redoInstructionsEl.value = "";
  redoModalEl.classList.remove("hidden");
  redoInstructionsEl.focus();
}

function closeRedoModal() {
  redoModalEl.classList.add("hidden");
}

async function applyRedoFromModal() {
  const instructions = redoInstructionsEl.value.trim();
  if (!instructions) {
    setStatus(tt("redoPromptEmpty", "Please describe what to change."));
    return;
  }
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

  let current = String(outputTextEl.value || "").trim();
  if (!current) {
    current = String(dictatedTextEl.value || "").trim();
  }
  if (!current) {
    setStatus(tt("promptInput", "Say or type something first."));
    return;
  }

  const requestId = ++latestRequestId;
  const outputLang = selectedValue(getRadios("output-language"), defaultOutputLanguage());
  const format = inferOutputFormatHint(current);

  requestInFlight = true;
  lastGenerateAt = now;
  updateRedoButtonState();
  startBtn.disabled = true;
  setFormatButtonsDisabled(true);
  redoApplyBtn.disabled = true;
  redoCancelBtn.disabled = true;
  setStatus(t().generating);

  try {
    const refined = await refineWithInstructions(current, instructions, outputLang, format);
    if (requestId !== latestRequestId) return;
    outputTextEl.value = refined || "";
    autoSizeTextarea(outputTextEl);
    closeRedoModal();
    setStatus(tt("done", "Done."));
  } catch (error) {
    const message = String(error?.message || error || "");
    if (message.includes("429")) {
      rateLimitedUntil = Date.now() + 15000;
      setStatus(tt("rateLimited", "Rate limit reached. Wait a moment before trying again."));
      window.setTimeout(updateRedoButtonState, 15100);
      return;
    }
    setStatus(`${tt("failed", "Generation failed")}: ${error.message || String(error)}`);
  } finally {
    requestInFlight = false;
    startBtn.disabled = false;
    setFormatButtonsDisabled(isRecording);
    redoApplyBtn.disabled = false;
    redoCancelBtn.disabled = false;
    updateRedoButtonState();
    window.setTimeout(updateRedoButtonState, 1210);
  }
}

startBtn.addEventListener("click", onRecordToggleClick);
composeEmailBtn.addEventListener("click", () => generateFormattedOutput("email"));
composeWhatsappBtn.addEventListener("click", () => generateFormattedOutput("whatsapp"));
composeLetterBtn.addEventListener("click", () => generateFormattedOutput("letter"));
function closeInfoModal() {
  infoModalEl.classList.add("hidden");
}

infoBtn.addEventListener("click", () => {
  infoModalEl.classList.remove("hidden");
});
infoCloseBackdropEl.addEventListener("click", closeInfoModal);
infoCloseXBtn.addEventListener("click", closeInfoModal);
infoCloseBtnEl.addEventListener("click", closeInfoModal);

redoBtn.addEventListener("click", () => {
  if (redoBtn.disabled) return;
  openRedoModal();
});
redoCloseBackdropEl.addEventListener("click", closeRedoModal);
redoCloseXBtn.addEventListener("click", closeRedoModal);
redoCancelBtn.addEventListener("click", closeRedoModal);
redoApplyBtn.addEventListener("click", () => {
  applyRedoFromModal();
});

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
  if (!redoModalEl.classList.contains("hidden")) {
    closeRedoModal();
    return;
  }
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

emailBtn.addEventListener("click", () => {
  const text = bestShareText();
  if (!text) {
    setStatus(tt("promptInput", "Please dictate or type something first."));
    return;
  }
  const subject = encodeURIComponent(tt("emailSubject", "Message"));
  const body = encodeURIComponent(text);
  window.location.href = `mailto:?subject=${subject}&body=${body}`;
});

whatsappBtn.addEventListener("click", () => {
  const text = bestShareText();
  if (!text) {
    setStatus(tt("promptInput", "Please dictate or type something first."));
    return;
  }
  const msg = encodeURIComponent(text);
  window.open(`https://wa.me/?text=${msg}`, "_blank", "noopener");
});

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
  rawTextEl.value = "";
  dictatedTextEl.value = "";
  outputTextEl.value = "";
  rawTextEl.dataset.finalText = "";
  autoSizeAll();
  updateRedoButtonState();
  setStatus(tt("cleared", "Cleared."));
});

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
    meta: { defaultUiLanguage: "en", defaultOutputLanguage: "en", supportedLanguages: ["en"] },
    languageEndonyms: { en: "English" },
    ui: {
      en: {
        appTitle: "Leo",
        dictationLegend: "",
        outputLegend: "",
        uiLegend: "",
        start: "",
        tapToStop: "",
        composeEmail: "",
        composeWhatsapp: "",
        composeLetter: "",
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
        redoButton: "Adjust with instructions",
        redoTitle: "Redo AI result",
        redoInstructionsLabel: "What should change?",
        redoInstructionsPlaceholder: "e.g. Shorter, more formal, fix the greeting…",
        redoApply: "Apply",
        redoCancel: "Cancel",
        redoPromptEmpty: "Please describe what to change.",
        redoCloseXAria: "Close",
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
      }
    }
  };

  try {
    const response = await fetch("/locales/sa.json?v=20260420b", { cache: "no-store" });
    LOCALES = await response.json();
  } catch {
    LOCALES = fallback;
  }

  rerenderLanguageControls();
  applyUiLanguage();
  setupRecognition();
  autoSizeAll();
  setStatus(t().ready);
}

