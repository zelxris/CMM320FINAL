import { NO_SPEECH, NO_THAI, RATES, SpeechPlayer, voiceLanguage } from "./speech.js";
import { recognizeDocument } from "./ocr.js";

const $ = (id) => document.getElementById(id);
const home = $("home");
const workspace = $("workspace");
const homeStatus = $("home-status");
const mediaStatus = $("media-status");
const playerStatus = $("player-status");
const settingsStatus = $("settings-status");
const input = $("reading-text");
const fileInput = $("file-input");
const cameraInput = $("capture-input");
const video = $("camera-video");
const preview = $("image-preview");
const progressBar = $("ocr-progress");
const dialog = $("settings");
const voicePicker = $("voice");
const guidanceToggle = $("guidance-toggle");
const rateInputs = [...dialog.querySelectorAll('[name="rate"]')];
const storageKey = "read-to-me:preferences";

const preferences = readPreferences();
const supportsNativeCapture = navigator.maxTouchPoints > 0 && "capture" in cameraInput;
const maximumImageBytes = 25 * 1024 * 1024;
let view = "home";
let guidanceEnabled = false;
let firstWelcome = true;
let photo = null;
let lastResult = null;
let loadingPhoto = false;
let photoVersion = 0;
let stream = null;
let cameraPending = false;
let cameraVersion = 0;
let ocr = null;
let readingState = "ready";
let hasRead = false;

const speech = new SpeechPlayer({
  onState: setReadingState,
  onBusy: updatePlayer,
  onAuxError: (kind, message) => {
    if (kind === "sample" && dialog.open) setStatus(settingsStatus, message, true);
    if (kind === "guide") setStatus(view === "home" ? homeStatus : playerStatus, message, true);
  },
});

function setStatus(element, text, error = false) {
  element.toggleAttribute("data-error", error);
  if (element.textContent !== text) element.textContent = text;
}

function report(element, text, { error = false, speak = true } = {}) {
  setStatus(element, text, error);
  if (speak && guidanceEnabled && text) speech.guide(text);
}

function disable(button, value) {
  button.setAttribute("aria-disabled", String(value));
}

function readPreferences() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? "{}");
    return {
      rate: Object.hasOwn(RATES, saved?.rate) ? saved.rate : "normal",
      voice: typeof saved?.voice === "string" ? saved.voice : "",
    };
  } catch {
    return { rate: "normal", voice: "" };
  }
}

function savePreferences() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(preferences));
  } catch {
    // The current page still works when browser storage is unavailable.
  }
}

function updateVoices() {
  const voices = speech.voices;
  const hasThai = voices.some((voice) => voiceLanguage(voice) === "th");
  const groups = ["th", "en"].map((language) => {
    const group = document.createElement("optgroup");
    group.label = language === "th" ? "ภาษาไทย" : "ภาษาอังกฤษ";
    for (const voice of voices.filter((item) => voiceLanguage(item) === language)) {
      const option = new Option(voice.name, voice.voiceURI);
      option.lang = voice.lang;
      group.append(option);
    }
    return group;
  }).filter((group) => group.children.length);
  voicePicker.replaceChildren(new Option("อัตโนมัติตามข้อความ", ""), ...groups);
  voicePicker.value = voices.some((voice) => voice.voiceURI === preferences.voice) ? preferences.voice : "";
  voicePicker.disabled = !voices.length;
  setStatus($("voice-note"), !speech.synth ? NO_SPEECH
    : hasThai ? "ใช้เสียงที่อยู่ในเครื่องของคุณ"
      : NO_THAI, !hasThai);

  if (view === "home" && (!homeStatus.textContent || [NO_THAI, NO_SPEECH].includes(homeStatus.textContent))) {
    setStatus(homeStatus, !speech.synth ? NO_SPEECH : hasThai ? "" : NO_THAI, !hasThai);
  }
}

function setReadingState(state, text) {
  readingState = state;
  if (["starting", "reading"].includes(state)) hasRead = true;
  setStatus(playerStatus, text, state === "error");
  updatePlayer();
}

