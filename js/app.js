/**
 * Orquestador principal de la aplicacion CV Lab (practica-5-1-cv-iot)
 * y adaptador reutilizable para la futura integracion en CONTROL.
 */

import { APP_CONFIG, MOD_GRUA_12F_REFERENCE } from "./config.js";
import {
  DEFAULT_GESTURE_CONFIG,
  createNeutralCalibration,
  evaluateGestures,
  getGestureLegend,
} from "./gesture-engine.js";
import { createCommandController } from "./command-controller.js";
import { createCameraManager } from "./camera.js";
import { createHandTracker } from "./hand-tracker.js";
import { createApiClient } from "./api-client.js";
import { createWsClient } from "./ws-client.js";
import { createUiManager } from "./ui.js";

/**
 * Adaptador desacoplado de comandos disenado para reutilizarse dentro de CONTROL
 * (ej. al alternar selector exclusivo Joystick vs CV sin duplicar contratos REST).
 */
export function createControlCommandAdapter({ apiClient, getVehicleId }) {
  return {
    async sendCommand(payload) {
      const vehicleId = typeof getVehicleId === "function" ? getVehicleId() : APP_CONFIG.defaultVehicleId;
      return apiClient.sendMovement(vehicleId, payload.id_comando, Boolean(payload.es_emergencia));
    },
    async sendEmergencyStop(stopIdComando) {
      const vehicleId = typeof getVehicleId === "function" ? getVehicleId() : APP_CONFIG.defaultVehicleId;
      return apiClient.sendMovement(vehicleId, stopIdComando, true);
    },
  };
}

