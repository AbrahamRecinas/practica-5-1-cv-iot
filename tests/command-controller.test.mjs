import test from "node:test";
import assert from "node:assert/strict";

import { createCommandController, CONTROLLER_STATES } from "../js/command-controller.js";

function sampleCatalog() {
  return [
    { id_comando: 101, codigo_fisico: 1, nombre: "Avanzar", activo: 1, permitido_invitado: 1 },
    { id_comando: 102, codigo_fisico: 2, nombre: "Retroceder", activo: 1, permitido_invitado: 1 },
    { id_comando: 105, codigo_fisico: 5, nombre: "Alzar pala", activo: 1, permitido_invitado: 1 },
    { id_comando: 109, codigo_fisico: 9, nombre: "Luces", activo: 1, permitido_invitado: 1 },
    { id_comando: 111, codigo_fisico: 11, nombre: "Demo fábrica", activo: 0, permitido_invitado: 0 },
    { id_comando: 112, codigo_fisico: 12, nombre: "Detener", activo: 1, permitido_invitado: 1 },
    { id_comando: 113, codigo_fisico: 13, nombre: "Encender", activo: 1, permitido_invitado: 0 },
    { id_comando: 114, codigo_fisico: 14, nombre: "Apagar", activo: 1, permitido_invitado: 0 },
  ];
}

function cmdEval(code, label = `Cmd ${code}`) {
  return {
    status: "COMMAND",
    physicalCode: code,
    gestureKey: `KEY_${code}`,
    gestureLabel: label,
    immediate: false,
    isEmergency: false,
    isConflict: false,
  };
}

test("Inicia en LOCAL y DESARMADO; bloquea armado si falta API AWS o WSS o sesion", () => {
  const ctrl = createCommandController();
  const initial = ctrl.getState();
  assert.equal(initial.state, CONTROLLER_STATES.DESARMADO);
  assert.equal(initial.controlMode, "LOCAL");

  ctrl.setCatalogo(sampleCatalog(), "USUARIO");
  ctrl.setCanalDisponible({ apiOnline: true, wsOnline: false, authenticated: true });
  const rejected = ctrl.armar();
  assert.equal(rejected.ok, false);
  assert.ok(rejected.missing.includes("WSS"));

  ctrl.setCanalDisponible({ wsOnline: true });
  const armed = ctrl.armar();
  assert.equal(armed.ok, true);
  assert.equal(ctrl.getState().state, CONTROLLER_STATES.ARMADO);
});

test("Confirmacion 250 ms estandar, bloqueo de duplicados y envio unico por transicion", async () => {
  const sent = [];
  const ctrl = createCommandController({
    onDispatchCommand: async (payload) => {
      sent.push(payload);
      return { ok: true };
    },
  });

  ctrl.setCatalogo(sampleCatalog(), "USUARIO");
  ctrl.setCanalDisponible({ apiOnline: true, wsOnline: true, authenticated: true });
  ctrl.armar();

  // t=0: inicia candidato 1 (no envia antes de 250 ms)
  ctrl.actualizar(cmdEval(1, "Avanzar"), 1000);
  ctrl.actualizar(cmdEval(1, "Avanzar"), 1200);
  assert.equal(sent.length, 0);

  // t=250 ms: despacha una sola vez
  ctrl.actualizar(cmdEval(1, "Avanzar"), 1250);
  await Promise.resolve();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].id_comando, 101);
  assert.equal(sent[0].codigo_fisico, 1);

  // Frames adicionales con el mismo gesto NO deben enviar duplicados
  ctrl.actualizar(cmdEval(1, "Avanzar"), 1400);
  ctrl.actualizar(cmdEval(1, "Avanzar"), 1800);
  await Promise.resolve();
  assert.equal(sent.length, 1);

  // Transicion a otro comando (5) requiere otros 250 ms
  ctrl.actualizar(cmdEval(5, "Alzar pala"), 2000);
  ctrl.actualizar(cmdEval(5, "Alzar pala"), 2200);
  assert.equal(sent.length, 1);
  ctrl.actualizar(cmdEval(5, "Alzar pala"), 2250);
  await Promise.resolve();
  assert.equal(sent.length, 2);
  assert.equal(sent[1].id_comando, 105);
});