function updatePlayer() {
  const controls = {
    starting: ["พักชั่วคราว", "#i-pause"],
    reading: ["พักชั่วคราว", "#i-pause"],
    paused: ["อ่านต่อ", "#i-play"],
  };
  const [label, icon] = controls[readingState] ?? ["เริ่มอ่าน", "#i-play"];
  $("play-label").textContent = label;
  $("play-icon").setAttribute("href", icon);
  disable($("stop"), !speech.job);
  disable($("dialog-stop"), !speech.job);
  disable($("play"), Boolean(ocr));
  disable($("replay"), Boolean(ocr) || !hasRead || !input.value.trim());
}

function startReading() {
  if (ocr) return;
  if (!input.value.trim()) {
    const message = "ใส่ข้อความก่อน แล้วกดเริ่มอ่าน";
    setReadingState("error", message);
    input.focus();
    if (guidanceEnabled) speech.guide(message);
    return;
  }
  speech.read(input.value, voicePicker.value, RATES[preferences.rate]);
}

function stopAudio() {
  if (!speech.job) return;
  const wasSample = speech.job.kind === "sample";
  speech.stop();
  setReadingState("stopped", "หยุดเสียงแล้ว");
  if (dialog.open && wasSample) setStatus(settingsStatus, "หยุดเสียงตัวอย่างแล้ว");
}

function updateGuidanceLabel() {
  $("guidance-label").textContent = guidanceEnabled ? "ปิดเสียงแนะนำ" : "เริ่มใช้งานแบบมีเสียง";
}

function updateMedia() {
  const showMedia = view === "camera" || view === "image";
  const hasPicture = Boolean(photo) && !cameraPending && !stream;
  const busy = Boolean(ocr) || loadingPhoto || cameraPending;
  $("media-panel").hidden = !showMedia;
  $("preview-frame").hidden = !hasPicture;
  $("camera-frame").hidden = !stream;
  $("capture").hidden = !stream;
  disable($("capture"), video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || loadingPhoto);
  $("recognize").hidden = !hasPicture;
  disable($("recognize"), busy);
  $("retake").hidden = view !== "camera" || Boolean(stream) || cameraPending;
  disable($("retake"), busy);
  $("native-camera").hidden = view !== "camera" || !supportsNativeCapture || Boolean(stream) || hasPicture || cameraPending;
  disable($("native-camera"), busy);
  disable($("replace-image"), busy);
  progressBar.hidden = !ocr;
  input.readOnly = Boolean(ocr);
  updatePlayer();
}

function resetReading() {
  speech.stop();
  hasRead = false;
  const message = !speech.synth ? NO_SPEECH : input.value.trim() ? "พร้อมเริ่มอ่าน" : "รอข้อความสำหรับอ่าน";
  setReadingState(!speech.synth ? "error" : "ready", message);
}

function cancelWork() {
  photoVersion += 1;
  loadingPhoto = false;
  if (ocr) {
    ocr.abort();
    ocr = null;
  }
  releaseCamera();
}

function enterWorkspace(source) {
  cancelWork();
  resetReading();
  if (photo) {
    URL.revokeObjectURL(photo.url);
    preview.removeAttribute("src");
    photo = null;
  }
  view = source;
  workspace.hidden = false;
  home.hidden = true;
  setStatus(mediaStatus, "");
  $("editor-tip").textContent = source === "text" ? "พิมพ์หรือวางข้อความในช่องนี้"
    : "ตรวจและแก้ข้อความจากรูปในช่องนี้ก่อนกดเริ่มอ่าน";
  $("work-title").textContent = { camera: "ถ่ายรูปเอกสาร", image: "อ่านข้อความจากรูป", text: "ใส่ข้อความ" }[source];
  $("work-intro").textContent = {
    camera: "วางเอกสารให้เห็นข้อความชัด แล้วกดถ่ายรูป",
    image: "ตรวจรูป แล้วกดอ่านข้อความจากรูป",
    text: "พิมพ์หรือวางข้อความ แล้วกดเริ่มอ่าน",
  }[source];
  updateMedia();
  window.scrollTo(0, 0);
  if (source === "text") input.focus({ preventScroll: true });
  else $("work-title").focus({ preventScroll: true });
}

