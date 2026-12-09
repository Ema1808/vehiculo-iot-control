import { CONFIG } from "./config.js";
import { vehicleService } from "./api/vehicleService.js";
import { wsClient } from "./ws/wsClient.js";
import { StatusPanel } from "./components/statusPanel.js";
import { VirtualJoystick } from "./components/joystick.js";
import { DemoController } from "./components/demoController.js";
import { Navigation } from "./components/navigation.js";
import { MonitoringView } from "./components/monitoringView.js";
import { AdminView } from "./components/adminView.js";
import { EXCAVATOR_SPEC } from "./twin/excavatorSpec.js";
import { ExcavatorKinematics } from "./twin/excavatorKinematics.js";
import { DigitalTwinViewer } from "./twin/digitalTwinViewer.js";
import { TwinSyncController, INPUT_MODES, OP_MODES } from "./twin/twinSyncController.js";
import { GyroscopeInputAdapter, VoiceAiInputAdapter, GestureInputAdapter } from "./twin/inputAdapters.js";

class App {
  constructor() {
    this.statusPanel = new StatusPanel();

    // Catálogo real de Amazon RDS (con alias compatibles para 7 y 8)
    this.catalogMap = new Map([
      ["AVANZAR", 1],
      ["RETROCEDER", 2],
      ["GIRAR_IZQUIERDA", 3],
      ["GIRAR_DERECHA", 4],
      ["SUBIR_BRAZO", 5],
      ["BAJAR_BRAZO", 6],
      ["GIRAR_CARRO_IZQ", 7],
      ["GIRAR_CARRO_DER", 8],
      ["ABRIR_PALA", 7],
      ["CERRAR_PALA", 8],
      ["DETENER", 9],
      ["LUCES", 25],
      ["SONIDO", 26]
    ]);
    this.isSending = false;

    // Estados de Sonido y Luz
    this.isSoundOn = false;
    this.isLightOn = false;
    this.audioCtx = null;
    this.soundOsc = null;
    this.soundGain = null;

    // 0. Gemelo Digital 3D (Fase 1 + Fase 2) y Coordinador Multimodal DEMO/REAL
    this.kinematics = new ExcavatorKinematics(EXCAVATOR_SPEC);
    this.twinSync = new TwinSyncController(this.kinematics, vehicleService, {
      vehicleId: CONFIG.VEHICLE_ID,
      onStateChange: (st) => this._renderTwinControlState(st),
      onTelemetryChange: (meta) => this._renderTwinTelemetry(meta),
      onVoiceProposalChange: (prop) => this._renderVoiceProposal(prop),
      onSafetyAlert: (msg) => {
        this.statusPanel.setActionMessage(`⚠️ ${msg}`, "SEGURIDAD", "bg-danger");
        const evEl = document.getElementById("twin-last-event");
        if (evEl) evEl.textContent = msg;
      }
    });
    this.twinViewer = null;
    this.showPivots = false;

    // Gemelo Digital 3D en Monitoreo (siempre sincronizado con telemetria WSS en vivo)
    this.monKinematics = new ExcavatorKinematics(EXCAVATOR_SPEC);
    this.monTwinViewer = null;

    // Adaptadores multimodales (Gestos 5.1, Giroscopio 5.2, IA Voz 5.3)
    this.gyroAdapter = new GyroscopeInputAdapter({
      onCommand: (src, cmd, opts) => this.twinSync.submitInputCommand(src, cmd, opts),
      onTelemetry: ({ dPitch, dRoll, dYaw }) => {
        const el = document.getElementById("lbl-gyro-telemetry");
        if (el) el.textContent = `ΔP: ${dPitch.toFixed(0)}° · ΔR: ${dRoll.toFixed(0)}° · ΔY: ${dYaw.toFixed(0)}°`;
      },
      onStatus: (msg) => {
        const el = document.getElementById("lbl-gyro-status");
        if (el) el.textContent = msg;
      }
    });

    this.voiceAdapter = new VoiceAiInputAdapter({
      onProposal: async (prop) => {
        const evaluated = this.twinSync.receiveVoiceProposal(prop);
        const st = document.getElementById("lbl-voice-status");
        if (!evaluated || !evaluated.valido) {
          this._renderVoiceProposal(null);
          if (st) st.textContent = `Rechazada: ${evaluated?.motivo || prop?.motivo || "Comando no válido"}`;
          return;
        }

        try {
          const res = await this.twinSync.confirmVoiceProposal();
          this._renderVoiceProposal(evaluated, res);
          if (st) {
            st.textContent = res?.accepted
              ? `Ejecutado automáticamente (${prop.proveedor}): ${evaluated.nombre_comando} [ID #${evaluated.id_comando}]`
              : `Detectado (${evaluated.nombre_comando}) · Bloqueado: ${res?.reason || "REAL desarmado"}`;
          }
        } catch (err) {
          this._renderVoiceProposal(evaluated, { accepted: false, reason: err.message });
          if (st) st.textContent = `Error al ejecutar voz: ${err.message}`;
        }
      },
      onStatus: (msg) => {
        const st = document.getElementById("lbl-voice-status");
        if (st) st.textContent = msg;
      }
    });

    this.gestureAdapter = new GestureInputAdapter({
      videoEl: document.getElementById("twin-gesture-video"),
      onCommand: (src, cmd, opts) => this.twinSync.submitInputCommand(src, cmd, opts),
      onStatus: (msg) => {
        const el = document.getElementById("lbl-gesture-status");
        if (el) el.textContent = msg;
      }
    });

    // 1. Control de Rutinas DEMO
    this.demoController = new DemoController(
      this.handleStartDemo.bind(this),
      this.handleCancelDemo.bind(this)
    );

    // 2. Cabina Dual Joystick Táctil (Izquierdo: Dirección | Derecho: Brazo y Cabina 310°)
    this.joystickDrive = new VirtualJoystick(
      "joystick-base",
      "joystick-knob",
      "lbl-joystick-dir",
      {
        up: "AVANZAR",
        down: "RETROCEDER",
        left: "GIRAR_IZQUIERDA",
        right: "GIRAR_DERECHA"
      },
      this.handleJoystickDirection.bind(this)
    );

    this.joystickActuators = new VirtualJoystick(
      "joystick-act-base",
      "joystick-act-knob",
      "lbl-joystick-act-dir",
      {
        up: "SUBIR_BRAZO",
        down: "BAJAR_BRAZO",
        left: "GIRAR_CARRO_IZQ",
        right: "GIRAR_CARRO_DER"
      },
      this.handleJoystickDirection.bind(this),
      {
        "NEUTRAL": "NEUTRAL",
        "SUBIR_BRAZO": "SUBIR BRAZO",
        "BAJAR_BRAZO": "BAJAR BRAZO",
        "ABRIR_PALA": "GIRO CARRO IZQ",
        "CERRAR_PALA": "GIRO CARRO DER"
      }
    );

    // 3. Vista de Monitoreo
    this.monitoringView = new MonitoringView();

    // 4. Vista de Administración y RBAC
    this.adminView = new AdminView(
      this.handleAuthChange.bind(this),
      this.handleSelectVehicle.bind(this)
    );

    // 5. Gestor de Navegación entre las 3 Vistas
    this.navigation = new Navigation(this.handleViewChange.bind(this));
  }

