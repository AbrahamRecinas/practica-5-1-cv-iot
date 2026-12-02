/**
 * Capa de renderizado seguro de la UI.
 * Regla estricta: utiliza EXCLUSIVAMENTE textContent para todo texto o evento remoto
 * (nunca innerHTML, outerHTML ni insertAdjacentHTML).
 */

export function createUiManager({ maxConsoleEntries = 80 } = {}) {
  const $ = (id) => document.getElementById(id);

  const elements = {
    video: $("camera-video"),
    canvas: $("landmark-canvas"),
    videoStage: $("video-stage"),
    hudOverlay: $("hud-overlay-text"),

    // Indicadores independientes
    badgeCam: $("badge-cam"),
    badgeWs: $("badge-ws"),
    badgeApi: $("badge-api"),
    badgeRds: $("badge-rds"),
    badgeControllerState: $("badge-controller-state"),
    badgeVehicleInfo: $("badge-vehicle-info"),

    // Controles principales
    btnCameraToggle: $("btn-camera-toggle"),
    btnCalibrate: $("btn-calibrate"),
    btnModeLocal: $("btn-mode-local"),
    btnModeArm: $("btn-mode-arm"),
    btnEmergencyStop: $("btn-emergency-stop"),
    selectGestureMode: $("select-gesture-mode"),
    badgeGestureMode: $("badge-gesture-mode"),
    calibrationInfo: $("calibration-info"),
    armRequirementsHint: $("arm-requirements-hint"),

    // Opciones de vision y umbrales
    checkMirrorView: $("check-mirror-view"),
    checkSwapHandedness: $("check-swap-handedness"),
    checkDiagonals: $("check-diagonals"),
    selectMaxFps: $("select-max-fps"),
    inputConfirmMs: $("input-confirm-ms"),
    inputCriticalMs: $("input-critical-ms"),
    inputLossMs: $("input-loss-ms"),
    inputPinchThreshold: $("input-pinch-threshold"),
    inputDeadzoneRatio: $("input-deadzone-ratio"),
    inputSectorHysteresis: $("input-sector-hysteresis"),
    labelConfirmMs: $("label-confirm-ms"),
    labelCriticalMs: $("label-critical-ms"),
    labelLossMs: $("label-loss-ms"),
    labelPinchThreshold: $("label-pinch-threshold"),
    labelDeadzoneRatio: $("label-deadzone-ratio"),
    labelSectorHysteresis: $("label-sector-hysteresis"),
    btnResetThresholds: $("btn-reset-thresholds"),

    // Telemetria 4 pasos
    telGestureLabel: $("tel-gesture-label"),
    telGestureHeuristic: $("tel-gesture-heuristic"),
    telGestureHandedness: $("tel-gesture-handedness"),
    telMetricPinch: $("tel-metric-pinch"),
    telMetricIndexAngle: $("tel-metric-index-angle"),
    telMetricPalmVec: $("tel-metric-palm-vec"),

    telReqCommand: $("tel-req-command"),
    telReqMeta: $("tel-req-meta"),

    telHttpStatus: $("tel-http-status"),
    telHttpMeta: $("tel-http-meta"),

    telWsEvent: $("tel-ws-event"),
    telWsMeta: $("tel-ws-meta"),
    telWsDisclaimer: $("tel-ws-disclaimer"),

    // Auth y WSS
    formLogin: $("form-login"),
    inputLoginEmail: $("input-login-email"),
    inputLoginPassword: $("input-login-password"),
    btnLogin: $("btn-login"),
    btnLogout: $("btn-logout"),
    sessionUserBadge: $("session-user-badge"),
    inputVehicleId: $("input-vehicle-id"),
    btnGuestSession: $("btn-guest-session"),
    btnCloseGuestSession: $("btn-close-guest-session"),
    guestSessionStatus: $("guest-session-status"),
    inputWsPath: $("input-ws-path"),
    inputWsToken: $("input-ws-token"),
    btnWsConnect: $("btn-ws-connect"),
    btnWsDisconnect: $("btn-ws-disconnect"),
    btnHealthRefresh: $("btn-health-refresh"),

    // Leyenda y consola
    legendBody: $("gesture-legend-body"),
    legendModeLabel: $("legend-mode-label"),
    consoleList: $("console-list"),
    btnClearConsole: $("btn-clear-console"),
  };

  function setBadge(el, text, variant) {
    if (!el) return;
    el.textContent = text;
    el.className = `badge status-pill bg-${variant}`;
  }

  function updateCameraStatus({ active, status, detail }) {
    const map = {
      active: ["Cámara: Activa", "success"],
      starting: ["Cámara: Iniciando", "warning text-dark"],
      error: ["Cámara: Error", "danger"],
      inactive: ["Cámara: Inactiva", "secondary"],
    };
    const [label, variant] = map[status] || [active ? "Cámara: Activa" : "Cámara: Inactiva", "secondary"];
    setBadge(elements.badgeCam, detail ? `${label} · ${detail}` : label, variant);
    if (elements.btnCameraToggle) {
      elements.btnCameraToggle.textContent = active ? "Cerrar cámara" : "Iniciar cámara";
      elements.btnCameraToggle.classList.toggle("btn-outline-danger", active);
      elements.btnCameraToggle.classList.toggle("btn-primary", !active);
    }
    if (elements.btnCalibrate) {
      elements.btnCalibrate.disabled = !active;
    }
  }

  function updateWsStatus({ status, detail }) {
    const map = {
      connected: ["WSS: Conectado", "success"],
      connecting: ["WSS: Conectando", "warning text-dark"],
      reconnecting: ["WSS: Reconectando", "warning text-dark"],
      error: ["WSS: Error", "danger"],
      disconnected: ["WSS: Desconectado", "secondary"],
    };
    const [label, variant] = map[status] || ["WSS: Desconectado", "secondary"];
    setBadge(elements.badgeWs, detail && status !== "disconnected" ? `${label} (${detail})` : label, variant);
  }

  function updateApiAndRdsStatus({ apiOnline, apiDetail, rdsStatus, rdsLatencyMs }) {
    if (apiOnline) {
      setBadge(elements.badgeApi, `API AWS: Online${apiDetail ? ` (${apiDetail})` : ""}`, "success");
    } else {
      setBadge(elements.badgeApi, `API AWS: Offline${apiDetail ? ` (${apiDetail})` : ""}`, "danger");
    }

    // Regla obligatoria: si falta campo RDS o no responde, mostrar exactamente "Sin verificar"
    if (rdsStatus === "online") {
      const lat = Number.isFinite(rdsLatencyMs) ? ` · ${rdsLatencyMs} ms` : "";
      setBadge(elements.badgeRds, `RDS: Online${lat}`, "success");
    } else if (rdsStatus === "offline" || rdsStatus === "error") {
      setBadge(elements.badgeRds, "RDS: Offline", "danger");
    } else {
      setBadge(elements.badgeRds, "RDS: Sin verificar", "secondary");
    }
  }

  function updateControllerState(ctrlState) {
    if (!ctrlState) return;
    const stateColors = {
      DESARMADO: "secondary",
      LOCAL: "info text-dark",
      ARMADO: "success",
      ENVIANDO: "warning text-dark",
      ERROR: "danger",
    };
    const variant = stateColors[ctrlState.state] || "secondary";
    setBadge(elements.badgeControllerState, `Estado: ${ctrlState.state} (${ctrlState.controlMode})`, variant);

    if (elements.btnModeArm) {
      elements.btnModeArm.disabled = !ctrlState.canArm || ctrlState.state === "ARMADO" || ctrlState.state === "ENVIANDO";
      const missing = ctrlState.missingArmRequirements || [];
      elements.btnModeArm.title =
        missing.length > 0 ? `Falta: ${missing.join(", ")}` : "Habilitar envío real por REST";
    }
    if (elements.armRequirementsHint) {
      const missing = ctrlState.missingArmRequirements || [];
      if (ctrlState.state === "ARMADO" || ctrlState.state === "ENVIANDO") {
        elements.armRequirementsHint.textContent = "Sistema ARMADO (envío REST activo)";
        elements.armRequirementsHint.className = "fw-semibold text-success";
      } else if (missing.length > 0) {
        elements.armRequirementsHint.textContent = `Para armar falta: ${missing.join(", ")}`;
        elements.armRequirementsHint.className = "fw-semibold text-warning";
      } else {
        elements.armRequirementsHint.textContent = "Listo para armar";
        elements.armRequirementsHint.className = "fw-semibold text-info";
      }
    }
    if (elements.btnModeLocal) {
      elements.btnModeLocal.classList.toggle("active", ctrlState.controlMode === "LOCAL");
    }
    if (elements.selectGestureMode && elements.selectGestureMode.value !== ctrlState.gestureMode) {
      elements.selectGestureMode.value = ctrlState.gestureMode;
    }
    if (elements.badgeGestureMode) {
      elements.badgeGestureMode.textContent =
        ctrlState.gestureMode === "one_hand" ? "Modo 1 mano" : "Modo 2 manos";
    }
  }

  function updateGestureTelemetry(evaluation) {
    if (!evaluation) return;
    if (elements.hudOverlay) {
      const codeStr = evaluation.physicalCode !== null ? ` [${evaluation.physicalCode}]` : "";
      elements.hudOverlay.textContent = `${evaluation.gestureLabel}${codeStr}`;
    }
    if (elements.telGestureLabel) {
      const codeText = evaluation.physicalCode !== null ? ` (Código ${evaluation.physicalCode})` : "";
      elements.telGestureLabel.textContent = `${evaluation.gestureLabel}${codeText}`;
    }
    if (elements.telGestureHeuristic) {
      const pct = Math.round((evaluation.heuristicScore?.value ?? 0) * 100);
      elements.telGestureHeuristic.textContent = `${evaluation.heuristicScore?.label ?? "Score heurístico"}: ${pct}%`;
    }
    if (elements.telGestureHandedness) {
      elements.telGestureHandedness.textContent = `Lateralidad MediaPipe: ${evaluation.handednessSummary || "Sin detección"}`;
    }

    const m = evaluation.metrics || {};
    if (elements.telMetricPinch) {
      elements.telMetricPinch.textContent =
        m.pinchRatio !== null && m.pinchRatio !== undefined ? `dist(4,8)/dist(0,9): ${m.pinchRatio}` : "dist(4,8)/dist(0,9): --";
    }
    if (elements.telMetricIndexAngle) {
      elements.telMetricIndexAngle.textContent =
        m.indexAngleDeg !== null && m.indexAngleDeg !== undefined ? `Ángulo 5→8: ${m.indexAngleDeg}°` : "Ángulo 5→8: --";
    }
    if (elements.telMetricPalmVec) {
      elements.telMetricPalmVec.textContent = m.palmVector09
        ? `Vector 0→9: (${m.palmVector09.dx}, ${m.palmVector09.dy}) · ${m.palmVector09.angleDeg}°`
        : "Vector 0→9: --";
    }
  }

  function updateRequestedCommand(cmd) {
    if (!cmd) {
      if (elements.telReqCommand) elements.telReqCommand.textContent = "Sin comando solicitado";
      if (elements.telReqMeta) elements.telReqMeta.textContent = "--";
      return;
    }
    if (elements.telReqCommand) {
      elements.telReqCommand.textContent = `${cmd.physicalCode} · ${cmd.nombre}${cmd.esEmergencia ? " [EMERGENCIA]" : ""}`;
    }
    if (elements.telReqMeta) {
      const idPart = cmd.idComando ? `id_comando=${cmd.idComando}` : "id_comando=local";
      elements.telReqMeta.textContent = `Modo ${cmd.mode} · ${idPart} · Motivo: ${cmd.reason}`;
    }
  }

  function updateHttpAcceptance({ statusText, detailText, ok = true }) {
    if (elements.telHttpStatus) {
      elements.telHttpStatus.textContent = statusText || "Sin envío HTTP";
      elements.telHttpStatus.classList.toggle("text-success", ok === true);
      elements.telHttpStatus.classList.toggle("text-danger", ok === false);
      elements.telHttpStatus.classList.toggle("text-body-secondary", ok === null);
    }
    if (elements.telHttpMeta) {
      elements.telHttpMeta.textContent = detailText || "--";
    }
  }

  function updateWsTelemetry(wsEvent) {
    if (!wsEvent) {
      if (elements.telWsEvent) elements.telWsEvent.textContent = "Sin eventos WSS recibidos";
      if (elements.telWsMeta) elements.telWsMeta.textContent = "--";
      if (elements.telWsDisclaimer) {
        elements.telWsDisclaimer.textContent = "Nota: Un evento WSS confirma difusión en servidor, NO movimiento físico del ESP8266.";
      }
      return;
    }
    if (elements.telWsEvent) {
      const codeStr = wsEvent.codigoFisico !== null ? `Código ${wsEvent.codigoFisico} · ` : "";
      elements.telWsEvent.textContent = `${wsEvent.eventType}: ${codeStr}${wsEvent.nombre}`;
    }
    if (elements.telWsMeta) {
      const cmdStr = wsEvent.idComando !== null ? `id_comando=${wsEvent.idComando} · ` : "";
      elements.telWsMeta.textContent = `Vehículo #${wsEvent.vehicleId} · ${cmdStr}${wsEvent.timestamp}`;
    }
    if (elements.telWsDisclaimer) {
      elements.telWsDisclaimer.textContent = wsEvent.note;
    }
  }

  function updateAuthSession({ user, vehicleText, guestSession }) {
    if (elements.sessionUserBadge) {
      if (user) {
        elements.sessionUserBadge.textContent = `Sesión: ${user.nombre} (${user.rol})`;
        elements.sessionUserBadge.className = "badge bg-success";
      } else {
        elements.sessionUserBadge.textContent = "Sin sesión autenticada (solo modo LOCAL)";
        elements.sessionUserBadge.className = "badge bg-secondary";
      }
    }
    if (elements.btnLogout) {
      elements.btnLogout.disabled = !user;
    }
    if (elements.btnLogin) {
      elements.btnLogin.disabled = Boolean(user);
    }
    if (elements.btnGuestSession) {
      elements.btnGuestSession.disabled = !user;
    }
    if (elements.btnCloseGuestSession) {
      elements.btnCloseGuestSession.disabled = !user;
    }
    if (elements.badgeVehicleInfo && vehicleText) {
      elements.badgeVehicleInfo.textContent = vehicleText;
    }
    if (elements.guestSessionStatus) {
      elements.guestSessionStatus.textContent = guestSession || "Sin sesión de invitado activa";
    }
  }

  function renderGestureLegend(legendItems, mode) {
    if (!elements.legendBody) return;
    if (elements.legendModeLabel) {
      elements.legendModeLabel.textContent =
        mode === "one_hand" ? "Leyenda activa: Modo 1 mano" : "Leyenda activa: Modo 2 manos (predeterminado)";
    }

    const fragment = document.createDocumentFragment();
    for (const item of legendItems) {
      const tr = document.createElement("tr");
      if (!item.available) {
        tr.classList.add("table-secondary", "opacity-75");
      }

      const tdHand = document.createElement("td");
      tdHand.textContent = item.hand;

      const tdGesture = document.createElement("td");
      tdGesture.textContent = item.gesture;

      const tdCode = document.createElement("td");
      const codeBadge = document.createElement("span");
      codeBadge.className = item.physicalCode === 12 ? "badge bg-danger" : "badge bg-dark border border-secondary";
      codeBadge.textContent = String(item.physicalCode);
      tdCode.appendChild(codeBadge);

      const tdName = document.createElement("td");
      tdName.textContent = item.commandName;

      const tdTiming = document.createElement("td");
      tdTiming.textContent = item.timing;

      const tdStatus = document.createElement("td");
      const stBadge = document.createElement("span");
      stBadge.className = item.available ? "badge bg-success-subtle text-success-emphasis" : "badge bg-warning-subtle text-warning-emphasis";
      stBadge.textContent = item.availabilityLabel;
      tdStatus.appendChild(stBadge);

      tr.append(tdHand, tdGesture, tdCode, tdName, tdTiming, tdStatus);
      fragment.appendChild(tr);
    }

    elements.legendBody.replaceChildren(fragment);
  }

  function appendLog(level, message) {
    if (!elements.consoleList) return;
    const now = new Date();
    const ts = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}:${String(
      now.getSeconds()
    ).padStart(2, "0")}.${String(now.getMilliseconds()).padStart(3, "0")}`;

    const li = document.createElement("li");
    li.className = `console-entry console-${level}`;

    const timeSpan = document.createElement("span");
    timeSpan.className = "console-time";
    timeSpan.textContent = `[${ts}] `;

    const msgSpan = document.createElement("span");
    msgSpan.textContent = String(message);

    li.append(timeSpan, msgSpan);
    elements.consoleList.prepend(li);

    while (elements.consoleList.children.length > maxConsoleEntries) {
      elements.consoleList.removeChild(elements.consoleList.lastElementChild);
    }
  }

  function clearLogs() {
    if (elements.consoleList) {
      elements.consoleList.replaceChildren();
    }
  }

  function syncThresholdLabels(values) {
    if (elements.labelConfirmMs) elements.labelConfirmMs.textContent = `${values.confirmMs} ms`;
    if (elements.labelCriticalMs) elements.labelCriticalMs.textContent = `${values.criticalConfirmMs} ms`;
    if (elements.labelLossMs) elements.labelLossMs.textContent = `${values.lossTimeoutMs} ms`;
    if (elements.labelPinchThreshold) elements.labelPinchThreshold.textContent = Number(values.pinchThreshold).toFixed(2);
    if (elements.labelDeadzoneRatio) elements.labelDeadzoneRatio.textContent = Number(values.joystickDeadzoneRatio).toFixed(2);
    if (elements.labelSectorHysteresis) elements.labelSectorHysteresis.textContent = `${values.sectorHysteresisDeg}°`;
  }

  function updateCalibrationText(calibration) {
    if (!elements.calibrationInfo) return;
    if (!calibration) {
      elements.calibrationInfo.textContent = "Calibración: Sin calibrar (valores base)";
      return;
    }
    elements.calibrationInfo.textContent = `Calibración OK · Palma 0→9=${calibration.palmLength.toFixed(3)} · Ajuste roll=${Math.round(
      calibration.rollOffsetDeg
    )}°`;
  }

  return {
    elements,
    updateCameraStatus,
    updateWsStatus,
    updateApiAndRdsStatus,
    updateControllerState,
    updateGestureTelemetry,
    updateRequestedCommand,
    updateHttpAcceptance,
    updateWsTelemetry,
    updateAuthSession,
    renderGestureLegend,
    appendLog,
    clearLogs,
    syncThresholdLabels,
    updateCalibrationText,
  };
}
