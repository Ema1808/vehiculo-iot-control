/**
 * ============================================================================
 * GEMELO DIGITAL — FASE 2: VISOR THREE.JS INTEGRADO EN CONTROL
 * ARCHIVO: js/twin/digitalTwinViewer.js
 * DESCRIPCION:
 *   - Three.js + OrbitControls + luces PBR + sombras + suelo metrico real.
 *   - Presets de camara (3/4, Frontal, Lateral, Superior), zoom, pantalla completa,
 *     ResizeObserver y requestAnimationFrame con delta acotado (<= 50 ms).
 *   - Medidor real de FPS, pose estimada/DEMO, indicadores de estado y errores WebGL.
 * ============================================================================
 */

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { EXCAVATOR_SPEC } from "./excavatorSpec.js";
import { buildExcavatorModel } from "./excavatorModelBuilder.js";

export class DigitalTwinViewer {
  constructor(containerEl, kinematics, options = {}) {
    this.containerEl = containerEl;
    this.kinematics = kinematics;
    this.spec = options.spec || EXCAVATOR_SPEC;
    this.onFrameStats = options.onFrameStats || null;

    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.controls = null;
    this.model = null;
    this.followVehicle = true;

    this._rafId = null;
    this._isPaused = false;
    this._lastTime = 0;
    this._fpsFrames = 0;
    this._fpsAccumSec = 0;
    this._currentFps = 0;
    this._resizeObserver = null;
    this.isReady = false;
  }

  init() {
    if (!this.containerEl) return false;
    try {
      const width = Math.max(260, this.containerEl.clientWidth || 480);
      const height = Math.max(220, this.containerEl.clientHeight || 300);

      this.scene = new THREE.Scene();
      this.scene.background = new THREE.Color(0x0b1120);
      this.scene.fog = new THREE.Fog(0x0b1120, 0.9, 2.4);

      this.camera = new THREE.PerspectiveCamera(40, width / height, 0.002, 5.0);
      this.camera.position.set(-0.18, 0.12, 0.18);

      this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.setSize(width, height);
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.05;

      this.containerEl.textContent = "";
      this.containerEl.appendChild(this.renderer.domElement);

      this.controls = new OrbitControls(this.camera, this.renderer.domElement);
      this.controls.enableDamping = true;
      this.controls.dampingFactor = 0.08;
      this.controls.minDistance = 0.08;
      this.controls.maxDistance = 1.2;
      this.controls.maxPolarAngle = Math.PI / 2 - 0.02;
      this.controls.target.set(0, 0.035, 0.025);

      // Iluminacion PBR profesional + sombras
      this.scene.add(new THREE.HemisphereLight(0xf8fafc, 0x1e293b, 1.1));
      const sun = new THREE.DirectionalLight(0xffffff, 1.8);
      sun.position.set(0.35, 0.55, 0.40);
      sun.castShadow = true;
      sun.shadow.mapSize.set(1024, 1024);
      sun.shadow.camera.near = 0.05;
      sun.shadow.camera.far = 2.0;
      const d = 0.45;
      sun.shadow.camera.left = -d;
      sun.shadow.camera.right = d;
      sun.shadow.camera.top = d;
      sun.shadow.camera.bottom = -d;
      this.scene.add(sun);

      const rim = new THREE.DirectionalLight(0x38bdf8, 0.55);
      rim.position.set(-0.30, 0.25, -0.35);
      this.scene.add(rim);

      // Suelo industrial y cuadricula metrica (cada cuadro = 2 cm reales)
      const floor = new THREE.Mesh(
        new THREE.PlaneGeometry(2.2, 2.2),
        new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.92, metalness: 0.04 })
      );
      floor.rotation.x = -Math.PI / 2;
      floor.position.y = -0.0005;
      floor.receiveShadow = true;
      this.scene.add(floor);

      const grid = new THREE.GridHelper(1.4, 70, 0x38bdf8, 0x1e293b);
      this.scene.add(grid);

