/**
 * ============================================================================
 * GEMELO DIGITAL — FASE 2: ADAPTADORES MULTIMODALES INTEGRADOS EN CONTROL
 * ARCHIVO: js/twin/inputAdapters.js
 * DESCRIPCION:
 *   Integra sin duplicar contratos REST/WSS los tres modulos previos dentro de CONTROL:
 *   - GyroscopeInputAdapter (5.2): DeviceOrientation + DeviceMotion + Hombre Muerto.
 *   - VoiceAiInputAdapter   (5.3): MediaRecorder (8 s / 2 MB) -> POST /ai-voice/voice/interpret
 *                                  (devuelve propuesta para confirmacion explicita en CONTROL).
 *   - GestureInputAdapter   (5.1): MediaPipe HandLandmarker perezoso (carga bajo demanda).
 * ============================================================================
 */

import { INPUT_MODES } from "./twinSyncController.js";

// ============================================================================
// 1. ADAPTADOR DE GIROSCOPIO / SENSORES IMU (PRACTICA 5.2 INTEGRADA)
// ============================================================================
export class GyroscopeInputAdapter {
  constructor({ onCommand, onTelemetry, onStatus }) {
    this.onCommand = onCommand;
    this.onTelemetry = onTelemetry;
    this.onStatus = onStatus;

    this.isActive = false;
    this.isDeadManHeld = false;
    this.cal = { alpha0: 0, beta0: 0, gamma0: 0 };
    this.lastRaw = { alpha: 0, beta: 0, gamma: 0 };
    this.pendingAutoCal = false;
    this.lastCommand = "DETENER";
    this.pendingCmd = "DETENER";
    this.pendingStart = 0;
    this.shakeState = { phase: "IDLE", dir: null, start: 0, cooldownUntil: 0 };

    this._onOrient = this._handleOrientation.bind(this);
    this._onMotion = this._handleMotion.bind(this);
  }

  async start() {
    if (this.isActive) return true;
    if (typeof DeviceOrientationEvent === "undefined") {
      this.onStatus?.("Sensores IMU no disponibles en este dispositivo.");
      return false;
    }

    if (typeof DeviceOrientationEvent.requestPermission === "function") {
      const p1 = DeviceOrientationEvent.requestPermission();
      const p2 = typeof DeviceMotionEvent?.requestPermission === "function"
        ? DeviceMotionEvent.requestPermission().catch(() => "denied")
        : Promise.resolve("granted");
      const [r1] = await Promise.all([p1, p2]);
      if (r1 !== "granted") {
        this.onStatus?.("Permiso de sensores IMU denegado.");
        return false;
      }
    }

    this.pendingAutoCal = true;
    window.addEventListener("deviceorientation", this._onOrient, true);
    window.addEventListener("devicemotion", this._onMotion, true);
    this.isActive = true;
    this.onStatus?.("Sensores IMU activos. Mantén presionado Hombre Muerto.");
    return true;
  }

  stop() {
    if (!this.isActive) return;
    window.removeEventListener("deviceorientation", this._onOrient, true);
    window.removeEventListener("devicemotion", this._onMotion, true);
    this.isActive = false;
    this.isDeadManHeld = false;
    this.lastCommand = "DETENER";
    this.onStatus?.("Sensores IMU desactivados.");
  }

  calibrate() {
    this.cal = { alpha0: this.lastRaw.alpha, beta0: this.lastRaw.beta, gamma0: this.lastRaw.gamma };
    this.onStatus?.(`Centro calibrado (β:${this.cal.beta0.toFixed(0)}°, γ:${this.cal.gamma0.toFixed(0)}°)`);
  }

  setDeadManHeld(held) {
    this.isDeadManHeld = Boolean(held);
    if (!this.isDeadManHeld && this.lastCommand !== "DETENER") {
      this.lastCommand = "DETENER";
      this.onCommand?.(INPUT_MODES.GIROSCOPIO, "DETENER");
    }
  }

  _circularDiff(cur, ref) {
    const mod = (((cur - ref + 540) % 360) + 360) % 360;
    return mod - 180;
  }

