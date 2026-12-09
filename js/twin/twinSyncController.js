/**
 * ============================================================================
 * GEMELO DIGITAL — FASE 2: COORDINADOR MULTIMODAL, DEMO/REAL Y SINCRONIZACION WSS
 * ARCHIVO: js/twin/twinSyncController.js
 * DESCRIPCION (SOLID - SRP/DIP, puro y testeable sin DOM ni Three.js):
 *   - Centraliza las 4 entradas (JOYSTICK | GESTOS | GIROSCOPIO | VOZ_IA):
 *     estrictamente UNA activa a la vez; emite STOP al cambiar de entrada.
 *   - Modo DEMO local por defecto (sin escritura a AWS/RDS ni hardware).
 *   - Modo REAL desarmado por defecto; exige habilitacion explicita + confirmacion
 *     de seguridad de watchdog fisico antes de enviar comandos.
 *   - Voz IA propone y exige confirmacion explicita vigente antes de enviar.
 *   - En REAL anima el Gemelo Digital a partir de eventos WSS validos (filtrados
 *     por vehiculo, deduplicados y descartando obsoletos); sin replay al reconectar.
 *   - Distingue: aceptacion HTTP vs evento WSS recibido (pose estimada).
 *   - Ante perdida WSS: desarma, detiene visualmente y solicita STOP si hay HTTP.
 * ============================================================================
 */

export const INPUT_MODES = Object.freeze({
  JOYSTICK: "JOYSTICK",
  GESTOS: "GESTOS",
  GIROSCOPIO: "GIROSCOPIO",
  VOZ_IA: "VOZ_IA"
});

export const OP_MODES = Object.freeze({
  DEMO: "DEMO",
  REAL: "REAL"
});

export const CANONICAL_CATALOG = Object.freeze({
  AVANZAR: 1,
  RETROCEDER: 2,
  GIRAR_IZQUIERDA: 3,
  GIRAR_DERECHA: 4,
  SUBIR_BRAZO: 5,
  BAJAR_BRAZO: 6,
  GIRAR_CARRO_IZQ: 7,
  GIRAR_CARRO_DER: 8,
  ABRIR_PALA: 7,
  CERRAR_PALA: 8,
  DETENER: 9,
  LUCES: 25,
  SONIDO: 26
});

const ID_TO_CANONICAL = Object.freeze({
  1: "AVANZAR",
  2: "RETROCEDER",
  3: "GIRAR_IZQUIERDA",
  4: "GIRAR_DERECHA",
  5: "SUBIR_BRAZO",
  6: "BAJAR_BRAZO",
  7: "GIRAR_CARRO_IZQ",
  8: "GIRAR_CARRO_DER",
  9: "DETENER",
  25: "LUCES",
  26: "SONIDO"
});

export class TwinSyncController {
  constructor(kinematics, transport, options = {}) {
    this.kinematics = kinematics;
    this.transport = transport; // { enviarMovimiento(idComando, origen, vehicleId) }

    this.vehicleId = Number(options.vehicleId ?? 1);
    this.opMode = options.initialOpMode === OP_MODES.REAL ? OP_MODES.REAL : OP_MODES.DEMO;
    this.isRealArmed = false;    // REAL siempre inicia desarmado hasta validar WSS
    this.watchdogConfirmed = Boolean(options.watchdogConfirmed ?? false);
    this.autoArmOnWsOnline = Boolean(options.autoArmOnWsOnline ?? false);
    this.userManuallyDisarmed = false;
    this.activeInput = INPUT_MODES.JOYSTICK;

    this.wsOnline = false;
    this.isSending = false;
    this._autoStopTimer = null;
    this.pendingVoiceProposal = null;
    this.proposalTtlMs = options.proposalTtlMs ?? 15000;

    // Deduplicacion y correlacion de eventos WSS
    this.lastHttpAccepted = null;
    this.lastWsSignature = null;
    this.lastWsTimestamp = 0;
    this.lastWsEventTs = 0;
    this.lastWsSequence = -1;
    this.lastEventMeta = {
      stage: "ESPERA",
      command: "DETENER",
      poseLabel: this.opMode === OP_MODES.REAL ? "REAL · Esperando WSS ESP32" : "Simulación DEMO local",
      detail: this.opMode === OP_MODES.REAL ? "Conectando con AWS/ESP32..." : "Listo en modo DEMO local"
    };

    // Callbacks
    this.onStateChange = options.onStateChange || null;
    this.onTelemetryChange = options.onTelemetryChange || null;
    this.onVoiceProposalChange = options.onVoiceProposalChange || null;
    this.onSafetyAlert = options.onSafetyAlert || null;
  }

