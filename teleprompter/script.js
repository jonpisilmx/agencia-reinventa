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
const opacityRange = document.getElementById("opacityRange");

const fontSizeValue = document.getElementById("fontSizeValue");
const speedValue = document.getElementById("speedValue");
const opacityValue = document.getElementById("opacityValue");

const recIndicator = document.getElementById("recIndicator");
const resultSection = document.getElementById("resultSection");
const recordedVideo = document.getElementById("recordedVideo");
const downloadLink = document.getElementById("downloadLink");

let mediaStream = null;
let mediaRecorder = null;
let recordedChunks = [];
let isScrolling = false;
let isPaused = false;
let rafId = null;
let lastFrameTime = 0;

// Ajustes visuales en tiempo real
fontSizeRange.addEventListener("input", () => {
  const size = fontSizeRange.value;
  prompterText.style.fontSize = `${size}px`;
  fontSizeValue.textContent = `${size}px`;
});

speedRange.addEventListener("input", () => {
  speedValue.textContent = speedRange.value;
});

opacityRange.addEventListener("input", () => {
  const alpha = Number(opacityRange.value) / 100;
  document.documentElement.style.setProperty("--prompter-bg", `rgba(15, 17, 21, ${alpha})`);
  opacityValue.textContent = `${opacityRange.value}%`;
});

toggleMirrorBtn.addEventListener("click", () => {
  cameraPreview.classList.toggle("mirrored");
});

// Desplazamiento suave del texto
function stepScroll(timestamp) {
  if (!isScrolling || isPaused) return;

  if (!lastFrameTime) lastFrameTime = timestamp;
  const deltaSeconds = (timestamp - lastFrameTime) / 1000;
  lastFrameTime = timestamp;

  // Velocidad en píxeles por segundo (slider 0 a 15 -> 0 a ~150 px/s)
  const pixelsPerSecond = parseFloat(speedRange.value) * 10;
  prompterViewport.scrollTop += pixelsPerSecond * deltaSeconds;

  const maxScroll = prompterViewport.scrollHeight - prompterViewport.clientHeight;
  if (prompterViewport.scrollTop >= maxScroll) {
    isScrolling = false;
    pauseScrollBtn.textContent = "⏸ Pausar texto";
    pauseScrollBtn.disabled = true;
    return;
  }

  rafId = requestAnimationFrame(stepScroll);
}

function startScrolling() {
  isScrolling = true;
  isPaused = false;
  lastFrameTime = 0;
  pauseScrollBtn.disabled = false;
  pauseScrollBtn.textContent = "⏸ Pausar texto";
  cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(stepScroll);
}

pauseScrollBtn.addEventListener("click", () => {
  if (!isScrolling) return;
  isPaused = !isPaused;
  pauseScrollBtn.textContent = isPaused ? "▶ Reanudar texto" : "⏸ Pausar texto";
  if (!isPaused) {
    lastFrameTime = 0;
    rafId = requestAnimationFrame(stepScroll);
  }
});

resetScrollBtn.addEventListener("click", () => {
  prompterViewport.scrollTop = 0;
  lastFrameTime = 0;
});

// Activar cámara + grabación + desplazamiento simultáneamente
async function initCameraAndRecord() {
  try {
    if (!mediaStream) {
      mediaStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: true
      });
      cameraPreview.srcObject = mediaStream;
    }

    recordedChunks = [];
    const mimeType = getSupportedMimeType();
    mediaRecorder = mimeType
      ? new MediaRecorder(mediaStream, { mimeType })
      : new MediaRecorder(mediaStream);

    mediaRecorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        recordedChunks.push(event.data);
      }
    };

    mediaRecorder.onstop = handleRecordingStopped;

    mediaRecorder.start(250);
    recIndicator.textContent = "● GRABANDO";
    recIndicator.classList.add("recording");

    startBothBtn.disabled = true;
    stopRecordBtn.disabled = false;
    prompterText.setAttribute("contenteditable", "false");

    startScrolling();
  } catch (err) {
    console.error(err);
    alert("No se pudo acceder a la cámara o al micrófono. Revisa los permisos del navegador y asegúrate de usar HTTPS o localhost.");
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
  isScrolling = false;
  isPaused = false;
  cancelAnimationFrame(rafId);

  recIndicator.textContent = "● LISTO";
  recIndicator.classList.remove("recording");

  startBothBtn.disabled = false;
  pauseScrollBtn.disabled = true;
  pauseScrollBtn.textContent = "⏸ Pausar texto";
  stopRecordBtn.disabled = true;
  prompterText.setAttribute("contenteditable", "true");

  if (!recordedChunks.length) return;

  const mimeType = mediaRecorder.mimeType || "video/webm";
  const extension = mimeType.includes("mp4") ? "mp4" : "webm";
  const blob = new Blob(recordedChunks, { type: mimeType });
  const url = URL.createObjectURL(blob);

  recordedVideo.src = url;
  const filename = `teleprompter-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.${extension}`;
  downloadLink.href = url;
  downloadLink.download = filename;
  resultSection.classList.remove("hidden");

  // Disparar descarga automática para facilitar guardar en galería/archivos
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
