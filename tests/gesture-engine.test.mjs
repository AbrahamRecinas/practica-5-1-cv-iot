import test from "node:test";
import assert from "node:assert/strict";

import {
  LANDMARK_INDEX,
  createNeutralCalibration,
  computeFingerStates,
  computePinchRatio,
  evaluateGestures,
  getGestureLegend,
} from "../js/gesture-engine.js";

/**
 * Construye 21 landmarks sinteticos realistas en espacio [0..1].
 * Por defecto mirrorView=false en los tests geometricos directos (pantalla X = raw X),
 * y tambien probamos mirrorView=true explicitamente.
 */
function buildSyntheticHand({
  wrist = { x: 0.5, y: 0.75, z: 0 },
  palmLength = 0.2,
  thumb = "curled", // "curled" | "extended" | "up" | "down" | "side" | "pinch"
  index = "curled", // "curled" | "up" | "down" | "left" | "right" | "diag_up_right" | "diag_up_left" | "deadzone" | "pinch"
  middle = "curled", // "curled" | "extended"
  ring = "curled", // "curled" | "extended"
  pinky = "curled", // "curled" | "extended"
  inverted = false,
} = {}) {
  const pts = Array.from({ length: 21 }, () => ({ x: wrist.x, y: wrist.y, z: 0 }));
  const ySign = inverted ? 1 : -1; // normal: dedos arriba (y menor); invertida: palma apunta abajo (y mayor)

  pts[LANDMARK_INDEX.WRIST] = { ...wrist };

  const makeFinger = (mcpIdx, mcpOffset, dirMode, len = palmLength * 0.95) => {
    const mcp = {
      x: wrist.x + mcpOffset.x * palmLength,
      y: wrist.y + ySign * mcpOffset.y * palmLength,
      z: 0,
    };
    pts[mcpIdx] = mcp;

    if (dirMode === "curled") {
      // Dedo doblado hacia la palma: PIP ligeramente afuera y DIP/TIP regresando hacia MCP/muneca
      pts[mcpIdx + 1] = { x: mcp.x, y: mcp.y + ySign * len * 0.25, z: -0.02 };
      pts[mcpIdx + 2] = { x: mcp.x, y: mcp.y + ySign * len * 0.05, z: -0.03 };
      pts[mcpIdx + 3] = { x: mcp.x, y: mcp.y - ySign * len * 0.12, z: -0.01 };
      return;
    }

    if (dirMode === "deadzone") {
      // Apuntando hacia la camara (z negativo, poca proyeccion XY)
      pts[mcpIdx + 1] = { x: mcp.x + 0.004, y: mcp.y - 0.004, z: -0.05 };
      pts[mcpIdx + 2] = { x: mcp.x + 0.007, y: mcp.y - 0.007, z: -0.1 };
      pts[mcpIdx + 3] = { x: mcp.x + 0.01, y: mcp.y - 0.01, z: -0.15 };
      return;
    }

    const dirVectors = {
      extended: { x: 0, y: ySign },
      up: { x: 0, y: -1 },
      down: { x: 0, y: 1 },
      right: { x: 1, y: 0 },
      left: { x: -1, y: 0 },
      diag_up_right: { x: Math.SQRT1_2, y: -Math.SQRT1_2 },
      diag_up_left: { x: -Math.SQRT1_2, y: -Math.SQRT1_2 },
    };
    const v = dirVectors[dirMode] || dirVectors.extended;

    pts[mcpIdx + 1] = { x: mcp.x + v.x * len * 0.38, y: mcp.y + v.y * len * 0.38, z: 0 };
    pts[mcpIdx + 2] = { x: mcp.x + v.x * len * 0.7, y: mcp.y + v.y * len * 0.7, z: 0 };
    pts[mcpIdx + 3] = { x: mcp.x + v.x * len, y: mcp.y + v.y * len, z: 0 };
  };

  // Posiciones base de los 4 MCPs
  makeFinger(LANDMARK_INDEX.INDEX_MCP, { x: -0.25, y: 0.95 }, index);
  makeFinger(LANDMARK_INDEX.MIDDLE_MCP, { x: 0, y: 1.0 }, middle);
  makeFinger(LANDMARK_INDEX.RING_MCP, { x: 0.25, y: 0.95 }, ring);
  makeFinger(LANDMARK_INDEX.PINKY_MCP, { x: 0.48, y: 0.85 }, pinky);

  // Pulgar (1-4)
  const cmc = { x: wrist.x - 0.22 * palmLength, y: wrist.y + ySign * 0.25 * palmLength, z: 0 };
  const tMcp = { x: wrist.x - 0.38 * palmLength, y: wrist.y + ySign * 0.5 * palmLength, z: 0 };
  pts[LANDMARK_INDEX.THUMB_CMC] = cmc;
  pts[LANDMARK_INDEX.THUMB_MCP] = tMcp;

  if (thumb === "curled") {
    pts[LANDMARK_INDEX.THUMB_IP] = { x: wrist.x - 0.12 * palmLength, y: wrist.y + ySign * 0.65 * palmLength, z: -0.02 };
    pts[LANDMARK_INDEX.THUMB_TIP] = { x: wrist.x + 0.05 * palmLength, y: wrist.y + ySign * 0.62 * palmLength, z: -0.03 };
  } else if (thumb === "extended") {
    pts[LANDMARK_INDEX.THUMB_IP] = { x: tMcp.x - 0.3 * palmLength, y: tMcp.y + ySign * 0.22 * palmLength, z: 0 };
    pts[LANDMARK_INDEX.THUMB_TIP] = { x: tMcp.x - 0.58 * palmLength, y: tMcp.y + ySign * 0.42 * palmLength, z: 0 };
  } else if (thumb === "up") {
    pts[LANDMARK_INDEX.THUMB_IP] = { x: tMcp.x, y: tMcp.y - 0.35 * palmLength, z: 0 };
    pts[LANDMARK_INDEX.THUMB_TIP] = { x: tMcp.x, y: tMcp.y - 0.72 * palmLength, z: 0 };
  } else if (thumb === "down") {
    // Muneca girada para pulgar abajo: CMC arriba-izq respecto a MCP, pulgar apunta recto hacia abajo
    pts[LANDMARK_INDEX.THUMB_CMC] = { x: wrist.x - 0.34 * palmLength, y: wrist.y - 0.72 * palmLength, z: 0 };
    pts[LANDMARK_INDEX.THUMB_MCP] = { x: wrist.x - 0.38 * palmLength, y: wrist.y - 0.5 * palmLength, z: 0 };
    pts[LANDMARK_INDEX.THUMB_IP] = { x: tMcp.x, y: tMcp.y + 0.35 * palmLength, z: 0 };
    pts[LANDMARK_INDEX.THUMB_TIP] = { x: tMcp.x, y: tMcp.y + 0.72 * palmLength, z: 0 };
  } else if (thumb === "side") {
    pts[LANDMARK_INDEX.THUMB_IP] = { x: tMcp.x - 0.35 * palmLength, y: tMcp.y - 0.05 * palmLength, z: 0 };
    pts[LANDMARK_INDEX.THUMB_TIP] = { x: tMcp.x - 0.72 * palmLength, y: tMcp.y - 0.08 * palmLength, z: 0 };
  } else if (thumb === "pinch") {
    // Punta del pulgar toca punta del indice
    const target = { x: wrist.x - 0.25 * palmLength, y: wrist.y + ySign * 1.45 * palmLength, z: 0 };
    pts[LANDMARK_INDEX.THUMB_IP] = { x: (tMcp.x + target.x) / 2, y: (tMcp.y + target.y) / 2, z: 0 };
    pts[LANDMARK_INDEX.THUMB_TIP] = { ...target };
    pts[LANDMARK_INDEX.INDEX_PIP] = { x: wrist.x - 0.32 * palmLength, y: wrist.y + ySign * 1.25 * palmLength, z: 0 };
    pts[LANDMARK_INDEX.INDEX_DIP] = { x: wrist.x - 0.28 * palmLength, y: wrist.y + ySign * 1.38 * palmLength, z: 0 };
    pts[LANDMARK_INDEX.INDEX_TIP] = { x: target.x + 0.015 * palmLength, y: target.y, z: 0 };
  }

  return pts;
}

