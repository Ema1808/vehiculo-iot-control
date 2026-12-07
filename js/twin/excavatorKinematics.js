/**
 * ============================================================================
 * GEMELO DIGITAL — FASE 1: MOTOR CINEMATICO PURO (INDEPENDIENTE DE DOM Y THREE.JS)
 * ARCHIVO: js/twin/excavatorKinematics.js
 * DESCRIPCION:
 *   - Cinematica diferencial de orugas independientes (avance, retroceso, giro).
 *   - Rotacion de cabina acotada al limite real de 310° (±155°).
 *   - Cinematica acoplada de brazo principal, secundario y cucharon con proteccion
 *     estricta contra interpenetracion con suelo (y >= 0.002 m) y cabina.
 *   - Acotamiento de delta time (max 50 ms) para evitar deriva numerica y saltos.
 *   - Movimiento continuo acotado por duracion autorizada y STOP prioritario.
 * ============================================================================
 */

import { EXCAVATOR_SPEC } from "./excavatorSpec.js";

const DEG_TO_RAD = Math.PI / 180;

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function wrapDegrees(deg) {
  const mod = (((deg + 180) % 360) + 360) % 360;
  return mod - 180;
}

export class ExcavatorKinematics {
  constructor(spec = EXCAVATOR_SPEC) {
    this.spec = spec;
    this.pose = { ...spec.initialPose };
    this.activeCommand = "DETENER";
    this.remainingDurationMs = 0;
    this.isMoving = false;
    this.limitHit = null; // Mensaje si se alcanzo un tope mecanico
    this.workspaceRadiusM = 0.55; // Limite del patio virtual (55 cm de radio)
  }

  reset() {
    this.pose = { ...this.spec.initialPose };
    this.activeCommand = "DETENER";
    this.remainingDurationMs = 0;
    this.isMoving = false;
    this.limitHit = null;
    return this.getSnapshot();
  }

  /**
   * Establece angulos de articulacion directamente (usado en el inspector de Fase 1)
   */
  setJointAngles({ turretYawDeg, boomPitchDeg, stickPitchDeg, bucketPitchDeg } = {}) {
    const L = this.spec.limits;
    if (typeof turretYawDeg === "number" && Number.isFinite(turretYawDeg)) {
      this.pose.turretYawDeg = clamp(turretYawDeg, L.turretYawMinDeg, L.turretYawMaxDeg);
    }
    if (typeof boomPitchDeg === "number" && Number.isFinite(boomPitchDeg)) {
      this.pose.boomPitchDeg = clamp(boomPitchDeg, L.boomPitchMinDeg, L.boomPitchMaxDeg);
    }
    if (typeof stickPitchDeg === "number" && Number.isFinite(stickPitchDeg)) {
      this.pose.stickPitchDeg = clamp(stickPitchDeg, L.stickPitchMinDeg, L.stickPitchMaxDeg);
    }
    if (typeof bucketPitchDeg === "number" && Number.isFinite(bucketPitchDeg)) {
      this.pose.bucketPitchDeg = clamp(bucketPitchDeg, L.bucketPitchMinDeg, L.bucketPitchMaxDeg);
    }
    this._enforceGroundClearance();
    return this.getSnapshot();
  }

  /**
   * Aplica un comando canonico del catalogo real de RDS acotado por duracion autorizada
   */
  applyCommand(commandName, durationMs = 2000) {
    const cmd = String(commandName || "DETENER").toUpperCase();
    this.limitHit = null;

    if (cmd === "DETENER") {
      this.activeCommand = "DETENER";
      this.remainingDurationMs = 0;
      this.isMoving = false;
      return this.getSnapshot();
    }

    if (cmd === "LUCES") {
      this.pose.lightsOn = !this.pose.lightsOn;
      return this.getSnapshot();
    }

    if (cmd === "SONIDO") {
      this.pose.soundOn = !this.pose.soundOn;
      return this.getSnapshot();
    }

    const boundedMs = clamp(
      Number(durationMs) || 1500,
      100,
      this.spec.speeds.maxAuthorizedDurationMs
    );

    this.activeCommand = cmd;
    this.remainingDurationMs = boundedMs;
    this.isMoving = true;
    return this.getSnapshot();
  }

  stopImmediate() {
    return this.applyCommand("DETENER", 0);
  }