  async init() {
    console.log("Iniciando cabina IoT con Gemelo Digital 3D (970 TOP) y Control Multimodal...");
    this._updateVehicleHeader();
    this._syncLightSoundUI(this.kinematics.pose.lightsOn, this.kinematics.pose.soundOn);

    this._bindGlobalEvents();
    this._bindTwinAndMultimodalEvents();
    this._bindMonitorTwinEvents();
    this._bindAuthEvents();
    this.updateAuthUI();
    this._setupWebSocket();
    await this._loadInitialData();
    await this.monitoringView.loadAll();
    this._startHealthPolling();
  }

  _initDigitalTwin() {
    if (this.twinViewer?.isReady) return;
    const viewport = document.getElementById("twin-viewport");
    if (!viewport) return;
    this.twinViewer = new DigitalTwinViewer(viewport, this.kinematics, {
      spec: EXCAVATOR_SPEC,
      onFrameStats: ({ fps, snapshot }) => {
        const fpsBadge = document.getElementById("twin-fps-badge");
        if (fpsBadge) fpsBadge.textContent = `${fps} FPS`;
        const metrics = document.getElementById("twin-pose-metrics");
        if (metrics) {
          const p = snapshot.pose;
          metrics.textContent =
            `X: ${(p.x * 100).toFixed(1)} cm · Z: ${(p.z * 100).toFixed(1)} cm · Rumbo: ${p.headingDeg.toFixed(0)}° · Cabina: ${p.turretYawDeg.toFixed(0)}° · Brazo: ${p.boomPitchDeg.toFixed(0)}°`;
        }
      }
    });
    this.twinViewer.init();
  }

