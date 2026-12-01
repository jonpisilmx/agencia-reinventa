const prompterViewport = document.getElementById("prompterViewport");
const prompterText = document.getElementById("prompterText");
const cameraPreview = document.getElementById("cameraPreview");
const pipContainer = document.getElementById("pipContainer");
const toggleMirrorBtn = document.getElementById("toggleMirrorBtn");

const startBothBtn = document.getElementById("startBothBtn");
const pauseScrollBtn = document.getElementById("pauseScrollBtn");
const resetScrollBtn = document.getElementById("resetScrollBtn");
const stopRecordBtn = document.getElementById("stopRecordBtn");

const fontSizeRange = document.getElementById("fontSizeRange");
const speedRange = document.getElementById("speedRange");
const lineHeightRange = document.getElementById("lineHeightRange");
const opacityRange = document.getElementById("opacityRange");

const fontSizeValue = document.getElementById("fontSizeValue");
const speedValue = document.getElementById("speedValue");
const lineHeightValue = document.getElementById("lineHeightValue");
const opacityValue = document.getElementById("opacityValue");

const meterLeft = document.getElementById("meterLeft");
const meterRight = document.getElementById("meterRight");
const dbLeft = document.getElementById("dbLeft");
const dbRight = document.getElementById("dbRight");
const audioStatus = document.getElementById("audioStatus");

const recIndicator = document.getElementById("recIndicator");
const resultSection = document.getElementById("resultSection");
const recordedVideo = document.getElementById("recordedVideo");
const downloadLink = document.getElementById("downloadLink");

let rawCameraStream = null;
let verticalCaptureStream = null;
let mediaRecorder = null;
let recordedChunks = [];

// Canvas oculto para componer el cuadro nativo 9:16 vertical (720x1280)
let cropCanvas = null;
let cropCtx = null;
let cropRafId = null;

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

function applyPrompterStyles() {
  const fontSize = parseFloat(fontSizeRange.value);
  const lineHeight = parseFloat(lineHeightRange.value);
  const alpha = parseFloat(opacityRange.value) / 100;

  prompterText.style.fontSize = `${fontSize}px`;
  prompterText.style.lineHeight = `${lineHeight}`;
  document.documentElement.style.setProperty("--prompter-font-size", `${fontSize}px`);
  document.documentElement.style.setProperty("--prompter-line-height", `${lineHeight}`);
  document.documentElement.style.setProperty("--prompter-bg", `rgba(15, 17, 21, ${alpha})`);

  fontSizeValue.textContent = `${fontSize}px`;
  lineHeightValue.textContent = `${lineHeight.toFixed(1)}`;
  opacityValue.textContent = `${opacityRange.value}%`;
  speedValue.textContent = `${parseFloat(speedRange.value)}`;
}

fontSizeRange.addEventListener("input", applyPrompterStyles);
lineHeightRange.addEventListener("input", applyPrompterStyles);
opacityRange.addEventListener("input", applyPrompterStyles);
speedRange.addEventListener("input", applyPrompterStyles);

toggleMirrorBtn.addEventListener("click", () => {
  cameraPreview.classList.toggle("mirrored");
});

function updateScrollButtonLabel() {
  pauseScrollBtn.textContent = isScrolling ? "⏸ Pausar texto" : "▶ Desplazar texto";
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
    updateScrollButtonLabel();
    scrollRafId = null;
    return;
  }

  scrollRafId = requestAnimationFrame(stepScroll);
}

function startScrolling() {
  if (isScrolling) return;
  isScrolling = true;
  lastScrollTime = 0;
  updateScrollButtonLabel();
  if (scrollRafId) cancelAnimationFrame(scrollRafId);
  scrollRafId = requestAnimationFrame(stepScroll);
}

function stopScrolling() {
  isScrolling = false;
  lastScrollTime = 0;
  updateScrollButtonLabel();
  if (scrollRafId) {
    cancelAnimationFrame(scrollRafId);
    scrollRafId = null;
  }
}

pauseScrollBtn.addEventListener("click", () => {
  if (isScrolling) {
    stopScrolling();
  } else {
    startScrolling();
  }
});

resetScrollBtn.addEventListener("click", () => {
  prompterViewport.scrollTop = 0;
  scrollAccumulator = 0;
  lastScrollTime = 0;
});

