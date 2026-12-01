/**
 * Motor geometrico puro de reconocimiento de gestos para la Grua RC IoT (MOD-GRUA-12F).
 * Sin dependencias de DOM, navegador ni red. Exporta funciones puras y deterministas.
 */

export const LANDMARK_INDEX = Object.freeze({
  WRIST: 0,
  THUMB_CMC: 1,
  THUMB_MCP: 2,
  THUMB_IP: 3,
  THUMB_TIP: 4,
  INDEX_MCP: 5,
  INDEX_PIP: 6,
  INDEX_DIP: 7,
  INDEX_TIP: 8,
  MIDDLE_MCP: 9,
  MIDDLE_PIP: 10,
  MIDDLE_DIP: 11,
  MIDDLE_TIP: 12,
  RING_MCP: 13,
  RING_PIP: 14,
  RING_DIP: 15,
  RING_TIP: 16,
  PINKY_MCP: 17,
  PINKY_PIP: 18,
  PINKY_DIP: 19,
  PINKY_TIP: 20,
});

export const HAND_CONNECTIONS = Object.freeze([
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [0, 9], [9, 10], [10, 11], [11, 12],
  [0, 13], [13, 14], [14, 15], [15, 16],
  [0, 17], [17, 18], [18, 19], [19, 20],
  [5, 9], [9, 13], [13, 17],
]);

export const DEFAULT_GESTURE_CONFIG = Object.freeze({
  mirrorView: true,
  pinchThreshold: 0.42,
  pinchHysteresis: 0.08,
  joystickDeadzoneRatio: 0.25,
  sectorHysteresisDeg: 6,
  diagonalEnabled: true,
  fingerExtendAngleDeg: 140,
  fingerCurlAngleDeg: 122,
  thumbExtendAngleDeg: 135,
  thumbVerticalMaxDeg: 42,
  maxCalibrationRollOffsetDeg: 25,
});

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function normalizeDeg180(deg) {
  let angle = ((deg + 180) % 360 + 360) % 360 - 180;
  if (angle === -180) return 180;
  return angle;
}

function isValidLandmarks(landmarks) {
  return (
    Array.isArray(landmarks) &&
    landmarks.length === 21 &&
    landmarks.every(
      (pt) =>
        pt &&
        Number.isFinite(pt.x) &&
        Number.isFinite(pt.y)
    )
  );
}

