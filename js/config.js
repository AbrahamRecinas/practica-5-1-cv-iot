/**
 * Configuracion centralizada del laboratorio CV IoT (practica-5-1-cv-iot).
 * No contiene secretos, credenciales, tokens JWT ni claves de dispositivo.
 */

export const APP_CONFIG = Object.freeze({
  appName: "CV Lab · Grúa RC IoT",
  appSubtitle: "Práctica 5.1 · Visión por Computadora para IoT",
  footerCredit: "Desarrollado por Abraham Falcon Recinas · Práctica 5.1 Visión por Computadora IoT · 2026",

  // Infraestructura AWS en produccion (HTTPS / WSS)
  apiBaseUrl: "https://grua-abraham.duckdns.org",
  wsBaseUrl: "wss://grua-abraham.duckdns.org",
  // Ruta WSS configurable en la UI porque OpenAPI 3.1 no exporta rutas @app.websocket
  wsPathTemplate: "/ws/dispositivo/{id_vehiculo}",
  wsTokenQueryParam: "token",

  defaultVehicleId: 1,
  defaultVehicleModel: "MOD-GRUA-12F",
  httpTimeoutMs: 12000,
  healthPollMs: 15000,
  wsReconnectMaxAttempts: 5,
  wsReconnectBaseMs: 1000,
  wsReconnectMaxMs: 16000,
  consoleMaxEntries: 80,

  // Versiones fijadas compatibles entre libreria ESM, WASM y modelo .task
  mediapipe: Object.freeze({
    version: "0.10.14",
    bundleUrl: "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs",
    wasmBaseUrl: "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm",
    handLandmarkerModelUrl:
      "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
    numHands: 2,
    minHandDetectionConfidence: 0.55,
    minHandPresenceConfidence: 0.55,
    minTrackingConfidence: 0.55,
  }),

  // Configuracion por defecto de vision y modos
  defaultGestureMode: "two_hands", // "two_hands" | "one_hand"
  defaultMirrorView: true,
  defaultSwapMpHandedness: false, // Activar solo si el driver de cámara entrega el stream pre-espejado
  defaultMaxFps: 30,

  // Temporizadores de seguridad (ajustables en UI)
  timings: Object.freeze({
    confirmMs: 250,
    criticalConfirmMs: 550,
    lossTimeoutMs: 200,
  }),

  // Umbrales geometricos por defecto (ajustables en UI)
  thresholds: Object.freeze({
    pinchThreshold: 0.42,
    pinchHysteresis: 0.08,
    joystickDeadzoneRatio: 0.25,
    sectorHysteresisDeg: 6,
    diagonalEnabled: true,
    fingerExtendAngleDeg: 140,
    fingerCurlAngleDeg: 122,
    thumbExtendAngleDeg: 142,
    thumbVerticalMaxDeg: 42,
    maxCalibrationRollOffsetDeg: 25,
  }),

  stopPhysicalCode: 12,
  criticalPhysicalCodes: Object.freeze([11, 13, 14]),
});

/**
 * Codigos fisicos reales de referencia para MOD-GRUA-12F obtenidos de GET /api/public/modelos.
 * En modo LOCAL sirven como referencia de etiqueta; en modo ARMADO siempre se usa el catalogo
 * autenticado de GET /api/vehiculos/{id}/comandos para resolver id_comando real y permisos.
 */
export const MOD_GRUA_12F_REFERENCE = Object.freeze([
  { codigo_fisico: 1, nombre: "Avanzar", descripcion: "Desplazamiento hacia adelante", permite_temporizado: 1, permitido_invitado: 1, activo: 1 },
  { codigo_fisico: 2, nombre: "Retroceder", descripcion: "Desplazamiento hacia atrás", permite_temporizado: 1, permitido_invitado: 1, activo: 1 },
  { codigo_fisico: 3, nombre: "Girar derecha", descripcion: "Rotación de plataforma a la derecha", permite_temporizado: 1, permitido_invitado: 1, activo: 1 },
  { codigo_fisico: 4, nombre: "Girar izquierda", descripcion: "Rotación de plataforma a la izquierda", permite_temporizado: 1, permitido_invitado: 1, activo: 1 },
  { codigo_fisico: 5, nombre: "Alzar pala", descripcion: "Elevación del brazo / pala mecánica", permite_temporizado: 1, permitido_invitado: 1, activo: 1 },
  { codigo_fisico: 6, nombre: "Bajar pala", descripcion: "Descenso del brazo / pala mecánica", permite_temporizado: 1, permitido_invitado: 1, activo: 1 },
  { codigo_fisico: 7, nombre: "Diagonal derecha", descripcion: "Avance en diagonal hacia la derecha", permite_temporizado: 1, permitido_invitado: 1, activo: 1 },
  { codigo_fisico: 8, nombre: "Diagonal izquierda", descripcion: "Avance en diagonal hacia la izquierda", permite_temporizado: 1, permitido_invitado: 1, activo: 1 },
  { codigo_fisico: 9, nombre: "Luces", descripcion: "Activación/desactivación de luces LED", permite_temporizado: 0, permitido_invitado: 1, activo: 1 },
  { codigo_fisico: 10, nombre: "Sonido", descripcion: "Activación de claxon / sonido", permite_temporizado: 0, permitido_invitado: 1, activo: 1 },
  { codigo_fisico: 11, nombre: "Demo fábrica", descripcion: "Disparo de rutina de demostración fábrica", permite_temporizado: 0, permitido_invitado: 0, activo: 1 },
  { codigo_fisico: 12, nombre: "Detener", descripcion: "Paro general de emergencia (prioridad abs)", permite_temporizado: 0, permitido_invitado: 1, activo: 1 },
  { codigo_fisico: 13, nombre: "Encender", descripcion: "Encendido principal de electrónica", permite_temporizado: 0, permitido_invitado: 0, activo: 1 },
  { codigo_fisico: 14, nombre: "Apagar", descripcion: "Apagado principal de electrónica", permite_temporizado: 0, permitido_invitado: 0, activo: 1 },
]);