  setVehicleId(id) {
    this.vehicleId = Number(id);
    this.lastWsSignature = null;
    this.lastWsSequence = -1;
    this.lastWsTimestamp = 0;
    this.lastWsEventTs = 0;
    this._emitState();
  }

  setWatchdogConfirmed(confirmed) {
    this.watchdogConfirmed = Boolean(confirmed);
    if (!this.watchdogConfirmed && this.isRealArmed) {
      this.isRealArmed = false;
      this.kinematics.stopImmediate();
    }
    this._emitState();
  }

  setWsOnline(online) {
    const wasOnline = this.wsOnline;
    this.wsOnline = Boolean(online);
    if (wasOnline && !this.wsOnline) {
      // Perdida WSS: desarme, parada visual, solicitud STOP si hay HTTP y sin replay
      this.handleWsDisconnect();
    } else if (
      this.wsOnline &&
      this.opMode === OP_MODES.REAL &&
      this.watchdogConfirmed &&
      this.autoArmOnWsOnline &&
      !this.userManuallyDisarmed &&
      !this.isRealArmed
    ) {
      this.isRealArmed = true;
      this.lastEventMeta = {
        stage: "REAL_ARMADO",
        command: "DETENER",
        poseLabel: "REAL · Conectado a ESP32",
        detail: "WSS activo: modo REAL armado y listo para ESP32"
      };
      this._emitState();
      this._emitTelemetry();
    } else {
      this._emitState();
    }
  }

  /**
   * Cambia el modo operativo (DEMO local <-> REAL supervisado). Siempre emite STOP al cambiar.
   */
  async setOpMode(nextMode) {
    if (nextMode !== OP_MODES.DEMO && nextMode !== OP_MODES.REAL) return false;
    if (nextMode === this.opMode) return true;

    await this.triggerEmergencyStop("CAMBIO_MODO_OPERATIVO");
    this.opMode = nextMode;
    this.userManuallyDisarmed = false;
    this.isRealArmed = Boolean(
      nextMode === OP_MODES.REAL &&
      this.autoArmOnWsOnline &&
      this.watchdogConfirmed &&
      this.wsOnline
    );
    this.lastEventMeta = {
      stage: nextMode === OP_MODES.DEMO ? "DEMO" : (this.isRealArmed ? "REAL_ARMADO" : "REAL_DESARMADO"),
      command: "DETENER",
      poseLabel: nextMode === OP_MODES.DEMO
        ? "Simulación DEMO local"
        : (this.isRealArmed ? "REAL · Conectado a ESP32" : "Pose estimada (sin sensores físicos)"),
      detail: nextMode === OP_MODES.DEMO
        ? "Modo DEMO local: sin escritura física ni RDS"
        : (this.isRealArmed ? "Modo REAL armado y listo para ESP32" : "Modo REAL desarmado: requiere habilitación explícita")
    };
    this._emitState();
    this._emitTelemetry();
    return true;
  }

  /**
   * Habilitacion explicita para modo REAL (exige watchdog confirmado y WSS conectado)
   */
  setRealArmed(armed) {
    const next = Boolean(armed);
    if (next) {
      if (this.opMode !== OP_MODES.REAL) {
        this._emitSafety("Cambia primero a modo REAL para armar transmisión.");
        return false;
      }
      if (!this.watchdogConfirmed) {
        this._emitSafety("Confirma el checklist de seguridad (watchdog físico / sin hardware) antes de armar REAL.");
        return false;
      }
      if (!this.wsOnline) {
        this._emitSafety("No se puede armar REAL sin canal WSS activo.");
        return false;
      }
    }

    this.isRealArmed = next;
    this.userManuallyDisarmed = !next;
    if (!this.isRealArmed) {
      this._clearAutoStopTimer();
      this.kinematics.stopImmediate();
      this.cancelVoiceProposal();
    }
    this._emitState();
    return true;
  }

  /**
   * Cambia la entrada activa (estrictamente UNA a la vez) y ejecuta STOP prioritario al cambiar
   */
  async setActiveInput(nextInput) {
    if (!Object.values(INPUT_MODES).includes(nextInput)) return false;
    if (nextInput === this.activeInput) return true;

    await this.triggerEmergencyStop(`CAMBIO_ENTRADA_${this.activeInput}_A_${nextInput}`);
    this.cancelVoiceProposal();
    this.activeInput = nextInput;
    this._emitState();
    return true;
  }