function showHome(announce) {
  if (view === "home") return;
  const previous = view;
  cancelWork();
  resetReading();
  view = "home";
  home.hidden = false;
  workspace.hidden = true;
  setStatus(homeStatus, "");
  updateVoices();
  window.scrollTo(0, 0);
  $({ camera: "choose-camera", image: "choose-image", text: "choose-text" }[previous]).focus();
  if (announce && guidanceEnabled) speech.guide("เลือกถ่ายรูปเอกสาร เลือกรูปภาพ หรือใส่ข้อความ");
}

function fileError(message) {
  report(view === "home" ? homeStatus : mediaStatus, message, { error: true });
}

async function acceptPhoto(file, source, { fromCamera = false } = {}) {
  if (!file || ocr) return;
  const isJpegOrPng = /^(image\/(?:jpeg|jpg|png))$/i.test(file.type)
    || ((!file.type || file.type === "application/octet-stream") && /\.(jpe?g|png)$/i.test(file.name ?? ""));
  if (!isJpegOrPng && !(fromCamera && file.type.startsWith("image/"))) {
    fileError("เลือกไฟล์รูป JPG, JPEG หรือ PNG");
    return;
  }
  if (file.size > maximumImageBytes || !file.size) {
    fileError("เปิดรูปไม่ได้ เลือกรูปที่มีขนาดไม่เกิน 25 เมกะไบต์");
    return;
  }

  const version = ++photoVersion;
  const url = URL.createObjectURL(file);
  const candidate = new Image();
  candidate.src = url;
  loadingPhoto = true;
  updateMedia();
  try {
    await candidate.decode();
    if (version !== photoVersion) return;
    if (!candidate.naturalWidth || !candidate.naturalHeight) throw new Error("Invalid image dimensions");
    if (view === "home") enterWorkspace(source);
    releaseCamera();
    if (photo) URL.revokeObjectURL(photo.url);
    photo = { url, image: candidate };
    preview.src = url;
    hasRead = false;
    if (speech.isReading) resetReading();
    loadingPhoto = false;
    updateMedia();
    report(mediaStatus, "รูปพร้อมแล้ว กดอ่านข้อความจากรูป");
    $("recognize").focus({ preventScroll: true });
  } catch {
    if (version === photoVersion) fileError("เปิดรูปนี้ไม่ได้ ลองเลือกรูป JPG หรือ PNG อื่น");
  } finally {
    if (photo?.url !== url) URL.revokeObjectURL(url);
    if (version === photoVersion) {
      loadingPhoto = false;
      updateMedia();
    }
  }
}

function releaseCamera() {
  cameraVersion += 1;
  cameraPending = false;
  for (const track of stream?.getTracks() ?? []) track.stop();
  stream = null;
  video.srcObject = null;
}

async function openCamera() {
  if (ocr || cameraPending || loadingPhoto) return;
  releaseCamera();
  if (!navigator.mediaDevices?.getUserMedia) {
    const message = window.isSecureContext
      ? "เปิดกล้องในเบราว์เซอร์นี้ไม่ได้ ใช้แอปกล้องของเครื่องแล้วเลือกรูป"
      : "เปิดกล้องในเว็บไม่ได้ ใช้แอปกล้องของเครื่องแล้วเลือกรูป หรือเปิดเว็บด้วย HTTPS";
    updateMedia();
    report(mediaStatus, message, { error: true });
    return;
  }
  const version = cameraVersion;
  cameraPending = true;
  updateMedia();
  report(mediaStatus, "หากมีหน้าต่างขอใช้กล้อง ให้กดอนุญาต");
  try {
    const requested = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1440 } },
    });
    if (version !== cameraVersion) {
      requested.getTracks().forEach((track) => track.stop());
      return;
    }
    stream = requested;
    stream.getVideoTracks().forEach((track) => {
      track.addEventListener("ended", () => {
        if (version !== cameraVersion) return;
        releaseCamera();
        updateMedia();
        report(mediaStatus, "กล้องปิดแล้ว เปิดกล้องอีกครั้งหรือเลือกรูปจากเครื่อง", { error: true });
      }, { once: true });
    });
    video.srcObject = stream;
    updateMedia();
    await video.play();
    if (version !== cameraVersion) return;
    report(mediaStatus, "จัดเอกสารให้เห็นข้อความชัด แล้วกดถ่ายรูป");
  } catch (error) {
    if (version !== cameraVersion) return;
    releaseCamera();
    const message = ["NotAllowedError", "SecurityError"].includes(error.name)
      ? "ยังไม่ได้รับอนุญาตให้ใช้กล้อง อนุญาตในเบราว์เซอร์หรือเลือกรูปจากเครื่อง"
      : "เปิดกล้องไม่ได้ ลองเปิดอีกครั้งหรือเลือกรูปจากเครื่อง";
    report(mediaStatus, message, { error: true });
  } finally {
    if (view === "camera" && (version === cameraVersion || !cameraPending)) {
      if (version === cameraVersion) cameraPending = false;
      updateMedia();
    }
  }
}

