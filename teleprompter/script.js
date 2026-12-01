const prompterViewport = document.getElementById("prompterViewport");
const prompterText = document.getElementById("prompterText");
const clearTextBtn = document.getElementById("clearTextBtn");
const pasteTextBtn = document.getElementById("pasteTextBtn");

const cameraPreview = document.getElementById("cameraPreview");
const pipContainer = document.getElementById("pipContainer");
const toggleMirrorBtn = document.getElementById("toggleMirrorBtn");
const pipRecBtn = document.getElementById("pipRecBtn");
const pipRecLabel = document.getElementById("pipRecLabel");
const cameraOnBtn = document.getElementById("cameraOnBtn");
const formatBadge = document.getElementById("formatBadge");
const videoTitleInput = document.getElementById("videoTitleInput");

const startBothBtn = document.getElementById("startBothBtn");
const pauseScrollBtn = document.getElementById("pauseScrollBtn");
const resetScrollBtn = document.getElementById("resetScrollBtn");
const stopRecordBtn = document.getElementById("stopRecordBtn");

const floatingPlayPauseBtn = document.getElementById("floatingPlayPauseBtn");
const floatingResetBtn = document.getElementById("floatingResetBtn");

const fontSizeRange = document.getElementById("fontSizeRange");
const speedRange = document.getElementById("speedRange");
const lineHeightRange = document.getElementById("lineHeightRange");

const fontSizeValue = document.getElementById("fontSizeValue");
const speedValue = document.getElementById("speedValue");
const lineHeightValue = document.getElementById("lineHeightValue");

const meterLeft = document.getElementById("meterLeft");
const meterRight = document.getElementById("meterRight");
const dbLeft = document.getElementById("dbLeft");
const dbRight = document.getElementById("dbRight");
const audioStatus = document.getElementById("audioStatus");
const audioSourceLabel = document.getElementById("audioSourceLabel");

const recIndicator = document.getElementById("recIndicator");
const resultSection = document.getElementById("resultSection");
const resultHeading = document.getElementById("resultHeading");
const recordedVideo = document.getElementById("recordedVideo");
const downloadLink = document.getElementById("downloadLink");

let rawCameraStream = null;
let verticalCaptureStream = null;
let recordedChunks = [];
let isRecordingActive = false;

// Canvas oculto para forzar salida estrictamente vertical 9:16 (720x1280)
const TARGET_WIDTH = 720;
const TARGET_HEIGHT = 1280;
const TARGET_RATIO = TARGET_WIDTH / TARGET_HEIGHT; // 0.5625

let cropCanvas = null;
let cropCtx = null;
let isComposingVertical = false;
let rafComposeId = null;
let rvfcId = null;

// Estado real de scroll (acumulador decimal para evitar redondeo sub-pixel)
let isScrolling = false;
let scrollAccumulator = 0;
let scrollRafId = null;
let lastScrollTime = 0;

// Web Audio API para canales L y R
let audioContext = null;
let audioSource = null;
let splitter = null;
let analyserLeft = null;
let analyserRight = null;
let dataLeft = null;
let dataRight = null;
let meterRafId = null;

// Acciones rápidas en la caja de texto: Limpiar y Pegar
clearTextBtn.addEventListener("click", () => {
  prompterText.textContent = "";
  resetScrolling();
  prompterText.focus();
});

pasteTextBtn.addEventListener("click", async () => {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.readText === "function") {
      const text = await navigator.clipboard.readText();
      if (typeof text === "string") {
        prompterText.textContent = text;
        resetScrolling();
        prompterText.focus();
        return;
      }
    }
    prompterText.focus();
    const ok = document.execCommand("paste");
    if (!ok) {
      alert("Tu navegador bloqueó el acceso directo al portapapeles. Toca dentro del texto y usa Pegar.");
    }
  } catch (err) {
    console.warn("Clipboard readText blocked or unsupported:", err);
    prompterText.focus();
    const ok = document.execCommand("paste");
    if (!ok) {
      alert("No se pudo leer el portapapeles automáticamente. Toca el guion y pega manualmente.");
    }
  }
});