  _handleOrientation(e) {
    if (e.alpha === null && e.beta === null && e.gamma === null) return;
    this.lastRaw = { alpha: e.alpha ?? 0, beta: e.beta ?? 0, gamma: e.gamma ?? 0 };
    if (this.pendingAutoCal) {
      this.pendingAutoCal = false;
      this.calibrate();
    }

    const dPitch = this.lastRaw.beta - this.cal.beta0;
    const dRoll = this.lastRaw.gamma - this.cal.gamma0;
    const dYaw = this._circularDiff(this.lastRaw.alpha, this.cal.alpha0);

    this.onTelemetry?.({ dPitch, dRoll, dYaw });
    if (!this.isDeadManHeld) return;

    const exP = Math.abs(dPitch) > 10 ? Math.abs(dPitch) - 10 : 0;
    const exR = Math.abs(dRoll) > 10 ? Math.abs(dRoll) - 10 : 0;
    const exY = Math.abs(dYaw) > 15 ? Math.abs(dYaw) - 15 : 0;

    let cmd = "DETENER";
    if (exY > 0 && exY > exP && exY > exR) {
      cmd = dYaw > 0 ? "GIRAR_CARRO_IZQ" : "GIRAR_CARRO_DER"; // Signo W3C verificado en celular real
    } else if (exP > 0 && exP >= exR) {
      cmd = dPitch > 0 ? "AVANZAR" : "RETROCEDER";
    } else if (exR > 0) {
      cmd = dRoll < 0 ? "GIRAR_IZQUIERDA" : "GIRAR_DERECHA";
    }

    const now = performance.now();
    if (cmd !== this.pendingCmd) {
      this.pendingCmd = cmd;
      this.pendingStart = now;
      return;
    }
    if (now - this.pendingStart >= 250 && cmd !== this.lastCommand) {
      this.lastCommand = cmd;
      this.onCommand?.(INPUT_MODES.GIROSCOPIO, cmd, { durationMs: 2500 });
    }
  }

  _handleMotion(e) {
    if (!this.isDeadManHeld) return;
    const acc = e.acceleration;
    if (!acc || acc.z === null) return;
    const az = acc.z;
    const now = performance.now();
    const st = this.shakeState;

    if (now < st.cooldownUntil) return;
    if (st.phase === "IDLE" && Math.abs(az) >= 5.0) {
      st.phase = "IMPULSE";
      st.dir = az > 0 ? "UP" : "DOWN";
      st.start = now;
    } else if (st.phase === "IMPULSE") {
      const dt = now - st.start;
      if (dt > 350) {
        st.phase = "IDLE";
      } else if (dt >= 100 && ((st.dir === "UP" && az < -1.5) || (st.dir === "DOWN" && az > 1.5))) {
        const cmd = st.dir === "UP" ? "SUBIR_BRAZO" : "BAJAR_BRAZO";
        st.phase = "IDLE";
        st.cooldownUntil = now + 800;
        this.onCommand?.(INPUT_MODES.GIROSCOPIO, cmd, { durationMs: 800, autoStop: true });
      }
    }
  }
}

// ============================================================================
// 2. ADAPTADOR DE IA POR VOZ (PRACTICA 5.3 INTEGRADA CON CONFIRMACION)
// ============================================================================
export class VoiceAiInputAdapter {
  constructor({ onProposal, onStatus }) {
    this.onProposal = onProposal;
    this.onStatus = onStatus;
    this.baseUrl = sessionStorage.getItem("voice_ai_url") || "https://vehiculo-iot-excavadora.duckdns.org/ai-voice";
    this.token = sessionStorage.getItem("voice_ai_token") || "";
    this.provider = "groq";

    this.isRecording = false;
    this.stream = null;
    this.recorder = null;
    this.chunks = [];
    this.timerId = null;
    this.startTime = 0;
  }

  configure({ baseUrl, token, provider }) {
    if (baseUrl !== undefined) {
      this.baseUrl = baseUrl.trim().replace(/\/+$/, "");
      sessionStorage.setItem("voice_ai_url", this.baseUrl);
    }
    if (token !== undefined) {
      this.token = token.trim();
      sessionStorage.setItem("voice_ai_token", this.token);
    }
    if (provider) this.provider = provider;
  }

  _getAuthToken() {
    return this.token || sessionStorage.getItem("iot_auth_token") || "";
  }