function makeCanvas(image, width, height, sizeLimit) {
  const scale = Math.min(1, sizeLimit / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d", { alpha: false });
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function asImage(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Image conversion failed")), type, quality);
  }).finally(() => { canvas.width = canvas.height = 1; });
}

async function capturePhoto() {
  if (!stream || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || loadingPhoto) return;
  const version = cameraVersion;
  loadingPhoto = true;
  disable($("capture"), true);
  try {
    const canvas = makeCanvas(video, video.videoWidth, video.videoHeight, 3200);
    const blob = await asImage(canvas, "image/jpeg", 0.94);
    if (version !== cameraVersion) return;
    await acceptPhoto(blob, "camera", { fromCamera: true });
  } catch {
    if (version === cameraVersion) fileError("ถ่ายรูปไม่สำเร็จ ลองถ่ายอีกครั้งหรือเลือกรูปจากเครื่อง");
  } finally {
    if (version === cameraVersion) {
      loadingPhoto = false;
      updateMedia();
    }
  }
}

async function readImage() {
  if (!photo || stream || cameraPending || loadingPhoto || ocr) return;
  resetReading();
  const controller = new AbortController();
  ocr = controller;
  progressBar.removeAttribute("value");
  updateMedia();
  setStatus(mediaStatus, "กำลังเตรียมอ่านข้อความ…");
  try {
    const { image } = photo;
    const normalized = makeCanvas(image, image.naturalWidth, image.naturalHeight, 3200);
    const file = await asImage(normalized, "image/png");
    const text = await recognizeDocument(file, {
      signal: controller.signal,
      progress: ({ status, progress }) => {
        if (ocr !== controller || status !== "recognizing text") return;
        setStatus(mediaStatus, "กำลังอ่านข้อความจากรูป…");
        progressBar.value = progress;
      },
    });
    if (ocr !== controller) return;
    if (!/[\p{L}\p{N}]/u.test(text)) {
      report(mediaStatus, "ไม่พบข้อความในรูป ลองใช้รูปที่สว่างและเห็นตัวอักษรชัด", { error: true });
      return;
    }
    const previous = input.value.trim();
    const draft = previous === lastResult?.combined ? lastResult.draft : previous;
    input.value = draft ? `${draft}\n\n${text}` : text;
    lastResult = { draft, combined: input.value };
    setReadingState("ready", "พร้อมเริ่มอ่าน");
    report(mediaStatus, draft
      ? "เพิ่มข้อความจากรูปต่อท้ายแล้ว ตรวจและแก้ข้อความก่อนฟังได้"
      : "พบข้อความแล้ว ตรวจและแก้ข้อความก่อนฟังได้");
  } catch {
    if (ocr === controller) {
      report(mediaStatus, "อ่านข้อความจากรูปไม่ได้ ลองอีกครั้ง หรือเลือกรูปใหม่", { error: true });
    }
  } finally {
    if (ocr === controller) {
      ocr = null;
      updateMedia();
    }
  }
}