  /**
   * Punto unico de entrada para comandos de Joystick, Gestos o Giroscopio
   */
  async submitInputCommand(sourceInput, commandName, options = {}) {
    // Bloquear fuentes inactivas (una entrada activa a la vez)
    if (sourceInput !== this.activeInput && commandName !== "DETENER") {
      return { accepted: false, reason: `Entrada ${sourceInput} inactiva (activa: ${this.activeInput})` };
    }

    const normalized = String(commandName || "DETENER").toUpperCase();
    const idComando = CANONICAL_CATALOG[normalized];
    if (!idComando) {
      return { accepted: false, reason: `Comando fuera del catálogo real: ${normalized}` };
    }

    const durationMs = Math.max(
      100,
      Math.min(Number(options.durationMs) || 2000, this.kinematics.spec.speeds.maxAuthorizedDurationMs)
    );

    // MODO DEMO LOCAL: sin escritura a AWS/RDS, anima directo el gemelo 3D
    if (this.opMode === OP_MODES.DEMO) {
      this.kinematics.applyCommand(normalized, durationMs);
      this.lastEventMeta = {
        stage: "DEMO_LOCAL",
        command: normalized,
        poseLabel: "Simulación DEMO local",
        detail: `DEMO (${sourceInput}): ${normalized} [ID #${idComando}]`
      };
      this._emitTelemetry();
      return { accepted: true, mode: "DEMO", command: normalized, idComando };
    }

    // MODO REAL: STOP siempre permitido; cualquier otro comando exige REAL ARMADO
    if (!this.isRealArmed && normalized !== "DETENER") {
      this._emitSafety(`REAL DESARMADO: comando ${normalized} bloqueado.`);
      return { accepted: false, reason: "REAL_DESARMADO" };
    }

    this._clearAutoStopTimer();
    const isStop = idComando === 9;
    const isPulseOnly = idComando === 25 || idComando === 26;
    const res = await this._sendRealHttp(idComando, normalized, `CONTROL-TWIN-${sourceInput}`, isStop);

    // Para comandos temporizados (Voz IA o sacudida IMU), enviar DETENER automatico al ESP32 al terminar duracion
    const shouldAutoStop = !isStop && !isPulseOnly && (sourceInput === INPUT_MODES.VOZ_IA || options.autoStop === true);
    if (res?.accepted && shouldAutoStop) {
      this._autoStopTimer = setTimeout(() => {
        this._autoStopTimer = null;
        if (this.opMode === OP_MODES.REAL) {
          this._sendRealHttp(9, "DETENER", `CONTROL-TWIN-${sourceInput}-AUTOSTOP`, true).catch(() => {});
        }
      }, durationMs);
    }

    return res;
  }

  _clearAutoStopTimer() {
    if (this._autoStopTimer) {
      clearTimeout(this._autoStopTimer);
      this._autoStopTimer = null;
    }
  }

  /**
   * Recibe una propuesta de IA por voz (NUNCA ejecuta automaticamente; exige confirmacion)
   */
  receiveVoiceProposal(proposal, now = Date.now()) {
    if (this.activeInput !== INPUT_MODES.VOZ_IA) {
      return { valido: false, motivo: "Activa la entrada IA por Voz para recibir propuestas." };
    }
    if (!proposal || !proposal.valido) {
      this.pendingVoiceProposal = null;
      this._emitVoiceProposal(proposal || null);
      return proposal;
    }

    const canonicalName = ID_TO_CANONICAL[Number(proposal.id_comando)];
    if (!canonicalName) {
      const rejected = { ...proposal, valido: false, motivo: "ID de comando fuera del catálogo real RDS." };
      this.pendingVoiceProposal = null;
      this._emitVoiceProposal(rejected);
      return rejected;
    }

    this.pendingVoiceProposal = {
      ...proposal,
      nombre_comando: canonicalName,
      receivedAt: now,
      expiresAt: now + this.proposalTtlMs
    };
    this._emitVoiceProposal(this.pendingVoiceProposal);
    return this.pendingVoiceProposal;
  }

  async confirmVoiceProposal(now = Date.now()) {
    if (!this.pendingVoiceProposal || !this.pendingVoiceProposal.valido) {
      throw new Error("No hay propuesta de voz válida pendiente de confirmación.");
    }
    if (now > this.pendingVoiceProposal.expiresAt) {
      this.cancelVoiceProposal();
      throw new Error("La propuesta de voz expiró (> 15 s). Vuelve a dictar el comando.");
    }

    const prop = this.pendingVoiceProposal;
    this.cancelVoiceProposal();
    return await this.submitInputCommand(INPUT_MODES.VOZ_IA, prop.nombre_comando, {
      durationMs: prop.duracion_ms || 1500
    });
  }

  cancelVoiceProposal() {
    this.pendingVoiceProposal = null;
    this._emitVoiceProposal(null);
  }

