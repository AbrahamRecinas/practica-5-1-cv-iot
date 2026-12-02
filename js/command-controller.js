/**
 * Maquina de estados determinista, filtro temporal, arbitraje y seguridad
 * para control gestual de la Grua RC IoT.
 * Cero dependencias de DOM o APIs de navegador.
 */

export const CONTROLLER_STATES = Object.freeze({
  DESARMADO: "DESARMADO",
  LOCAL: "LOCAL",
  ARMADO: "ARMADO",
  ENVIANDO: "ENVIANDO",
  ERROR: "ERROR",
});

export const CONTROL_MODES = Object.freeze({
  LOCAL: "LOCAL",
  REMOTO: "REMOTO",
});

const DEFAULT_TIMINGS = Object.freeze({
  confirmMs: 250,
  criticalConfirmMs: 550,
  lossTimeoutMs: 200,
});

const DEFAULT_CRITICAL_CODES = new Set([11, 13, 14]);
const STOP_CODE = 12;

/**
 * Crea el controlador determinista de comandos.
 * Expone iniciar, detener y actualizar ademas de controles de armado, catalogo y seguridad.
 */
export function createCommandController(options = {}) {
  const criticalCodes = new Set(options.criticalPhysicalCodes ?? DEFAULT_CRITICAL_CODES);
  const onDispatchCommand = typeof options.onDispatchCommand === "function" ? options.onDispatchCommand : null;
  const onStateChange = typeof options.onStateChange === "function" ? options.onStateChange : null;
  const onEvent = typeof options.onEvent === "function" ? options.onEvent : null;

  let state = CONTROLLER_STATES.DESARMADO;
  let controlMode = CONTROL_MODES.LOCAL;
  let gestureMode = options.gestureMode === "one_hand" ? "one_hand" : "two_hands";

  let timings = {
    confirmMs: Number(options.confirmMs ?? DEFAULT_TIMINGS.confirmMs),
    criticalConfirmMs: Number(options.criticalConfirmMs ?? DEFAULT_TIMINGS.criticalConfirmMs),
    lossTimeoutMs: Number(options.lossTimeoutMs ?? DEFAULT_TIMINGS.lossTimeoutMs),
  };

  let channels = {
    apiOnline: false,
    wsOnline: false,
    authenticated: false,
    cameraActive: false,
  };

  let userRole = "LOCAL";
  // Map<codigo_fisico, { id_comando, codigo_fisico, nombre, activo, permitido_invitado }>
  let catalogMap = new Map();

  // Control temporal de estabilidad / perdida
  let candidate = null; // { key, physicalCode, sinceMs, requiredMs, label }
  let lossSinceMs = null;
  let lastDispatchedCode = null;
  let lastDispatchedAtMs = null;
  let lastRequestedCommand = null;
  let lastError = null;
  let epoch = 0; // Invalida respuestas HTTP tardias tras desarme/error/STOP
  let pendingDispatchCount = 0;

  function emitEvent(type, payload = {}) {
    if (onEvent) {
      onEvent({ type, ...payload, timestampMs: payload.timestampMs ?? Date.now() });
    }
  }

  function notifyState() {
    if (onStateChange) {
      onStateChange(getState());
    }
  }

  function isCatalogReady() {
    return catalogMap.size > 0 && catalogMap.has(STOP_CODE);
  }

  function getMissingArmRequirements() {
    const missing = [];
    if (!channels.apiOnline) missing.push("API AWS");
    if (!channels.wsOnline) missing.push("WSS");
    if (!channels.authenticated) missing.push("Sesión");
    if (!isCatalogReady()) missing.push("Catálogo");
    return missing;
  }

  function canArm() {
    return getMissingArmRequirements().length === 0;
  }

  function isChannelAvailableForEmergencyStop() {
    return channels.apiOnline && channels.authenticated && catalogMap.has(STOP_CODE);
  }

  function resolveCommandEntry(physicalCode) {
    const entry = catalogMap.get(physicalCode) ?? null;
    if (!entry) {
      if (controlMode === CONTROL_MODES.LOCAL) {
        return {
          allowed: true,
          entry: {
            id_comando: null,
            codigo_fisico: physicalCode,
            nombre: physicalCode === STOP_CODE ? "Detener" : `Comando ${physicalCode}`,
            activo: true,
            permitido_invitado: true,
          },
          reason: null,
        };
      }
      return { allowed: false, entry: null, reason: "COMANDO_NO_EN_CATALOGO" };
    }

    if (physicalCode === STOP_CODE) {
      return { allowed: true, entry, reason: null };
    }

    const active = entry.activo === true || entry.activo === 1;
    if (!active) {
      return { allowed: false, entry, reason: "COMANDO_INACTIVO" };
    }

    const guestAllowed = entry.permitido_invitado === true || entry.permitido_invitado === 1;
    if (userRole === "INVITADO" && !guestAllowed) {
      return { allowed: false, entry, reason: "RESTRINGIDO_INVITADO" };
    }

    return { allowed: true, entry, reason: null };
  }

  function resetCandidateTimers() {
    candidate = null;
    lossSinceMs = null;
  }

  function clearAllTracking() {
    resetCandidateTimers();
    lastDispatchedCode = null;
  }

  function dispatch(physicalCode, meta = {}) {
    const nowMs = meta.nowMs ?? Date.now();
    const isEmergency = Boolean(meta.isEmergency || physicalCode === STOP_CODE);

    // Bloqueo estricto de duplicados en flujo normal (STOP de emergencia UI siempre pasa si se solicita)
    if (!meta.force && lastDispatchedCode === physicalCode) {
      return { dispatched: false, reason: "DUPLICATE_SUPPRESSED" };
    }

    const resolution = resolveCommandEntry(physicalCode);
    if (!resolution.allowed) {
      emitEvent("command_blocked", {
        physicalCode,
        reason: resolution.reason,
        nombre: resolution.entry?.nombre ?? null,
        timestampMs: nowMs,
      });
      return { dispatched: false, reason: resolution.reason };
    }

    const entry = resolution.entry;
    lastDispatchedCode = physicalCode;
    lastDispatchedAtMs = nowMs;
    lastRequestedCommand = {
      physicalCode,
      idComando: entry.id_comando ?? null,
      nombre: entry.nombre,
      esEmergencia: isEmergency,
      reason: meta.reason ?? "GESTURE_STABLE",
      mode: controlMode,
      timestampMs: nowMs,
    };

    if (controlMode === CONTROL_MODES.LOCAL || state === CONTROLLER_STATES.LOCAL) {
      emitEvent("local_command", { ...lastRequestedCommand });
      notifyState();
      return { dispatched: true, mode: "LOCAL", command: lastRequestedCommand };
    }

    if (state !== CONTROLLER_STATES.ARMADO && state !== CONTROLLER_STATES.ENVIANDO && !meta.allowWhileDisarming) {
      return { dispatched: false, reason: "NOT_ARMED" };
    }

    if (!onDispatchCommand) {
      return { dispatched: false, reason: "NO_DISPATCHER" };
    }

    const dispatchEpoch = epoch;
    const prevState = state;
    if (!meta.allowWhileDisarming) {
      state = CONTROLLER_STATES.ENVIANDO;
    }
    pendingDispatchCount += 1;
    notifyState();

    const payload = {
      id_comando: entry.id_comando,
      codigo_fisico: physicalCode,
      nombre: entry.nombre,
      es_emergencia: isEmergency,
      reason: meta.reason ?? "GESTURE_STABLE",
      epoch: dispatchEpoch,
    };

    let dispatchPromise;
    try {
      dispatchPromise = Promise.resolve(onDispatchCommand(payload));
    } catch (syncErr) {
      dispatchPromise = Promise.reject(syncErr);
    }

    dispatchPromise
      .then((result) => {
        pendingDispatchCount = Math.max(0, pendingDispatchCount - 1);
        // Si hubo desarme, STOP o error posterior, invalidar respuesta tardia
        if (dispatchEpoch !== epoch) {
          emitEvent("stale_response_ignored", {
            physicalCode,
            dispatchEpoch,
            currentEpoch: epoch,
            timestampMs: Date.now(),
          });
          notifyState();
          return;
        }
        if (state === CONTROLLER_STATES.ENVIANDO && !meta.allowWhileDisarming) {
          state = CONTROLLER_STATES.ARMADO;
        } else if (prevState === CONTROLLER_STATES.ARMADO && state === CONTROLLER_STATES.ENVIANDO) {
          state = CONTROLLER_STATES.ARMADO;
        }
        emitEvent("remote_accepted", { payload, result, timestampMs: Date.now() });
        notifyState();
      })
      .catch((err) => {
        pendingDispatchCount = Math.max(0, pendingDispatchCount - 1);
        if (dispatchEpoch !== epoch) {
          emitEvent("stale_error_ignored", {
            physicalCode,
            dispatchEpoch,
            currentEpoch: epoch,
            error: err?.message ?? String(err),
            timestampMs: Date.now(),
          });
          notifyState();
          return;
        }
        // Error HTTP/transporte -> desarma e invalida pendientes
        handleTransportFailure(err?.code || err?.message || "HTTP_DISPATCH_ERROR", err);
      });

    return { dispatched: true, mode: "REMOTO", command: lastRequestedCommand };
  }

  /**
   * Inicia la sesion operativa del controlador en el modo actual (LOCAL por defecto).
   */
  function iniciar() {
    clearAllTracking();
    lastError = null;
    if (controlMode === CONTROL_MODES.LOCAL) {
      state = CONTROLLER_STATES.LOCAL;
    } else if (canArm()) {
      state = CONTROLLER_STATES.ARMADO;
    } else {
      controlMode = CONTROL_MODES.LOCAL;
      state = CONTROLLER_STATES.DESARMADO;
    }
    emitEvent("controller_started", { state, controlMode });
    notifyState();
    return getState();
  }

  /**
   * Detiene y desarma el controlador. Si estaba armado y hay canal disponible, envia 12 · DETENER.
   */
  function detener(reason = "CONTROLLER_STOPPED") {
    const wasArmed = state === CONTROLLER_STATES.ARMADO || state === CONTROLLER_STATES.ENVIANDO;
    epoch += 1;
    clearAllTracking();

    if (wasArmed && isChannelAvailableForEmergencyStop()) {
      dispatch(STOP_CODE, {
        isEmergency: true,
        reason,
        force: true,
        allowWhileDisarming: true,
      });
    } else if (wasArmed) {
      emitEvent("remote_stop_skipped", {
        reason: "CANAL_NO_DISPONIBLE",
        message: "Sin canal API/sesión disponible: no se afirma paro remoto.",
      });
    }

    controlMode = CONTROL_MODES.LOCAL;
    state = CONTROLLER_STATES.DESARMADO;
    emitEvent("controller_stopped", { reason, state });
    notifyState();
    return getState();
  }

  /**
   * Habilita modo ARMADO para envio real por REST. Falla si falta API AWS, WSS, sesion o catalogo.
   */
  function armar() {
    const missing = getMissingArmRequirements();
    if (missing.length > 0) {
      const msg = `No se puede armar: falta ${missing.join(", ")}.`;
      emitEvent("arm_rejected", { missing, message: msg });
      return { ok: false, message: msg, missing };
    }

    epoch += 1;
    clearAllTracking();
    lastError = null;
    controlMode = CONTROL_MODES.REMOTO;
    state = CONTROLLER_STATES.ARMADO;
    emitEvent("controller_armed", { state, controlMode });
    notifyState();
    return { ok: true, state };
  }

  /**
   * Desarma de inmediato exigiendo rearme manual.
   */
  function desarmar(reason = "MANUAL_DISARM", opts = {}) {
    const wasArmed = state === CONTROLLER_STATES.ARMADO || state === CONTROLLER_STATES.ENVIANDO;
    epoch += 1;
    clearAllTracking();

    if (wasArmed && opts.sendStop !== false && isChannelAvailableForEmergencyStop()) {
      dispatch(STOP_CODE, {
        isEmergency: true,
        reason,
        force: true,
        allowWhileDisarming: true,
      });
    } else if (wasArmed && opts.sendStop !== false && !isChannelAvailableForEmergencyStop()) {
      emitEvent("remote_stop_skipped", {
        reason: "CANAL_NO_DISPONIBLE",
        message: "Canal no disponible al desarmar: no se afirma paro remoto.",
      });
    }

    controlMode = CONTROL_MODES.LOCAL;
    state = opts.errorState ? CONTROLLER_STATES.ERROR : CONTROLLER_STATES.DESARMADO;
    emitEvent("controller_disarmed", { reason, state });
    notifyState();
    return getState();
  }

  function setModoControl(nextMode) {
    if (nextMode === CONTROL_MODES.REMOTO) {
      return armar();
    }
    const wasArmed = state === CONTROLLER_STATES.ARMADO || state === CONTROLLER_STATES.ENVIANDO;
    if (wasArmed) {
      desarmar("SWITCH_TO_LOCAL", { sendStop: true });
    }
    controlMode = CONTROL_MODES.LOCAL;
    state = CONTROLLER_STATES.LOCAL;
    clearAllTracking();
    lastError = null;
    emitEvent("mode_control_changed", { controlMode, state });
    notifyState();
    return { ok: true, state };
  }

  /**
   * Cambio entre Modo 2 manos y Modo 1 mano: dispara 12 · DETENER inmediato y limpia estabilizacion.
   */
  function setModoGestos(nextGestureMode) {
    const normalized = nextGestureMode === "one_hand" ? "one_hand" : "two_hands";
    if (normalized === gestureMode) return getState();

    gestureMode = normalized;
    resetCandidateTimers();

    if (state === CONTROLLER_STATES.LOCAL || state === CONTROLLER_STATES.ARMADO || state === CONTROLLER_STATES.ENVIANDO) {
      dispatch(STOP_CODE, {
        isEmergency: true,
        reason: "GESTURE_MODE_CHANGED",
        force: true,
      });
    } else {
      lastDispatchedCode = null;
    }

    emitEvent("gesture_mode_changed", { gestureMode });
    notifyState();
    return getState();
  }

  /**
   * Paro de emergencia explicito desde UI (boton DETENER / Espacio / Escape).
   * Envia 12 · DETENER si hay canal y desarma exigiendo rearme manual.
   */
  function dispararParoEmergencia(source = "UI_STOP_BUTTON") {
    const wasArmed = state === CONTROLLER_STATES.ARMADO || state === CONTROLLER_STATES.ENVIANDO;
    const wasLocal = state === CONTROLLER_STATES.LOCAL;
    epoch += 1;
    resetCandidateTimers();
    lastError = null;

    let result = { dispatched: false, reason: "DESARMADO" };
    if (wasArmed) {
      if (isChannelAvailableForEmergencyStop()) {
        result = dispatch(STOP_CODE, {
          isEmergency: true,
          reason: source,
          force: true,
          allowWhileDisarming: true,
        });
      } else {
        emitEvent("remote_stop_skipped", {
          reason: "CANAL_NO_DISPONIBLE",
          message: "Sin canal disponible al pulsar DETENER: no se afirma paro remoto.",
        });
      }
      controlMode = CONTROL_MODES.LOCAL;
      state = CONTROLLER_STATES.DESARMADO;
    } else if (wasLocal) {
      result = dispatch(STOP_CODE, {
        isEmergency: true,
        reason: source,
        force: true,
      });
      state = CONTROLLER_STATES.DESARMADO;
    } else if (isChannelAvailableForEmergencyStop()) {
      // Incluso desarmado, si el usuario presiona STOP con sesion activa y API en linea, puede enviar STOP de seguridad
      result = dispatch(STOP_CODE, {
        isEmergency: true,
        reason: source,
        force: true,
        allowWhileDisarming: true,
      });
    }

    lastDispatchedCode = STOP_CODE;
    emitEvent("emergency_stop", { source, result, state });
    notifyState();
    return { result, state: getState() };
  }

  function handleVisibilityHidden() {
    if (state === CONTROLLER_STATES.ARMADO || state === CONTROLLER_STATES.ENVIANDO) {
      return desarmar("VISIBILITY_HIDDEN", { sendStop: true });
    }
    if (state === CONTROLLER_STATES.LOCAL) {
      resetCandidateTimers();
      dispatch(STOP_CODE, { isEmergency: true, reason: "VISIBILITY_HIDDEN", force: false });
      state = CONTROLLER_STATES.DESARMADO;
      notifyState();
    }
    return getState();
  }

  function handleCameraClosed() {
    if (state === CONTROLLER_STATES.ARMADO || state === CONTROLLER_STATES.ENVIANDO) {
      return desarmar("CAMERA_CLOSED", { sendStop: true });
    }
    clearAllTracking();
    if (state === CONTROLLER_STATES.LOCAL) {
      state = CONTROLLER_STATES.DESARMADO;
      notifyState();
    }
    return getState();
  }

  function handleTransportFailure(reason = "TRANSPORT_ERROR", errObj = null) {
    lastError = {
      code: errObj?.code ?? reason,
      message: errObj?.message ?? String(reason),
      timestampMs: Date.now(),
    };
    const wasArmed = state === CONTROLLER_STATES.ARMADO || state === CONTROLLER_STATES.ENVIANDO;
    epoch += 1;
    clearAllTracking();

    if (wasArmed && isChannelAvailableForEmergencyStop() && !/NETWORK|OFFLINE|ABORT|TIMEOUT/i.test(String(reason))) {
      dispatch(STOP_CODE, {
        isEmergency: true,
        reason: `DISARM_${reason}`,
        force: true,
        allowWhileDisarming: true,
      });
    }

    if (wasArmed) {
      controlMode = CONTROL_MODES.LOCAL;
      state = CONTROLLER_STATES.ERROR;
    }
    emitEvent("transport_failure", { reason, error: lastError, state });
    notifyState();
    return getState();
  }

  function setCanalDisponible(nextChannels = {}) {
    const prevApi = channels.apiOnline;
    const prevWs = channels.wsOnline;
    const prevAuth = channels.authenticated;

    channels = {
      ...channels,
      ...nextChannels,
    };

    const lostRequiredChannel =
      (prevApi && !channels.apiOnline) ||
      (prevWs && !channels.wsOnline) ||
      (prevAuth && !channels.authenticated);

    if (lostRequiredChannel && (state === CONTROLLER_STATES.ARMADO || state === CONTROLLER_STATES.ENVIANDO)) {
      desarmar("CHANNEL_LOST", { sendStop: channels.apiOnline && channels.authenticated });
    } else {
      notifyState();
    }
    return getState();
  }

  function setCatalogo(commands = [], role = userRole) {
    userRole = role || "LOCAL";
    const nextMap = new Map();
    if (Array.isArray(commands)) {
      for (const cmd of commands) {
        const code = Number(cmd.codigo_fisico ?? cmd.codigo);
        if (!Number.isInteger(code) || code < 1) continue;
        nextMap.set(code, {
          id_comando: cmd.id_comando ?? null,
          codigo_fisico: code,
          nombre: cmd.nombre ?? cmd.nombre_base ?? `Comando ${code}`,
          activo: cmd.activo ?? 1,
          permitido_invitado: cmd.permitido_invitado ?? cmd.permitido_invitado_default ?? 0,
        });
      }
    }
    catalogMap = nextMap;

    if ((state === CONTROLLER_STATES.ARMADO || state === CONTROLLER_STATES.ENVIANDO) && !isCatalogReady()) {
      desarmar("CATALOG_INVALID", { sendStop: false });
    } else {
      notifyState();
    }
    return getState();
  }

  function updateTimings(next = {}) {
    timings = {
      confirmMs: clampTiming(next.confirmMs, timings.confirmMs, 50, 3000),
      criticalConfirmMs: clampTiming(next.criticalConfirmMs, timings.criticalConfirmMs, 100, 5000),
      lossTimeoutMs: clampTiming(next.lossTimeoutMs, timings.lossTimeoutMs, 50, 3000),
    };
    notifyState();
    return { ...timings };
  }

  /**
   * Procesa la evaluacion geometrica de un frame con marca de tiempo nowMs.
   * No envia por frame: solo por transicion estable o paro inmediato.
   */
  function actualizar(evaluation, nowMs = Date.now()) {
    if (state !== CONTROLLER_STATES.LOCAL && state !== CONTROLLER_STATES.ARMADO && state !== CONTROLLER_STATES.ENVIANDO) {
      return { action: "IGNORED_STATE", state };
    }

    if (!evaluation) {
      return { action: "NO_EVALUATION", state };
    }

    // 1. Paro inmediato: ambos punos, puno unico (modo 1 mano) o conflicto simultaneo
    if (evaluation.immediate && evaluation.physicalCode === STOP_CODE) {
      resetCandidateTimers();
      const res = dispatch(STOP_CODE, {
        nowMs,
        isEmergency: Boolean(evaluation.isEmergency),
        reason: evaluation.gestureKey || "IMMEDIATE_STOP",
      });
      return { action: "IMMEDIATE_STOP", dispatch: res, state };
    }

    // 2. Perdida de seguimiento o gesto ambiguo -> 200 ms -> 12 · DETENER
    if (evaluation.status === "NO_HAND" || evaluation.status === "AMBIGUOUS") {
      candidate = null;
      if (lossSinceMs === null) {
        lossSinceMs = nowMs;
        return { action: "LOSS_TIMER_STARTED", remainingMs: timings.lossTimeoutMs, state };
      }

      const elapsedLoss = nowMs - lossSinceMs;
      if (elapsedLoss >= timings.lossTimeoutMs) {
        if (lastDispatchedCode !== STOP_CODE) {
          const res = dispatch(STOP_CODE, {
            nowMs,
            isEmergency: true,
            reason: evaluation.status === "NO_HAND" ? "TRACKING_LOSS_TIMEOUT" : "AMBIGUOUS_TIMEOUT",
          });
          return { action: "LOSS_STOP_TRIGGERED", elapsedMs: elapsedLoss, dispatch: res, state };
        }
        return { action: "LOSS_STOP_ALREADY_ACTIVE", elapsedMs: elapsedLoss, state };
      }

      return {
        action: "LOSS_TIMER_PENDING",
        elapsedMs: elapsedLoss,
        remainingMs: Math.max(0, timings.lossTimeoutMs - elapsedLoss),
        state,
      };
    }

    // Hay seguimiento valido: reiniciar temporizador de perdida
    lossSinceMs = null;

    // 3. Postura neutral / zona muerta -> si habia movimiento activo, detener tras confirmacion/perdida
    if (evaluation.status === "NEUTRO" || evaluation.physicalCode === null) {
      if (lastDispatchedCode === null || lastDispatchedCode === STOP_CODE) {
        candidate = null;
        return { action: "IDLE_NEUTRO", state };
      }

      const key = "NEUTRO_STOP";
      if (!candidate || candidate.key !== key) {
        candidate = {
          key,
          physicalCode: STOP_CODE,
          sinceMs: nowMs,
          requiredMs: timings.lossTimeoutMs,
          label: "Neutro · Detener",
        };
        return { action: "CANDIDATE_STARTED", candidate: { ...candidate }, state };
      }

      const elapsed = nowMs - candidate.sinceMs;
      if (elapsed >= candidate.requiredMs) {
        const res = dispatch(STOP_CODE, {
          nowMs,
          isEmergency: false,
          reason: "NEUTRO_RETURN",
        });
        return { action: "NEUTRO_STOP_DISPATCHED", elapsedMs: elapsed, dispatch: res, state };
      }

      return {
        action: "CANDIDATE_PENDING",
        elapsedMs: elapsed,
        remainingMs: Math.max(0, candidate.requiredMs - elapsed),
        candidate: { ...candidate },
        state,
      };
    }

    // 4. Comando activo candidato (250 ms estandar o 550 ms reforzado para 11, 13, 14)
    const code = evaluation.physicalCode;
    if (lastDispatchedCode === code) {
      // Ya esta activo este comando: mantener candidato alineado sin re-enviar
      candidate = {
        key: `${code}`,
        physicalCode: code,
        sinceMs: nowMs,
        requiredMs: criticalCodes.has(code) ? timings.criticalConfirmMs : timings.confirmMs,
        label: evaluation.gestureLabel,
      };
      return { action: "HOLDING_ACTIVE_COMMAND", physicalCode: code, state };
    }

    const requiredMs = criticalCodes.has(code) ? timings.criticalConfirmMs : timings.confirmMs;
    const candidateKey = `${code}`;

    if (!candidate || candidate.key !== candidateKey) {
      candidate = {
        key: candidateKey,
        physicalCode: code,
        sinceMs: nowMs,
        requiredMs,
        label: evaluation.gestureLabel,
      };
      return {
        action: "CANDIDATE_STARTED",
        candidate: { ...candidate },
        remainingMs: requiredMs,
        state,
      };
    }

    const elapsed = nowMs - candidate.sinceMs;
    if (elapsed >= candidate.requiredMs) {
      const res = dispatch(code, {
        nowMs,
        isEmergency: false,
        reason: evaluation.gestureKey || "GESTURE_CONFIRMED",
      });
      return {
        action: "COMMAND_DISPATCHED",
        physicalCode: code,
        elapsedMs: elapsed,
        dispatch: res,
        state,
      };
    }

    return {
      action: "CANDIDATE_PENDING",
      physicalCode: code,
      elapsedMs: elapsed,
      remainingMs: Math.max(0, candidate.requiredMs - elapsed),
      candidate: { ...candidate },
      state,
    };
  }

  function getState() {
    return {
      state,
      controlMode,
      gestureMode,
      timings: { ...timings },
      channels: { ...channels },
      userRole,
      catalogReady: isCatalogReady(),
      canArm: canArm(),
      missingArmRequirements: getMissingArmRequirements(),
      lastDispatchedCode,
      lastDispatchedAtMs,
      lastRequestedCommand: lastRequestedCommand ? { ...lastRequestedCommand } : null,
      lastError: lastError ? { ...lastError } : null,
      candidate: candidate ? { ...candidate } : null,
      epoch,
      pendingDispatchCount,
    };
  }

  return {
    iniciar,
    detener,
    actualizar,
    armar,
    desarmar,
    setModoControl,
    setModoGestos,
    dispararParoEmergencia,
    setCanalDisponible,
    setCatalogo,
    updateTimings,
    handleVisibilityHidden,
    handleCameraClosed,
    handleTransportFailure,
    getState,
  };
}

function clampTiming(value, fallback, min, max) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(Math.max(Math.round(num), min), max);
}