// Detección de audio en canales izquierdo (L) y derecho (R)
function setupStereoMeter(stream) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    audioStatus.textContent = "Web Audio no soportado";
    return;
  }

  const audioTracks = stream.getAudioTracks();
  if (!audioTracks.length) {
    audioStatus.textContent = "Sin micrófono";
    return;
  }

  try {
    if (!audioContext) {
      audioContext = new AudioCtx();
    }
    if (audioContext.state === "suspended") {
      audioContext.resume();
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

    audioStatus.textContent = channelCount > 1 ? "Estéreo L/R activo" : "Micrófono activo (L/R)";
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

// Fuerza la captura nativa en 720x1280 (9:16 vertical) mediante recorte central ("cover") en canvas
function createVertical9x16Stream(sourceStream) {
  const targetWidth = 720;
  const targetHeight = 1280;
  const targetRatio = targetWidth / targetHeight; // 0.5625 (9:16)

  if (!cropCanvas) {
    cropCanvas = document.createElement("canvas");
    cropCanvas.width = targetWidth;
    cropCanvas.height = targetHeight;
    cropCtx = cropCanvas.getContext("2d", { alpha: false });
  }

  function drawVerticalFrame() {
    if (!rawCameraStream) return;

    const vw = cameraPreview.videoWidth || 1280;
    const vh = cameraPreview.videoHeight || 720;
    const srcRatio = vw / vh;

    let sx = 0;
    let sy = 0;
    let sw = vw;
    let sh = vh;

    if (srcRatio > targetRatio) {
      // Fuente más ancha que 9:16 -> recortar laterales al centro
      sw = vh * targetRatio;
      sx = (vw - sw) / 2;
    } else if (srcRatio < targetRatio) {
      // Fuente más alta que 9:16 -> recortar arriba/abajo al centro
      sh = vw / targetRatio;
      sy = (vh - sh) / 2;
    }

    cropCtx.save();
    if (cameraPreview.classList.contains("mirrored")) {
      cropCtx.translate(targetWidth, 0);
      cropCtx.scale(-1, 1);
    }
    cropCtx.drawImage(cameraPreview, sx, sy, sw, sh, 0, 0, targetWidth, targetHeight);
    cropCtx.restore();

    cropRafId = requestAnimationFrame(drawVerticalFrame);
  }

  if (cropRafId) cancelAnimationFrame(cropRafId);
  cropRafId = requestAnimationFrame(drawVerticalFrame);

  const canvasStream = cropCanvas.captureStream(30);
  const combinedTracks = [...canvasStream.getVideoTracks(), ...sourceStream.getAudioTracks()];
  return new MediaStream(combinedTracks);
}

function stopVerticalComposer() {
  if (cropRafId) {
    cancelAnimationFrame(cropRafId);
    cropRafId = null;
  }
}

// Activar cámara + recorte nativo 9:16 + audio L/R + grabación + desplazamiento
async function initCameraAndRecord() {
  try {
    if (!rawCameraStream) {
      rawCameraStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "user",
          width: { ideal: 1280 },
          height: { ideal: 1280 }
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

    setupStereoMeter(rawCameraStream);

    verticalCaptureStream = createVertical9x16Stream(rawCameraStream);

    recordedChunks = [];
    const mimeType = getSupportedMimeType();
    const options = mimeType
      ? { mimeType, videoBitsPerSecond: 3500000 }
      : { videoBitsPerSecond: 3500000 };

    mediaRecorder = new MediaRecorder(verticalCaptureStream, options);

    mediaRecorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        recordedChunks.push(event.data);
      }
    };

    mediaRecorder.onstop = handleRecordingStopped;

    mediaRecorder.start(250);
    recIndicator.textContent = "● GRABANDO 9:16";
    recIndicator.classList.add("recording");

    startBothBtn.disabled = true;
    stopRecordBtn.disabled = false;
    prompterText.setAttribute("contenteditable", "false");

    startScrolling();
  } catch (err) {
    console.error(err);
    alert("No se pudo acceder a la cámara o al micrófono. Revisa los permisos del navegador y asegúrate de usar HTTPS.");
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

function handleRecordingStopped() {
  stopScrolling();
  stopVerticalComposer();

  recIndicator.textContent = "● LISTO";
  recIndicator.classList.remove("recording");

  startBothBtn.disabled = false;
  stopRecordBtn.disabled = true;
  prompterText.setAttribute("contenteditable", "true");

  if (!recordedChunks.length) return;

  const mimeType = mediaRecorder.mimeType || "video/webm";
  const extension = mimeType.includes("mp4") ? "mp4" : "webm";
  const blob = new Blob(recordedChunks, { type: mimeType });
  const url = URL.createObjectURL(blob);

  recordedVideo.src = url;
  const filename = `teleprompter-9x16-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.${extension}`;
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

stopRecordBtn.addEventListener("click", () => {
  if (mediaRecorder && mediaRecorder.state !== "inactive") {
    mediaRecorder.stop();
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
updateScrollButtonLabel();