const NON_MIRROR_CFG = { mirrorView: false };

test("Modo 2 manos: mano izquierda indice direccional arriba, abajo (incluyendo mano invertida), izquierda, derecha y diagonales", () => {
  const cases = [
    { dir: "up", inverted: false, code: 1 },
    { dir: "down", inverted: false, code: 2 },
    { dir: "down", inverted: true, code: 2 },
    { dir: "right", inverted: false, code: 3 },
    { dir: "left", inverted: false, code: 4 },
    { dir: "diag_up_right", inverted: false, code: 7 },
    { dir: "diag_up_left", inverted: false, code: 8 },
  ];

  for (const tc of cases) {
    const lm = buildSyntheticHand({ index: tc.dir, inverted: tc.inverted });
    const res = evaluateGestures({
      hands: [{ landmarks: lm, handedness: "Left", handednessScore: 0.94 }],
      mode: "two_hands",
      config: NON_MIRROR_CFG,
    });
    assert.equal(res.status, "COMMAND", `Fallo en direccion ${tc.dir} (inverted=${tc.inverted})`);
    assert.equal(res.physicalCode, tc.code);
    assert.match(res.heuristicScore.label, /Score heurístico/i);
    assert.match(res.handednessSummary, /MP lat\.: 94%/);
  }
});