  /**
   * Parada prioritaria global (STOP): detiene gemelo 3D al instante y envia DETENER en REAL
   */
  async triggerEmergencyStop(reason = "STOP_PRIORITARIO") {
    this._clearAutoStopTimer();
    this.cancelVoiceProposal();
    this.kinematics.stopImmediate();

    if (this.opMode === OP_MODES.REAL) {
      const wasArmed = this.isRealArmed;
      if (reason === "STOP_PRIORITARIO" || reason === "LOGOUT" || reason === "PERDIDA_WSS" || reason === "PANTALLA_OCULTA") {
        this.isRealArmed = false;
        this.userManuallyDisarmed = reason === "STOP_PRIORITARIO";
        this._emitState();
      }
      if (wasArmed || reason === "STOP_PRIORITARIO" || reason === "PERDIDA_WSS" || reason.startsWith("CAMBIO_")) {
        try {
          await this._sendRealHttp(9, "DETENER", "CONTROL-TWIN-STOP", true);
        } catch (err) {
          this._emitSafety(`ADVERTENCIA: No se pudo confirmar STOP en servidor (${err.message}).`);
        }
      }
    }

    this.lastEventMeta = {
      stage: "STOP",
      command: "DETENER",
      poseLabel: this.opMode === OP_MODES.DEMO ? "Simulación DEMO local" : "Pose estimada (DETENER)",
      detail: `STOP prioritario (${reason})`
    };
    this._emitTelemetry();
  }

  /**
   * Perdida de conexion WSS: desarma REAL, detiene visualmente y solicita STOP via HTTP si existe red
   */
  async handleWsDisconnect() {
    this._clearAutoStopTimer();
    this.kinematics.stopImmediate();
    this.cancelVoiceProposal();

    if (this.opMode === OP_MODES.REAL && this.isRealArmed) {
      this.isRealArmed = false;
      this._emitState();
      this._emitSafety("Pérdida de canal WSS: sistema REAL desarmado y gemelo detenido. Solicitando STOP por HTTP...");
      try {
        await this._sendRealHttp(9, "DETENER", "CONTROL-TWIN-WSLOSS", true);
        this._emitSafety("STOP HTTP aceptado tras pérdida de WSS (sin confirmación WSS).");
      } catch {
        this._emitSafety("ADVERTENCIA CRÍTICA: Sin conectividad para confirmar STOP remoto. Confía en el watchdog físico.");
      }
    } else {
      this._emitState();
    }
  }