function applyPrompterStyles() {
  const fontSize = parseFloat(fontSizeRange.value);
  const lineHeight = parseFloat(lineHeightRange.value);

  prompterText.style.fontSize = `${fontSize}px`;
  prompterText.style.lineHeight = `${lineHeight}`;
  document.documentElement.style.setProperty("--prompter-font-size", `${fontSize}px`);
  document.documentElement.style.setProperty("--prompter-line-height", `${lineHeight}`);

  fontSizeValue.textContent = `${fontSize}px`;
  lineHeightValue.textContent = `${lineHeight.toFixed(1)}`;
  speedValue.textContent = `${parseFloat(speedRange.value)}`;
}

fontSizeRange.addEventListener("input", applyPrompterStyles);
lineHeightRange.addEventListener("input", applyPrompterStyles);
speedRange.addEventListener("input", applyPrompterStyles);

toggleMirrorBtn.addEventListener("click", () => {
  cameraPreview.classList.toggle("mirrored");
});

function syncCameraButtonUi() {
  const active = Boolean(rawCameraStream && rawCameraStream.active && rawCameraStream.getVideoTracks().some((t) => t.readyState === "live"));
  cameraOnBtn.classList.toggle("active", active);
  cameraOnBtn.textContent = active ? "Camera OFF" : "Camera ON";
  cameraOnBtn.disabled = Boolean(active && isRecordingActive);
}

function syncRecordingUi(recording) {
  isRecordingActive = recording;
  pipRecBtn.classList.toggle("recording", recording);
  pipRecLabel.textContent = recording ? "STOP" : "REC";

  const canEditScript = !recording;
  clearTextBtn.disabled = !canEditScript;
  pasteTextBtn.disabled = !canEditScript;

  if (recording) {
    recIndicator.textContent = "● GRABANDO 9:16";
    recIndicator.classList.add("recording");
    startBothBtn.disabled = true;
    stopRecordBtn.disabled = false;
    videoTitleInput.disabled = true;
    prompterText.setAttribute("contenteditable", "false");
  } else {
    recIndicator.textContent = "● LISTO";
    recIndicator.classList.remove("recording");
    startBothBtn.disabled = false;
    stopRecordBtn.disabled = true;
    videoTitleInput.disabled = false;
    prompterText.setAttribute("contenteditable", "true");
  }
  syncCameraButtonUi();
}

function stopCameraPreview() {
  if (rawCameraStream) {
    rawCameraStream.getTracks().forEach((track) => track.stop());
    rawCameraStream = null;
  }
  cameraPreview.srcObject = null;
  resetAudioMeterDisplay("Sin entrada activa", "Micrófono / Entrada: Cámara / Audio apagados");
  syncCameraButtonUi();
}

function updateScrollButtonLabels() {
  pauseScrollBtn.textContent = isScrolling ? "⏸ Pausar texto" : "▶ Desplazar texto";
  floatingPlayPauseBtn.textContent = isScrolling ? "⏸ Pausar" : "▶ Scroll";
  floatingPlayPauseBtn.classList.toggle("active", isScrolling);
}

function stepScroll(timestamp) {
  if (!isScrolling) return;

  if (!lastScrollTime) lastScrollTime = timestamp;
  const deltaSeconds = Math.min((timestamp - lastScrollTime) / 1000, 0.1);
  lastScrollTime = timestamp;

  // Velocidad 0..15 -> 0..165 px/s
  const speed = parseFloat(speedRange.value);
  const pixelsPerSecond = speed * 11;
  scrollAccumulator += pixelsPerSecond * deltaSeconds;

  const maxScroll = Math.max(0, prompterViewport.scrollHeight - prompterViewport.clientHeight);
  if (maxScroll > 0 && Math.abs(scrollAccumulator) >= 0.5) {
    const nextTop = Math.min(maxScroll, Math.max(0, prompterViewport.scrollTop + scrollAccumulator));
    const appliedDelta = nextTop - prompterViewport.scrollTop;
    prompterViewport.scrollTop = nextTop;
    scrollAccumulator -= appliedDelta;
  }

  if (maxScroll > 0 && prompterViewport.scrollTop >= maxScroll - 1) {
    isScrolling = false;
    updateScrollButtonLabels();
    scrollRafId = null;
    return;
  }

  scrollRafId = requestAnimationFrame(stepScroll);
}