test("Vista espejo: invierte correctamente eje X del vector 5->8", () => {
  // En raw image, apuntar a la derecha (+x) en vista espejo representa izquierda en pantalla (-x) -> codigo 4
  const lm = buildSyntheticHand({ index: "right" });
  const res = evaluateGestures({
    hands: [{ landmarks: lm, handedness: "Left", handednessScore: 0.9 }],
    mode: "two_hands",
    config: { mirrorView: true },
  });
  assert.equal(res.physicalCode, 4);
});

test("Zona muerta e histeresis angular en joystick del indice", () => {
  const deadzoneLm = buildSyntheticHand({ index: "deadzone" });
  const dzRes = evaluateGestures({
    hands: [{ landmarks: deadzoneLm, handedness: "Left", handednessScore: 0.9 }],
    mode: "two_hands",
    config: NON_MIRROR_CFG,
  });
  assert.equal(dzRes.status, "NEUTRO");
  assert.equal(dzRes.physicalCode, null);

  // Histeresis: limite nominal UP vs DIAG_UP_RIGHT es 22.5 deg; con sector previo UP y +6 deg histeresis, 25 deg permanece en UP (1)
  const slightlyTilted = buildSyntheticHand({ index: "up" });
  const mcp = slightlyTilted[LANDMARK_INDEX.INDEX_MCP];
  const rad = (25 * Math.PI) / 180;
  const len = 0.19;
  const vx = Math.sin(rad);
  const vy = -Math.cos(rad);
  slightlyTilted[LANDMARK_INDEX.INDEX_PIP] = { x: mcp.x + vx * len * 0.38, y: mcp.y + vy * len * 0.38, z: 0 };
  slightlyTilted[LANDMARK_INDEX.INDEX_DIP] = { x: mcp.x + vx * len * 0.7, y: mcp.y + vy * len * 0.7, z: 0 };
  slightlyTilted[LANDMARK_INDEX.INDEX_TIP] = { x: mcp.x + vx * len, y: mcp.y + vy * len, z: 0 };

  const withHyst = evaluateGestures({
    hands: [{ landmarks: slightlyTilted, handedness: "Left" }],
    mode: "two_hands",
    config: { ...NON_MIRROR_CFG, sectorHysteresisDeg: 6 },
    previousState: { lastSector: "UP", lastGestureKey: "JOY_UP" },
  });
  assert.equal(withHyst.physicalCode, 1);

  const withoutPrev = evaluateGestures({
    hands: [{ landmarks: slightlyTilted, handedness: "Left" }],
    mode: "two_hands",
    config: { ...NON_MIRROR_CFG, sectorHysteresisDeg: 6 },
    previousState: null,
  });
  assert.equal(withoutPrev.physicalCode, 7);
});