  async toggleRecording() {
    if (this.isRecording) {
      this.stopRecording();
      return;
    }
    if (!this._getAuthToken()) {
      this.onStatus?.("Inicia sesión en el panel para usar IA por Voz.");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      this.onStatus?.("Micrófono no soportado en este navegador (requiere HTTPS).");
      return;
    }

    try {
      this.chunks = [];
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((m) => MediaRecorder.isTypeSupported(m)) || "";
      this.recorder = new MediaRecorder(this.stream, mime ? { mimeType: mime } : undefined);
      this.recorder.ondataavailable = (ev) => { if (ev.data.size > 0) this.chunks.push(ev.data); };
      this.recorder.onstop = () => this._sendToAi(mime || this.recorder?.mimeType || "audio/webm");

      this.startTime = performance.now();
      this.isRecording = true;
      this.recorder.start(200);
      this.onStatus?.("Grabando voz (máx. 8 s)... pulsa de nuevo para enviar.");
      this.timerId = setTimeout(() => { if (this.isRecording) this.stopRecording(); }, 8000);
    } catch (err) {
      this.cancel();
      this.onStatus?.(`Error micrófono: ${err.message}`);
    }
  }

  stopRecording() {
    if (!this.isRecording) return;
    clearTimeout(this.timerId);
    if (this.recorder && this.recorder.state !== "inactive") {
      this.recorder.stop();
    }
  }

  cancel() {
    clearTimeout(this.timerId);
    this.isRecording = false;
    if (this.recorder && this.recorder.state !== "inactive") {
      this.recorder.onstop = null;
      try { this.recorder.stop(); } catch { /* noop */ }
    }
    this._releaseTracks();
  }

  async _sendToAi(mime) {
    const durationSec = Number(((performance.now() - this.startTime) / 1000).toFixed(2));
    const blob = new Blob(this.chunks, { type: mime.split(";")[0] });
    this.isRecording = false;
    this._releaseTracks();

    if (blob.size === 0 || blob.size > 2 * 1024 * 1024) {
      this.onStatus?.("Audio vacío o mayor a 2 MB.");
      return;
    }

    this.onStatus?.(`Interpretando (${(blob.size / 1024).toFixed(1)} KB) con ${this.provider.toUpperCase()}...`);
    const form = new FormData();
    form.append("audio", blob, mime.includes("mp4") ? "voz.m4a" : "voz.webm");
    form.append("provider", this.provider);
    form.append("duration_sec", String(durationSec));

    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 22000);
    const authToken = this._getAuthToken();
    try {
      const res = await fetch(`${this.baseUrl}/voice/interpret`, {
        method: "POST",
        signal: ctrl.signal,
        headers: { Authorization: `Bearer ${authToken}`, Accept: "application/json" },
        body: form
      });
      clearTimeout(to);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.detail || `HTTP ${res.status}`);
      }
      this.onProposal?.(data);
    } catch (err) {
      clearTimeout(to);
      this.onStatus?.(`Error servicio IA: ${err.message}`);
    }
  }

  _releaseTracks() {
    if (this.stream) {
      this.stream.getTracks().forEach((t) => { try { t.stop(); } catch { /* noop */ } });
      this.stream = null;
    }
    this.recorder = null;
    this.chunks = [];
  }
}