function startScrolling() {
  if (isScrolling) return;
  isScrolling = true;
  lastScrollTime = 0;
  updateScrollButtonLabels();
  if (scrollRafId) cancelAnimationFrame(scrollRafId);
  scrollRafId = requestAnimationFrame(stepScroll);
}

function stopScrolling() {
  isScrolling = false;
  lastScrollTime = 0;
  updateScrollButtonLabels();
  if (scrollRafId) {
    cancelAnimationFrame(scrollRafId);
    scrollRafId = null;
  }
}

function toggleScrolling() {
  if (isScrolling) {
    stopScrolling();
  } else {
    startScrolling();
  }
}

function resetScrolling() {
  prompterViewport.scrollTop = 0;
  scrollAccumulator = 0;
  lastScrollTime = 0;
}

pauseScrollBtn.addEventListener("click", toggleScrolling);
floatingPlayPauseBtn.addEventListener("click", toggleScrolling);

resetScrollBtn.addEventListener("click", resetScrolling);
floatingResetBtn.addEventListener("click", resetScrolling);

function resetAudioMeterDisplay(statusText, sourceText) {
  if (meterRafId) {
    cancelAnimationFrame(meterRafId);
    meterRafId = null;
  }
  analyserLeft = null;
  analyserRight = null;
  dataLeft = null;
  dataRight = null;

  meterLeft.style.width = "0%";
  meterRight.style.width = "0%";
  dbLeft.textContent = "-∞ dB";
  dbRight.textContent = "-∞ dB";
  audioStatus.textContent = statusText;
  audioStatus.classList.remove("active");
  audioSourceLabel.textContent = sourceText;
}

async function resolveAudioInputLabel(audioTrack) {
  let label = (audioTrack && audioTrack.label) ? audioTrack.label.trim() : "";

  if (!label && navigator.mediaDevices && typeof navigator.mediaDevices.enumerateDevices === "function") {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const audioInputs = devices.filter((d) => d.kind === "audioinput");
      const settings = audioTrack && typeof audioTrack.getSettings === "function" ? audioTrack.getSettings() : {};
      const matched =
        (settings.deviceId && audioInputs.find((d) => d.deviceId === settings.deviceId)) ||
        audioInputs.find((d) => d.label) ||
        audioInputs[0];
      if (matched && matched.label) {
        label = matched.label.trim();
      }
    } catch (_) {
      // Ignorar si enumerateDevices no está disponible
    }
  }

  return label || "Micrófono predeterminado del sistema";
}

// Detección de audio en canales izquierdo (L) y derecho (R) + nombre de fuente
async function setupStereoMeter(stream) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    audioStatus.textContent = "Web Audio no soportado";
    audioSourceLabel.textContent = "Micrófono / Entrada: No soportado por el navegador";
    return;
  }

  const audioTracks = stream.getAudioTracks();
  if (!audioTracks.length) {
    resetAudioMeterDisplay("Sin micrófono", "Micrófono / Entrada: No se detectó pista de audio");
    return;
  }

  const sourceName = await resolveAudioInputLabel(audioTracks[0]);
  audioSourceLabel.textContent = `Fuente de audio: ${sourceName}`;

  try {
    if (!audioContext) {
      audioContext = new AudioCtx();
    }
    if (audioContext.state === "suspended") {
      await audioContext.resume();
    }

    if (audioSource) audioSource.disconnect();
    if (splitter) splitter.disconnect();

    audioSource = audioContext.createMediaStreamSource(stream);
    splitter = audioContext.createChannelSplitter(2);

    analyserLeft = audioContext.createAnalyser();
    analyserRight = audioContext.createAnalyser();
    analyserLeft.fftSize = 512;
    analyserRight.fftSize = 512;
    analyserLeft.smoothingTimeConstant = 0.72;
    analyserRight.smoothingTimeConstant = 0.72;

    dataLeft = new Uint8Array(analyserLeft.frequencyBinCount);
    dataRight = new Uint8Array(analyserRight.frequencyBinCount);

    audioSource.connect(splitter);
    splitter.connect(analyserLeft, 0);
    const channelCount = audioSource.channelCount || 1;
    splitter.connect(analyserRight, channelCount > 1 ? 1 : 0);

    audioStatus.textContent = channelCount > 1 ? "Estéreo L/R activo" : "Entrada activa (L/R)";
    audioStatus.classList.add("active");

    if (!meterRafId) {
      renderStereoMeter();
    }
  } catch (err) {
    console.error("Error configurando medidor de audio:", err);
    audioStatus.textContent = "Error de audio";
  }
}