test("Modo 2 manos: conteo 1-4 dedos en mano derecha y poses auxiliares sin falsos positivos", () => {
  const rightCountCases = [
    { name: "1 dedo", opts: { index: "extended" }, code: 5 },
    { name: "2 dedos", opts: { index: "extended", middle: "extended" }, code: 6 },
    { name: "3 dedos", opts: { index: "extended", middle: "extended", ring: "extended" }, code: 3 },
    { name: "4 dedos", opts: { index: "extended", middle: "extended", ring: "extended", pinky: "extended" }, code: 4 },
    { name: "Pinza OK (9)", opts: { thumb: "pinch", index: "pinch", middle: "extended", ring: "extended", pinky: "extended" }, code: 9 },
    { name: "Shaka (10)", opts: { thumb: "extended", pinky: "extended" }, code: 10 },
    { name: "Pulgar arriba (13)", opts: { thumb: "up" }, code: 13 },
    { name: "Pulgar abajo (14)", opts: { thumb: "down" }, code: 14 },
    { name: "Rock (11)", opts: { index: "extended", pinky: "extended" }, code: 11 },
  ];

  for (const tc of rightCountCases) {
    const lm = buildSyntheticHand(tc.opts);
    const res = evaluateGestures({
      hands: [{ landmarks: lm, handedness: "Right", handednessScore: 0.91 }],
      mode: "two_hands",
      config: NON_MIRROR_CFG,
    });
    assert.equal(res.status, "COMMAND", `Fallo en ${tc.name}: status=${res.status}`);
    assert.equal(res.physicalCode, tc.code, `Codigo esperado ${tc.code} en ${tc.name}`);
  }

  // 5 dedos abiertos en mano derecha -> NEUTRO
  const openRight = buildSyntheticHand({
    thumb: "extended",
    index: "extended",
    middle: "extended",
    ring: "extended",
    pinky: "extended",
  });
  const openRes = evaluateGestures({
    hands: [{ landmarks: openRight, handedness: "Right" }],
    mode: "two_hands",
    config: NON_MIRROR_CFG,
  });
  assert.equal(openRes.status, "NEUTRO");
});

test("Modo 1 mano: indice es joystick, conteo 2-5 dedos son movimientos de grua/giro y puno cierra inmediato", () => {
  const oneHandCases = [
    { name: "Puno (12 inmediato)", opts: {}, expectedStatus: "STOP_IMMEDIATE", code: 12, immediate: true },
    { name: "Indice arriba (1)", opts: { index: "up" }, expectedStatus: "COMMAND", code: 1, immediate: false },
    { name: "2 dedos (5 Alzar pala)", opts: { index: "extended", middle: "extended" }, expectedStatus: "COMMAND", code: 5, immediate: false },
    { name: "3 dedos (6 Bajar pala)", opts: { index: "extended", middle: "extended", ring: "extended" }, expectedStatus: "COMMAND", code: 6, immediate: false },
    { name: "4 dedos (3 Girar derecha)", opts: { index: "extended", middle: "extended", ring: "extended", pinky: "extended" }, expectedStatus: "COMMAND", code: 3, immediate: false },
    { name: "5 dedos (4 Girar izquierda)", opts: { thumb: "extended", index: "extended", middle: "extended", ring: "extended", pinky: "extended" }, expectedStatus: "COMMAND", code: 4, immediate: false },
    { name: "Pinza OK (9)", opts: { thumb: "pinch", index: "pinch", middle: "extended", ring: "extended", pinky: "extended" }, expectedStatus: "COMMAND", code: 9, immediate: false },
    { name: "Shaka (10)", opts: { thumb: "extended", pinky: "extended" }, expectedStatus: "COMMAND", code: 10, immediate: false },
    { name: "Pulgar arriba (13)", opts: { thumb: "up" }, expectedStatus: "COMMAND", code: 13, immediate: false },
    { name: "Pulgar abajo (14)", opts: { thumb: "down" }, expectedStatus: "COMMAND", code: 14, immediate: false },
    { name: "Rock (11)", opts: { index: "extended", pinky: "extended" }, expectedStatus: "COMMAND", code: 11, immediate: false },
  ];

  for (const tc of oneHandCases) {
    const lm = buildSyntheticHand(tc.opts);
    const res = evaluateGestures({
      hands: [{ landmarks: lm, handedness: "Right" }],
      mode: "one_hand",
      config: NON_MIRROR_CFG,
    });
    assert.equal(res.status, tc.expectedStatus, `Fallo status en ${tc.name}`);
    assert.equal(res.physicalCode, tc.code, `Fallo code en ${tc.name}`);
    assert.equal(res.immediate, tc.immediate);
  }
});