function initApp() {
  const ui = createUiManager({ maxConsoleEntries: APP_CONFIG.consoleMaxEntries });

  let vehicleId = APP_CONFIG.defaultVehicleId;
  let currentUser = null;
  let activeCatalogList = [...MOD_GRUA_12F_REFERENCE];
  let catalogMap = buildCatalogMap(activeCatalogList);
  let gestureConfig = {
    ...DEFAULT_GESTURE_CONFIG,
    mirrorView: APP_CONFIG.defaultMirrorView,
    pinchThreshold: APP_CONFIG.thresholds.pinchThreshold,
    pinchHysteresis: APP_CONFIG.thresholds.pinchHysteresis,
    joystickDeadzoneRatio: APP_CONFIG.thresholds.joystickDeadzoneRatio,
    sectorHysteresisDeg: APP_CONFIG.thresholds.sectorHysteresisDeg,
    diagonalEnabled: APP_CONFIG.thresholds.diagonalEnabled,
  };
  let calibration = null;
  let prevEvalState = null;
  let latestHands = [];
  let pendingCalibration = false;
  let healthIntervalId = null;

  const apiClient = createApiClient({
    baseUrl: APP_CONFIG.apiBaseUrl,
    timeoutMs: APP_CONFIG.httpTimeoutMs,
    onAuthExpired: (reason) => {
      ui.appendLog("error", `Sesión expirada o revocada (${reason}). Desarmando por seguridad.`);
      handleSessionCleared("AUTH_EXPIRED");
    },
  });

  const commandAdapter = createControlCommandAdapter({
    apiClient,
    getVehicleId: () => vehicleId,
  });

  const controller = createCommandController({
    gestureMode: APP_CONFIG.defaultGestureMode,
    confirmMs: APP_CONFIG.timings.confirmMs,
    criticalConfirmMs: APP_CONFIG.timings.criticalConfirmMs,
    lossTimeoutMs: APP_CONFIG.timings.lossTimeoutMs,
    criticalPhysicalCodes: APP_CONFIG.criticalPhysicalCodes,
    onDispatchCommand: async (payload) => commandAdapter.sendCommand(payload),
    onStateChange: (ctrlState) => {
      ui.updateControllerState(ctrlState);
      if (ctrlState.lastRequestedCommand) {
        ui.updateRequestedCommand(ctrlState.lastRequestedCommand);
      }
    },
    onEvent: (evt) => handleControllerEvent(evt),
  });

  const wsClient = createWsClient({
    wsBaseUrl: APP_CONFIG.wsBaseUrl,
    pathTemplate: APP_CONFIG.wsPathTemplate,
    tokenQueryParam: APP_CONFIG.wsTokenQueryParam,
    maxReconnectAttempts: APP_CONFIG.wsReconnectMaxAttempts,
    reconnectBaseMs: APP_CONFIG.wsReconnectBaseMs,
    reconnectMaxMs: APP_CONFIG.wsReconnectMaxMs,
    onStatusChange: (wsState) => {
      ui.updateWsStatus(wsState);
      controller.setCanalDisponible({ wsOnline: wsState.connected });
    },
    onMessageEvent: (wsEvent) => {
      ui.updateWsTelemetry(wsEvent);
      ui.appendLog(
        "info",
        `WSS [${wsEvent.eventType}] código=${wsEvent.codigoFisico ?? "--"} (${wsEvent.nombre}) · Sin confirmación física ESP8266`
      );
    },
    onUnexpectedClose: ({ code }) => {
      controller.setCanalDisponible({ wsOnline: false });
      controller.handleTransportFailure(`WS_CLOSE_${code}`);
    },
    onLog: (level, msg) => ui.appendLog(level, msg),
  });

  const camera = createCameraManager({
    videoEl: ui.elements.video,
    canvasEl: ui.elements.canvas,
    onStatusChange: (camStatus) => {
      ui.updateCameraStatus(camStatus);
      controller.setCanalDisponible({ cameraActive: camStatus.active });
    },
    onLog: (level, msg) => ui.appendLog(level, msg),
  });

  const handTracker = createHandTracker({
    config: APP_CONFIG,
    videoEl: ui.elements.video,
    canvasEl: ui.elements.canvas,
    onFrameResults: (hands, timestampMs) => {
      latestHands = hands;

      if (pendingCalibration && hands.length > 0) {
        calibration = createNeutralCalibration(hands[0].landmarks, {
          mirrorView: gestureConfig.mirrorView,
          handedness: hands[0].handedness,
          timestamp: timestampMs,
        });
        pendingCalibration = false;
        ui.updateCalibrationText(calibration);
        ui.appendLog("success", `Postura neutral calibrada (${hands[0].handedness}).`);
      }

      const ctrlState = controller.getState();
      const evaluation = evaluateGestures({
        hands,
        mode: ctrlState.gestureMode,
        config: gestureConfig,
        calibration,
        previousState: prevEvalState,
        catalogAvailability: buildAvailabilityMap(catalogMap, currentUser?.rol || "LOCAL"),
      });

      prevEvalState = evaluation.nextState;
      ui.updateGestureTelemetry(evaluation);
      controller.actualizar(evaluation, timestampMs);
      return evaluation;
    },
    onStatusChange: (trackerState) => {
      if (trackerState.status === "error") {
        ui.appendLog("error", `MediaPipe error: ${trackerState.detail}`);
      }
    },
    onLog: (level, msg) => ui.appendLog(level, msg),
  });

  function buildCatalogMap(list) {
    const map = new Map();
    for (const item of list) {
      const code = Number(item.codigo_fisico ?? item.codigo);
      if (Number.isInteger(code) && code >= 1) {
        map.set(code, item);
      }
    }
    return map;
  }

  function buildAvailabilityMap(map, role) {
    const out = new Map();
    const isGuest = role === "INVITADO";
    for (const [code, item] of map.entries()) {
      const active = item.activo === true || item.activo === 1;
      const guestOk = item.permitido_invitado === true || item.permitido_invitado === 1;
      out.set(code, { available: active && (!isGuest || guestOk) });
    }
    return out;
  }

  function refreshLegend() {
    const mode = controller.getState().gestureMode;
    const role = currentUser?.rol || "LOCAL";
    const items = getGestureLegend(mode, catalogMap, role);
    ui.renderGestureLegend(items, mode);
  }

  function handleControllerEvent(evt) {
    switch (evt.type) {
      case "local_command":
        ui.updateHttpAcceptance({
          statusText: "Modo LOCAL (sin envío HTTP)",
          detailText: `Simulado ${evt.physicalCode} · ${evt.nombre}`,
          ok: null,
        });
        ui.appendLog("info", `[LOCAL] Comando ${evt.physicalCode} (${evt.nombre})`);
        break;
      case "remote_accepted":
        ui.updateHttpAcceptance({
          statusText: `HTTP 201 Aceptado (${evt.payload.codigo_fisico} · ${evt.payload.nombre})`,
          detailText: `id_comando=${evt.payload.id_comando} · epoch=${evt.payload.epoch}`,
          ok: true,
        });
        ui.appendLog("success", `HTTP POST aceptado: ${evt.payload.codigo_fisico} · ${evt.payload.nombre}`);
        break;
      case "command_blocked":
        ui.updateHttpAcceptance({
          statusText: `Bloqueado localmente (${evt.reason})`,
          detailText: `Código ${evt.physicalCode}${evt.nombre ? ` · ${evt.nombre}` : ""}`,
          ok: false,
        });
        ui.appendLog("warn", `Comando ${evt.physicalCode} bloqueado: ${evt.reason}`);
        break;
      case "transport_failure":
        ui.updateHttpAcceptance({
          statusText: `Error HTTP/Transporte (${evt.error?.code || evt.reason})`,
          detailText: evt.error?.message || evt.reason,
          ok: false,
        });
        ui.appendLog("error", `Desarmado por fallo: ${evt.error?.code || evt.reason} - ${evt.error?.message || ""}`);
        break;
      case "stale_response_ignored":
      case "stale_error_ignored":
        ui.appendLog("warn", `Respuesta tardía invalidada (epoch ${evt.dispatchEpoch} != ${evt.currentEpoch}).`);
        break;
      case "remote_stop_skipped":
        ui.appendLog("warn", evt.message);
        break;
      case "arm_rejected":
        ui.appendLog("warn", evt.message);
        break;
      case "emergency_stop":
        ui.appendLog("warn", `Paro de emergencia (${evt.source}) -> estado ${evt.state}`);
        break;
      case "gesture_mode_changed":
        refreshLegend();
        ui.appendLog(
          "info",
          `Cambio a ${evt.gestureMode === "one_hand" ? "Modo 1 mano" : "Modo 2 manos"} (12 · DETENER emitido).`
        );
        break;
      default:
        break;
    }
  }

  async function refreshHealth() {
    try {
      const data = await apiClient.checkHealth();
      const apiOnline = data.api === "online" || data.status === "ok";
      const rdsStatus = data?.rds?.status || null;
      const rdsLatencyMs = data?.rds?.latency_ms ?? null;
      ui.updateApiAndRdsStatus({
        apiOnline,
        apiDetail: apiOnline ? "OK" : "Degradada",
        rdsStatus: rdsStatus || "unverified",
        rdsLatencyMs,
      });
      controller.setCanalDisponible({ apiOnline });
    } catch (err) {
      ui.updateApiAndRdsStatus({
        apiOnline: false,
        apiDetail: err?.code || "Error",
        rdsStatus: "unverified",
        rdsLatencyMs: null,
      });
      controller.setCanalDisponible({ apiOnline: false });
    }
  }

  async function loadPublicCatalogFallback() {
    try {
      const [modelos, exhibicion] = await Promise.all([
        apiClient.getPublicModelos(),
        apiClient.getPublicExhibicion(),
      ]);
      const mod = modelos.find((m) => m.codigo_modelo === APP_CONFIG.defaultVehicleModel) || modelos[0];
      if (mod?.capacidades && Array.isArray(mod.capacidades)) {
        activeCatalogList = mod.capacidades.map((cap) => ({
          id_comando: null,
          codigo_fisico: cap.codigo_fisico,
          nombre: cap.nombre_base,
          activo: 1,
          permitido_invitado: cap.permitido_invitado_default,
        }));
        catalogMap = buildCatalogMap(activeCatalogList);
        controller.setCatalogo(activeCatalogList, currentUser?.rol || "LOCAL");
        refreshLegend();
      }
      const veh = exhibicion.find((v) => Number(v.id_vehiculo) === Number(vehicleId)) || exhibicion[0];
      if (veh) {
        const disp = veh.disponible_ahora ? "Disponible exhibición" : "Ocupado";
        ui.updateAuthSession({
          user: currentUser,
          vehicleText: `Unidad #${veh.id_vehiculo}: ${veh.nombre} (${veh.codigo_modelo}) · ${disp}`,
        });
      }
      ui.appendLog("info", "Catálogo público MOD-GRUA-12F cargado desde API AWS.");
    } catch (err) {
      ui.appendLog("warn", `No se pudo cargar catálogo público (${err?.message || "offline"}); usando referencia local.`);
      controller.setCatalogo(activeCatalogList, "LOCAL");
      refreshLegend();
    }
  }

  async function loadAuthenticatedVehicleCatalog() {
    try {
      const commands = await apiClient.getVehicleCommands(vehicleId);
      activeCatalogList = commands;
      catalogMap = buildCatalogMap(commands);
      controller.setCatalogo(commands, currentUser?.rol || "USUARIO");
      refreshLegend();
      ui.appendLog("success", `Catálogo real de unidad #${vehicleId} cargado (${commands.length} comandos).`);
    } catch (err) {
      ui.appendLog("error", `Error al cargar comandos de unidad #${vehicleId}: ${err?.code || err?.message}`);
    }
  }

  function resolveWsToken(customPath) {
    const manualToken = ui.elements.inputWsToken?.value?.trim() || "";
    const jwtToken = apiClient.getAccessToken() || "";
    const hasInlineToken = /[?&]token=/i.test(customPath || "");
    return {
      token: manualToken || jwtToken,
      hasInlineToken,
    };
  }

  async function handleLogin(correo, password) {
    try {
      ui.appendLog("info", `Autenticando usuario ${correo}...`);
      const tokenResp = await apiClient.login(correo, password);
      currentUser = tokenResp.usuario;
      controller.setCanalDisponible({ authenticated: true });
      ui.updateAuthSession({
        user: currentUser,
        vehicleText: `Unidad #${vehicleId} · Sesión ${currentUser.rol}`,
      });
      ui.appendLog("success", `Sesión iniciada como ${currentUser.nombre} (${currentUser.rol}).`);
      await loadAuthenticatedVehicleCatalog();

      if (!wsClient.isConnected()) {
        const customPath = ui.elements.inputWsPath?.value?.trim() || APP_CONFIG.wsPathTemplate;
        const { token } = resolveWsToken(customPath);
        wsClient.connect({
          vehicleId,
          token,
          customPath,
        });
      }
    } catch (err) {
      ui.appendLog("error", `Fallo de login: ${err?.code ? `[${err.code}] ` : ""}${err?.message}`);
    }
  }

  async function handleSessionCleared(reason = "LOGOUT") {
    wsClient.disconnect({ silent: true });
    controller.desarmar(reason, { sendStop: false });
    apiClient.clearTokens();
    currentUser = null;
    controller.setCanalDisponible({ authenticated: false, wsOnline: false });
    activeCatalogList = [...MOD_GRUA_12F_REFERENCE];
    catalogMap = buildCatalogMap(activeCatalogList);
    controller.setCatalogo(activeCatalogList, "LOCAL");
    refreshLegend();
    ui.updateAuthSession({ user: null, vehicleText: `Unidad #${vehicleId} · Modo LOCAL` });
    ui.updateWsTelemetry(null);
  }

  function bindUiEvents() {
    const el = ui.elements;

    el.btnCameraToggle?.addEventListener("click", async () => {
      if (camera.isActive()) {
        handTracker.stop();
        camera.stop();
        controller.handleCameraClosed();
        ui.updateGestureTelemetry({
          gestureLabel: "Cámara detenida",
          physicalCode: null,
          heuristicScore: { value: 0, label: "Score heurístico (geométrico)" },
          handednessSummary: "Sin detección",
          metrics: {},
        });
        return;
      }

      try {
        await camera.start();
        await handTracker.start();
        controller.iniciar();
      } catch (err) {
        camera.stop();
        handTracker.stop();
        controller.handleCameraClosed();
        ui.appendLog("error", err?.message || "No se pudo iniciar cámara/MediaPipe.");
      }
    });

    el.btnCalibrate?.addEventListener("click", () => {
      if (!camera.isActive()) return;
      if (latestHands.length > 0) {
        calibration = createNeutralCalibration(latestHands[0].landmarks, {
          mirrorView: gestureConfig.mirrorView,
          handedness: latestHands[0].handedness,
        });
        ui.updateCalibrationText(calibration);
        ui.appendLog("success", `Postura neutral calibrada (${latestHands[0].handedness}).`);
      } else {
        pendingCalibration = true;
        ui.appendLog("info", "Muestra una mano en postura neutral para calibrar...");
      }
    });

    el.btnModeLocal?.addEventListener("click", () => {
      controller.setModoControl("LOCAL");
      ui.appendLog("info", "Modo LOCAL activado (sin envíos REST al vehículo).");
    });

    el.btnModeArm?.addEventListener("click", () => {
      const res = controller.armar();
      if (res.ok) {
        ui.appendLog("success", `Sistema ARMADO para unidad #${vehicleId}. Envío REST habilitado.`);
      }
    });

    el.btnEmergencyStop?.addEventListener("click", () => {
      controller.dispararParoEmergencia("UI_STOP_BUTTON");
    });

    el.selectGestureMode?.addEventListener("change", (e) => {
      controller.setModoGestos(e.target.value);
    });

    el.checkMirrorView?.addEventListener("change", (e) => {
      gestureConfig.mirrorView = e.target.checked;
      handTracker.updateOptions({ mirrorView: e.target.checked });
      el.video?.classList.toggle("mirrored", e.target.checked);
    });

    el.checkSwapHandedness?.addEventListener("change", (e) => {
      handTracker.updateOptions({ swapMpHandedness: e.target.checked });
    });

    el.checkDiagonals?.addEventListener("change", (e) => {
      gestureConfig.diagonalEnabled = e.target.checked;
    });

    el.selectMaxFps?.addEventListener("change", (e) => {
      const fps = Number(e.target.value) || 30;
      handTracker.updateOptions({ maxFps: fps });
      ui.appendLog("info", `Límite de inferencia ajustado a ${fps} FPS.`);
    });

    const syncAllThresholds = () => {
      const nextTimings = {
        confirmMs: Number(el.inputConfirmMs?.value ?? APP_CONFIG.timings.confirmMs),
        criticalConfirmMs: Number(el.inputCriticalMs?.value ?? APP_CONFIG.timings.criticalConfirmMs),
        lossTimeoutMs: Number(el.inputLossMs?.value ?? APP_CONFIG.timings.lossTimeoutMs),
      };
      controller.updateTimings(nextTimings);

      gestureConfig.pinchThreshold = Number(el.inputPinchThreshold?.value ?? APP_CONFIG.thresholds.pinchThreshold);
      gestureConfig.joystickDeadzoneRatio = Number(
        el.inputDeadzoneRatio?.value ?? APP_CONFIG.thresholds.joystickDeadzoneRatio
      );
      gestureConfig.sectorHysteresisDeg = Number(
        el.inputSectorHysteresis?.value ?? APP_CONFIG.thresholds.sectorHysteresisDeg
      );

      ui.syncThresholdLabels({
        ...nextTimings,
        pinchThreshold: gestureConfig.pinchThreshold,
        joystickDeadzoneRatio: gestureConfig.joystickDeadzoneRatio,
        sectorHysteresisDeg: gestureConfig.sectorHysteresisDeg,
      });
    };

    [
      el.inputConfirmMs,
      el.inputCriticalMs,
      el.inputLossMs,
      el.inputPinchThreshold,
      el.inputDeadzoneRatio,
      el.inputSectorHysteresis,
    ].forEach((input) => input?.addEventListener("input", syncAllThresholds));

    el.btnResetThresholds?.addEventListener("click", () => {
      if (el.inputConfirmMs) el.inputConfirmMs.value = String(APP_CONFIG.timings.confirmMs);
      if (el.inputCriticalMs) el.inputCriticalMs.value = String(APP_CONFIG.timings.criticalConfirmMs);
      if (el.inputLossMs) el.inputLossMs.value = String(APP_CONFIG.timings.lossTimeoutMs);
      if (el.inputPinchThreshold) el.inputPinchThreshold.value = String(APP_CONFIG.thresholds.pinchThreshold);
      if (el.inputDeadzoneRatio) el.inputDeadzoneRatio.value = String(APP_CONFIG.thresholds.joystickDeadzoneRatio);
      if (el.inputSectorHysteresis) el.inputSectorHysteresis.value = String(APP_CONFIG.thresholds.sectorHysteresisDeg);
      syncAllThresholds();
      ui.appendLog("info", "Umbrales y temporizadores restaurados a valores predeterminados.");
    });

    el.formLogin?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = el.inputLoginEmail?.value || "";
      const password = el.inputLoginPassword?.value || "";
      if (el.inputLoginPassword) el.inputLoginPassword.value = "";
      await handleLogin(email, password);
    });

    el.btnLogout?.addEventListener("click", async () => {
      try {
        await apiClient.logout();
      } catch {
        // Ignorar errores de red al limpiar sesion local
      }
      await handleSessionCleared("USER_LOGOUT");
      ui.appendLog("info", "Sesión cerrada y tokens eliminados de memoria.");
    });

    el.inputVehicleId?.addEventListener("change", async (e) => {
      const nextId = Number(e.target.value);
      if (Number.isInteger(nextId) && nextId >= 1) {
        controller.desarmar("VEHICLE_CHANGED", { sendStop: true });
        vehicleId = nextId;
        ui.appendLog("info", `Vehículo objetivo actualizado a #${vehicleId}.`);
        if (currentUser) {
          await loadAuthenticatedVehicleCatalog();
        }
      }
    });

    el.btnGuestSession?.addEventListener("click", async () => {
      try {
        const res = await apiClient.createGuestSession(vehicleId, 300, "cv-lab-web");
        ui.updateAuthSession({
          user: currentUser,
          guestSession: `Sesión exclusiva activa en unidad #${vehicleId}`,
        });
        ui.appendLog("success", `Sesión de invitado creada: ${JSON.stringify(res).slice(0, 120)}`);
        await loadAuthenticatedVehicleCatalog();
      } catch (err) {
        ui.appendLog("error", `No se pudo iniciar sesión invitado: ${err?.code || err?.message}`);
      }
    });

    el.btnCloseGuestSession?.addEventListener("click", async () => {
      try {
        await apiClient.closeGuestSession();
        ui.updateAuthSession({
          user: currentUser,
          guestSession: "Sesión de invitado cerrada",
        });
        ui.appendLog("info", "Sesión de invitado cerrada (backend emitió 12 · DETENER).");
      } catch (err) {
        ui.appendLog("error", `Error al cerrar sesión invitado: ${err?.code || err?.message}`);
      }
    });

    el.btnWsConnect?.addEventListener("click", () => {
      const customPath = el.inputWsPath?.value?.trim() || APP_CONFIG.wsPathTemplate;
      const { token, hasInlineToken } = resolveWsToken(customPath);
      if (!token && !hasInlineToken) {
        ui.appendLog("warn", "Inicia sesión o ingresa un Token WSS en el campo correspondiente.");
        return;
      }
      wsClient.connect({ vehicleId, token, customPath });
    });

    el.btnWsDisconnect?.addEventListener("click", () => {
      controller.desarmar("WS_MANUAL_DISCONNECT", { sendStop: true });
      wsClient.disconnect();
    });

    el.btnHealthRefresh?.addEventListener("click", () => {
      refreshHealth();
    });

    el.btnClearConsole?.addEventListener("click", () => {
      ui.clearLogs();
    });

    // Atajos de teclado para paro de emergencia: Espacio o Escape
    document.addEventListener("keydown", (e) => {
      const tag = e.target?.tagName?.toLowerCase();
      const isFormField = tag === "input" || tag === "textarea" || tag === "select";
      if (e.key === "Escape" || (e.code === "Space" && !isFormField)) {
        e.preventDefault();
        const keyName = e.code === "Space" ? "SPACE" : e.key.toUpperCase();
        controller.dispararParoEmergencia(`KEYBOARD_${keyName}`);
      }
    });

    // Desarme inmediato ante pestana oculta o cierre de pagina
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        ui.appendLog("warn", "Pestaña oculta detectada (visibilitychange): ejecutando desarme seguro.");
        controller.handleVisibilityHidden();
      }
    });

    window.addEventListener("pagehide", () => {
      controller.handleCameraClosed();
      handTracker.stop();
      camera.stop({ silent: true });
      wsClient.disconnect({ silent: true });
    });
  }

  // Arranque inicial seguro: LOCAL + DESARMADO
  bindUiEvents();
  controller.setCatalogo(activeCatalogList, "LOCAL");
  ui.updateControllerState(controller.getState());
  ui.updateCameraStatus({ active: false, status: "inactive", detail: "Inactiva" });
  ui.updateWsStatus({ status: "disconnected", detail: "" });
  ui.updateApiAndRdsStatus({ apiOnline: false, apiDetail: "Verificando", rdsStatus: "unverified" });
  ui.updateRequestedCommand(null);
  ui.updateHttpAcceptance({ statusText: "Sin envío HTTP", detailText: "Inicia en modo LOCAL y DESARMADO", ok: null });
  ui.updateWsTelemetry(null);
  ui.updateAuthSession({ user: null, vehicleText: `Unidad #${vehicleId} · Modo LOCAL` });
  ui.syncThresholdLabels({
    confirmMs: APP_CONFIG.timings.confirmMs,
    criticalConfirmMs: APP_CONFIG.timings.criticalConfirmMs,
    lossTimeoutMs: APP_CONFIG.timings.lossTimeoutMs,
    pinchThreshold: gestureConfig.pinchThreshold,
    joystickDeadzoneRatio: gestureConfig.joystickDeadzoneRatio,
    sectorHysteresisDeg: gestureConfig.sectorHysteresisDeg,
  });
  refreshLegend();
  ui.appendLog("info", "Laboratorio CV IoT iniciado en modo LOCAL y DESARMADO.");

  refreshHealth();
  loadPublicCatalogFallback();
  healthIntervalId = setInterval(refreshHealth, APP_CONFIG.healthPollMs);

  return { controller, camera, handTracker, apiClient, wsClient, commandAdapter, destroy: () => clearInterval(healthIntervalId) };
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  window.addEventListener("DOMContentLoaded", () => {
    window.__cvLabApp = initApp();
  });
}