function computeRmsDb(byteArray) {
  let sumSquares = 0;
  for (let i = 0; i < byteArray.length; i++) {
    const normalized = (byteArray[i] - 128) / 128;
    sumSquares += normalized * normalized;
  }
  const rms = Math.sqrt(sumSquares / byteArray.length);
  if (rms <= 0.0001) {
    return { db: -Infinity, percent: 0 };
  }
  const db = 20 * Math.log10(rms);
  const clampedDb = Math.max(-60, Math.min(0, db));
  const percent = ((clampedDb + 60) / 60) * 100;
  return { db, percent };
}

function renderStereoMeter() {
  if (analyserLeft && analyserRight && dataLeft && dataRight) {
    analyserLeft.getByteTimeDomainData(dataLeft);
    analyserRight.getByteTimeDomainData(dataRight);

    const left = computeRmsDb(dataLeft);
    const right = computeRmsDb(dataRight);

    meterLeft.style.width = `${left.percent.toFixed(1)}%`;
    meterRight.style.width = `${right.percent.toFixed(1)}%`;

    dbLeft.textContent = Number.isFinite(left.db) ? `${left.db.toFixed(1)} dB` : "-∞ dB";
    dbRight.textContent = Number.isFinite(right.db) ? `${right.db.toFixed(1)} dB` : "-∞ dB";
  }

  meterRafId = requestAnimationFrame(renderStereoMeter);
}

function waitForVideoMetadata(videoEl) {
  return new Promise((resolve) => {
    if (videoEl.readyState >= 2 && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
      resolve();
      return;
    }
    const onReady = () => {
      if (videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
        videoEl.removeEventListener("loadedmetadata", onReady);
        videoEl.removeEventListener("canplay", onReady);
        resolve();
      }
    };
    videoEl.addEventListener("loadedmetadata", onReady);
    videoEl.addEventListener("canplay", onReady);
    setTimeout(resolve, 1200);
  });
}

async function ensureCameraPreviewOn() {
  if (!rawCameraStream || !rawCameraStream.active) {
    rawCameraStream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: "user",
        width: { ideal: 1280 },
        height: { ideal: 720 }
      },
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    });
    cameraPreview.srcObject = rawCameraStream;
    await cameraPreview.play().catch(() => {});
  }

  await waitForVideoMetadata(cameraPreview);

  const vw = cameraPreview.videoWidth || 1280;
  const vh = cameraPreview.videoHeight || 720;
  formatBadge.textContent = `Salida 9:16 (${TARGET_WIDTH}×${TARGET_HEIGHT}) · Fuente ${vw}×${vh}`;

  await setupStereoMeter(rawCameraStream);
  syncCameraButtonUi();
}