// ============================================================================
// 3. ADAPTADOR DE GESTOS / VISION (PRACTICA 5.1 COMPLETA — 11 COMANDOS RDS)
// ============================================================================
function _dist3D(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = (b.z || 0) - (a.z || 0);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * Clasificador biomecánico puro de 21 landmarks MediaPipe (compatible con 1 mano izq o der).
 * Reglas portadas de CV-GESTURE-LAB (5.1) sin colisiones:
 *  - Pinza pulgar-índice       -> GIRAR_CARRO_IZQ (ID #7)
 *  - Meñique extendido         -> GIRAR_CARRO_DER (ID #8)
 *  - Signo V (índice + medio)  -> LUCES           (ID #25)
 *  - Pulgar arriba             -> SONIDO          (ID #26)
 *  - Puño cerrado              -> DETENER         (ID #9)
 *  - Índice abajo              -> BAJAR_BRAZO     (ID #6)
 *  - Gesto "L" / Cuernos       -> RETROCEDER      (ID #2)
 *  - Índice arriba             -> SUBIR_BRAZO     (ID #5)
 *  - Palma abierta (+ roll)    -> AVANZAR (#1) / GIRAR_IZQUIERDA (#3) / GIRAR_DERECHA (#4)
 */
export function classifyHandLandmarks(lm) {
  if (!lm || lm.length < 21) {
    return { command: "DETENER", label: "Sin mano: STOP" };
  }

  const wrist = lm[0];
  const thumbIp = lm[3];
  const thumbTip = lm[4];
  const indexMcp = lm[5];
  const indexPip = lm[6];
  const indexTip = lm[8];
  const middleMcp = lm[9];
  const middlePip = lm[10];
  const middleTip = lm[12];
  const ringMcp = lm[13];
  const ringPip = lm[14];
  const ringTip = lm[16];
  const pinkyMcp = lm[17];
  const pinkyPip = lm[18];
  const pinkyTip = lm[20];

  const palmScale = _dist3D(wrist, middleMcp) || 0.1;

  const isExtended = (tip, pip, mcp) => {
    const distTipWrist = _dist3D(tip, wrist);
    const distPipWrist = _dist3D(pip, wrist);
    const distTipMcp = _dist3D(tip, mcp);
    const upOrSide = (distTipWrist > distPipWrist * 1.08) && (distTipMcp > palmScale * 0.45);
    const down = (tip.y > pip.y) && (pip.y > mcp.y) && ((tip.y - mcp.y) > palmScale * 0.45);
    return upOrSide || down;
  };

  const index = isExtended(indexTip, indexPip, indexMcp);
  const middle = isExtended(middleTip, middlePip, middleMcp);
  const ring = isExtended(ringTip, ringPip, ringMcp);
  const pinky = isExtended(pinkyTip, pinkyPip, pinkyMcp);

  const thumbDistToIndexMcp = _dist3D(thumbTip, indexMcp) / palmScale;
  const thumb = thumbDistToIndexMcp > 0.60;

  // Distancia normalizada pulgar-índice (Pinza)
  const pinchNorm = _dist3D(thumbTip, indexTip) / palmScale;
  const isPinching = pinchNorm < 0.36;

  // Pulgar apuntando claramente hacia arriba por encima del nudillo índice
  const thumbPointingUp = ((indexMcp.y - thumbTip.y) > (palmScale * 0.35)) && (thumbTip.y < thumbIp.y);

  // Índice extendido rectilíneo hacia abajo
  const indexPointingDown = (indexTip.y > indexPip.y) && (indexPip.y > indexMcp.y) && ((indexTip.y - indexMcp.y) > palmScale * 0.45);

  // 1. Pinza pulgar-índice = GIRAR_CARRO_IZQ (ID #7)
  if (isPinching && !middle && !ring && !pinky) {
    return { command: "GIRAR_CARRO_IZQ", label: "Pinza pulgar-índice → GIRAR_CARRO_IZQ" };
  }

  // 2. Meñique extendido (solo meñique o shaka con pulgar) = GIRAR_CARRO_DER (ID #8)
  if (pinky && !index && !middle && !ring) {
    return { command: "GIRAR_CARRO_DER", label: "Meñique extendido → GIRAR_CARRO_DER" };
  }

  // 3. Signo V / Victoria (índice + medio extendidos, anular y meñique cerrados) = LUCES (ID #25)
  if (index && middle && !ring && !pinky) {
    return { command: "LUCES", label: "Signo V → LUCES" };
  }

  // 4. Cuatro dedos cerrados: Pulgar arriba = SONIDO (ID #26) | Puño cerrado = DETENER (ID #9)
  if (!index && !middle && !ring && !pinky) {
    if (thumbPointingUp) {
      return { command: "SONIDO", label: "Pulgar arriba → SONIDO" };
    }
    return { command: "DETENER", label: "Puño cerrado → DETENER" };
  }

  // 5. Índice apuntando hacia abajo = BAJAR_BRAZO (ID #6)
  if (index && !middle && !ring && !pinky && indexPointingDown) {
    return { command: "BAJAR_BRAZO", label: "Índice abajo → BAJAR_BRAZO" };
  }

  // 6. Gesto en "L" (pulgar + índice a 90°) o Cuernos (índice + meñique) = RETROCEDER (ID #2)
  if ((thumb && index && !middle && !ring && !pinky) || (index && pinky && !middle && !ring)) {
    return { command: "RETROCEDER", label: "Gesto L → RETROCEDER" };
  }

  // 7. Solo índice hacia arriba = SUBIR_BRAZO (ID #5)
  if (index && !middle && !ring && !pinky) {
    return { command: "SUBIR_BRAZO", label: "Índice arriba → SUBIR_BRAZO" };
  }

  // 8. Palma abierta (3 o 4 dedos extendidos) = AVANZAR / GIRAR_IZQUIERDA / GIRAR_DERECHA
  if (index && middle && ring) {
    const vx = middleMcp.x - wrist.x;
    const vy = -(middleMcp.y - wrist.y);
    const tiltAngle = Math.atan2(vx, vy);
    if (tiltAngle > 0.38) return { command: "GIRAR_IZQUIERDA", label: "Palma izq → GIRAR_IZQUIERDA" };
    if (tiltAngle < -0.38) return { command: "GIRAR_DERECHA", label: "Palma der → GIRAR_DERECHA" };
    return { command: "AVANZAR", label: "Palma abierta → AVANZAR" };
  }

  return { command: "DETENER", label: "Reposo → DETENER" };
}

export class GestureInputAdapter {
  constructor({ videoEl, onCommand, onStatus }) {
    this.videoEl = videoEl;
    this.onCommand = onCommand;
    this.onStatus = onStatus;
    this.isActive = false;
    this.stream = null;
    this.handLandmarker = null;
    this._rafId = null;
    this.lastCommand = "DETENER";
    this.pendingCmd = "DETENER";
    this.pendingLabel = "Reposo";
    this.pendingStart = 0;
  }

  async start() {
    if (this.isActive) return true;
    if (!navigator.mediaDevices?.getUserMedia) {
      this.onStatus?.("Cámara no disponible en este navegador (requiere HTTPS).");
      return false;
    }
    try {
      this.onStatus?.("Cargando cámara y modelo MediaPipe HandLandmarker...");
      this.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: 320, height: 240 } });
      if (this.videoEl) {
        this.videoEl.srcObject = this.stream;
        await this.videoEl.play();
      }

      if (!this.handLandmarker) {
        const vision = await import("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14");
        const fileset = await vision.FilesetResolver.forVisionTasks(
          "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
        );
        this.handLandmarker = await vision.HandLandmarker.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath: "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task"
          },
          runningMode: "VIDEO",
          numHands: 1
        });
      }

      this.isActive = true;
      this.onStatus?.("Visión activa — muestra un gesto frente a la cámara.");
      this._detectLoop();
      return true;
    } catch (err) {
      this.stop();
      this.onStatus?.(`Error visión: ${err.message}`);
      return false;
    }
  }

  stop() {
    this.isActive = false;
    if (this._rafId) cancelAnimationFrame(this._rafId);
    this._rafId = null;
    if (this.stream) {
      this.stream.getTracks().forEach((t) => { try { t.stop(); } catch { /* noop */ } });
      this.stream = null;
    }
    if (this.videoEl) this.videoEl.srcObject = null;
    this.lastCommand = "DETENER";
    this.pendingCmd = "DETENER";
    this.onStatus?.("Cámara de gestos detenida.");
  }

  _classifyHand(lm) {
    return classifyHandLandmarks(lm);
  }

  _detectLoop() {
    if (!this.isActive) return;
    this._rafId = requestAnimationFrame(() => this._detectLoop());
    if (!this.videoEl || this.videoEl.readyState < 2 || !this.handLandmarker) return;

    const res = this.handLandmarker.detectForVideo(this.videoEl, performance.now());
    const detected = res?.landmarks?.length
      ? this._classifyHand(res.landmarks[0])
      : { command: "DETENER", label: "Sin mano: STOP" };
    const cmd = detected.command;
    const now = performance.now();

    if (cmd !== this.pendingCmd) {
      this.pendingCmd = cmd;
      this.pendingLabel = detected.label;
      this.pendingStart = now;
      return;
    }
    if (now - this.pendingStart >= 250 && cmd !== this.lastCommand) {
      this.lastCommand = cmd;
      this.onStatus?.(`Gesto activo: ${this.pendingLabel}`);
      this.onCommand?.(INPUT_MODES.GESTOS, cmd, { durationMs: 2500 });
    }
  }
}