export function distance2D(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

export function distance3D(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = (Number.isFinite(a.z) ? a.z : 0) - (Number.isFinite(b.z) ? b.z : 0);
  return Math.hypot(dx, dy, dz);
}

/**
 * Calcula el angulo articular en grados en el vertice B para el segmento A-B-C.
 */
export function jointAngleDeg(a, b, c) {
  const bax = a.x - b.x;
  const bay = a.y - b.y;
  const bcx = c.x - b.x;
  const bcy = c.y - b.y;
  const magBA = Math.hypot(bax, bay);
  const magBC = Math.hypot(bcx, bcy);
  if (magBA < 1e-6 || magBC < 1e-6) return 0;
  const cosTheta = clamp((bax * bcx + bay * bcy) / (magBA * magBC), -1, 1);
  return (Math.acos(cosTheta) * 180) / Math.PI;
}

/**
 * Calcula el vector 0 -> 9 (muneca a MCP medio) y su angulo respecto a la vertical hacia arriba.
 */
export function computePalmVector(landmarks, mirrorView = true) {
  if (!isValidLandmarks(landmarks)) {
    return { dx: 0, dy: 0, dz: 0, length: 0, angleDeg: 0 };
  }
  const wrist = landmarks[LANDMARK_INDEX.WRIST];
  const middleMcp = landmarks[LANDMARK_INDEX.MIDDLE_MCP];
  const rawDx = middleMcp.x - wrist.x;
  const dx = mirrorView ? -rawDx : rawDx;
  const dy = middleMcp.y - wrist.y;
  const dz = (Number.isFinite(middleMcp.z) ? middleMcp.z : 0) - (Number.isFinite(wrist.z) ? wrist.z : 0);
  const length = Math.hypot(dx, dy);
  const angleDeg = length > 1e-6 ? normalizeDeg180((Math.atan2(dx, -dy) * 180) / Math.PI) : 0;
  return { dx, dy, dz, length, angleDeg };
}

/**
 * Calcula el vector 5 -> 8 (MCP indice a punta del indice) en coordenadas de pantalla.
 */
export function computeIndexVector(landmarks, mirrorView = true) {
  if (!isValidLandmarks(landmarks)) {
    return { dx: 0, dy: 0, length: 0, angleDeg: 0, ratioToPalm: 0 };
  }
  const mcp = landmarks[LANDMARK_INDEX.INDEX_MCP];
  const tip = landmarks[LANDMARK_INDEX.INDEX_TIP];
  const palm = computePalmVector(landmarks, mirrorView);
  const rawDx = tip.x - mcp.x;
  const dx = mirrorView ? -rawDx : rawDx;
  const dy = tip.y - mcp.y;
  const length = Math.hypot(dx, dy);
  const angleDeg = length > 1e-6 ? normalizeDeg180((Math.atan2(dx, -dy) * 180) / Math.PI) : 0;
  const ratioToPalm = palm.length > 1e-6 ? length / palm.length : 0;
  return { dx, dy, length, angleDeg, ratioToPalm };
}

/**
 * Calcula el vector 2 -> 4 (MCP pulgar a punta del pulgar) en coordenadas de pantalla.
 */
export function computeThumbVector(landmarks, mirrorView = true) {
  if (!isValidLandmarks(landmarks)) {
    return { dx: 0, dy: 0, length: 0, angleDeg: 0 };
  }
  const mcp = landmarks[LANDMARK_INDEX.THUMB_MCP];
  const tip = landmarks[LANDMARK_INDEX.THUMB_TIP];
  const rawDx = tip.x - mcp.x;
  const dx = mirrorView ? -rawDx : rawDx;
  const dy = tip.y - mcp.y;
  const length = Math.hypot(dx, dy);
  const angleDeg = length > 1e-6 ? normalizeDeg180((Math.atan2(dx, -dy) * 180) / Math.PI) : 0;
  return { dx, dy, length, angleDeg };
}

/**
 * Calcula distancia pinza 4-8 normalizada por longitud de palma 0-9.
 */
export function computePinchRatio(landmarks) {
  if (!isValidLandmarks(landmarks)) return null;
  const palmLength = distance2D(landmarks[LANDMARK_INDEX.WRIST], landmarks[LANDMARK_INDEX.MIDDLE_MCP]);
  if (palmLength < 1e-6) return null;
  const pinchDist = distance2D(landmarks[LANDMARK_INDEX.THUMB_TIP], landmarks[LANDMARK_INDEX.INDEX_TIP]);
  return pinchDist / palmLength;
}

/**
 * Evalua extension de los 5 dedos de forma invariante a rotacion (soporta mano invertida).
 */
export function computeFingerStates(landmarks, config = DEFAULT_GESTURE_CONFIG) {
  if (!isValidLandmarks(landmarks)) {
    return {
      thumb: false,
      index: false,
      middle: false,
      ring: false,
      pinky: false,
      extendedCount: 0,
      nonThumbCount: 0,
      angles: {},
    };
  }

  const cfg = { ...DEFAULT_GESTURE_CONFIG, ...config };
  const wrist = landmarks[LANDMARK_INDEX.WRIST];
  const palmLength = Math.max(distance2D(wrist, landmarks[LANDMARK_INDEX.MIDDLE_MCP]), 1e-4);

  const evalFinger = (mcpIdx, pipIdx, dipIdx, tipIdx) => {
    const mcp = landmarks[mcpIdx];
    const pip = landmarks[pipIdx];
    const dip = landmarks[dipIdx];
    const tip = landmarks[tipIdx];
    const anglePip = jointAngleDeg(mcp, pip, dip);
    const angleDip = jointAngleDeg(pip, dip, tip);
    const distWristMcp = distance2D(wrist, mcp);
    const distWristPip = distance2D(wrist, pip);
    const distWristTip = distance2D(wrist, tip);
    const distMcpTip = distance2D(mcp, tip);

    const radiallyExtended = distWristTip > distWristPip * 1.04 && distWristTip > distWristMcp * 1.15;
    // Permite dedo recto apuntando abajo aunque 2D se proyecte cerca de la muneca
    const straightSegmentExtended =
      anglePip >= 150 && angleDip >= 150 && distMcpTip >= palmLength * 0.5;
    const clearlyCurled =
      anglePip <= cfg.fingerCurlAngleDeg ||
      (!straightSegmentExtended && distWristTip <= distWristPip * 1.01);
    const extended =
      !clearlyCurled &&
      anglePip >= cfg.fingerExtendAngleDeg &&
      angleDip >= cfg.fingerCurlAngleDeg &&
      (radiallyExtended || straightSegmentExtended);

    return { extended, anglePip, angleDip };
  };

  const indexState = evalFinger(5, 6, 7, 8);
  const middleState = evalFinger(9, 10, 11, 12);
  const ringState = evalFinger(13, 14, 15, 16);
  const pinkyState = evalFinger(17, 18, 19, 20);

  // Evaluacion geometrica del pulgar (invariante a rotacion)
  const thumbCmc = landmarks[LANDMARK_INDEX.THUMB_CMC];
  const thumbMcp = landmarks[LANDMARK_INDEX.THUMB_MCP];
  const thumbIp = landmarks[LANDMARK_INDEX.THUMB_IP];
  const thumbTip = landmarks[LANDMARK_INDEX.THUMB_TIP];
  const ringMcp = landmarks[LANDMARK_INDEX.RING_MCP];
  const pinkyMcp = landmarks[LANDMARK_INDEX.PINKY_MCP];

  const thumbAngle1 = jointAngleDeg(thumbCmc, thumbMcp, thumbIp);
  const thumbAngle2 = jointAngleDeg(thumbMcp, thumbIp, thumbTip);
  const tipToThumbMcp = distance2D(thumbTip, thumbMcp) / palmLength;
  const tipToRingMcp = distance2D(thumbTip, ringMcp) / palmLength;
  const tipToPinkyMcp = distance2D(thumbTip, pinkyMcp) / palmLength;

  const thumbAwayFromPalm = tipToThumbMcp >= 0.48 && tipToRingMcp >= 0.55 && tipToPinkyMcp >= 0.65;
  const thumbStraight = thumbAngle1 >= 105 && thumbAngle2 >= cfg.thumbExtendAngleDeg;
  const thumbExtended = thumbStraight && thumbAwayFromPalm;

  const states = {
    thumb: thumbExtended,
    index: indexState.extended,
    middle: middleState.extended,
    ring: ringState.extended,
    pinky: pinkyState.extended,
  };

  const nonThumbCount =
    (states.index ? 1 : 0) +
    (states.middle ? 1 : 0) +
    (states.ring ? 1 : 0) +
    (states.pinky ? 1 : 0);

  const extendedCount = nonThumbCount + (states.thumb ? 1 : 0);

  return {
    ...states,
    extendedCount,
    nonThumbCount,
    angles: {
      thumbMcp: Math.round(thumbAngle1),
      thumbIp: Math.round(thumbAngle2),
      indexPip: Math.round(indexState.anglePip),
      middlePip: Math.round(middleState.anglePip),
      ringPip: Math.round(ringState.anglePip),
      pinkyPip: Math.round(pinkyState.anglePip),
    },
  };
}

/**
 * Crea una calibracion de postura neutral a partir de landmarks observados.
 */
export function createNeutralCalibration(landmarks, options = {}) {
  const mirrorView = options.mirrorView ?? DEFAULT_GESTURE_CONFIG.mirrorView;
  const palm = computePalmVector(landmarks, mirrorView);
  const pinchRatio = computePinchRatio(landmarks);
  const maxOffset = options.maxCalibrationRollOffsetDeg ?? DEFAULT_GESTURE_CONFIG.maxCalibrationRollOffsetDeg;

  // Solo compensa inclinaciones leves de camara para no alterar manos invertidas 180 deg
  const rollOffsetDeg = Math.abs(palm.angleDeg) <= maxOffset ? palm.angleDeg : 0;

  return {
    calibratedAt: options.timestamp ?? Date.now(),
    palmLength: palm.length,
    neutralPalmAngleDeg: palm.angleDeg,
    rollOffsetDeg,
    neutralPinchRatio: pinchRatio,
    handednessSample: options.handedness ?? null,
  };
}

function buildHeuristicScore(rawConfidence) {
  return {
    value: Number(clamp(rawConfidence, 0, 1).toFixed(2)),
    label: "Score heurístico (geométrico)",
  };
}

function isCommandAvailable(code, catalogAvailability) {
  if (!catalogAvailability || !(catalogAvailability instanceof Map || typeof catalogAvailability === "object")) {
    return true;
  }
  const entry =
    catalogAvailability instanceof Map
      ? catalogAvailability.get(code)
      : catalogAvailability[code] ?? catalogAvailability[String(code)];
  if (!entry) return false;
  return Boolean(entry.available ?? entry.activo);
}

/**
 * Clasifica la direccion del dedo indice (5 -> 8) con zona muerta e histeresis angular.
 */
function classifyIndexDirection(landmarks, cfg, calibration, previousSector, catalogAvailability) {
  const indexVec = computeIndexVector(landmarks, cfg.mirrorView);
  if (indexVec.ratioToPalm < cfg.joystickDeadzoneRatio) {
    return {
      sector: "DEADZONE",
      physicalCode: null,
      gestureKey: "JOYSTICK_DEADZONE",
      gestureLabel: "Joystick en zona muerta (Neutro)",
      indexAngleDeg: Math.round(indexVec.angleDeg),
      ratioToPalm: Number(indexVec.ratioToPalm.toFixed(2)),
      heuristicScore: buildHeuristicScore(0.85),
    };
  }

  const rollOffset = calibration?.rollOffsetDeg ?? 0;
  const angle = normalizeDeg180(indexVec.angleDeg - rollOffset);
  const h = cfg.sectorHysteresisDeg;
  const diagRightAvail = cfg.diagonalEnabled && isCommandAvailable(7, catalogAvailability);
  const diagLeftAvail = cfg.diagonalEnabled && isCommandAvailable(8, catalogAvailability);

  let sector = null;
  if (diagRightAvail || diagLeftAvail) {
    // Sectores con diagonales superiores activas (7 y 8)
    const upMin = previousSector === "UP" ? -22.5 - h : -22.5;
    const upMax = previousSector === "UP" ? 22.5 + h : 22.5;
    const drMin = previousSector === "DIAG_UP_RIGHT" ? 22.5 - h : 22.5;
    const drMax = previousSector === "DIAG_UP_RIGHT" ? 67.5 + h : 67.5;
    const rMin = previousSector === "RIGHT" ? 67.5 - h : 67.5;
    const rMax = previousSector === "RIGHT" ? 125 + h : 125;
    const dlMin = previousSector === "DIAG_UP_LEFT" ? -67.5 - h : -67.5;
    const dlMax = previousSector === "DIAG_UP_LEFT" ? -22.5 + h : -22.5;
    const lMin = previousSector === "LEFT" ? -125 - h : -125;
    const lMax = previousSector === "LEFT" ? -67.5 + h : -67.5;

    if (previousSector === "UP" && angle >= upMin && angle <= upMax) sector = "UP";
    else if (previousSector === "DIAG_UP_RIGHT" && diagRightAvail && angle >= drMin && angle <= drMax) sector = "DIAG_UP_RIGHT";
    else if (previousSector === "RIGHT" && angle >= rMin && angle <= rMax) sector = "RIGHT";
    else if (previousSector === "DIAG_UP_LEFT" && diagLeftAvail && angle >= dlMin && angle <= dlMax) sector = "DIAG_UP_LEFT";
    else if (previousSector === "LEFT" && angle >= lMin && angle <= lMax) sector = "LEFT";
    else if (previousSector === "DOWN" && (angle >= 125 - h || angle <= -125 + h)) sector = "DOWN";

    if (!sector) {
      if (angle >= -22.5 && angle <= 22.5) sector = "UP";
      else if (angle > 22.5 && angle < 67.5) sector = diagRightAvail ? "DIAG_UP_RIGHT" : angle < 45 ? "UP" : "RIGHT";
      else if (angle >= 67.5 && angle <= 125) sector = "RIGHT";
      else if (angle < -22.5 && angle > -67.5) sector = diagLeftAvail ? "DIAG_UP_LEFT" : angle > -45 ? "UP" : "LEFT";
      else if (angle <= -67.5 && angle >= -125) sector = "LEFT";
      else sector = "DOWN";
    }
  } else {
    // 4 direcciones cardinales
    if (previousSector === "UP" && angle >= -45 - h && angle <= 45 + h) sector = "UP";
    else if (previousSector === "RIGHT" && angle >= 45 - h && angle <= 135 + h) sector = "RIGHT";
    else if (previousSector === "LEFT" && angle >= -135 - h && angle <= -45 + h) sector = "LEFT";
    else if (previousSector === "DOWN" && (angle >= 135 - h || angle <= -135 + h)) sector = "DOWN";
    else if (angle >= -45 && angle <= 45) sector = "UP";
    else if (angle > 45 && angle <= 135) sector = "RIGHT";
    else if (angle < -45 && angle >= -135) sector = "LEFT";
    else sector = "DOWN";
  }

  const sectorMap = {
    UP: { code: 1, key: "JOY_UP", label: "Índice arriba · Avanzar" },
    DOWN: { code: 2, key: "JOY_DOWN", label: "Índice abajo · Retroceder" },
    RIGHT: { code: 3, key: "JOY_RIGHT", label: "Índice derecha · Girar derecha" },
    LEFT: { code: 4, key: "JOY_LEFT", label: "Índice izquierda · Girar izquierda" },
    DIAG_UP_RIGHT: { code: 7, key: "JOY_DIAG_RIGHT", label: "Índice diagonal der. · Diagonal derecha" },
    DIAG_UP_LEFT: { code: 8, key: "JOY_DIAG_LEFT", label: "Índice diagonal izq. · Diagonal izquierda" },
  };

  const mapped = sectorMap[sector];
  const centerDiff = {
    UP: Math.abs(angle),
    DIAG_UP_RIGHT: Math.abs(angle - 45),
    RIGHT: Math.abs(angle - 90),
    LEFT: Math.abs(angle + 90),
    DIAG_UP_LEFT: Math.abs(angle + 45),
    DOWN: 180 - Math.abs(angle),
  }[sector];

  const clarity = clamp(1 - centerDiff / 60, 0.55, 0.99);

  return {
    sector,
    physicalCode: mapped.code,
    gestureKey: mapped.key,
    gestureLabel: mapped.label,
    indexAngleDeg: Math.round(angle),
    ratioToPalm: Number(indexVec.ratioToPalm.toFixed(2)),
    heuristicScore: buildHeuristicScore(clarity),
  };
}

/**
 * Detecta poses auxiliares compartidas entre Modo 2 manos (mano derecha) y Modo 1 mano.
 */
function detectAuxiliaryPose(landmarks, fingers, pinchRatio, cfg, previousState) {
  const wasPinch = previousState?.lastGestureKey === "AUX_PINCH_LIGHTS";
  const effectivePinchLimit = wasPinch ? cfg.pinchThreshold + cfg.pinchHysteresis : cfg.pinchThreshold;

  // 1. Pinza 👌 -> 9 · Luces (4-8 juntos + medio, anular, meñique extendidos)
  if (
    pinchRatio !== null &&
    pinchRatio < effectivePinchLimit &&
    fingers.middle &&
    fingers.ring &&
    fingers.pinky
  ) {
    const score = clamp(1 - pinchRatio / Math.max(effectivePinchLimit * 1.35, 0.1), 0.65, 0.99);
    return {
      status: "COMMAND",
      physicalCode: 9,
      gestureKey: "AUX_PINCH_LIGHTS",
      gestureLabel: "Pinza 👌 · Luces",
      heuristicScore: buildHeuristicScore(score),
    };
  }

  // 2. Shaka 🤙 -> 10 · Sonido (solo pulgar + meñique)
  if (fingers.thumb && fingers.pinky && !fingers.index && !fingers.middle && !fingers.ring) {
    return {
      status: "COMMAND",
      physicalCode: 10,
      gestureKey: "AUX_SHAKA_SOUND",
      gestureLabel: "Shaka 🤙 · Sonido",
      heuristicScore: buildHeuristicScore(0.92),
    };
  }

  // 3. Rock 🤘 -> 11 · Demo fábrica (solo índice + meñique)
  if (!fingers.thumb && fingers.index && !fingers.middle && !fingers.ring && fingers.pinky) {
    return {
      status: "COMMAND",
      physicalCode: 11,
      gestureKey: "AUX_ROCK_DEMO",
      gestureLabel: "Rock 🤘 · Demo fábrica",
      heuristicScore: buildHeuristicScore(0.92),
    };
  }

  // 4. Pulgar arriba 👍 (13) / abajo 👎 (14) (solo pulgar extendido)
  if (fingers.thumb && !fingers.index && !fingers.middle && !fingers.ring && !fingers.pinky) {
    const thumbVec = computeThumbVector(landmarks, cfg.mirrorView);
    const angleFromUp = Math.abs(thumbVec.angleDeg);
    const angleFromDown = 180 - Math.abs(thumbVec.angleDeg);

    if (angleFromUp <= cfg.thumbVerticalMaxDeg) {
      return {
        status: "COMMAND",
        physicalCode: 13,
        gestureKey: "AUX_THUMB_UP_POWER_ON",
        gestureLabel: "Pulgar arriba 👍 · Encender",
        heuristicScore: buildHeuristicScore(1 - angleFromUp / (cfg.thumbVerticalMaxDeg * 1.4)),
      };
    }

    if (angleFromDown <= cfg.thumbVerticalMaxDeg) {
      return {
        status: "COMMAND",
        physicalCode: 14,
        gestureKey: "AUX_THUMB_DOWN_POWER_OFF",
        gestureLabel: "Pulgar abajo 👎 · Apagar",
        heuristicScore: buildHeuristicScore(1 - angleFromDown / (cfg.thumbVerticalMaxDeg * 1.4)),
      };
    }

    return {
      status: "AMBIGUOUS",
      physicalCode: null,
      gestureKey: "AMBIGUOUS_THUMB_ORIENTATION",
      gestureLabel: "Pulgar lateral (ambiguo)",
      heuristicScore: buildHeuristicScore(0.4),
    };
  }

  return null;
}

/**
 * Evalua una sola mano bajo el rol asignado ("LEFT_JOYSTICK", "RIGHT_CRANE", "SINGLE_HAND").
 */
function evaluateSingleHand(hand, role, cfg, calibration, previousState, catalogAvailability) {
  const { landmarks, handedness = "Unknown", handednessScore = null } = hand;
  const fingers = computeFingerStates(landmarks, cfg);
  const palmVector09 = computePalmVector(landmarks, cfg.mirrorView);
  const indexVec = computeIndexVector(landmarks, cfg.mirrorView);
  const pinchRatioRaw = computePinchRatio(landmarks);
  const pinchRatio = pinchRatioRaw !== null ? Number(pinchRatioRaw.toFixed(3)) : null;

  const baseTelemetry = {
    handedness,
    handednessScore: Number.isFinite(handednessScore) ? Number(handednessScore.toFixed(3)) : null,
    role,
    fingers,
    pinchRatio,
    indexAngleDeg: Math.round(indexVec.angleDeg),
    palmVector09: {
      dx: Number(palmVector09.dx.toFixed(3)),
      dy: Number(palmVector09.dy.toFixed(3)),
      length: Number(palmVector09.length.toFixed(3)),
      angleDeg: Math.round(palmVector09.angleDeg),
    },
  };

  // Puño cerrado (0 dedos extendidos)
  if (fingers.extendedCount === 0) {
    return {
      ...baseTelemetry,
      status: "FIST",
      physicalCode: role === "SINGLE_HAND" ? 12 : null,
      gestureKey: "FIST",
      gestureLabel: role === "SINGLE_HAND" ? "Puño cerrado ✊ · DETENER" : "Puño cerrado ✊",
      heuristicScore: buildHeuristicScore(0.95),
      sector: null,
    };
  }

  if (role === "LEFT_JOYSTICK") {
    // Palma abierta / neutral (4 o 5 dedos)
    if (fingers.nonThumbCount >= 4 || (fingers.middle && fingers.ring && fingers.pinky)) {
      return {
        ...baseTelemetry,
        status: "NEUTRO",
        physicalCode: null,
        gestureKey: "LEFT_OPEN_NEUTRAL",
        gestureLabel: "Mano izquierda neutral",
        heuristicScore: buildHeuristicScore(0.9),
        sector: null,
      };
    }

    // Solo indice extendido (medio, anular, menique doblados) -> Joystick 5 -> 8
    if (fingers.index && !fingers.middle && !fingers.ring && !fingers.pinky) {
      const dir = classifyIndexDirection(
        landmarks,
        cfg,
        calibration,
        previousState?.lastSector ?? null,
        catalogAvailability
      );
      if (dir.sector === "DEADZONE") {
        return {
          ...baseTelemetry,
          status: "NEUTRO",
          physicalCode: null,
          gestureKey: dir.gestureKey,
          gestureLabel: dir.gestureLabel,
          heuristicScore: dir.heuristicScore,
          sector: "DEADZONE",
        };
      }
      return {
        ...baseTelemetry,
        status: "COMMAND",
        physicalCode: dir.physicalCode,
        gestureKey: dir.gestureKey,
        gestureLabel: dir.gestureLabel,
        heuristicScore: dir.heuristicScore,
        sector: dir.sector,
      };
    }

    return {
      ...baseTelemetry,
      status: "AMBIGUOUS",
      physicalCode: null,
      gestureKey: "LEFT_AMBIGUOUS",
      gestureLabel: "Mano izquierda ambigua",
      heuristicScore: buildHeuristicScore(0.35),
      sector: null,
    };
  }

  // Para RIGHT_CRANE y SINGLE_HAND: evaluar auxiliares primero (evita colision 👌 con conteo 3-4)
  const aux = detectAuxiliaryPose(landmarks, fingers, pinchRatioRaw, cfg, previousState);
  if (aux) {
    return {
      ...baseTelemetry,
      ...aux,
      sector: null,
    };
  }

  if (role === "RIGHT_CRANE") {
    // 5 dedos abiertos en mano derecha -> Neutro
    if (fingers.thumb && fingers.index && fingers.middle && fingers.ring && fingers.pinky) {
      return {
        ...baseTelemetry,
        status: "NEUTRO",
        physicalCode: null,
        gestureKey: "RIGHT_OPEN_NEUTRAL",
        gestureLabel: "Mano derecha neutral (5 dedos)",
        heuristicScore: buildHeuristicScore(0.9),
        sector: null,
      };
    }

    // Conteo 1-4 dedos (pulgar doblado, dedos contiguos desde indice)
    if (!fingers.thumb && fingers.index && !fingers.middle && !fingers.ring && !fingers.pinky) {
      return {
        ...baseTelemetry,
        status: "COMMAND",
        physicalCode: 5,
        gestureKey: "RIGHT_COUNT_1_UP",
        gestureLabel: "1 dedo (der.) · Alzar pala",
        heuristicScore: buildHeuristicScore(0.91),
        sector: null,
      };
    }
    if (!fingers.thumb && fingers.index && fingers.middle && !fingers.ring && !fingers.pinky) {
      return {
        ...baseTelemetry,
        status: "COMMAND",
        physicalCode: 6,
        gestureKey: "RIGHT_COUNT_2_DOWN",
        gestureLabel: "2 dedos ✌️ (der.) · Bajar pala",
        heuristicScore: buildHeuristicScore(0.91),
        sector: null,
      };
    }
    if (!fingers.thumb && fingers.index && fingers.middle && fingers.ring && !fingers.pinky) {
      return {
        ...baseTelemetry,
        status: "COMMAND",
        physicalCode: 3,
        gestureKey: "RIGHT_COUNT_3_ROT_RIGHT",
        gestureLabel: "3 dedos (der.) · Girar derecha",
        heuristicScore: buildHeuristicScore(0.9),
        sector: null,
      };
    }
    if (!fingers.thumb && fingers.index && fingers.middle && fingers.ring && fingers.pinky) {
      return {
        ...baseTelemetry,
        status: "COMMAND",
        physicalCode: 4,
        gestureKey: "RIGHT_COUNT_4_ROT_LEFT",
        gestureLabel: "4 dedos (der.) · Girar izquierda",
        heuristicScore: buildHeuristicScore(0.9),
        sector: null,
      };
    }

    return {
      ...baseTelemetry,
      status: "AMBIGUOUS",
      physicalCode: null,
      gestureKey: "RIGHT_AMBIGUOUS",
      gestureLabel: "Mano derecha ambigua",
      heuristicScore: buildHeuristicScore(0.35),
      sector: null,
    };
  }

  // SINGLE_HAND (Modo 1 mano): indice = joystick; 2-5 dedos = movimientos de grua/giro
  if (!fingers.thumb && fingers.index && !fingers.middle && !fingers.ring && !fingers.pinky) {
    const dir = classifyIndexDirection(
      landmarks,
      cfg,
      calibration,
      previousState?.lastSector ?? null,
      catalogAvailability
    );
    if (dir.sector === "DEADZONE") {
      return {
        ...baseTelemetry,
        status: "NEUTRO",
        physicalCode: null,
        gestureKey: dir.gestureKey,
        gestureLabel: dir.gestureLabel,
        heuristicScore: dir.heuristicScore,
        sector: "DEADZONE",
      };
    }
    return {
      ...baseTelemetry,
      status: "COMMAND",
      physicalCode: dir.physicalCode,
      gestureKey: dir.gestureKey,
      gestureLabel: dir.gestureLabel,
      heuristicScore: dir.heuristicScore,
      sector: dir.sector,
    };
  }

  if (!fingers.thumb && fingers.index && fingers.middle && !fingers.ring && !fingers.pinky) {
    return {
      ...baseTelemetry,
      status: "COMMAND",
      physicalCode: 5,
      gestureKey: "SINGLE_COUNT_2_UP",
      gestureLabel: "2 dedos ✌️ · Alzar pala",
      heuristicScore: buildHeuristicScore(0.91),
      sector: null,
    };
  }
  if (!fingers.thumb && fingers.index && fingers.middle && fingers.ring && !fingers.pinky) {
    return {
      ...baseTelemetry,
      status: "COMMAND",
      physicalCode: 6,
      gestureKey: "SINGLE_COUNT_3_DOWN",
      gestureLabel: "3 dedos · Bajar pala",
      heuristicScore: buildHeuristicScore(0.9),
      sector: null,
    };
  }
  if (!fingers.thumb && fingers.index && fingers.middle && fingers.ring && fingers.pinky) {
    return {
      ...baseTelemetry,
      status: "COMMAND",
      physicalCode: 3,
      gestureKey: "SINGLE_COUNT_4_ROT_RIGHT",
      gestureLabel: "4 dedos · Girar derecha",
      heuristicScore: buildHeuristicScore(0.9),
      sector: null,
    };
  }
  if (fingers.thumb && fingers.index && fingers.middle && fingers.ring && fingers.pinky) {
    return {
      ...baseTelemetry,
      status: "COMMAND",
      physicalCode: 4,
      gestureKey: "SINGLE_COUNT_5_ROT_LEFT",
      gestureLabel: "5 dedos 🖐️ · Girar izquierda",
      heuristicScore: buildHeuristicScore(0.9),
      sector: null,
    };
  }

  return {
    ...baseTelemetry,
    status: "AMBIGUOUS",
    physicalCode: null,
    gestureKey: "SINGLE_AMBIGUOUS",
    gestureLabel: "Gesto ambiguo",
    heuristicScore: buildHeuristicScore(0.35),
    sector: null,
  };
}

/**
 * Evalua los landmarks detectados en un frame y devuelve el gesto candidato + telemetria geometrica.
 *
 * @param {Object} params
 * @param {Array<{landmarks: Array, handedness: "Left"|"Right", handednessScore?: number}>} params.hands
 * @param {"two_hands"|"one_hand"} [params.mode="two_hands"]
 * @param {Object} [params.config]
 * @param {Object|null} [params.calibration]
 * @param {Object|null} [params.previousState]
 * @param {Map|Object|null} [params.catalogAvailability]
 */
export function evaluateGestures({
  hands = [],
  mode = "two_hands",
  config = {},
  calibration = null,
  previousState = null,
  catalogAvailability = null,
} = {}) {
  const cfg = { ...DEFAULT_GESTURE_CONFIG, ...config };
  const validHands = Array.isArray(hands) ? hands.filter((h) => h && isValidLandmarks(h.landmarks)) : [];

  if (validHands.length === 0) {
    return {
      mode,
      status: "NO_HAND",
      physicalCode: null,
      gestureKey: "NO_HAND",
      gestureLabel: "Sin mano detectada",
      immediate: false,
      isEmergency: false,
      isConflict: false,
      heuristicScore: buildHeuristicScore(0),
      handednessSummary: "Sin detección",
      metrics: {
        pinchRatio: null,
        indexAngleDeg: null,
        palmVector09: null,
      },
      handEvaluations: [],
      nextState: { lastSector: null, lastGestureKey: "NO_HAND" },
    };
  }

  if (mode === "one_hand") {
    const evals = validHands.map((hand) =>
      evaluateSingleHand(hand, "SINGLE_HAND", cfg, calibration, previousState, catalogAvailability)
    );

    // Si hay dos manos visibles en modo 1 mano: si alguna hace puno o hay conflicto activo -> DETENER inmediato
    const activeCommands = evals.filter((e) => e.status === "COMMAND");
    const fists = evals.filter((e) => e.status === "FIST");

    if (fists.length > 0) {
      const primary = fists[0];
      return {
        mode,
        status: "STOP_IMMEDIATE",
        physicalCode: 12,
        gestureKey: "FIST_STOP",
        gestureLabel: "Puño cerrado ✊ · DETENER",
        immediate: true,
        isEmergency: true,
        isConflict: false,
        heuristicScore: primary.heuristicScore,
        handednessSummary: formatHandednessSummary(evals),
        metrics: extractPrimaryMetrics(primary),
        handEvaluations: evals,
        nextState: { lastSector: null, lastGestureKey: "FIST_STOP" },
      };
    }

    if (activeCommands.length > 1) {
      const primary = activeCommands[0];
      return {
        mode,
        status: "CONFLICT",
        physicalCode: 12,
        gestureKey: "ONE_HAND_MULTI_CONFLICT",
        gestureLabel: "Conflicto (2 manos activas en modo 1 mano) · DETENER",
        immediate: true,
        isEmergency: false,
        isConflict: true,
        heuristicScore: buildHeuristicScore(0.5),
        handednessSummary: formatHandednessSummary(evals),
        metrics: extractPrimaryMetrics(primary),
        handEvaluations: evals,
        nextState: { lastSector: null, lastGestureKey: "ONE_HAND_MULTI_CONFLICT" },
      };
    }

    const chosen = activeCommands[0] ?? evals.find((e) => e.status === "NEUTRO") ?? evals[0];
    return {
      mode,
      status: chosen.status,
      physicalCode: chosen.physicalCode,
      gestureKey: chosen.gestureKey,
      gestureLabel: chosen.gestureLabel,
      immediate: false,
      isEmergency: false,
      isConflict: false,
      heuristicScore: chosen.heuristicScore,
      handednessSummary: formatHandednessSummary(evals),
      metrics: extractPrimaryMetrics(chosen),
      handEvaluations: evals,
      nextState: {
        lastSector: chosen.sector ?? null,
        lastGestureKey: chosen.gestureKey,
      },
    };
  }

  // Modo 2 manos (predeterminado)
  const leftHand = validHands.find((h) => h.handedness === "Left") ?? null;
  const rightHand = validHands.find((h) => h.handedness === "Right") ?? null;
  const evals = [];

  if (leftHand) {
    evals.push(evaluateSingleHand(leftHand, "LEFT_JOYSTICK", cfg, calibration, previousState, catalogAvailability));
  }
  if (rightHand) {
    evals.push(evaluateSingleHand(rightHand, "RIGHT_CRANE", cfg, calibration, previousState, catalogAvailability));
  }

  // Si MediaPipe devolvio manos con lateralidad desconocida
  if (!leftHand && !rightHand && validHands.length > 0) {
    evals.push(evaluateSingleHand(validHands[0], "RIGHT_CRANE", cfg, calibration, previousState, catalogAvailability));
  }

  const leftEval = evals.find((e) => e.role === "LEFT_JOYSTICK") ?? null;
  const rightEval = evals.find((e) => e.role === "RIGHT_CRANE") ?? null;

  // Prioridad absoluta: ambas manos en puno cerrado -> 12 DETENER inmediato
  if (leftEval?.status === "FIST" && rightEval?.status === "FIST") {
    return {
      mode,
      status: "STOP_IMMEDIATE",
      physicalCode: 12,
      gestureKey: "BOTH_FISTS_STOP",
      gestureLabel: "Ambos puños cerrados ✊✊ · DETENER",
      immediate: true,
      isEmergency: true,
      isConflict: false,
      heuristicScore: buildHeuristicScore(0.98),
      handednessSummary: formatHandednessSummary(evals),
      metrics: extractPrimaryMetrics(leftEval),
      handEvaluations: evals,
      nextState: { lastSector: null, lastGestureKey: "BOTH_FISTS_STOP" },
    };
  }

  // Arbitraje de conflicto: ambas manos emiten comandos activos simultaneamente
  if (leftEval?.status === "COMMAND" && rightEval?.status === "COMMAND") {
    return {
      mode,
      status: "CONFLICT",
      physicalCode: 12,
      gestureKey: "DUAL_HAND_CONFLICT",
      gestureLabel: `Conflicto simultáneo (${leftEval.physicalCode} vs ${rightEval.physicalCode}) · DETENER`,
      immediate: true,
      isEmergency: false,
      isConflict: true,
      heuristicScore: buildHeuristicScore(0.5),
      handednessSummary: formatHandednessSummary(evals),
      metrics: extractPrimaryMetrics(leftEval),
      handEvaluations: evals,
      nextState: { lastSector: null, lastGestureKey: "DUAL_HAND_CONFLICT" },
    };
  }

  const activeCmd =
    leftEval?.status === "COMMAND"
      ? leftEval
      : rightEval?.status === "COMMAND"
      ? rightEval
      : null;

  if (activeCmd) {
    return {
      mode,
      status: "COMMAND",
      physicalCode: activeCmd.physicalCode,
      gestureKey: activeCmd.gestureKey,
      gestureLabel: activeCmd.gestureLabel,
      immediate: false,
      isEmergency: false,
      isConflict: false,
      heuristicScore: activeCmd.heuristicScore,
      handednessSummary: formatHandednessSummary(evals),
      metrics: extractPrimaryMetrics(activeCmd),
      handEvaluations: evals,
      nextState: {
        lastSector: leftEval?.sector ?? null,
        lastGestureKey: activeCmd.gestureKey,
      },
    };
  }

  const ambiguous = evals.find((e) => e.status === "AMBIGUOUS");
  if (ambiguous && !evals.some((e) => e.status === "NEUTRO")) {
    return {
      mode,
      status: "AMBIGUOUS",
      physicalCode: null,
      gestureKey: ambiguous.gestureKey,
      gestureLabel: ambiguous.gestureLabel,
      immediate: false,
      isEmergency: false,
      isConflict: false,
      heuristicScore: ambiguous.heuristicScore,
      handednessSummary: formatHandednessSummary(evals),
      metrics: extractPrimaryMetrics(ambiguous),
      handEvaluations: evals,
      nextState: { lastSector: null, lastGestureKey: ambiguous.gestureKey },
    };
  }

  const neutral = evals.find((e) => e.status === "NEUTRO" || e.status === "FIST") ?? evals[0];
  return {
    mode,
    status: "NEUTRO",
    physicalCode: null,
    gestureKey: neutral?.gestureKey ?? "NEUTRO",
    gestureLabel: neutral?.gestureLabel ?? "Postura neutral",
    immediate: false,
    isEmergency: false,
    isConflict: false,
    heuristicScore: neutral?.heuristicScore ?? buildHeuristicScore(0.85),
    handednessSummary: formatHandednessSummary(evals),
    metrics: extractPrimaryMetrics(neutral),
    handEvaluations: evals,
    nextState: { lastSector: neutral?.sector ?? null, lastGestureKey: neutral?.gestureKey ?? "NEUTRO" },
  };
}

function extractPrimaryMetrics(handEval) {
  if (!handEval) {
    return { pinchRatio: null, indexAngleDeg: null, palmVector09: null };
  }
  return {
    pinchRatio: handEval.pinchRatio,
    indexAngleDeg: handEval.indexAngleDeg,
    palmVector09: handEval.palmVector09,
  };
}

function formatHandednessSummary(evals) {
  if (!evals.length) return "Sin detección";
  return evals
    .map((e) => {
      const side = e.handedness === "Left" ? "Izquierda" : e.handedness === "Right" ? "Derecha" : "Desconocida";
      const mp = e.handednessScore !== null ? ` (MP lat.: ${(e.handednessScore * 100).toFixed(0)}%)` : "";
      return `${side}${mp}`;
    })
    .join(" · ");
}

/**
 * Devuelve la leyenda estructurada de gestos para el modo seleccionado,
 * enlazada al catalogo real y permisos del rol actual.
 */
export function getGestureLegend(mode = "two_hands", catalogMap = null, userRole = "LOCAL") {
  const twoHandsSpec = [
    { group: "Seguridad", gesture: "✊✊ Ambos puños cerrados", hand: "Ambas", physicalCode: 12, fallbackName: "Detener", timing: "Inmediato" },
    { group: "Desplazamiento (Joystick)", gesture: "☝️ Índice arriba", hand: "Izquierda", physicalCode: 1, fallbackName: "Avanzar", timing: "250 ms" },
    { group: "Desplazamiento (Joystick)", gesture: "👇 Índice abajo", hand: "Izquierda", physicalCode: 2, fallbackName: "Retroceder", timing: "250 ms" },
    { group: "Desplazamiento (Joystick)", gesture: "👈 Índice izquierda", hand: "Izquierda", physicalCode: 4, fallbackName: "Girar izquierda", timing: "250 ms" },
    { group: "Desplazamiento (Joystick)", gesture: "👉 Índice derecha", hand: "Izquierda", physicalCode: 3, fallbackName: "Girar derecha", timing: "250 ms" },
    { group: "Desplazamiento (Joystick)", gesture: "↗️ Índice diag. arriba-der.", hand: "Izquierda", physicalCode: 7, fallbackName: "Diagonal derecha", timing: "250 ms" },
    { group: "Desplazamiento (Joystick)", gesture: "↖️ Índice diag. arriba-izq.", hand: "Izquierda", physicalCode: 8, fallbackName: "Diagonal izquierda", timing: "250 ms" },
    { group: "Grúa / Giro (Conteo)", gesture: "☝️ 1 dedo (solo índice)", hand: "Derecha", physicalCode: 5, fallbackName: "Alzar pala", timing: "250 ms" },
    { group: "Grúa / Giro (Conteo)", gesture: "✌️ 2 dedos", hand: "Derecha", physicalCode: 6, fallbackName: "Bajar pala", timing: "250 ms" },
    { group: "Grúa / Giro (Conteo)", gesture: "🤟 3 dedos (índ.+med.+anul.)", hand: "Derecha", physicalCode: 3, fallbackName: "Girar derecha", timing: "250 ms" },
    { group: "Grúa / Giro (Conteo)", gesture: "🖖 4 dedos (sin pulgar)", hand: "Derecha", physicalCode: 4, fallbackName: "Girar izquierda", timing: "250 ms" },
    { group: "Auxiliares y Energía", gesture: "👌 Pinza (4–8) + 3 dedos", hand: "Derecha", physicalCode: 9, fallbackName: "Luces", timing: "250 ms" },
    { group: "Auxiliares y Energía", gesture: "🤙 Shaka (pulgar + meñique)", hand: "Derecha", physicalCode: 10, fallbackName: "Sonido", timing: "250 ms" },
    { group: "Auxiliares y Energía", gesture: "👍 Pulgar arriba", hand: "Derecha", physicalCode: 13, fallbackName: "Encender", timing: "550 ms" },
    { group: "Auxiliares y Energía", gesture: "👎 Pulgar abajo", hand: "Derecha", physicalCode: 14, fallbackName: "Apagar", timing: "550 ms" },
    { group: "Auxiliares y Energía", gesture: "🤘 Rock (índice + meñique)", hand: "Derecha", physicalCode: 11, fallbackName: "Demo fábrica", timing: "550 ms" },
  ];

  const oneHandSpec = [
    { group: "Seguridad", gesture: "✊ Puño cerrado (0 dedos)", hand: "Única", physicalCode: 12, fallbackName: "Detener", timing: "Inmediato" },
    { group: "Desplazamiento (Joystick)", gesture: "☝️ Índice arriba", hand: "Única", physicalCode: 1, fallbackName: "Avanzar", timing: "250 ms" },
    { group: "Desplazamiento (Joystick)", gesture: "👇 Índice abajo", hand: "Única", physicalCode: 2, fallbackName: "Retroceder", timing: "250 ms" },
    { group: "Desplazamiento (Joystick)", gesture: "👈 Índice izquierda", hand: "Única", physicalCode: 4, fallbackName: "Girar izquierda", timing: "250 ms" },
    { group: "Desplazamiento (Joystick)", gesture: "👉 Índice derecha", hand: "Única", physicalCode: 3, fallbackName: "Girar derecha", timing: "250 ms" },
    { group: "Desplazamiento (Joystick)", gesture: "↗️ Índice diag. arriba-der.", hand: "Única", physicalCode: 7, fallbackName: "Diagonal derecha", timing: "250 ms" },
    { group: "Desplazamiento (Joystick)", gesture: "↖️ Índice diag. arriba-izq.", hand: "Única", physicalCode: 8, fallbackName: "Diagonal izquierda", timing: "250 ms" },
    { group: "Grúa / Giro (Conteo)", gesture: "✌️ 2 dedos", hand: "Única", physicalCode: 5, fallbackName: "Alzar pala", timing: "250 ms" },
    { group: "Grúa / Giro (Conteo)", gesture: "🤟 3 dedos (índ.+med.+anul.)", hand: "Única", physicalCode: 6, fallbackName: "Bajar pala", timing: "250 ms" },
    { group: "Grúa / Giro (Conteo)", gesture: "🖖 4 dedos (sin pulgar)", hand: "Única", physicalCode: 3, fallbackName: "Girar derecha", timing: "250 ms" },
    { group: "Grúa / Giro (Conteo)", gesture: "🖐️ 5 dedos abiertos", hand: "Única", physicalCode: 4, fallbackName: "Girar izquierda", timing: "250 ms" },
    { group: "Auxiliares y Energía", gesture: "👌 Pinza (4–8) + 3 dedos", hand: "Única", physicalCode: 9, fallbackName: "Luces", timing: "250 ms" },
    { group: "Auxiliares y Energía", gesture: "🤙 Shaka (pulgar + meñique)", hand: "Única", physicalCode: 10, fallbackName: "Sonido", timing: "250 ms" },
    { group: "Auxiliares y Energía", gesture: "👍 Pulgar arriba", hand: "Única", physicalCode: 13, fallbackName: "Encender", timing: "550 ms" },
    { group: "Auxiliares y Energía", gesture: "👎 Pulgar abajo", hand: "Única", physicalCode: 14, fallbackName: "Apagar", timing: "550 ms" },
    { group: "Auxiliares y Energía", gesture: "🤘 Rock (índice + meñique)", hand: "Única", physicalCode: 11, fallbackName: "Demo fábrica", timing: "550 ms" },
  ];

  const baseList = mode === "one_hand" ? oneHandSpec : twoHandsSpec;
  const isGuest = userRole === "INVITADO";

  return baseList.map((item) => {
    const entry =
      catalogMap instanceof Map
        ? catalogMap.get(item.physicalCode)
        : catalogMap?.[item.physicalCode] ?? null;

    let availability = "Activo";
    let available = true;
    let commandName = entry?.nombre ?? item.fallbackName;
    let idComando = entry?.id_comando ?? null;

    if (entry) {
      const active = entry.activo === true || entry.activo === 1;
      const guestAllowed = entry.permitido_invitado === true || entry.permitido_invitado === 1;
      if (!active) {
        availability = "Restringido / Inactivo";
        available = false;
      } else if (isGuest && !guestAllowed) {
        availability = "Restringido / Inactivo";
        available = false;
      }
    } else if (catalogMap && ((catalogMap instanceof Map && catalogMap.size > 0) || Object.keys(catalogMap).length > 0)) {
      availability = "Restringido / Inactivo";
      available = false;
    }

    return {
      ...item,
      commandName,
      idComando,
      available,
      availabilityLabel: availability,
    };
  });
}