function drawCropped9x16Frame() {
  if (!isComposingVertical || !cropCtx || !cropCanvas) return;

  const vw = cameraPreview.videoWidth || 1280;
  const vh = cameraPreview.videoHeight || 720;

  if (vw > 0 && vh > 0) {
    const srcRatio = vw / vh;
    let sx = 0;
    let sy = 0;
    let sw = vw;
    let sh = vh;

    if (srcRatio > TARGET_RATIO) {
      sw = Math.min(vw, vh * TARGET_RATIO);
      sh = vh;
      sx = (vw - sw) / 2;
      sy = 0;
    } else if (srcRatio < TARGET_RATIO) {
      sw = vw;
      sh = Math.min(vh, vw / TARGET_RATIO);
      sx = 0;
      sy = (vh - sh) / 2;
    }

    cropCtx.save();
    if (cameraPreview.classList.contains("mirrored")) {
      cropCtx.translate(TARGET_WIDTH, 0);
      cropCtx.scale(-1, 1);
    }
    cropCtx.drawImage(cameraPreview, sx, sy, sw, sh, 0, 0, TARGET_WIDTH, TARGET_HEIGHT);
    cropCtx.restore();
  }
}

function startVerticalLoop() {
  stopVerticalLoop();
  isComposingVertical = true;

  if (typeof cameraPreview.requestVideoFrameCallback === "function") {
    const onFrame = () => {
      if (!isComposingVertical) return;
      drawCropped9x16Frame();
      rvfcId = cameraPreview.requestVideoFrameCallback(onFrame);
    };
    rvfcId = cameraPreview.requestVideoFrameCallback(onFrame);
  }

  const onRaf = () => {
    if (!isComposingVertical) return;
    drawCropped9x16Frame();
    rafComposeId = requestAnimationFrame(onRaf);
  };
  rafComposeId = requestAnimationFrame(onRaf);
}

function stopVerticalLoop() {
  isComposingVertical = false;
  if (rafComposeId) {
    cancelAnimationFrame(rafComposeId);
    rafComposeId = null;
  }
  if (rvfcId && typeof cameraPreview.cancelVideoFrameCallback === "function") {
    cameraPreview.cancelVideoFrameCallback(rvfcId);
    rvfcId = null;
  }
}

function createVertical9x16Stream(sourceStream) {
  if (!cropCanvas) {
    cropCanvas = document.createElement("canvas");
    cropCanvas.width = TARGET_WIDTH;
    cropCanvas.height = TARGET_HEIGHT;
    cropCtx = cropCanvas.getContext("2d", { alpha: false });
  }

  isComposingVertical = true;
  drawCropped9x16Frame();
  startVerticalLoop();

  const canvasStream = cropCanvas.captureStream(30);
  const videoTrack = canvasStream.getVideoTracks()[0];
  if (videoTrack && typeof videoTrack.applyConstraints === "function") {
    videoTrack
      .applyConstraints({
        width: { exact: TARGET_WIDTH },
        height: { exact: TARGET_HEIGHT },
        aspectRatio: { exact: TARGET_RATIO }
      })
      .catch(() => {});
  }

  const audioTracks = sourceStream.getAudioTracks();
  return new MediaStream([...canvasStream.getVideoTracks(), ...audioTracks]);
}

function buildOutputFilename(extension) {
  const rawTitle = (videoTitleInput.value || "").trim();
  if (!rawTitle) {
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    return `teleprompter-9x16-${stamp}.${extension}`;
  }
  const safeTitle = rawTitle
    .replace(/[\\/:*?"<>|]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return `${safeTitle || "teleprompter-9x16"}.${extension}`;
}

async function initCameraAndRecord() {
  if (isRecordingActive) return;

  try {
    await ensureCameraPreviewOn();

    verticalCaptureStream = createVertical9x16Stream(rawCameraStream);

    recordedChunks = [];
    const mimeType = getSupportedMimeType();
    const mediaRecorder = mimeType
      ? new MediaRecorder(verticalCaptureStream, { mimeType, videoBitsPerSecond: 3500000 })
      : new MediaRecorder(verticalCaptureStream, { videoBitsPerSecond: 3500000 });

    window.__activeTeleprompterRecorder = mediaRecorder;

    mediaRecorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        recordedChunks.push(event.data);
      }
    };

    mediaRecorder.onstop = () => handleRecordingStopped(mediaRecorder);

    mediaRecorder.start(250);
    syncRecordingUi(true);

    startScrolling();
  } catch (err) {
    console.error(err);
    alert("No se pudo acceder a la cámara o al micrófono. Revisa los permisos del navegador y asegúrate de usar HTTPS.");
  }
}