  /**
   * Procesa eventos WSS entrantes: filtra por vehiculo/tipo, deduplica, ignora obsoletos
   * y anima el Gemelo Digital en modo REAL a partir de eventos validos.
   */
  handleWsEvent(event, now = Date.now()) {
    if (!event || typeof event !== "object") return { applied: false, reason: "Evento vacío" };

    // 1. Filtrado estricto por vehiculo objetivo
    if (event.id_vehiculo != null && Number(event.id_vehiculo) !== this.vehicleId) {
      return { applied: false, reason: `Evento de otro vehículo (${event.id_vehiculo})` };
    }

    const tipo = event.tipo;
    if (tipo === "DEMO_FIN" || tipo === "DEMO_CANCELADA") {
      this.kinematics.stopImmediate();
      this.lastEventMeta = {
        stage: "WSS_RECIBIDO",
        command: "DETENER",
        poseLabel: this.opMode === OP_MODES.DEMO ? "Simulación DEMO local" : "Pose estimada (sin sensores físicos)",
        detail: `WSS ${tipo}: detención visual`
      };
      this._emitTelemetry();
      return { applied: true, command: "DETENER" };
    }

    if (tipo !== "MOVIMIENTO_INDIVIDUAL" && tipo !== "DEMO_MOVIMIENTO") {
      return { applied: false, reason: `Tipo no cinemático (${tipo})` };
    }

    // 2. Verificar secuencia monotona si el backend incluye secuencia/id_historial
    const seq = Number(event.seq ?? event.secuencia ?? event.id_historial);
    if (Number.isFinite(seq) && seq >= 0) {
      if (seq <= this.lastWsSequence) {
        return { applied: false, reason: `Evento WSS obsoleto/duplicado (seq ${seq} <= ${this.lastWsSequence})` };
      }
      this.lastWsSequence = seq;
    }

    // 3. Deduplicacion de eventos identicos muy cercanos (< 150 ms)
    const idCmd = Number(event.id_comando ?? CANONICAL_CATALOG[String(event.comando || "").toUpperCase()]);
    const canonical = ID_TO_CANONICAL[idCmd];
    if (!canonical) {
      return { applied: false, reason: `Comando WSS desconocido (${event.id_comando})` };
    }

    const eventTs = event.timestamp ? Date.parse(event.timestamp) : NaN;
    const signature = `${tipo}:${this.vehicleId}:${idCmd}:${event.orden ?? ""}:${event.origen || ""}:${event.timestamp || ""}`;
    if (signature === this.lastWsSignature && now - this.lastWsTimestamp < 200) {
      return { applied: false, reason: "Evento WSS duplicado ignorado" };
    }
    if (Number.isFinite(eventTs) && this.lastWsEventTs > 0 && eventTs + 5000 < this.lastWsEventTs) {
      return { applied: false, reason: "Evento WSS obsoleto por marca de tiempo" };
    }

    this.lastWsSignature = signature;
    this.lastWsTimestamp = now;
    if (Number.isFinite(eventTs)) {
      this.lastWsEventTs = Math.max(this.lastWsEventTs, eventTs);
    }

    // 4. Correlacion con ultima aceptacion HTTP
    const correlated = Boolean(
      this.lastHttpAccepted &&
      this.lastHttpAccepted.idComando === idCmd &&
      now - this.lastHttpAccepted.timestamp <= 15000
    );

    // 5. En REAL anima a partir de eventos WSS validos; las rutinas DEMO_MOVIMIENTO siempre animan el gemelo 3D
    if (this.opMode === OP_MODES.REAL || tipo === "DEMO_MOVIMIENTO") {
      const durationMs = Number(event.duracion_ms) || (canonical === "DETENER" ? 0 : 2500);
      this.kinematics.applyCommand(canonical, durationMs);
    }

    this.lastEventMeta = {
      stage: correlated ? "WSS_CORRELACIONADO" : "WSS_RECIBIDO",
      command: canonical,
      poseLabel: tipo === "DEMO_MOVIMIENTO"
        ? "Rutina DEMO (WSS en vivo)"
        : (this.opMode === OP_MODES.DEMO ? "Simulación DEMO local" : "Pose estimada (sin sensores físicos)"),
      detail: `WSS ${tipo}: ${canonical} [ID #${idCmd}] (${event.origen || "remoto"})${correlated ? " · Correlacionado HTTP" : ""}`
    };
    this._emitTelemetry();

    return { applied: true, command: canonical, idComando: idCmd, correlated };
  }

  async _sendRealHttp(idComando, commandName, origen, bypassSendingLock = false) {
    if (this.isSending && !bypassSendingLock) {
      return { accepted: false, reason: "Envío HTTP ya en curso (sin repetición automática)" };
    }

    this.isSending = true;
    const t0 = Date.now();
    this.lastHttpAccepted = { idComando, commandName, timestamp: t0 };

    try {
      const response = await this.transport.enviarMovimiento(idComando, origen, this.vehicleId);
      const latencyMs = Date.now() - t0;

      // IMPORTANTE: HTTP 200 significa aceptacion del backend, NO ejecucion fisica confirmada
      this.lastEventMeta = {
        stage: "HTTP_ACEPTADO",
        command: commandName,
        poseLabel: "Pose estimada (esperando evento WSS)",
        detail: `HTTP 200 aceptado (${latencyMs} ms): ${commandName} — esperando difusión WSS`
      };
      this._emitTelemetry();

      return { accepted: true, mode: "REAL", command: commandName, idComando, latencyMs, response };
    } catch (err) {
      this.isRealArmed = false;
      this.kinematics.stopImmediate();
      this._emitState();
      this._emitSafety(`Error HTTP en ${commandName}: ${err.message}. Modo REAL desarmado.`);
      throw err;
    } finally {
      this.isSending = false;
    }
  }

  _emitState() {
    if (typeof this.onStateChange === "function") {
      this.onStateChange({
        vehicleId: this.vehicleId,
        opMode: this.opMode,
        isRealArmed: this.isRealArmed,
        watchdogConfirmed: this.watchdogConfirmed,
        activeInput: this.activeInput,
        wsOnline: this.wsOnline
      });
    }
  }

  _emitTelemetry() {
    if (typeof this.onTelemetryChange === "function") {
      this.onTelemetryChange({
        ...this.lastEventMeta,
        kinematics: this.kinematics.getSnapshot()
      });
    }
  }

  _emitVoiceProposal(prop) {
    if (typeof this.onVoiceProposalChange === "function") {
      this.onVoiceProposalChange(prop);
    }
  }

  _emitSafety(message) {
    if (typeof this.onSafetyAlert === "function") {
      this.onSafetyAlert(message);
    }
  }
}