      // Anillo limite de patio virtual (radio 55 cm)
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.545, 0.552, 64),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide, transparent: true, opacity: 0.35 })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.0004;
      this.scene.add(ring);

      // Modelo 3D PBR validado en Fase 1
      this.model = buildExcavatorModel(THREE, this.spec);
      this.scene.add(this.model.root);
      this.model.applyPose(this.kinematics.pose);

      this._bindResize();
      this.isReady = true;
      this._lastTime = performance.now();
      this._loop(this._lastTime);
      return true;
    } catch (err) {
      this._renderError(`Error al inicializar visor 3D WebGL: ${err.message}`);
      return false;
    }
  }

  setCameraPreset(preset) {
    if (!this.camera || !this.controls) return;
    const { x, z } = this.kinematics.pose;
    const presets = {
      iso:   { dx: -0.18, y: 0.12, dz: 0.18 },
      front: { dx: 0.0,   y: 0.06, dz: 0.24 },
      side:  { dx: -0.23, y: 0.06, dz: 0.02 },
      top:   { dx: 0.0,   y: 0.28, dz: 0.01 }
    };
    const p = presets[preset] || presets.iso;
    this.camera.position.set(x + p.dx, p.y, z + p.dz);
    this.controls.target.set(x, 0.035, z + 0.02);
    this.controls.update();
  }

  zoom(factor) {
    if (!this.camera || !this.controls) return;
    const offset = this.camera.position.clone().sub(this.controls.target);
    offset.multiplyScalar(factor);
    const len = offset.length();
    if (len >= this.controls.minDistance && len <= this.controls.maxDistance) {
      this.camera.position.copy(this.controls.target).add(offset);
      this.controls.update();
    }
  }

  toggleFullscreen(wrapperEl) {
    const target = wrapperEl || this.containerEl;
    if (!target) return;
    if (!document.fullscreenElement) {
      target.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  setShowPivots(visible) {
    this.model?.setShowPivots(visible);
  }

  resize() {
    if (!this.renderer || !this.camera || !this.containerEl) return;
    const width = this.containerEl.clientWidth;
    const height = this.containerEl.clientHeight;
    if (width < 10 || height < 10) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  _bindResize() {
    window.addEventListener("resize", () => this.resize());
    if (typeof ResizeObserver !== "undefined") {
      this._resizeObserver = new ResizeObserver(() => this.resize());
      this._resizeObserver.observe(this.containerEl);
    }
  }

  pause() {
    this._isPaused = true;
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }

  resume() {
    if (!this.isReady) return;
    if (!this._isPaused && this._rafId) return;
    this._isPaused = false;
    this._lastTime = performance.now();
    this._loop(this._lastTime);
  }

  _loop(now) {
    if (this._isPaused) return;
    this._rafId = requestAnimationFrame((t) => this._loop(t));
    const rawDtSec = (now - this._lastTime) / 1000;
    const dtSec = Math.min(Math.max(rawDtSec, 0), this.spec.speeds.maxDeltaSec);
    this._lastTime = now;

    // Avanzar cinematica y aplicar pose a nodos y pistones
    const snap = this.kinematics.step(dtSec);
    this.model.applyPose(snap.pose);

    if (this.followVehicle && this.kinematics.isMoving) {
      this.controls.target.set(snap.pose.x, 0.035, snap.pose.z + 0.02);
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);

    // Calculo de FPS cada 0.5 s
    this._fpsFrames += 1;
    this._fpsAccumSec += rawDtSec;
    if (this._fpsAccumSec >= 0.5) {
      this._currentFps = Math.round(this._fpsFrames / this._fpsAccumSec);
      this._fpsFrames = 0;
      this._fpsAccumSec = 0;
      if (typeof this.onFrameStats === "function") {
        this.onFrameStats({ fps: this._currentFps, snapshot: snap });
      }
    }
  }

  _renderError(msg) {
    if (!this.containerEl) return;
    const box = document.createElement("div");
    box.className = "p-4 text-center text-danger font-monospace small";
    box.textContent = msg;
    this.containerEl.textContent = "";
    this.containerEl.appendChild(box);
  }

  dispose() {
    if (this._rafId) cancelAnimationFrame(this._rafId);
    this._resizeObserver?.disconnect();
    this.renderer?.dispose();
  }
}