function stopCameraRecording() {
  const recorder = window.__activeTeleprompterRecorder;
  if (recorder && recorder.state !== "inactive") {
    recorder.stop();
  } else {
    syncRecordingUi(false);
    stopScrolling();
  }
}

function toggleRecording() {
  if (isRecordingActive) {
    stopCameraRecording();
  } else {
    initCameraAndRecord();
  }
}

function getSupportedMimeType() {
  const candidates = [
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
    "video/mp4"
  ];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) || "";
}

function handleRecordingStopped(recorderInstance) {
  stopScrolling();
  stopVerticalLoop();

  if (verticalCaptureStream) {
    verticalCaptureStream.getVideoTracks().forEach((track) => track.stop());
    verticalCaptureStream = null;
  }

  syncRecordingUi(false);

  if (!recordedChunks.length) return;

  const mimeType = (recorderInstance && recorderInstance.mimeType) || "video/webm";
  const extension = mimeType.includes("mp4") ? "mp4" : "webm";
  const blob = new Blob(recordedChunks, { type: mimeType });
  const url = URL.createObjectURL(blob);

  recordedVideo.src = url;
  const filename = buildOutputFilename(extension);
  resultHeading.textContent = `Última grabación: ${filename}`;
  downloadLink.href = url;
  downloadLink.download = filename;
  resultSection.classList.remove("hidden");

  const tempLink = document.createElement("a");
  tempLink.href = url;
  tempLink.download = filename;
  document.body.appendChild(tempLink);
  tempLink.click();
  tempLink.remove();
}

startBothBtn.addEventListener("click", initCameraAndRecord);
stopRecordBtn.addEventListener("click", stopCameraRecording);
pipRecBtn.addEventListener("click", toggleRecording);

cameraOnBtn.addEventListener("click", async () => {
  if (isRecordingActive) return;

  const isCameraCurrentlyOn = Boolean(
    rawCameraStream &&
    rawCameraStream.active &&
    rawCameraStream.getVideoTracks().some((t) => t.readyState === "live")
  );

  if (isCameraCurrentlyOn) {
    stopCameraPreview();
    return;
  }

  try {
    await ensureCameraPreviewOn();
  } catch (err) {
    console.error(err);
    alert("No se pudo encender la cámara. Revisa los permisos del navegador y asegúrate de usar HTTPS.");
  }
});

// Arrastre del recuadro Picture-in-Picture
let isDragging = false;
let dragOffsetX = 0;
let dragOffsetY = 0;

pipContainer.addEventListener("pointerdown", (e) => {
  if (e.target.closest("button")) return;
  isDragging = true;
  const rect = pipContainer.getBoundingClientRect();
  dragOffsetX = e.clientX - rect.left;
  dragOffsetY = e.clientY - rect.top;
  pipContainer.setPointerCapture(e.pointerId);
});

pipContainer.addEventListener("pointermove", (e) => {
  if (!isDragging) return;
  const maxX = window.innerWidth - pipContainer.offsetWidth;
  const maxY = window.innerHeight - pipContainer.offsetHeight;
  const nextX = Math.max(0, Math.min(e.clientX - dragOffsetX, maxX));
  const nextY = Math.max(0, Math.min(e.clientY - dragOffsetY, maxY));

  pipContainer.style.left = `${nextX}px`;
  pipContainer.style.top = `${nextY}px`;
  pipContainer.style.right = "auto";
  pipContainer.style.bottom = "auto";
});

pipContainer.addEventListener("pointerup", () => {
  isDragging = false;
});

// Inicializar valores de controles al cargar
applyPrompterStyles();
updateScrollButtonLabels();
syncRecordingUi(false);
