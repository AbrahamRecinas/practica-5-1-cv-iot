/**
 * Gestor de camara web via WebRTC getUserMedia.
 * Solicita exclusivamente video (sin audio), sincroniza <video> y <canvas>
 * manteniendo relacion de aspecto y libera todos los tracks al cerrar.
 */

export function createCameraManager({ videoEl, canvasEl, onStatusChange, onLog }) {
  let stream = null;
  let resizeObserver = null;
  let resizeHandler = null;
  let active = false;

  function log(level, message) {
    if (typeof onLog === "function") {
      onLog(level, message);
    }
  }

  function emitStatus(status, detail = "") {
    if (typeof onStatusChange === "function") {
      onStatusChange({ active, status, detail });
    }
  }

  function syncCanvasSize() {
    if (!videoEl || !canvasEl) return;
    const width = videoEl.videoWidth || 640;
    const height = videoEl.videoHeight || 480;
    if (canvasEl.width !== width || canvasEl.height !== height) {
      canvasEl.width = width;
      canvasEl.height = height;
    }

    // Ajusta aspect-ratio del contenedor de etapa para evitar deformaciones
    const stage = videoEl.parentElement;
    if (stage && width > 0 && height > 0) {
      stage.style.aspectRatio = `${width} / ${height}`;
    }
  }

  async function start() {
    if (active && stream) {
      return { width: videoEl.videoWidth, height: videoEl.videoHeight };
    }

    if (!navigator?.mediaDevices?.getUserMedia) {
      const err = new Error("Tu navegador no soporta navigator.mediaDevices.getUserMedia.");
      emitStatus("error", err.message);
      throw err;
    }

    emitStatus("starting", "Solicitando permiso de cámara...");
    log("info", "Solicitando acceso a cámara local (solo video, sin audio)...");

    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "user",
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });

      videoEl.srcObject = stream;
      videoEl.muted = true;
      videoEl.playsInline = true;

      await new Promise((resolve, reject) => {
        if (videoEl.readyState >= 1 && videoEl.videoWidth > 0) {
          resolve();
          return;
        }
        const onMeta = () => {
          cleanup();
          resolve();
        };
        const onError = () => {
          cleanup();
          reject(new Error("No se pudieron leer los metadatos del flujo de video."));
        };
        const cleanup = () => {
          videoEl.removeEventListener("loadedmetadata", onMeta);
          videoEl.removeEventListener("error", onError);
        };
        videoEl.addEventListener("loadedmetadata", onMeta, { once: true });
        videoEl.addEventListener("error", onError, { once: true });
      });

      await videoEl.play();
      syncCanvasSize();

      if (typeof ResizeObserver !== "undefined" && !resizeObserver) {
        resizeObserver = new ResizeObserver(() => syncCanvasSize());
        resizeObserver.observe(videoEl);
      }
      if (!resizeHandler) {
        resizeHandler = () => syncCanvasSize();
        window.addEventListener("resize", resizeHandler);
      }

      active = true;
      const dims = `${videoEl.videoWidth}x${videoEl.videoHeight}`;
      emitStatus("active", `Activa (${dims})`);
      log("success", `Cámara iniciada localmente (${dims}). Ninguna imagen se envía al servidor.`);
      return { width: videoEl.videoWidth, height: videoEl.videoHeight };
    } catch (err) {
      stop({ silent: true });
      const friendly = mapCameraError(err);
      emitStatus("error", friendly);
      log("error", `Error de cámara: ${friendly}`);
      throw new Error(friendly);
    }
  }

  function stop({ silent = false } = {}) {
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    if (resizeHandler) {
      window.removeEventListener("resize", resizeHandler);
      resizeHandler = null;
    }

    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignorar errores al detener track ya cerrado
        }
      }
      stream = null;
    }

    if (videoEl) {
      try {
        videoEl.pause();
      } catch {
        // noop
      }
      videoEl.srcObject = null;
    }

    if (canvasEl) {
      const ctx = canvasEl.getContext("2d");
      if (ctx) {
        ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
      }
    }

    const wasActive = active;
    active = false;
    if (!silent) {
      emitStatus("inactive", "Detenida");
      if (wasActive) {
        log("info", "Cámara cerrada y tracks MediaStream liberados.");
      }
    }
  }

  function isActive() {
    return active && Boolean(stream);
  }

  return {
    start,
    stop,
    syncCanvasSize,
    isActive,
  };
}

function mapCameraError(err) {
  const name = err?.name || "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "Permiso de cámara denegado por el usuario.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "No se encontró ninguna cámara conectada.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "La cámara está ocupada por otra aplicación.";
  }
  if (name === "OverconstrainedError") {
    return "La cámara no soporta la resolución solicitada.";
  }
  return err?.message || "No se pudo acceder a la cámara.";
}