test("Confirmacion reforzada 550 ms para ENCENDER (13) y APAGAR (14)", async () => {
  const sent = [];
  const ctrl = createCommandController({
    onDispatchCommand: async (payload) => {
      sent.push(payload);
      return { ok: true };
    },
  });

  ctrl.setCatalogo(sampleCatalog(), "USUARIO");
  ctrl.setCanalDisponible({ apiOnline: true, wsOnline: true, authenticated: true });
  ctrl.armar();

  ctrl.actualizar(cmdEval(13, "Encender"), 1000);
  ctrl.actualizar(cmdEval(13, "Encender"), 1300); // 300 ms: aun no!
  await Promise.resolve();
  assert.equal(sent.length, 0);

  ctrl.actualizar(cmdEval(13, "Encender"), 1550); // 550 ms: confirmado!
  await Promise.resolve();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].id_comando, 113);
});

test("Perdida de seguimiento o gesto ambiguo >= 200 ms dispara 12 DETENER", async () => {
  const sent = [];
  const ctrl = createCommandController({
    onDispatchCommand: async (payload) => {
      sent.push(payload);
      return { ok: true };
    },
  });

  ctrl.setCatalogo(sampleCatalog(), "USUARIO");
  ctrl.setCanalDisponible({ apiOnline: true, wsOnline: true, authenticated: true });
  ctrl.armar();

  ctrl.actualizar(cmdEval(1), 1000);
  ctrl.actualizar(cmdEval(1), 1250);
  await Promise.resolve();
  assert.equal(sent.length, 1);

  // Perdida de mano
  ctrl.actualizar({ status: "NO_HAND", physicalCode: null }, 1300);
  ctrl.actualizar({ status: "NO_HAND", physicalCode: null }, 1450); // 150 ms
  await Promise.resolve();
  assert.equal(sent.length, 1);

  ctrl.actualizar({ status: "NO_HAND", physicalCode: null }, 1500); // 200 ms -> STOP 12
  await Promise.resolve();
  assert.equal(sent.length, 2);
  assert.equal(sent[1].codigo_fisico, 12);
  assert.equal(sent[1].es_emergencia, true);

  // Ambiguo mantenido no duplica 12 si ya esta detenido
  ctrl.actualizar({ status: "AMBIGUOUS", physicalCode: null }, 1800);
  ctrl.actualizar({ status: "AMBIGUOUS", physicalCode: null }, 2100);
  await Promise.resolve();
  assert.equal(sent.length, 2);
});

test("Puno / ambos punos / conflicto inmediato y cambio de modo disparan 12 DETENER inmediato", async () => {
  const sent = [];
  const ctrl = createCommandController({
    onDispatchCommand: async (payload) => {
      sent.push(payload);
      return { ok: true };
    },
  });

  ctrl.setCatalogo(sampleCatalog(), "USUARIO");
  ctrl.setCanalDisponible({ apiOnline: true, wsOnline: true, authenticated: true });
  ctrl.armar();

  // Conflicto inmediato sin esperar 250 ms
  ctrl.actualizar(
    {
      status: "CONFLICT",
      physicalCode: 12,
      gestureKey: "DUAL_HAND_CONFLICT",
      immediate: true,
      isConflict: true,
    },
    1000
  );
  await Promise.resolve();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].codigo_fisico, 12);

  // Mover luego cambiar de modo 2 manos -> 1 mano dispara 12 inmediato
  ctrl.actualizar(cmdEval(1), 1100);
  ctrl.actualizar(cmdEval(1), 1350);
  await Promise.resolve();
  assert.equal(sent.length, 2);
  assert.equal(sent[1].codigo_fisico, 1);

  ctrl.setModoGestos("one_hand");
  await Promise.resolve();
  assert.equal(sent.length, 3);
  assert.equal(sent[2].codigo_fisico, 12);
});