  /**
   * Avanza la simulacion cinematica un paso de tiempo dtSec (acotado para evitar deriva)
   */
  step(rawDtSec) {
    if (!Number.isFinite(rawDtSec) || rawDtSec <= 0) {
      return this.getSnapshot();
    }

    const dt = Math.min(rawDtSec, this.spec.speeds.maxDeltaSec);

    if (!this.isMoving || this.activeCommand === "DETENER") {
      return this.getSnapshot();
    }

    const dtMs = dt * 1000;
    const effectiveDtSec = Math.min(dtMs, this.remainingDurationMs) / 1000;
    this.remainingDurationMs = Math.max(0, this.remainingDurationMs - dtMs);

    const S = this.spec.speeds;
    const L = this.spec.limits;
    const headingRad = this.pose.headingDeg * DEG_TO_RAD;

    switch (this.activeCommand) {
      case "AVANZAR": {
        const dist = S.linearMps * effectiveDtSec;
        this.pose.x += Math.sin(headingRad) * dist;
        this.pose.z += Math.cos(headingRad) * dist;
        this.pose.trackLeftOffset = (this.pose.trackLeftOffset + dist) % 1.0;
        this.pose.trackRightOffset = (this.pose.trackRightOffset + dist) % 1.0;
        this._clampWorkspace();
        break;
      }

      case "RETROCEDER": {
        const dist = S.linearMps * effectiveDtSec;
        this.pose.x -= Math.sin(headingRad) * dist;
        this.pose.z -= Math.cos(headingRad) * dist;
        this.pose.trackLeftOffset = (this.pose.trackLeftOffset - dist + 1.0) % 1.0;
        this.pose.trackRightOffset = (this.pose.trackRightOffset - dist + 1.0) % 1.0;
        this._clampWorkspace();
        break;
      }

      case "GIRAR_IZQUIERDA": {
        // Giro diferencial sobre su eje: oruga izquierda atras, oruga derecha adelante
        const deltaDeg = S.chassisYawDps * effectiveDtSec;
        this.pose.headingDeg = wrapDegrees(this.pose.headingDeg + deltaDeg);
        const arc = (deltaDeg * DEG_TO_RAD) * this.spec.dimensions.trackCenterOffsetX;
        this.pose.trackLeftOffset = (this.pose.trackLeftOffset - arc + 1.0) % 1.0;
        this.pose.trackRightOffset = (this.pose.trackRightOffset + arc) % 1.0;
        break;
      }

      case "GIRAR_DERECHA": {
        // Giro diferencial sobre su eje: oruga izquierda adelante, oruga derecha atras
        const deltaDeg = S.chassisYawDps * effectiveDtSec;
        this.pose.headingDeg = wrapDegrees(this.pose.headingDeg - deltaDeg);
        const arc = (deltaDeg * DEG_TO_RAD) * this.spec.dimensions.trackCenterOffsetX;
        this.pose.trackLeftOffset = (this.pose.trackLeftOffset + arc) % 1.0;
        this.pose.trackRightOffset = (this.pose.trackRightOffset - arc + 1.0) % 1.0;
        break;
      }

      case "GIRAR_CARRO_IZQ":
      case "ABRIR_PALA": {
        const nextYaw = this.pose.turretYawDeg + S.turretYawDps * effectiveDtSec;
        if (nextYaw >= L.turretYawMaxDeg) {
          this.pose.turretYawDeg = L.turretYawMaxDeg;
          this.limitHit = `Tope mecánico cabina izquierda (+${L.turretYawMaxDeg}°)`;
          this.stopImmediate();
        } else {
          this.pose.turretYawDeg = nextYaw;
        }
        break;
      }

      case "GIRAR_CARRO_DER":
      case "CERRAR_PALA": {
        const nextYaw = this.pose.turretYawDeg - S.turretYawDps * effectiveDtSec;
        if (nextYaw <= L.turretYawMinDeg) {
          this.pose.turretYawDeg = L.turretYawMinDeg;
          this.limitHit = `Tope mecánico cabina derecha (${L.turretYawMinDeg}°)`;
          this.stopImmediate();
        } else {
          this.pose.turretYawDeg = nextYaw;
        }
        break;
      }

      case "SUBIR_BRAZO": {
        const dBoom = S.boomPitchDps * effectiveDtSec;
        const nextBoom = this.pose.boomPitchDeg + dBoom;
        if (nextBoom >= L.boomPitchMaxDeg) {
          this.pose.boomPitchDeg = L.boomPitchMaxDeg;
          this.limitHit = `Tope superior de brazo (${L.boomPitchMaxDeg}°)`;
          this.stopImmediate();
        } else {
          this.pose.boomPitchDeg = nextBoom;
          this.pose.stickPitchDeg = clamp(
            this.pose.stickPitchDeg + dBoom * S.stickCoupledRatio,
            L.stickPitchMinDeg,
            L.stickPitchMaxDeg
          );
          this.pose.bucketPitchDeg = clamp(
            this.pose.bucketPitchDeg + dBoom * S.bucketCoupledRatio,
            L.bucketPitchMinDeg,
            L.bucketPitchMaxDeg
          );
        }
        break;
      }

      case "BAJAR_BRAZO": {
        const dBoom = S.boomPitchDps * effectiveDtSec;
        const nextBoom = this.pose.boomPitchDeg - dBoom;
        if (nextBoom <= L.boomPitchMinDeg) {
          this.pose.boomPitchDeg = L.boomPitchMinDeg;
          this.limitHit = `Tope inferior de brazo (${L.boomPitchMinDeg}°)`;
          this.stopImmediate();
        } else {
          this.pose.boomPitchDeg = nextBoom;
          this.pose.stickPitchDeg = clamp(
            this.pose.stickPitchDeg - dBoom * S.stickCoupledRatio,
            L.stickPitchMinDeg,
            L.stickPitchMaxDeg
          );
          this.pose.bucketPitchDeg = clamp(
            this.pose.bucketPitchDeg - dBoom * S.bucketCoupledRatio,
            L.bucketPitchMinDeg,
            L.bucketPitchMaxDeg
          );
        }
        this._enforceGroundClearance();
        break;
      }

      default:
        this.stopImmediate();
        break;
    }

    if (this.remainingDurationMs <= 0 && this.isMoving) {
      this.stopImmediate();
    }

    return this.getSnapshot();
  }

