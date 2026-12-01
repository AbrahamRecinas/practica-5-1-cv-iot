/**
 * Modulo de seguimiento de manos con @mediapipe/tasks-vision (version fijada).
 * Usa HandLandmarker en runningMode: "VIDEO" con numHands: 2, marcas de tiempo
 * estrictamente monotonicas, limite opcional de FPS y dibujo de 21 puntos + conexiones.
 */

import { HAND_CONNECTIONS } from "./gesture-engine.js";

export function createHandTracker({
  config,
  videoEl,
  canvasEl,
  onFrameResults,
  onStatusChange,
  onLog,
}) {
  let handLandmarker = null;
  let running = false;
  let rafId = null;
  let lastVideoTime = -1;
  let lastTimestampMs = 0;
  let lastInferWallMs = 0;
  let loadingPromise = null;

  let options = {
    mirrorView: config.defaultMirrorView ?? true,
    swapMpHandedness: config.defaultSwapMpHandedness ?? false,
    maxFps: config.defaultMaxFps ?? 30,
  };

  function log(level, message) {
    if (typeof onLog === "function") onLog(level, message);
  }

  function emitStatus(status, detail = "") {
    if (typeof onStatusChange === "function") {
      onStatusChange({ status, detail, ready: Boolean(handLandmarker), running });
    }
  }

  async function initModel() {
    if (handLandmarker) return handLandmarker;
    if (loadingPromise) return loadingPromise;

    loadingPromise = (async () => {
      emitStatus("loading", `Cargando MediaPipe v${config.mediapipe.version}...`);
      log("info", `Cargando MediaPipe Tasks Vision v${config.mediapipe.version}...`);

      const vision = await import(config.mediapipe.bundleUrl);
      const { HandLandmarker, FilesetResolver } = vision;
      const fileset = await FilesetResolver.forVisionTasks(config.mediapipe.wasmBaseUrl);

      const baseOptions = {
        modelAssetPath: config.mediapipe.handLandmarkerModelUrl,
      };

      try {
        handLandmarker = await HandLandmarker.createFromOptions(fileset, {
          baseOptions: { ...baseOptions, delegate: "GPU" },
          runningMode: "VIDEO",
          numHands: config.mediapipe.numHands ?? 2,
          minHandDetectionConfidence: config.mediapipe.minHandDetectionConfidence ?? 0.55,
          minHandPresenceConfidence: config.mediapipe.minHandPresenceConfidence ?? 0.55,
          minTrackingConfidence: config.mediapipe.minTrackingConfidence ?? 0.55,
        });
        log("success", "HandLandmarker inicializado (GPU, numHands=2).");
      } catch (gpuErr) {
        log("warn", `GPU delegate no disponible (${gpuErr?.message || "fallback"}), usando CPU.`);
        handLandmarker = await HandLandmarker.createFromOptions(fileset, {
          baseOptions: { ...baseOptions, delegate: "CPU" },
          runningMode: "VIDEO",
          numHands: config.mediapipe.numHands ?? 2,
          minHandDetectionConfidence: config.mediapipe.minHandDetectionConfidence ?? 0.55,
          minHandPresenceConfidence: config.mediapipe.minHandPresenceConfidence ?? 0.55,
          minTrackingConfidence: config.mediapipe.minTrackingConfidence ?? 0.55,
        });
        log("success", "HandLandmarker inicializado (CPU, numHands=2).");
      }

      emitStatus("ready", "Modelo listo");
      return handLandmarker;
    })();

    try {
      return await loadingPromise;
    } catch (err) {
      loadingPromise = null;
      emitStatus("error", err?.message || "Fallo al cargar MediaPipe");
      throw err;
    }
  }

  function normalizeHandedness(mpCategoryName) {
    const raw = mpCategoryName === "Left" ? "Left" : mpCategoryName === "Right" ? "Right" : "Unknown";
    if (!options.swapMpHandedness || raw === "Unknown") {
      return raw;
    }
    return raw === "Left" ? "Right" : "Left";
  }

  function extractHands(result) {
    const landmarksList = result?.landmarks ?? [];
    const handednessList = result?.handednesses ?? result?.handedness ?? [];
    const hands = [];

    for (let i = 0; i < landmarksList.length; i += 1) {
      const landmarks = landmarksList[i];
      const mpInfo = handednessList[i]?.[0] ?? null;
      const rawName = mpInfo?.categoryName ?? mpInfo?.displayName ?? "Unknown";
      const handedness = normalizeHandedness(rawName);
      const handednessScore = typeof mpInfo?.score === "number" ? mpInfo.score : null;

      hands.push({
        landmarks,
        handedness,
        rawMpHandedness: rawName,
        handednessScore,
      });
    }
    return hands;
  }

  function drawOverlay(hands, frameSummary = null) {
    if (!canvasEl) return;
    const ctx = canvasEl.getContext("2d");
    if (!ctx) return;

    const w = canvasEl.width || 640;
    const h = canvasEl.height || 480;
    ctx.clearRect(0, 0, w, h);

    if (!hands || hands.length === 0) return;

    for (let idx = 0; idx < hands.length; idx += 1) {
      const hand = hands[idx];
      const lms = hand.landmarks;
      if (!lms || lms.length !== 21) continue;

      const isLeft = hand.handedness === "Left";
      const strokeColor = isLeft ? "#38bdf8" : "#34d399";
      const jointColor = isLeft ? "#e0f2fe" : "#d1fae5";
      const toX = (x) => (options.mirrorView ? (1 - x) * w : x * w);
      const toY = (y) => y * h;

      // Conexiones
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = strokeColor;
      ctx.beginPath();
      for (const [a, b] of HAND_CONNECTIONS) {
        const pa = lms[a];
        const pb = lms[b];
        ctx.moveTo(toX(pa.x), toY(pa.y));
        ctx.lineTo(toX(pb.x), toY(pb.y));
      }
      ctx.stroke();

      // 21 puntos
      for (let p = 0; p < lms.length; p += 1) {
        const pt = lms[p];
        const px = toX(pt.x);
        const py = toY(pt.y);
        const radius = p === 0 || p === 4 || p === 8 ? 5 : 3.5;

        ctx.beginPath();
        ctx.arc(px, py, radius, 0, Math.PI * 2);
        ctx.fillStyle = p === 8 || p === 4 ? "#fbbf24" : jointColor;
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = "#0f172a";
        ctx.stroke();
      }

      // Etiqueta de lateralidad sin invertir texto
      const wrist = lms[0];
      const wx = clamp(toX(wrist.x), 70, Math.max(70, w - 130));
      const wy = clamp(toY(wrist.y) + 22, 24, Math.max(24, h - 14));
      const sideText = hand.handedness === "Left" ? "Izquierda" : hand.handedness === "Right" ? "Derecha" : "Mano";
      const mpPct = hand.handednessScore !== null ? ` ${(hand.handednessScore * 100).toFixed(0)}%` : "";
      const roleNote = frameSummary?.handEvaluations?.[idx]?.gestureLabel
        ? ` · ${frameSummary.handEvaluations[idx].gestureLabel}`
        : "";
      const badge = `${sideText}${mpPct}${roleNote}`.slice(0, 42);

      ctx.font = "600 12px system-ui, -apple-system, sans-serif";
      const textWidth = ctx.measureText(badge).width;
      const boxX = clamp(wx - textWidth / 2 - 8, 8, Math.max(8, w - textWidth - 24));
      const boxY = clamp(wy - 15, 8, Math.max(8, h - 26));

      ctx.fillStyle = "rgba(15, 23, 42, 0.84)";
      ctx.fillRect(boxX, boxY, textWidth + 16, 22);
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 1;
      ctx.strokeRect(boxX, boxY, textWidth + 16, 22);
      ctx.fillStyle = "#f8fafc";
      ctx.fillText(badge, boxX + 8, boxY + 15);
    }
  }

  function loop(rafNow) {
    if (!running) return;
    rafId = window.requestAnimationFrame(loop);

    if (!videoEl || videoEl.readyState < 2 || !handLandmarker) {
      return;
    }

    const minFrameGapMs = options.maxFps > 0 ? 1000 / options.maxFps : 0;
    if (minFrameGapMs > 0 && rafNow - lastInferWallMs < minFrameGapMs) {
      return;
    }

    // Procesar solo fotogramas nuevos de video
    if (videoEl.currentTime === lastVideoTime) {
      return;
    }
    lastVideoTime = videoEl.currentTime;
    lastInferWallMs = rafNow;

    // Marca de tiempo estrictamente monotonica para detectForVideo
    const monoTs = Math.max(Math.round(performance.now()), lastTimestampMs + 1);
    lastTimestampMs = monoTs;

    try {
      const result = handLandmarker.detectForVideo(videoEl, monoTs);
      const hands = extractHands(result);
      const summary = typeof onFrameResults === "function" ? onFrameResults(hands, monoTs) : null;
      drawOverlay(hands, summary);
    } catch (err) {
      log("error", `Error en detectForVideo: ${err?.message || err}`);
    }
  }

  async function start() {
    await initModel();
    if (running) return;
    running = true;
    lastVideoTime = -1;
    lastInferWallMs = 0;
    emitStatus("running", "Rastreando manos");
    rafId = window.requestAnimationFrame(loop);
  }

  function stop() {
    running = false;
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (canvasEl) {
      const ctx = canvasEl.getContext("2d");
      if (ctx) ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
    }
    emitStatus(handLandmarker ? "ready" : "idle", "Detenido");
  }

  function updateOptions(next = {}) {
    options = { ...options, ...next };
  }

  return {
    initModel,
    start,
    stop,
    updateOptions,
    isRunning: () => running,
  };
}

function clamp(v, min, max) {
  return Math.min(Math.max(v, min), max);
}