test("Respeta comandos inactivos y restricciones de rol INVITADO", async () => {
  const sent = [];
  const blocked = [];
  const ctrl = createCommandController({
    onDispatchCommand: async (payload) => {
      sent.push(payload);
      return { ok: true };
    },
    onEvent: (e) => {
      if (e.type === "command_blocked") blocked.push(e);
    },
  });

  ctrl.setCatalogo(sampleCatalog(), "INVITADO");
  ctrl.setCanalDisponible({ apiOnline: true, wsOnline: true, authenticated: true });
  ctrl.armar();

  // Codigo 13 (Encender) restringido para INVITADO
  ctrl.actualizar(cmdEval(13), 1000);
  ctrl.actualizar(cmdEval(13), 1600);
  await Promise.resolve();
  assert.equal(sent.length, 0);
  assert.equal(blocked[0].reason, "RESTRINGIDO_INVITADO");

  // Codigo 11 (Demo) inactivo (activo=0)
  ctrl.actualizar(cmdEval(11), 2000);
  ctrl.actualizar(cmdEval(11), 2600);
  await Promise.resolve();
  assert.equal(sent.length, 0);
  assert.equal(blocked[1].reason, "COMANDO_INACTIVO");
});

test("Desarme tras STOP UI, visibilitychange, error HTTP e invalidacion de respuestas tardias", async () => {
  let resolveLatePromise;
  const staleIgnored = [];
  const sent = [];

  const ctrl = createCommandController({
    onDispatchCommand: (payload) => {
      sent.push(payload);
      if (payload.codigo_fisico === 1) {
        return new Promise((resolve) => {
          resolveLatePromise = resolve;
        });
      }
      return Promise.resolve({ ok: true });
    },
    onEvent: (e) => {
      if (e.type === "stale_response_ignored") staleIgnored.push(e);
    },
  });

  ctrl.setCatalogo(sampleCatalog(), "USUARIO");
  ctrl.setCanalDisponible({ apiOnline: true, wsOnline: true, authenticated: true });
  ctrl.armar();

  // Inicia envio lento de codigo 1 -> pasa a ENVIANDO
  ctrl.actualizar(cmdEval(1), 1000);
  ctrl.actualizar(cmdEval(1), 1250);
  assert.equal(ctrl.getState().state, CONTROLLER_STATES.ENVIANDO);

  // Usuario presiona STOP de emergencia antes de que responda el HTTP anterior
  ctrl.dispararParoEmergencia("UI_STOP_BUTTON");
  assert.equal(ctrl.getState().state, CONTROLLER_STATES.DESARMADO);

  // Llega respuesta tardia del comando 1 -> debe ignorarse por epoch
  resolveLatePromise({ late: true });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(staleIgnored.length, 1);
  assert.equal(ctrl.getState().state, CONTROLLER_STATES.DESARMADO);

  // Rearme manual y visibilitychange -> desarma y envia 12
  ctrl.armar();
  ctrl.handleVisibilityHidden();
  await Promise.resolve();
  assert.equal(ctrl.getState().state, CONTROLLER_STATES.DESARMADO);
  assert.equal(sent[sent.length - 1].codigo_fisico, 12);

  // Sin red no afirma paro remoto ni reproduce comandos al reconectar
  ctrl.armar();
  ctrl.setCanalDisponible({ apiOnline: false });
  assert.equal(ctrl.getState().state, CONTROLLER_STATES.DESARMADO);
  ctrl.setCanalDisponible({ apiOnline: true });
  assert.equal(ctrl.getState().state, CONTROLLER_STATES.DESARMADO); // exige rearme manual
});