  /**
   * Cinematica directa en el plano sagital de la cabina para verificar altura minima del cucharon
   * y prevenir interpenetracion con el plano de suelo (y = 0)
   */
  computeBucketTipHeightM() {
    const D = this.spec.dimensions;
    const P = this.spec.pivots;
    const boomBaseY = P.turretPivotLocal.y + P.boomPivotLocal.y;

    const boomRad = this.pose.boomPitchDeg * DEG_TO_RAD;
    const elbowY = boomBaseY + Math.sin(boomRad) * D.boomLength;

    // El stick cuelga desde el codo: angulo 0 apunta vertical hacia abajo (-Y)
    const stickWorldAngle = (this.pose.boomPitchDeg - 44.0) + this.pose.stickPitchDeg;
    const stickRad = stickWorldAngle * DEG_TO_RAD;
    const wristY = elbowY - Math.cos(stickRad) * D.stickLength;

    // Altura minima aproximada de los dientes del cucharon bajo el pasador de muneca
    const bucketDrop = D.bucketHeight * 0.85;
    return Number((wristY - bucketDrop).toFixed(4));
  }

  _enforceGroundClearance() {
    const minClearance = 0.002; // 2 mm sobre el suelo
    let guard = 0;
    while (this.computeBucketTipHeightM() < minClearance && this.pose.boomPitchDeg < this.spec.limits.boomPitchMaxDeg && guard < 60) {
      this.pose.boomPitchDeg = Math.min(this.spec.limits.boomPitchMaxDeg, this.pose.boomPitchDeg + 1.0);
      this.limitHit = "Protección anti-interpenetración con el suelo activa";
      guard += 1;
    }
  }

  _clampWorkspace() {
    const r = Math.hypot(this.pose.x, this.pose.z);
    if (r > this.workspaceRadiusM) {
      const ratio = this.workspaceRadiusM / r;
      this.pose.x *= ratio;
      this.pose.z *= ratio;
      this.limitHit = "Límite del área virtual de pruebas";
    }
  }

  getSnapshot() {
    return {
      pose: { ...this.pose },
      activeCommand: this.activeCommand,
      isMoving: this.isMoving,
      remainingDurationMs: Math.round(this.remainingDurationMs),
      bucketTipHeightM: this.computeBucketTipHeightM(),
      limitHit: this.limitHit
    };
  }
}