test("Modo 2 manos: ambos punos -> 12 inmediato; conflicto simultaneo -> 12 inmediato", () => {
  const fistL = buildSyntheticHand({});
  const fistR = buildSyntheticHand({});
  const bothFists = evaluateGestures({
    hands: [
      { landmarks: fistL, handedness: "Left" },
      { landmarks: fistR, handedness: "Right" },
    ],
    mode: "two_hands",
    config: NON_MIRROR_CFG,
  });
  assert.equal(bothFists.status, "STOP_IMMEDIATE");
  assert.equal(bothFists.physicalCode, 12);
  assert.equal(bothFists.immediate, true);

  const leftActive = buildSyntheticHand({ index: "up" }); // 1
  const rightActive = buildSyntheticHand({ index: "extended", middle: "extended" }); // 6
  const conflict = evaluateGestures({
    hands: [
      { landmarks: leftActive, handedness: "Left" },
      { landmarks: rightActive, handedness: "Right" },
    ],
    mode: "two_hands",
    config: NON_MIRROR_CFG,
  });
  assert.equal(conflict.status, "CONFLICT");
  assert.equal(conflict.physicalCode, 12);
  assert.equal(conflict.immediate, true);
  assert.equal(conflict.isConflict, true);
});

test("Gesto ambiguo (pulgar lateral o combinacion invalida) y mano invertida conservan estados correctos", () => {
  const sideThumb = buildSyntheticHand({ thumb: "side" });
  const ambRes = evaluateGestures({
    hands: [{ landmarks: sideThumb, handedness: "Right" }],
    mode: "two_hands",
    config: NON_MIRROR_CFG,
  });
  assert.equal(ambRes.status, "AMBIGUOUS");
  assert.equal(ambRes.physicalCode, null);

  // Mano invertida con 2 dedos (debe seguir detectando 2 dedos extendidos)
  const invertedTwo = buildSyntheticHand({ index: "extended", middle: "extended", inverted: true });
  const states = computeFingerStates(invertedTwo);
  assert.equal(states.index, true);
  assert.equal(states.middle, true);
  assert.equal(states.nonThumbCount, 2);

  // Calibracion neutral y pinch ratio
  const openLm = buildSyntheticHand({ thumb: "extended", index: "extended", middle: "extended", ring: "extended", pinky: "extended" });
  const cal = createNeutralCalibration(openLm, { mirrorView: false, handedness: "Left" });
  assert.ok(cal.palmLength > 0.1);
  assert.ok(computePinchRatio(openLm) > 0.4);
});

test("Leyenda dinamica refleja modo y restricciones de INVITADO", () => {
  const catalog = new Map([
    [1, { id_comando: 1, codigo_fisico: 1, nombre: "Avanzar", activo: 1, permitido_invitado: 1 }],
    [12, { id_comando: 12, codigo_fisico: 12, nombre: "Detener", activo: 1, permitido_invitado: 1 }],
    [13, { id_comando: 13, codigo_fisico: 13, nombre: "Encender", activo: 1, permitido_invitado: 0 }],
    [14, { id_comando: 14, codigo_fisico: 14, nombre: "Apagar", activo: 0, permitido_invitado: 0 }],
  ]);

  const legendGuest = getGestureLegend("one_hand", catalog, "INVITADO");
  const encender = legendGuest.find((x) => x.physicalCode === 13);
  const apagar = legendGuest.find((x) => x.physicalCode === 14);
  const avanzar = legendGuest.find((x) => x.physicalCode === 1);
  assert.equal(encender.available, false);
  assert.equal(encender.availabilityLabel, "Restringido / Inactivo");
  assert.equal(apagar.available, false);
  assert.equal(avanzar.available, true);
});