  _bindTwinAndMultimodalEvents() {
    // Controles de cámara, zoom, pivotes, reset y pantalla completa
    document.querySelectorAll("[data-twin-cam]").forEach((btn) => {
      btn.addEventListener("click", () => this.twinViewer?.setCameraPreset(btn.dataset.twinCam));
    });
    document.getElementById("btn-twin-zoom-in")?.addEventListener("click", () => this.twinViewer?.zoom(0.84));
    document.getElementById("btn-twin-zoom-out")?.addEventListener("click", () => this.twinViewer?.zoom(1.18));
    document.getElementById("btn-twin-pivots")?.addEventListener("click", () => {
      this.showPivots = !this.showPivots;
      this.twinViewer?.setShowPivots(this.showPivots);
    });
    document.getElementById("btn-twin-reset")?.addEventListener("click", () => {
      this.kinematics.reset();
      this.twinViewer?.setCameraPreset("iso");
    });
    document.getElementById("btn-twin-fullscreen")?.addEventListener("click", () => {
      this.twinViewer?.toggleFullscreen(document.getElementById("twin-card-wrapper"));
    });

    // Conmutador DEMO Local vs REAL Supervisado
    document.getElementById("btn-mode-demo")?.addEventListener("click", () => this.twinSync.setOpMode(OP_MODES.DEMO));
    document.getElementById("btn-mode-real")?.addEventListener("click", () => this.twinSync.setOpMode(OP_MODES.REAL));
    document.getElementById("chk-watchdog-ok")?.addEventListener("change", (e) => {
      this.twinSync.setWatchdogConfirmed(e.target.checked);
    });
    document.getElementById("btn-arm-real")?.addEventListener("click", () => {
      this.twinSync.setRealArmed(!this.twinSync.isRealArmed);
    });

    // Selector exclusivo de las 4 entradas (STOP automático al cambiar)
    document.querySelectorAll("[data-input-mode]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const nextInput = btn.dataset.inputMode;
        this._stopAuxiliaryInputAdapters();
        await this.twinSync.setActiveInput(nextInput);
      });
    });

    // Controles del adaptador de Gestos (5.1)
    document.getElementById("btn-gesture-toggle")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      if (this.gestureAdapter.isActive) {
        this.gestureAdapter.stop();
        btn.textContent = "Activar Cámara";
      } else {
        const ok = await this.gestureAdapter.start();
        if (ok) btn.textContent = "Detener Cámara";
      }
    });

    // Controles del adaptador de Giroscopio IMU (5.2)
    document.getElementById("btn-gyro-toggle")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      if (this.gyroAdapter.isActive) {
        this.gyroAdapter.stop();
        btn.textContent = "Activar IMU";
      } else {
        const ok = await this.gyroAdapter.start();
        if (ok) btn.textContent = "Detener IMU";
      }
    });
    document.getElementById("btn-gyro-cal")?.addEventListener("click", () => this.gyroAdapter.calibrate());
    const btnDeadMan = document.getElementById("btn-gyro-deadman");
    if (btnDeadMan) {
      const hold = (e) => { e.preventDefault(); this.gyroAdapter.setDeadManHeld(true); btnDeadMan.classList.replace("btn-outline-warning", "btn-success"); };
      const release = (e) => { e.preventDefault(); this.gyroAdapter.setDeadManHeld(false); btnDeadMan.classList.replace("btn-success", "btn-outline-warning"); };
      btnDeadMan.addEventListener("pointerdown", hold);
      btnDeadMan.addEventListener("pointerup", release);
      btnDeadMan.addEventListener("pointercancel", release);
      btnDeadMan.addEventListener("contextmenu", (e) => e.preventDefault());
    }

    // Controles del adaptador de IA por Voz (5.3 con ejecución directa tras validación)
    const inpToken = document.getElementById("inp-voice-token");
    if (inpToken) inpToken.value = this.voiceAdapter.token;
    inpToken?.addEventListener("change", (e) => this.voiceAdapter.configure({ token: e.target.value }));
    document.getElementById("sel-voice-provider")?.addEventListener("change", (e) => {
      this.voiceAdapter.configure({ provider: e.target.value });
    });
    document.getElementById("btn-voice-record")?.addEventListener("click", async () => {
      this.voiceAdapter.configure({
        token: document.getElementById("inp-voice-token")?.value || "",
        provider: document.getElementById("sel-voice-provider")?.value || "groq"
      });
      await this.voiceAdapter.toggleRecording();
    });

    // Seguridad: ocultar pantalla detiene y desarma REAL
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && (this.twinSync.isRealArmed || this.kinematics.isMoving)) {
        this.twinSync.triggerEmergencyStop("PANTALLA_OCULTA");
      }
    });
  }

  _initMonitorTwinIfNeeded() {
    if (this.monTwinViewer?.isReady) return;
    const viewport = document.getElementById("mon-twin-viewport");
    if (!viewport) return;
    this.monTwinViewer = new DigitalTwinViewer(viewport, this.monKinematics, {
      spec: EXCAVATOR_SPEC,
      onFrameStats: ({ fps, snapshot }) => {
        const fpsBadge = document.getElementById("mon-twin-fps-badge");
        if (fpsBadge) fpsBadge.textContent = `${fps} FPS`;
        const metrics = document.getElementById("mon-twin-pose-metrics");
        if (metrics) {
          const p = snapshot.pose;
          metrics.textContent =
            `X: ${(p.x * 100).toFixed(1)} cm · Z: ${(p.z * 100).toFixed(1)} cm · Rumbo: ${p.headingDeg.toFixed(0)}° · Cabina: ${p.turretYawDeg.toFixed(0)}° · Brazo: ${p.boomPitchDeg.toFixed(0)}°`;
        }
      }
    });
    this.monTwinViewer.init();
  }

  _bindMonitorTwinEvents() {
    document.querySelectorAll("[data-mon-cam]").forEach((btn) => {
      btn.addEventListener("click", () => this.monTwinViewer?.setCameraPreset(btn.dataset.monCam));
    });
    document.getElementById("btn-mon-zoom-in")?.addEventListener("click", () => this.monTwinViewer?.zoom(0.84));
    document.getElementById("btn-mon-zoom-out")?.addEventListener("click", () => this.monTwinViewer?.zoom(1.18));
    document.getElementById("btn-mon-reset")?.addEventListener("click", () => {
      this.monKinematics.reset();
      this.monTwinViewer?.setCameraPreset("iso");
    });
    document.getElementById("btn-mon-fullscreen")?.addEventListener("click", () => {
      this.monTwinViewer?.toggleFullscreen(document.getElementById("mon-twin-card-wrapper"));
    });
  }

  _applyMonitorWsMovement(data) {
    if (!data) return;
    if (data.id_vehiculo != null && Number(data.id_vehiculo) !== Number(CONFIG.VEHICLE_ID)) return;

    const idToCmd = {
      1: "AVANZAR", 2: "RETROCEDER", 3: "GIRAR_IZQUIERDA", 4: "GIRAR_DERECHA",
      5: "SUBIR_BRAZO", 6: "BAJAR_BRAZO", 7: "GIRAR_CARRO_IZQ", 8: "GIRAR_CARRO_DER",
      9: "DETENER", 25: "LUCES", 26: "SONIDO"
    };
    const cmd = idToCmd[Number(data.id_comando)] || String(data.comando || "DETENER").toUpperCase();
    const dur = Number(data.duracion_ms) || (cmd === "DETENER" ? 0 : 2500);
    this.monKinematics.applyCommand(cmd, dur);

    const lbl = document.getElementById("mon-twin-last-event");
    if (lbl) {
      lbl.textContent = `WSS en vivo: ${cmd} [ID #${data.id_comando ?? "--"}] (${data.origen || "remoto"})`;
    }
  }

  _stopAuxiliaryInputAdapters() {
    if (this.gestureAdapter?.isActive) {
      this.gestureAdapter.stop();
      const b = document.getElementById("btn-gesture-toggle");
      if (b) b.textContent = "Activar Cámara";
    }
    if (this.gyroAdapter?.isActive) {
      this.gyroAdapter.stop();
      const b = document.getElementById("btn-gyro-toggle");
      if (b) b.textContent = "Activar IMU";
    }
    this.voiceAdapter?.cancel();
  }

  _renderTwinControlState(st) {
    const btnDemo = document.getElementById("btn-mode-demo");
    const btnReal = document.getElementById("btn-mode-real");
    const btnArm = document.getElementById("btn-arm-real");
    const boxWatch = document.getElementById("box-watchdog-check");
    const poseBadge = document.getElementById("twin-pose-badge");

    const isDemo = st.opMode === OP_MODES.DEMO;
    if (btnDemo) btnDemo.className = isDemo ? "btn btn-info text-dark fw-bold" : "btn btn-outline-info fw-bold";
    if (btnReal) btnReal.className = !isDemo ? "btn btn-success fw-bold" : "btn btn-outline-success fw-bold";
    if (btnArm) {
      btnArm.classList.toggle("d-none", isDemo);
      btnArm.className = `btn btn-sm fw-bold ${isDemo ? "d-none" : ""} ${st.isRealArmed ? "btn-danger" : "btn-outline-warning"}`;
      btnArm.textContent = st.isRealArmed ? "REAL ARMADO (Desarmar)" : "Armar REAL";
    }
    if (boxWatch) boxWatch.classList.toggle("d-none", isDemo);
    if (poseBadge) {
      poseBadge.textContent = isDemo ? "Simulación DEMO local" : "Pose estimada (sin sensores físicos)";
      poseBadge.className = `badge font-monospace ${isDemo ? "bg-secondary" : (st.isRealArmed ? "bg-danger" : "bg-warning text-dark")}`;
    }

    // Mostrar solo el subpanel de la entrada activa
    document.querySelectorAll("[data-input-mode]").forEach((btn) => {
      const active = btn.dataset.inputMode === st.activeInput;
      btn.className = active ? "btn btn-primary fw-semibold" : "btn btn-outline-secondary fw-semibold";
    });
    document.querySelectorAll(".input-subpanel").forEach((el) => el.classList.add("d-none"));
    const activePanel = document.getElementById(`subpanel-${st.activeInput}`);
    if (activePanel) activePanel.classList.remove("d-none");

    // Mostrar los joysticks UNICAMENTE cuando la entrada activa es JOYSTICK (ocultarlos por completo en Gestos/Giroscopio/IA Voz)
    const joyDrive = document.getElementById("panel-joy-drive");
    const joyAct = document.getElementById("panel-joy-act");
    const joyActive = st.activeInput === INPUT_MODES.JOYSTICK;
    [joyDrive, joyAct].forEach((el) => {
      if (el) {
        el.classList.remove("opacity-50");
        el.classList.toggle("d-none", !joyActive);
      }
    });
  }

  _renderTwinTelemetry(meta) {
    const el = document.getElementById("twin-last-event");
    if (el) el.textContent = meta.detail || "";
    const badge = document.getElementById("twin-pose-badge");
    if (badge && meta.poseLabel) badge.textContent = meta.poseLabel;
    if (meta.kinematics?.pose) {
      this._syncLightSoundUI(meta.kinematics.pose.lightsOn, meta.kinematics.pose.soundOn);
    }
  }

  _syncLightSoundUI(lightsOn, soundOn) {
    if (typeof lightsOn === "boolean" && lightsOn !== this.isLightOn) {
      this.isLightOn = lightsOn;
      const btn = document.getElementById("btn-toggle-light");
      const icon = document.getElementById("icon-light");
      const lbl = document.getElementById("lbl-light-status");
      if (this.isLightOn) {
        if (btn) btn.className = "btn btn-warning text-dark flex-fill py-1 fw-bold d-flex align-items-center justify-content-center gap-1 shadow-glow-amber";
        if (icon) icon.className = "bi bi-lightbulb-fill fs-6";
        if (lbl) lbl.textContent = "Luz: ON";
      } else {
        if (btn) btn.className = "btn btn-outline-warning flex-fill py-1 fw-bold d-flex align-items-center justify-content-center gap-1 shadow-sm";
        if (icon) icon.className = "bi bi-lightbulb fs-6";
        if (lbl) lbl.textContent = "Luz: OFF";
      }
    }
    if (typeof soundOn === "boolean" && soundOn !== this.isSoundOn) {
      this.isSoundOn = soundOn;
      const btn = document.getElementById("btn-toggle-sound");
      const icon = document.getElementById("icon-sound");
      const lbl = document.getElementById("lbl-sound-status");
      if (this.isSoundOn) {
        this._startEngineAudio();
        if (btn) btn.className = "btn btn-info text-dark flex-fill py-1 fw-bold d-flex align-items-center justify-content-center gap-1 shadow-glow-cyan";
        if (icon) icon.className = "bi bi-volume-up-fill fs-6";
        if (lbl) lbl.textContent = "Sonido: ON";
      } else {
        this._stopEngineAudio();
        if (btn) btn.className = "btn btn-outline-info flex-fill py-1 fw-bold d-flex align-items-center justify-content-center gap-1 shadow-sm";
        if (icon) icon.className = "bi bi-volume-mute-fill fs-6";
        if (lbl) lbl.textContent = "Sonido: OFF";
      }
    }
  }

  _renderVoiceProposal(prop, execResult = null) {
    const box = document.getElementById("box-voice-proposal");
    const txt = document.getElementById("lbl-voice-proposal-text");
    const badge = document.getElementById("badge-voice-exec");
    if (!box || !txt) return;
    if (!prop || !prop.valido) {
      box.classList.add("d-none");
      return;
    }
    txt.textContent = `"${prop.transcripcion}" → ${prop.nombre_comando} [ID #${prop.id_comando}] (${prop.duracion_ms || 1500} ms)`;
    if (badge) {
      if (execResult && execResult.accepted === false) {
        badge.textContent = execResult.reason === "REAL_DESARMADO" ? "REAL desarmado" : "Bloqueado";
        badge.className = "badge bg-warning text-dark font-monospace";
      } else {
        badge.textContent = execResult?.mode === "REAL" ? "Enviado (REAL)" : "Ejecutado";
        badge.className = "badge bg-success font-monospace";
      }
    }
    box.classList.remove("d-none");
  }

  _updateVehicleHeader() {
    const lbl = document.getElementById("txt-vehicle-id");
    if (lbl) {
      lbl.textContent = `ID: ${CONFIG.VEHICLE_ID}`;
    }
  }

  _bindGlobalEvents() {
    // Botón de parada de emergencia (Prioridad absoluta: detiene gemelo 3D, desarma y solicita STOP)
    const btnStop = document.getElementById("btn-stop-emergency");
    if (btnStop) {
      btnStop.addEventListener("click", () => {
        this._stopAuxiliaryInputAdapters();
        this.twinSync.triggerEmergencyStop("STOP_PRIORITARIO");
      });
    }

    // Botón Activar / Desactivar Sonido de la excavadora
    const btnSound = document.getElementById("btn-toggle-sound");
    if (btnSound) {
      btnSound.addEventListener("click", () => this.handleToggleSound());
    }

    // Botón Encender / Apagar Luz
    const btnLight = document.getElementById("btn-toggle-light");
    if (btnLight) {
      btnLight.addEventListener("click", () => this.handleToggleLight());
    }

    // Botón Iniciar Prueba de Invitado (Desde la cabina de Control)
    const btnStartGuest = document.getElementById("btn-start-guest-trial-bar");
    if (btnStartGuest) {
      btnStartGuest.addEventListener("click", () => {
        this.adminView._handleReservarInvitado(1);
      });
    }

    // Botón refrescar diagnósticos, catálogo e historial
    const btnRefresh = document.getElementById("btn-refresh-status");
    if (btnRefresh) {
      btnRefresh.addEventListener("click", () => {
        this._runDiagnostics();
        this._loadInitialData();
        this.monitoringView.loadAll();
        wsClient.connect();
      });
    }
  }

  handleToggleSound() {
    this.handleCommandName("SONIDO");
  }

  _startEngineAudio() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!this.audioCtx) {
        this.audioCtx = new AudioCtx();
      }
      if (this.audioCtx.state === "suspended") {
        this.audioCtx.resume();
      }
      this._stopEngineAudio();

      this.soundOsc = this.audioCtx.createOscillator();
      this.soundGain = this.audioCtx.createGain();

      this.soundOsc.type = "sawtooth";
      this.soundOsc.frequency.setValueAtTime(60, this.audioCtx.currentTime); // ~60 Hz motor diésel
      this.soundGain.gain.setValueAtTime(0.06, this.audioCtx.currentTime);

      this.soundOsc.connect(this.soundGain);
      this.soundGain.connect(this.audioCtx.destination);
      this.soundOsc.start();
    } catch (e) {
      console.warn("Audio synthesis:", e);
    }
  }

  _stopEngineAudio() {
    if (this.soundOsc) {
      try {
        this.soundOsc.stop();
        this.soundOsc.disconnect();
      } catch (_) {}
      this.soundOsc = null;
    }
  }

  handleToggleLight() {
    this.handleCommandName("LUCES");
  }

  _bindAuthEvents() {
    const performLogin = async (email, pass, { errBox, btnSubmit, defaultBtnHtml, extraButtons = [] }) => {
      if (errBox) errBox.classList.add("d-none");
      if (btnSubmit) {
        btnSubmit.disabled = true;
        btnSubmit.innerHTML = `<span class="spinner-border spinner-border-sm me-2"></span> Autenticando...`;
      }
      extraButtons.forEach((b) => { b.disabled = true; });

      try {
        const res = await vehicleService.login(email, pass);
        this.updateAuthUI();
        this.navigation.switchView("control");
        this._closeAuthModal();
        this.adminView.load();
        wsClient.reconnectWithAuth();
        this.statusPanel.setActionMessage(`Sesión iniciada: ${res.user.nombre_completo}`, "AUTH OK", "bg-success");
      } catch (err) {
        if (errBox) {
          errBox.textContent = `Error: ${err.message}`;
          errBox.classList.remove("d-none");
        }
      } finally {
        if (btnSubmit) {
          btnSubmit.disabled = false;
          btnSubmit.innerHTML = defaultBtnHtml;
        }
        extraButtons.forEach((b) => { b.disabled = false; });
      }
    };

    // 1. Pantalla de acceso inicial obligatorio (#auth-gate-overlay)
    const gateForm = document.getElementById("gate-form-login");
    const gateErrBox = document.getElementById("gate-login-error");
    const gateBtnSubmit = document.getElementById("btn-gate-login-submit");
    const gateQuickButtons = Array.from(document.querySelectorAll(".btn-gate-quick-role"));

    if (gateForm) {
      gateForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const email = document.getElementById("gate-input-email").value.trim();
        const pass = document.getElementById("gate-input-password").value.trim();
        await performLogin(email, pass, {
          errBox: gateErrBox,
          btnSubmit: gateBtnSubmit,
          defaultBtnHtml: `<i class="bi bi-box-arrow-in-right me-1"></i> Entrar al Panel IoT`,
          extraButtons: gateQuickButtons
        });
      });
    }

    gateQuickButtons.forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        const email = btn.dataset.email;
        const pass = btn.dataset.pass;
        const inpEmail = document.getElementById("gate-input-email");
        const inpPass = document.getElementById("gate-input-password");
        if (inpEmail) inpEmail.value = email;
        if (inpPass) inpPass.value = pass;
        if (gateForm) gateForm.dispatchEvent(new Event("submit"));
      });
    });

    // 2. Modal de sesión desde el encabezado (#modal-auth)
    const formLogin = document.getElementById("form-login");
    const errBox = document.getElementById("login-error-msg");
    const btnSubmit = document.getElementById("btn-login-submit");

    if (formLogin) {
      formLogin.addEventListener("submit", async (e) => {
        e.preventDefault();
        const email = document.getElementById("input-email").value.trim();
        const pass = document.getElementById("input-password").value.trim();
        await performLogin(email, pass, {
          errBox,
          btnSubmit,
          defaultBtnHtml: `<i class="bi bi-box-arrow-in-right me-1"></i> Iniciar Sesión`
        });
      });
    }

    // Botones de acceso rápido del modal
    document.querySelectorAll(".btn-quick-role").forEach(btn => {
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        const email = btn.dataset.email;
        const pass = btn.dataset.pass;
        const inputEmail = document.getElementById("input-email");
        const inputPass = document.getElementById("input-password");
        if (inputEmail) inputEmail.value = email;
        if (inputPass) inputPass.value = pass;
        if (formLogin) {
          formLogin.dispatchEvent(new Event("submit"));
        }
      });
    });

    // Botón de cierre de sesión (detiene, desarma y vuelve a la pantalla de acceso)
    const btnLogout = document.getElementById("btn-logout");
    if (btnLogout) {
      btnLogout.addEventListener("click", async () => {
        this._stopAuxiliaryInputAdapters();
        await this.twinSync.triggerEmergencyStop("LOGOUT");
        await vehicleService.logout();
        this._closeAuthModal();
        this.updateAuthUI();
        this.adminView.load();
        wsClient.reconnectWithAuth();

        this.statusPanel.setActionMessage("Sesión cerrada. Inicia sesión para operar.", "LOGOUT", "bg-secondary");
      });
    }
  }

  _closeAuthModal() {
    const modalEl = document.getElementById("modal-auth");
    if (modalEl && window.bootstrap && window.bootstrap.Modal) {
      const modalInstance = window.bootstrap.Modal.getInstance(modalEl) || new window.bootstrap.Modal(modalEl);
      modalInstance.hide();
    }
  }

  updateAuthUI() {
    const user = vehicleService.getCurrentUser();
    const lblUserName = document.getElementById("lbl-user-name");
    const btnAuth = document.getElementById("btn-auth-user");
    const formBox = document.getElementById("auth-form-container");
    const profileBox = document.getElementById("auth-profile-container");
    const btnNavAdmin = document.getElementById("nav-btn-admin");
    const lblNavContent = document.getElementById("lbl-nav-admin-content");
    const guestBanner = document.getElementById("banner-guest-trial");

    const isAdmin = user && (user.rol === "ADMINISTRADOR" || user.rol === "ADMIN");
    const isGuest = user && user.rol === "INVITADO";
    const isBuyer = user && (user.rol === "USUARIO" || user.rol === "COMPRADOR");

    // Banner de prueba para Invitado en vista Control
    if (guestBanner) {
      if (isGuest) {
        guestBanner.classList.remove("d-none");
      } else {
        guestBanner.classList.add("d-none");
      }
    }

    // Adaptación dinámica de la tercera pestaña según el Rol autenticado
    if (btnNavAdmin) {
      btnNavAdmin.classList.remove("d-none");
      if (lblNavContent) {
        if (isAdmin) {
          lblNavContent.innerHTML = `<i class="bi bi-shield-lock me-1"></i> Admin`;
        } else if (isBuyer) {
          lblNavContent.innerHTML = `<i class="bi bi-truck me-1"></i> Mi Excavadora`;
        } else if (isGuest) {
          lblNavContent.innerHTML = `<i class="bi bi-stopwatch me-1"></i> Prueba (3 Min)`;
        } else {
          lblNavContent.innerHTML = `<i class="bi bi-person-lock me-1"></i> Portal`;
        }
      }
    }

    if (user) {
      // Desbloquear la interfaz completa una vez autenticado
      document.body.classList.remove("auth-locked");
      const gate = document.getElementById("auth-gate-overlay");
      if (gate) gate.classList.add("d-none");
      setTimeout(() => {
        if (!this.twinViewer?.isReady) {
          this._initDigitalTwin();
        } else {
          this.twinViewer.resume();
          this.twinViewer.resize();
        }
      }, 40);

      const primerNombre = user.nombre_completo.split(" ")[0];
      if (lblUserName) lblUserName.textContent = primerNombre;
      if (btnAuth) {
        btnAuth.className = "btn btn-sm btn-outline-success d-flex align-items-center gap-1 rounded-pill px-2 py-1";
      }
      if (formBox) formBox.classList.add("d-none");
      if (profileBox) {
        profileBox.classList.remove("d-none");
        document.getElementById("profile-name").textContent = user.nombre_completo;
        document.getElementById("profile-email").textContent = user.email;
        const badgeRole = document.getElementById("profile-role");
        if (badgeRole) {
          badgeRole.textContent = `ROL: ${user.rol}`;
          badgeRole.className = `badge px-3 py-1 text-uppercase mb-3 ${user.rol === "ADMINISTRADOR" ? "bg-danger" : user.rol === "USUARIO" ? "bg-primary" : "bg-warning text-dark"}`;
        }
      }
    } else {
      // Bloquear interfaz y exigir selección de acceso (Admin / Comprador / Invitado)
      document.body.classList.add("auth-locked");
      const gate = document.getElementById("auth-gate-overlay");
      if (gate) gate.classList.remove("d-none");
      this.twinViewer?.pause();
      this.monTwinViewer?.pause();

      if (lblUserName) lblUserName.textContent = "Acceso";
      if (btnAuth) {
        btnAuth.className = "btn btn-sm btn-outline-info d-flex align-items-center gap-1 rounded-pill px-2 py-1";
      }
      if (formBox) formBox.classList.remove("d-none");
      if (profileBox) profileBox.classList.add("d-none");
    }
  }

  handleAuthChange() {
    this.updateAuthUI();
    this.adminView.load();
  }

  handleSelectVehicle(idVehiculo, vehicleName) {
    CONFIG.VEHICLE_ID = Number(idVehiculo);
    CONFIG.VEHICLE_NAME = vehicleName || `Vehículo #${idVehiculo}`;
    this._updateVehicleHeader();
    this.twinSync.setVehicleId(CONFIG.VEHICLE_ID);

    const newWsUrl = `wss://vehiculo-iot-excavadora.duckdns.org/ws/vehiculos/${idVehiculo}`;
    wsClient.setUrl(newWsUrl);

    this._loadInitialData();
    this.monitoringView.loadAll();

    this.statusPanel.setActionMessage(`Operando: ${CONFIG.VEHICLE_NAME}`, "VEHÍCULO", "bg-primary");
    this.navigation.switchView("control");
  }

  _setupWebSocket() {
    wsClient.onStatusChange(status => {
      this.statusPanel.setWsStatus(status);
      this.twinSync.setWsOnline(status === "ONLINE");
      if (status === "ONLINE") {
        this.monitoringView.loadAll();
      }
    });

    wsClient.on("CONEXION_ESTABLECIDA", data => {
      this.statusPanel.setActionMessage("Canal WSS sincronizado con telemetría.", "EN LÍNEA", "bg-info");
      this.monitoringView.loadAll();
    });

    wsClient.on("MOVIMIENTO_INDIVIDUAL", data => {
      const comando = data.comando || data.codigo_comando;
      const codigo = data.codigo || data.id_comando;
      this.statusPanel.setActionMessage(`📡 En vivo: ${comando} (#${codigo})`, "TELEMETRÍA", "bg-primary");
      this.monitoringView.handleWsMovimiento(data);
      this.twinSync.handleWsEvent(data);
      this._applyMonitorWsMovement(data);
    });

    wsClient.on("DEMO_INICIO", data => {
      this.demoController.onDemoStart(data);
    });

    wsClient.on("DEMO_MOVIMIENTO", data => {
      this.demoController.onDemoStep(data);
      this.monitoringView.handleWsDemoMovimiento(data);
      this.twinSync.handleWsEvent(data);
      this._applyMonitorWsMovement(data);
    });

    wsClient.on("DEMO_FIN", data => {
      this.demoController.onDemoEnd();
      this.monitoringView.handleWsDemoFin();
      this.twinSync.handleWsEvent({ ...(data || {}), tipo: "DEMO_FIN", id_vehiculo: CONFIG.VEHICLE_ID });
      this.monKinematics.stopImmediate();
    });

    wsClient.on("DEMO_CANCELADA", data => {
      this.demoController.onDemoCancel();
      this.monitoringView.handleWsDemoFin();
      this.twinSync.handleWsEvent({ ...(data || {}), tipo: "DEMO_CANCELADA", id_vehiculo: CONFIG.VEHICLE_ID });
      this.monKinematics.stopImmediate();
    });

    wsClient.connect();
  }

  handleViewChange(viewName) {
    if (viewName === "control") {
      this.monTwinViewer?.pause();
      this.twinViewer?.resume();
      setTimeout(() => this.twinViewer?.resize(), 50);
    } else if (viewName === "monitoreo") {
      this.twinViewer?.pause();
      this.monitoringView.loadAll();
      setTimeout(() => {
        this._initMonitorTwinIfNeeded();
        this.monTwinViewer?.resume();
        this.monTwinViewer?.resize();
      }, 60);
    } else if (viewName === "administracion") {
      this.twinViewer?.pause();
      this.monTwinViewer?.pause();
      this.adminView.load();
    }
  }

  async _loadInitialData() {
    try {
      this.statusPanel.setActionMessage("Sincronizando comandos...", "CARGANDO", "bg-warning");
      const comandos = await vehicleService.getComandos(CONFIG.VEHICLE_ID);
      comandos.forEach(c => this.catalogMap.set(c.nombre, c.id_comando));

      const demos = await vehicleService.getDemos(CONFIG.VEHICLE_ID);
      this.demoController.populateDemos(demos);

      this.statusPanel.setActionMessage("Listo para operar.", "LISTO", "bg-success");
      await this._runDiagnostics();
    } catch (e) {
      this.statusPanel.setActionMessage(`Falla de catálogo: ${e.message}`, "ERROR", "bg-danger");
      this.statusPanel.setApiStatus("OFFLINE");
      this.statusPanel.setRdsStatus("OFFLINE");
    }
  }

  async _runDiagnostics() {
    try {
      await vehicleService.checkApiHealth();
      this.statusPanel.setApiStatus("ONLINE");
    } catch (e) {
      this.statusPanel.setApiStatus("OFFLINE");
    }

    try {
      await vehicleService.checkRdsConnection(CONFIG.VEHICLE_ID);
      this.statusPanel.setRdsStatus("ONLINE");
    } catch (e) {
      this.statusPanel.setRdsStatus("OFFLINE");
    }
  }

  _startHealthPolling() {
    setInterval(() => this._runDiagnostics(), CONFIG.POLLING_HEALTH_MS);
  }

  handleJoystickDirection(direction) {
    if (direction === "NEUTRAL") {
      this.twinSync.submitInputCommand(INPUT_MODES.JOYSTICK, "DETENER", { durationMs: 0 });
      return;
    }
    this.twinSync.submitInputCommand(INPUT_MODES.JOYSTICK, direction, { durationMs: 5000 });
  }

  async handleCommandName(commandName) {
    if (commandName === "DETENER") {
      await this.twinSync.triggerEmergencyStop("STOP_MANUAL");
      return;
    }

    const friendlyName = {
      "GIRAR_CARRO_IZQ": "Giro Carro Izquierda",
      "GIRAR_CARRO_DER": "Giro Carro Derecha",
      "ABRIR_PALA": "Giro Carro Izquierda",
      "CERRAR_PALA": "Giro Carro Derecha",
      "SUBIR_BRAZO": "Subir Brazo",
      "BAJAR_BRAZO": "Bajar Brazo",
      "AVANZAR": "Avanzar",
      "RETROCEDER": "Retroceder",
      "GIRAR_IZQUIERDA": "Giro Izquierda",
      "GIRAR_DERECHA": "Giro Derecha",
      "DETENER": "Detener"
    }[commandName] || commandName;

    try {
      const res = await this.twinSync.submitInputCommand(this.twinSync.activeInput, commandName, { durationMs: 2500 });
      if (res?.accepted) {
        const badge = res.mode === "DEMO" ? "DEMO" : "ACEPTADO";
        const cls = res.mode === "DEMO" ? "bg-info text-dark" : "bg-success";
        this.statusPanel.setActionMessage(`${res.mode}: ${friendlyName} (#${res.idComando})`, badge, cls);
      }
    } catch (e) {
      this.statusPanel.setActionMessage(`Fallo: ${e.message}`, "FALLO", "bg-danger");
    }
  }

  async handleStartDemo(idDemo) {
    try {
      this.statusPanel.setActionMessage(`Iniciando DEMO #${idDemo}...`, "INICIANDO", "bg-info");
      await vehicleService.iniciarDemo(idDemo, CONFIG.VEHICLE_ID);
    } catch (e) {
      this.statusPanel.setActionMessage(`Error DEMO: ${e.message}`, "ERROR", "bg-danger");
    }
  }

  async handleCancelDemo() {
    try {
      this.statusPanel.setActionMessage("Cancelando DEMO...", "CANCELANDO", "bg-warning");
      await vehicleService.cancelarDemo(CONFIG.VEHICLE_ID);
      this.handleCommandName("DETENER");
    } catch (e) {
      this.statusPanel.setActionMessage(`Error al cancelar: ${e.message}`, "ERROR", "bg-danger");
    }
  }
}

// Iniciar aplicación al cargar el DOM
document.addEventListener("DOMContentLoaded", () => {
  const app = new App();
  app.init();
});