$("choose-image").addEventListener("click", () => fileInput.click());
$("replace-image").addEventListener("click", () => {
  if (!ocr && !loadingPhoto && !cameraPending) fileInput.click();
});
$("choose-camera").addEventListener("click", () => {
  enterWorkspace("camera");
  openCamera();
});
$("choose-text").addEventListener("click", () => {
  enterWorkspace("text");
  if (guidanceEnabled) speech.guide("พิมพ์หรือวางข้อความ แล้วกดเริ่มอ่าน");
});
$("back-home").addEventListener("click", () => showHome(true));
$("home-link").addEventListener("click", (event) => {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  if (view === "home") $("home-title").focus();
  else showHome(true);
});
fileInput.addEventListener("change", () => {
  const [file] = fileInput.files;
  fileInput.value = "";
  acceptPhoto(file, "image");
});
cameraInput.addEventListener("change", () => {
  const [file] = cameraInput.files;
  cameraInput.value = "";
  acceptPhoto(file, "camera", { fromCamera: true });
});
$("native-camera").addEventListener("click", () => {
  if (!ocr && !loadingPhoto) cameraInput.click();
});
$("retake").addEventListener("click", openCamera);
video.addEventListener("loadeddata", updateMedia);
$("capture").addEventListener("click", capturePhoto);
$("recognize").addEventListener("click", readImage);

$("play").addEventListener("click", () => {
  if (ocr) return;
  if (readingState === "paused") speech.resume();
  else if (speech.isReading) speech.pause();
  else startReading();
});
$("stop").addEventListener("click", stopAudio);
$("replay").addEventListener("click", () => {
  if (hasRead && input.value.trim()) startReading();
});
input.addEventListener("input", () => {
  const wasReading = speech.isReading;
  if (wasReading || readingState === "error" || hasRead) {
    resetReading();
    if (wasReading) setReadingState("ready", "แก้ข้อความแล้ว กดเริ่มอ่านเพื่อฟังข้อความใหม่");
  } else if (speech.synth) {
    setReadingState("ready", input.value.trim() ? "พร้อมเริ่มอ่าน" : "รอข้อความสำหรับอ่าน");
  }
});

guidanceToggle.addEventListener("click", () => {
  if (guidanceEnabled) {
    if (speech.job?.kind === "guide") speech.stopAuxiliary();
    guidanceEnabled = false;
    updateGuidanceLabel();
    setStatus(homeStatus, "ปิดเสียงแนะนำแล้ว");
    return;
  }
  const text = firstWelcome
    ? "สวัสดีค่ะ ยินดีต้อนรับสู่ฟังให้หน่อย เลือกถ่ายรูปเอกสาร เลือกรูปภาพ หรือใส่ข้อความ แล้วกดเริ่มอ่าน"
    : "เลือกถ่ายรูปเอกสาร เลือกรูปภาพ หรือใส่ข้อความ";
  if (!speech.guide(text)) {
    setStatus(homeStatus, speech.synth ? NO_THAI : NO_SPEECH, true);
    return;
  }
  firstWelcome = false;
  guidanceEnabled = true;
  updateGuidanceLabel();
  setStatus(homeStatus, "เปิดเสียงแนะนำแล้ว");
});

rateInputs.forEach((radio) => {
  radio.checked = radio.value === preferences.rate;
  radio.addEventListener("change", () => {
    if (speech.job?.kind === "sample") speech.stopAuxiliary();
    preferences.rate = radio.value;
    savePreferences();
    setStatus(settingsStatus, speech.isReading
      ? "ความเร็วใหม่จะใช้เมื่อเริ่มอ่านครั้งถัดไป" : "");
  });
});
voicePicker.addEventListener("change", () => {
  if (speech.job?.kind === "sample") speech.stopAuxiliary();
  preferences.voice = voicePicker.value;
  savePreferences();
  setStatus(settingsStatus, speech.isReading ? "เสียงใหม่จะใช้เมื่อเริ่มอ่านครั้งถัดไป" : "");
});
$("open-settings").addEventListener("click", () => {
  updateVoices();
  setStatus(settingsStatus, "");
  dialog.showModal();
});
$("sample").addEventListener("click", () => {
  const message = speech.sample(voicePicker.value, RATES[preferences.rate]);
  setStatus(settingsStatus, message || "เริ่มเสียงตัวอย่างแล้ว", Boolean(message));
});
$("dialog-stop").addEventListener("click", stopAudio);
dialog.addEventListener("close", () => {
  if (speech.job?.kind === "sample") speech.stopAuxiliary();
});
window.addEventListener("pagehide", () => {
  cancelWork();
  resetReading();
  updateMedia();
});

speech.synth?.addEventListener("voiceschanged", updateVoices);
if (!speech.synth || speech.voices.length) updateVoices();
else setTimeout(updateVoices, 950);
updatePlayer();
