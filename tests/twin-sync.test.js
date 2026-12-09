/**
 * Pruebas unitarias deterministas de sincronizacion WSS, seguridad y control multimodal — Fase 2
 * Ejecutar con: node tests/twin-sync.test.js
 */

import { ExcavatorKinematics } from "../js/twin/excavatorKinematics.js";
import { TwinSyncController, INPUT_MODES, OP_MODES } from "../js/twin/twinSyncController.js";
import { classifyHandLandmarks } from "../js/twin/inputAdapters.js";

const results = [];
function assert(name, condition, details = "") {
  results.push({ name, passed: Boolean(condition), details });
}

function createHarness() {
  const sent = [];
  const kin = new ExcavatorKinematics();
  const mockTransport = {
    enviarMovimiento: async (idComando, origen, vehicleId) => {
      sent.push({ idComando, origen, vehicleId });
      return { ok: true, id_comando: idComando };
    }
  };
  const ctrl = new TwinSyncController(kin, mockTransport, { vehicleId: 1 });
  return { kin, ctrl, sent };
}

async function run() {
  // 1. DEMO local por defecto: anima gemelo 3D SIN escribir a AWS/RDS
  {
    const { kin, ctrl, sent } = createHarness();
    const res = await ctrl.submitInputCommand(INPUT_MODES.JOYSTICK, "AVANZAR", { durationMs: 1000 });
    assert(
      "1. Modo DEMO local por defecto anima el gemelo 3D con 0 escrituras HTTP a AWS",
      ctrl.opMode === OP_MODES.DEMO && res.accepted && kin.activeCommand === "AVANZAR" && sent.length === 0,
      `mode=${ctrl.opMode}, active=${kin.activeCommand}, sent=${sent.length}`
    );
  }

  // 2. Exclusividad de 4 entradas y STOP automatico al cambiar de entrada
  {
    const { kin, ctrl } = createHarness();
    await ctrl.submitInputCommand(INPUT_MODES.JOYSTICK, "AVANZAR", { durationMs: 2000 });
    // Entrada inactiva (GESTOS) debe ser bloqueada
    const blocked = await ctrl.submitInputCommand(INPUT_MODES.GESTOS, "SUBIR_BRAZO");
    // Cambiar a GESTOS debe ejecutar STOP automatico
    await ctrl.setActiveInput(INPUT_MODES.GESTOS);
    assert(
      "2. Bloquea entradas inactivas y ejecuta STOP automatico al cambiar de modalidad",
      blocked.accepted === false && ctrl.activeInput === INPUT_MODES.GESTOS && kin.activeCommand === "DETENER",
      `blocked=${blocked.accepted}, activeInput=${ctrl.activeInput}, cmd=${kin.activeCommand}`
    );
  }

  // 3. REAL inicia desarmado y exige watchdog confirmado + WSS activo antes de armar
  {
    const { ctrl, sent } = createHarness();
    await ctrl.setOpMode(OP_MODES.REAL);
    const armNoWatchdog = ctrl.setRealArmed(true);
    ctrl.setWatchdogConfirmed(true);
    const armNoWs = ctrl.setRealArmed(true);
    ctrl.setWsOnline(true);
    const armOk = ctrl.setRealArmed(true);
    assert(
      "3. Modo REAL inicia desarmado y exige watchdog + canal WSS antes de armar",
      armNoWatchdog === false && armNoWs === false && armOk === true && sent.length === 0,
      `noWatch=${armNoWatchdog}, noWs=${armNoWs}, ok=${armOk}`
    );
  }

  // 4. Confirmacion explicita de voz en CONTROL (propuesta NO ejecuta hasta confirmar)
  {
    const { kin, ctrl, sent } = createHarness();
    await ctrl.setActiveInput(INPUT_MODES.VOZ_IA);
    ctrl.receiveVoiceProposal({ valido: true, transcripcion: "sube el brazo", id_comando: 5, duracion_ms: 1000 }, 1000);
    const notExecutedYet = kin.activeCommand === "DETENER" && sent.length === 0;
    const confirmed = await ctrl.confirmVoiceProposal(2000);
    assert(
      "4. IA por Voz solo propone y ejecuta en DEMO unicamente tras confirmacion explicita",
      notExecutedYet && confirmed.accepted && kin.activeCommand === "SUBIR_BRAZO",
      `notExec=${notExecutedYet}, cmd=${kin.activeCommand}`
    );
  }

  // 5. En REAL, HTTP 200 NO mueve el gemelo; se anima a partir del evento WSS valido y filtrado
  {
    const { kin, ctrl, sent } = createHarness();
    await ctrl.setOpMode(OP_MODES.REAL);
    ctrl.setWatchdogConfirmed(true);
    ctrl.setWsOnline(true);
    ctrl.setRealArmed(true);

    await ctrl.submitInputCommand(INPUT_MODES.JOYSTICK, "GIRAR_CARRO_IZQ");
    const stillWaitingWss = sent.length === 1 && sent[0].idComando === 7 && kin.activeCommand === "DETENER";

    // Evento de otro vehiculo (#2) debe ignorarse
    const ignoredOther = ctrl.handleWsEvent({ tipo: "MOVIMIENTO_INDIVIDUAL", id_vehiculo: 2, id_comando: 1, comando: "AVANZAR" }, 5000);
    // Evento valido del vehiculo #1 debe animar el gemelo y correlacionar con HTTP
    const applied = ctrl.handleWsEvent({ tipo: "MOVIMIENTO_INDIVIDUAL", id_vehiculo: 1, id_comando: 7, comando: "GIRAR_CARRO_IZQ", seq: 10 }, 5050);

    assert(
      "5. En REAL anima el gemelo tras evento WSS valido de vehiculo #1 (ignora otro vehiculo)",
      stillWaitingWss && ignoredOther.applied === false && applied.applied && applied.correlated && kin.activeCommand === "GIRAR_CARRO_IZQ",
      `wait=${stillWaitingWss}, other=${ignoredOther.applied}, applied=${applied.applied}, cmd=${kin.activeCommand}`
    );
  }

  // 6. Deduplicacion y descarte de eventos WSS duplicados u obsoletos por secuencia
  {
    const { ctrl } = createHarness();
    await ctrl.setOpMode(OP_MODES.REAL);
    const e1 = ctrl.handleWsEvent({ tipo: "MOVIMIENTO_INDIVIDUAL", id_vehiculo: 1, id_comando: 1, comando: "AVANZAR", seq: 20 }, 10000);
    const eDup = ctrl.handleWsEvent({ tipo: "MOVIMIENTO_INDIVIDUAL", id_vehiculo: 1, id_comando: 1, comando: "AVANZAR", seq: 20 }, 10050);
    const eOld = ctrl.handleWsEvent({ tipo: "MOVIMIENTO_INDIVIDUAL", id_vehiculo: 1, id_comando: 2, comando: "RETROCEDER", seq: 15 }, 10100);
    assert(
      "6. Ignora eventos WSS duplicados y obsoletos por secuencia monotona",
      e1.applied === true && eDup.applied === false && eOld.applied === false,
      `e1=${e1.applied}, dup=${eDup.applied}, old=${eOld.applied}`
    );
  }

  // 7. Perdida de WSS desarma REAL, detiene visualmente y solicita STOP via HTTP (sin replay)
  {
    const { kin, ctrl, sent } = createHarness();
    await ctrl.setOpMode(OP_MODES.REAL);
    ctrl.setWatchdogConfirmed(true);
    ctrl.setWsOnline(true);
    ctrl.setRealArmed(true);
    ctrl.handleWsEvent({ tipo: "MOVIMIENTO_INDIVIDUAL", id_vehiculo: 1, id_comando: 1, comando: "AVANZAR" }, 20000);

    // Simular desconexion WSS
    ctrl.setWsOnline(false);
    await new Promise((r) => setTimeout(r, 10));
    const stopRequested = sent.some((s) => s.idComando === 9);
    assert(
      "7. Perdida de WSS desarma REAL, detiene el gemelo 3D y solicita STOP por HTTP sin replay",
      ctrl.isRealArmed === false && kin.activeCommand === "DETENER" && stopRequested,
      `armed=${ctrl.isRealArmed}, cmd=${kin.activeCommand}, sent=${JSON.stringify(sent)}`
    );
  }

  // 8. Rutina DEMO_MOVIMIENTO via WSS anima el gemelo 3D incluso en modo DEMO Local y detiene en DEMO_FIN
  {
    const { kin, ctrl } = createHarness();
    // Modo DEMO por defecto; reloj servidor adelantado/atrasado respecto al cliente
    const step1 = ctrl.handleWsEvent({
      tipo: "DEMO_MOVIMIENTO",
      id_vehiculo: 1,
      id_comando: 1,
      comando: "AVANZAR",
      orden: 1,
      duracion_ms: 2000,
      timestamp: "2026-01-01T10:00:00Z"
    }, 500000);
    const active1 = kin.activeCommand;

    const step2 = ctrl.handleWsEvent({
      tipo: "DEMO_MOVIMIENTO",
      id_vehiculo: 1,
      id_comando: 5,
      comando: "SUBIR_BRAZO",
      orden: 2,
      duracion_ms: 1500,
      timestamp: "2026-01-01T10:00:02Z"
    }, 502000);
    const active2 = kin.activeCommand;

    ctrl.handleWsEvent({ tipo: "DEMO_FIN", id_vehiculo: 1 }, 504000);
    assert(
      "8. Rutina DEMO_MOVIMIENTO anima el gemelo 3D en DEMO Local (sin fallo por desfase horario) y detiene en DEMO_FIN",
      step1.applied && active1 === "AVANZAR" && step2.applied && active2 === "SUBIR_BRAZO" && kin.activeCommand === "DETENER",
      `s1=${step1.applied}/${active1}, s2=${step2.applied}/${active2}, end=${kin.activeCommand}`
    );
  }

  // 9. Clasificador de gestos reconoce los 11 comandos RDS (Pinza, Meñique, Signo V, Pulgar arriba, etc.)
  {
    const s = 0.15;
    const ox = 0.5;
    const oy = 0.70;
    const baseOpen = () => {
      const lm = [];
      lm[0] = { x: ox, y: oy, z: 0 };
      lm[1] = { x: ox - s * 0.25, y: oy - s * 0.20, z: -0.01 };
      lm[2] = { x: ox - s * 0.48, y: oy - s * 0.35, z: -0.02 };
      lm[3] = { x: ox - s * 0.65, y: oy - s * 0.55, z: -0.03 };
      lm[4] = { x: ox - s * 0.78, y: oy - s * 0.72, z: -0.04 };
      lm[5] = { x: ox - s * 0.30, y: oy - s * 0.75, z: 0 };
      lm[6] = { x: ox - s * 0.30, y: oy - s * 1.05, z: -0.01 };
      lm[7] = { x: ox - s * 0.30, y: oy - s * 1.30, z: -0.02 };
      lm[8] = { x: ox - s * 0.30, y: oy - s * 1.55, z: -0.03 };
      lm[9] = { x: ox, y: oy - s * 0.80, z: 0 };
      lm[10] = { x: ox, y: oy - s * 1.15, z: -0.01 };
      lm[11] = { x: ox, y: oy - s * 1.40, z: -0.02 };
      lm[12] = { x: ox, y: oy - s * 1.65, z: -0.03 };
      lm[13] = { x: ox + s * 0.28, y: oy - s * 0.74, z: 0 };
      lm[14] = { x: ox + s * 0.28, y: oy - s * 1.05, z: -0.01 };
      lm[15] = { x: ox + s * 0.28, y: oy - s * 1.28, z: -0.02 };
      lm[16] = { x: ox + s * 0.28, y: oy - s * 1.50, z: -0.03 };
      lm[17] = { x: ox + s * 0.50, y: oy - s * 0.65, z: 0 };
      lm[18] = { x: ox + s * 0.50, y: oy - s * 0.88, z: -0.01 };
      lm[19] = { x: ox + s * 0.50, y: oy - s * 1.08, z: -0.02 };
      lm[20] = { x: ox + s * 0.50, y: oy - s * 1.28, z: -0.03 };
      return lm;
    };
    const fist = () => {
      const lm = baseOpen();
      lm[6] = { x: lm[5].x, y: oy - s * 0.95, z: 0.03 };
      lm[7] = { x: lm[5].x, y: oy - s * 0.85, z: 0.05 };
      lm[8] = { x: lm[5].x, y: oy - s * 0.45, z: 0.06 };
      lm[10] = { x: lm[9].x, y: oy - s * 1.00, z: 0.03 };
      lm[11] = { x: lm[9].x, y: oy - s * 0.90, z: 0.05 };
      lm[12] = { x: lm[9].x, y: oy - s * 0.45, z: 0.06 };
      lm[14] = { x: lm[13].x, y: oy - s * 0.95, z: 0.03 };
      lm[15] = { x: lm[13].x, y: oy - s * 0.85, z: 0.05 };
      lm[16] = { x: lm[13].x, y: oy - s * 0.45, z: 0.06 };
      lm[18] = { x: lm[17].x, y: oy - s * 0.85, z: 0.03 };
      lm[19] = { x: lm[17].x, y: oy - s * 0.75, z: 0.05 };
      lm[20] = { x: lm[17].x, y: oy - s * 0.40, z: 0.06 };
      lm[2] = { x: ox - s * 0.20, y: oy - s * 0.40, z: 0.04 };
      lm[3] = { x: ox - s * 0.25, y: oy - s * 0.65, z: 0.06 };
      lm[4] = { x: lm[6].x - 0.01, y: lm[6].y, z: 0.08 };
      return lm;
    };
    const pinch = () => {
      const lm = fist();
      const pt = { x: ox - s * 0.40, y: oy - s * 1.00, z: 0 };
      lm[4] = { ...pt };
      lm[8] = { ...pt };
      return lm;
    };
    const pinky = () => {
      const lm = fist();
      lm[18] = { x: ox + s * 0.50, y: oy - s * 0.88, z: -0.01 };
      lm[19] = { x: ox + s * 0.50, y: oy - s * 1.08, z: -0.02 };
      lm[20] = { x: ox + s * 0.50, y: oy - s * 1.28, z: -0.03 };
      return lm;
    };
    const victory = () => {
      const lm = fist();
      lm[6] = { x: lm[5].x - s * 0.10, y: oy - s * 1.05, z: -0.01 };
      lm[8] = { x: lm[5].x - s * 0.30, y: oy - s * 1.55, z: -0.03 };
      lm[10] = { x: lm[9].x + s * 0.10, y: oy - s * 1.15, z: -0.01 };
      lm[12] = { x: lm[9].x + s * 0.30, y: oy - s * 1.65, z: -0.03 };
      return lm;
    };
    const thumbsUp = () => {
      const lm = fist();
      lm[2] = { x: ox - s * 0.30, y: oy - s * 0.50, z: 0 };
      lm[3] = { x: ox - s * 0.30, y: oy - s * 0.85, z: 0 };
      lm[4] = { x: ox - s * 0.30, y: oy - s * 1.20, z: 0 };
      return lm;
    };
    const lGesture = () => {
      const lm = fist();
      lm[6] = { x: lm[5].x, y: oy - s * 1.05, z: -0.01 };
      lm[8] = { x: lm[5].x, y: oy - s * 1.55, z: -0.03 };
      lm[4] = { x: ox - s * 0.85, y: oy - s * 0.32, z: 0 };
      return lm;
    };

    const rPinch = classifyHandLandmarks(pinch()).command;
    const rPinky = classifyHandLandmarks(pinky()).command;
    const rV = classifyHandLandmarks(victory()).command;
    const rThumb = classifyHandLandmarks(thumbsUp()).command;
    const rFist = classifyHandLandmarks(fist()).command;
    const rL = classifyHandLandmarks(lGesture()).command;
    const rOpen = classifyHandLandmarks(baseOpen()).command;

    assert(
      "9. Gestos reconocen Pinza(CARRO_IZQ), Meñique(CARRO_DER), Signo V(LUCES), Pulgar(SONIDO), Puño(STOP), L(RETROCEDER) y Palma(AVANZAR)",
      rPinch === "GIRAR_CARRO_IZQ" &&
      rPinky === "GIRAR_CARRO_DER" &&
      rV === "LUCES" &&
      rThumb === "SONIDO" &&
      rFist === "DETENER" &&
      rL === "RETROCEDER" &&
      rOpen === "AVANZAR",
      `pinch=${rPinch}, pinky=${rPinky}, v=${rV}, thumb=${rThumb}, fist=${rFist}, L=${rL}, open=${rOpen}`
    );
  }

  // 10. Modo REAL ESP32: auto-armado al conectar WSS, DETENER nunca se bloquea y Voz IA envia auto-STOP al ESP32
  {
    const sent = [];
    const kin = new ExcavatorKinematics();
    const slowTransport = {
      enviarMovimiento: async (idComando, origen, vehicleId) => {
        sent.push({ idComando, origen, vehicleId });
        if (idComando !== 9) {
          await new Promise((r) => setTimeout(r, 40));
        }
        return { ok: true, id_comando: idComando };
      }
    };
    const ctrl = new TwinSyncController(kin, slowTransport, {
      vehicleId: 1,
      initialOpMode: OP_MODES.REAL,
      watchdogConfirmed: true,
      autoArmOnWsOnline: true
    });
    ctrl.setWsOnline(true);
    const armedAuto = ctrl.isRealArmed === true;

    // Enviar AVANZAR lento y soltar a DETENER mientras AVANZAR sigue en vuelo -> DETENER NO debe perderse
    const pMove = ctrl.submitInputCommand(INPUT_MODES.JOYSTICK, "AVANZAR");
    const pStop = ctrl.submitInputCommand(INPUT_MODES.JOYSTICK, "DETENER");
    await Promise.all([pMove, pStop]);
    const stopNotDropped = sent.some((s) => s.idComando === 9);

    // Cambiar a VOZ_IA debe mantener REAL armado y auto-detener tras durationMs
    await ctrl.setActiveInput(INPUT_MODES.VOZ_IA);
    const stayedArmed = ctrl.isRealArmed === true;
    const beforeVoiceCount = sent.length;
    await ctrl.submitInputCommand(INPUT_MODES.VOZ_IA, "RETROCEDER", { durationMs: 120 });
    await new Promise((r) => setTimeout(r, 180));
    const voiceSlice = sent.slice(beforeVoiceCount);
    const voiceSentAndAutoStopped =
      voiceSlice.some((s) => s.idComando === 2) &&
      voiceSlice.some((s) => s.idComando === 9 && s.origen.includes("AUTOSTOP"));

    assert(
      "10. ESP32 REAL: auto-arma con WSS, DETENER nunca se pierde en vuelo y Voz IA envia STOP automatico",
      armedAuto && stopNotDropped && stayedArmed && voiceSentAndAutoStopped,
      `armedAuto=${armedAuto}, stopNotDropped=${stopNotDropped}, stayedArmed=${stayedArmed}, voice=${JSON.stringify(voiceSlice)}`
    );
  }

  let passed = 0;
  console.log("=== PRUEBAS UNITARIAS FASE 2: SINCRONIZACION WSS Y CONTROL MULTIMODAL ===");
  for (const r of results) {
    console.log(`${r.passed ? "[PASS]" : "[FAIL]"} ${r.name}`);
    if (!r.passed) console.error(`       Detalle: ${r.details}`);
    else passed += 1;
  }
  console.log(`\nResumen Sincronizacion: ${passed} / ${results.length} pruebas aprobadas.`);
  if (passed !== results.length) process.exit(1);
}

run();
