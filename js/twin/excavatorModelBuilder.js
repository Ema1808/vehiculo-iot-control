/**
 * ============================================================================
 * GEMELO DIGITAL — FASE 1: REPLICA 3D PBR DE MINI EXCAVADORA "970 TOP / TRUCK"
 * ARCHIVO: js/twin/excavatorModelBuilder.js
 * ESCALA: 1:1 metrica real (1 unidad Three.js = 1 metro -> 0.170 x 0.045 x 0.080 m)
 * JERARQUIA ESTABLE DE NODOS:
 *   excavator_root
 *    └── chassis_group (track_left, track_right, chassis_center, turret_ring)
 *         └── platform_pivot (rotacion Y: ±155° = 310° reales)
 *              └── platform_group (body_yellow_970, cabin_white, cabin_guard_grille,
 *                                  beacon_led, engine_hood_grey, handrails, usb_c_power_detail)
 *                   └── boom_pivot (pasador base brazo principal)
 *                        ├── boom_group ("TRUCK" decal, bloque lateral, codo)
 *                        └── stick_pivot (pasador codo brazo secundario)
 *                             ├── stick_group
 *                             └── bucket_pivot (pasador cucharon)
 *                                  └── bucket_alloy_5teeth (aleacion gris, lomo acanalado, 5 dientes)
 *   + 4 pistones hidraulicos dinamicos alineados entre anclajes reales:
 *     piston_boom_left, piston_boom_right, piston_stick, piston_bucket
 * ============================================================================
 */

import { EXCAVATOR_SPEC } from "./excavatorSpec.js";

const DEG_TO_RAD = Math.PI / 180;

/**
 * Crea textura Canvas nítida para la etiqueta lateral "970 TOP" y franja negra
 */
function createSideBodyTexture(THREE, mirror = false) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");

  // Amarillo ocre industrial fiel a fotografias
  ctx.fillStyle = "#e39b18";
  ctx.fillRect(0, 0, 512, 256);

  // Franja gris oscura inferior
  ctx.fillStyle = "#4b5563";
  ctx.fillRect(0, 215, 512, 41);

  // Linea negra estilizada superior
  ctx.fillStyle = "#1f2937";
  ctx.fillRect(24, 34, 464, 10);

  // Rejillas de ventilacion traseras negras
  ctx.fillStyle = "#111827";
  const ventX = mirror ? 45 : 410;
  for (let i = 0; i < 5; i++) {
    ctx.fillRect(ventX, 95 + i * 18, 42, 8);
  }

  // Etiqueta "970 TOP"
  ctx.fillStyle = "#0f172a";
  ctx.font = "900 58px Arial, sans-serif";
  const textX = mirror ? 245 : 55;
  ctx.fillText("970", textX, 148);
  ctx.font = "700 22px Arial, sans-serif";
  ctx.fillText("TOP", textX + 75, 178);

  // Triangulo de advertencia
  ctx.strokeStyle = "#1e293b";
  ctx.lineWidth = 4;
  const triX = mirror ? 185 : 230;
  ctx.beginPath();
  ctx.moveTo(triX, 118);
  ctx.lineTo(triX - 18, 152);
  ctx.lineTo(triX + 18, 152);
  ctx.closePath();
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Crea textura Canvas para el costado del brazo principal con marca roja "TRUCK"
 */
function createBoomTexture(THREE) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#e39b18";
  ctx.fillRect(0, 0, 512, 128);

  ctx.fillStyle = "#dc2626";
  ctx.font = "900 46px Impact, Arial Black, sans-serif";
  ctx.fillText("TRUCK", 170, 78);

  ctx.fillStyle = "#111827";
  ctx.font = "700 14px Arial, sans-serif";
  ctx.fillText("SUPER POWER", 182, 34);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Crea textura procedural para la banda de goma con ranuras transversales
 */
function createRubberTrackTexture(THREE) {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#16191f";
  ctx.fillRect(0, 0, 128, 512);

  for (let y = 0; y < 512; y += 24) {
    ctx.fillStyle = "#2b313c";
    ctx.fillRect(6, y, 116, 11);
    ctx.fillStyle = "#0b0d11";
    ctx.fillRect(0, y + 11, 128, 4);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 3);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Construye un conjunto piston (camisa gris oscura + vastago cromado) con metodo update(worldA, worldB)
 */
function createHydraulicPiston(THREE, name, barrelRadius, rodRadius, barrelLen, mats) {
  const group = new THREE.Group();
  group.name = name;

  const barrel = new THREE.Mesh(
    new THREE.CylinderGeometry(barrelRadius, barrelRadius, barrelLen, 14),
    mats.darkMetal
  );
  // Orientar cilindro a lo largo de +Z desde origen 0 hasta barrelLen
  barrel.rotation.x = Math.PI / 2;
  barrel.position.z = barrelLen / 2;
  barrel.castShadow = true;
  barrel.name = `${name}_barrel`;
  group.add(barrel);

  // Casquillo superior de sello
  const collar = new THREE.Mesh(
    new THREE.CylinderGeometry(barrelRadius * 1.18, barrelRadius * 1.18, barrelLen * 0.14, 14),
    mats.rubberBlack
  );
  collar.rotation.x = Math.PI / 2;
  collar.position.z = barrelLen;
  group.add(collar);

  // Vastago metalico plateado (longitud base = 1.0 m, se escala en Z dinamicamente)
  const rodPivot = new THREE.Group();
  rodPivot.name = `${name}_rod_pivot`;
  const rodGeo = new THREE.CylinderGeometry(rodRadius, rodRadius, 1.0, 12);
  rodGeo.rotateX(Math.PI / 2);
  rodGeo.translate(0, 0, 0.5);
  const rod = new THREE.Mesh(rodGeo, mats.chrome);
  rod.castShadow = true;
  rodPivot.add(rod);
  group.add(rodPivot);

  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();

  return {
    group,
    updateBetweenAnchors(anchorA, anchorB) {
      anchorA.getWorldPosition(tmpA);
      anchorB.getWorldPosition(tmpB);
      const parent = group.parent;
      if (!parent) return;

      const localA = parent.worldToLocal(tmpA.clone());
      const localB = parent.worldToLocal(tmpB.clone());
      const dist = localA.distanceTo(localB);
      if (dist < 1e-5) return;

      group.position.copy(localA);
      group.lookAt(tmpB);
      rodPivot.position.z = Math.min(barrelLen * 0.88, dist * 0.45);
      const rodLength = Math.max(0.002, dist - rodPivot.position.z);
      rodPivot.scale.set(1, 1, rodLength);
    }
  };
}

/**
 * Construye una oruga de goma con bastidor lateral de 4 ranuras, ruedas y banda animada
 */
function buildTrackAssembly(THREE, sideName, xOffset, spec, mats, trackTexture) {
  const D = spec.dimensions;
  const trackGroup = new THREE.Group();
  trackGroup.name = sideName;
  trackGroup.position.set(xOffset, D.trackHeight / 2, 0);

  const wheelRadius = D.trackHeight / 2; // 0.0085 m
  const straightLen = D.trackLength - D.trackHeight; // 0.055 m

  // Material con textura independiente por lado para animar giro diferencial
  const sideTrackTex = trackTexture.clone();
  sideTrackTex.needsUpdate = true;
  sideTrackTex.wrapS = THREE.RepeatWrapping;
  sideTrackTex.wrapT = THREE.RepeatWrapping;
  const beltMat = new THREE.MeshStandardMaterial({
    map: sideTrackTex,
    roughness: 0.88,
    metalness: 0.05
  });

  // Tramo superior e inferior de la banda de goma
  const beltTop = new THREE.Mesh(new THREE.BoxGeometry(D.trackWidth, 0.0028, straightLen), beltMat);
  beltTop.position.y = wheelRadius - 0.0014;
  beltTop.castShadow = true;
  beltTop.receiveShadow = true;
  trackGroup.add(beltTop);

  const beltBottom = new THREE.Mesh(new THREE.BoxGeometry(D.trackWidth, 0.0028, straightLen), beltMat);
  beltBottom.position.y = -wheelRadius + 0.0014;
  beltBottom.castShadow = true;
  beltBottom.receiveShadow = true;
  trackGroup.add(beltBottom);

  // Extremos curvos delantero y trasero (rueda motriz y tensora)
  const wheelGeo = new THREE.CylinderGeometry(wheelRadius, wheelRadius, D.trackWidth, 20);
  wheelGeo.rotateZ(Math.PI / 2);

  const frontWheel = new THREE.Mesh(wheelGeo, beltMat);
  frontWheel.position.z = straightLen / 2;
  frontWheel.castShadow = true;
  trackGroup.add(frontWheel);

  const rearWheel = new THREE.Mesh(wheelGeo, beltMat);
  rearWheel.position.z = -straightLen / 2;
  rearWheel.castShadow = true;
  trackGroup.add(rearWheel);

  // Bastidor lateral gris carbon con 4 ventanas rectangulares (fiel a fotos 1, 3 y 5)
  const frameWidth = D.trackWidth * 0.82;
  const frame = new THREE.Mesh(
    new THREE.BoxGeometry(frameWidth, D.trackHeight * 0.72, straightLen * 0.96),
    mats.charcoalGrey
  );
  frame.castShadow = true;
  trackGroup.add(frame);

  // Cubos circulares externos visibles en los extremos (rueda guia y motriz)
  const outerSign = xOffset >= 0 ? 1 : -1;
  const hubGeo = new THREE.CylinderGeometry(wheelRadius * 0.52, wheelRadius * 0.52, 0.0016, 16);
  hubGeo.rotateZ(Math.PI / 2);
  for (const zPos of [straightLen / 2, -straightLen / 2]) {
    const hub = new THREE.Mesh(hubGeo, mats.charcoalGrey);
    hub.position.set(outerSign * (D.trackWidth / 2 + 0.0002), 0, zPos);
    trackGroup.add(hub);

    const innerCap = new THREE.Mesh(
      new THREE.CylinderGeometry(wheelRadius * 0.24, wheelRadius * 0.24, 0.002, 12).rotateZ(Math.PI / 2),
      mats.rubberBlack
    );
    innerCap.position.set(outerSign * (D.trackWidth / 2 + 0.0005), 0, zPos);
    trackGroup.add(innerCap);
  }

  // 4 ranuras rectangulares oscuras en la cara exterior del bastidor
  for (let i = 0; i < 4; i++) {
    const zSlot = -straightLen * 0.30 + i * (straightLen * 0.20);
    const slot = new THREE.Mesh(new THREE.BoxGeometry(0.001, 0.0055, 0.0032), mats.rubberBlack);
    slot.position.set(outerSign * (frameWidth / 2 + 0.0004), 0, zSlot);
    trackGroup.add(slot);
  }

  return { group: trackGroup, texture: sideTrackTex, frontWheel, rearWheel };
}

/**
 * Construye la replica 3D completa de la Mini Excavadora "970 TOP / TRUCK"
 */
export function buildExcavatorModel(THREE, spec = EXCAVATOR_SPEC) {
  const D = spec.dimensions;
  const P = spec.pivots;

  // Materiales PBR realistas fieles a las 5 fotografias
  const mats = {
    yellowBody: new THREE.MeshStandardMaterial({ color: 0xe39b18, roughness: 0.36, metalness: 0.14 }),
    cabinWhite: new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.32, metalness: 0.08 }),
    charcoalGrey: new THREE.MeshStandardMaterial({ color: 0x3b424d, roughness: 0.55, metalness: 0.28 }),
    darkMetal: new THREE.MeshStandardMaterial({ color: 0x262b33, roughness: 0.42, metalness: 0.58 }),
    alloyBucket: new THREE.MeshStandardMaterial({ color: 0x6b7280, roughness: 0.35, metalness: 0.72 }),
    chrome: new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.16, metalness: 0.92 }),
    rubberBlack: new THREE.MeshStandardMaterial({ color: 0x16191f, roughness: 0.88, metalness: 0.05 }),
    windowGlass: new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.12, metalness: 0.45 }),
    ledRed: new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0x7f1d1d, emissiveIntensity: 0.8 }),
    beaconOff: new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.25, metalness: 0.1, emissive: 0x422006, emissiveIntensity: 0.2 }),
    beaconOn: new THREE.MeshStandardMaterial({ color: 0xfef08a, roughness: 0.15, metalness: 0.05, emissive: 0xf59e0b, emissiveIntensity: 2.4 }),
    pivotHelper: new THREE.MeshBasicMaterial({ color: 0x22d3ee })
  };

  const sideTexLeft = createSideBodyTexture(THREE, false);
  const sideTexRight = createSideBodyTexture(THREE, true);
  const boomTex = createBoomTexture(THREE);
  const baseTrackTex = createRubberTrackTexture(THREE);

  // ==========================================================================
  // 1. RAIZ Y CHASIS (TREN DE RODAJE CON ORUGAS INDEPENDIENTES)
  // ==========================================================================
  const root = new THREE.Group();
  root.name = "excavator_root";

  const chassisGroup = new THREE.Group();
  chassisGroup.name = "chassis_group";
  root.add(chassisGroup);

  const trackLeft = buildTrackAssembly(THREE, "track_left", -D.trackCenterOffsetX, spec, mats, baseTrackTex);
  const trackRight = buildTrackAssembly(THREE, "track_right", D.trackCenterOffsetX, spec, mats, baseTrackTex);
  chassisGroup.add(trackLeft.group, trackRight.group);

  // Bloque central del chasis uniendo ambas orugas
  const chassisCenter = new THREE.Mesh(
    new THREE.BoxGeometry(D.chassisBodyWidth, D.chassisBodyHeight, D.chassisBodyLength),
    mats.rubberBlack
  );
  chassisCenter.name = "chassis_center";
  chassisCenter.position.set(0, D.trackHeight * 0.56, 0);
  chassisCenter.castShadow = true;
  chassisCenter.receiveShadow = true;
  chassisGroup.add(chassisCenter);

  // Placa inferior del chasis (vista inferior limpia)
  const bellyPlate = new THREE.Mesh(
    new THREE.BoxGeometry(D.chassisBodyWidth * 0.9, 0.002, D.chassisBodyLength * 0.9),
    mats.charcoalGrey
  );
  bellyPlate.name = "chassis_belly_plate";
  bellyPlate.position.set(0, 0.004, 0);
  chassisGroup.add(bellyPlate);

  // Corona giratoria (Turntable ring)
  const turretRing = new THREE.Mesh(
    new THREE.CylinderGeometry(D.turretRingRadius, D.turretRingRadius * 1.05, D.turretRingHeight, 24),
    mats.charcoalGrey
  );
  turretRing.name = "turret_ring";
  turretRing.position.set(0, D.platformY - D.turretRingHeight / 2, P.turretPivotLocal.z);
  turretRing.castShadow = true;
  chassisGroup.add(turretRing);

  // ==========================================================================
  // 2. PLATAFORMA GIRATORIA (310° REALES = ±155°) Y CABINA BLANCA "970 TOP"
  // ==========================================================================
  const platformPivot = new THREE.Group();
  platformPivot.name = "platform_pivot";
  platformPivot.position.set(P.turretPivotLocal.x, P.turretPivotLocal.y, P.turretPivotLocal.z);
  chassisGroup.add(platformPivot);

  const platformGroup = new THREE.Group();
  platformGroup.name = "platform_group";
  platformPivot.add(platformGroup);

  // Falda/zoclo base gris oscuro
  const skirt = new THREE.Mesh(
    new THREE.BoxGeometry(D.bodyWidth, 0.0035, D.bodyLength),
    mats.charcoalGrey
  );
  skirt.name = "platform_skirt_grey";
  skirt.position.set(0, 0.002, -0.006);
  skirt.castShadow = true;
  platformGroup.add(skirt);

  // Cuerpo trasero amarillo-ocre con etiqueta lateral "970 TOP"
  const bodyMaterials = [
    new THREE.MeshStandardMaterial({ map: sideTexRight, roughness: 0.36, metalness: 0.14 }), // +X derecha
    new THREE.MeshStandardMaterial({ map: sideTexLeft, roughness: 0.36, metalness: 0.14 }),  // -X izquierda
    mats.yellowBody,
    mats.charcoalGrey,
    mats.yellowBody,
    mats.yellowBody
  ];
  const mainBodyLen = D.bodyLength * 0.62;
  const mainBody = new THREE.Mesh(
    new THREE.BoxGeometry(D.bodyWidth * 0.96, D.bodyHeight, mainBodyLen),
    bodyMaterials
  );
  mainBody.name = "body_yellow_970";
  mainBody.position.set(0, 0.0035 + D.bodyHeight / 2, -0.017);
  mainBody.castShadow = true;
  mainBody.receiveShadow = true;
  platformGroup.add(mainBody);

  // Contrapeso trasero curvo
  const counterweight = new THREE.Mesh(
    new THREE.CylinderGeometry(D.bodyWidth * 0.46, D.bodyWidth * 0.48, D.bodyHeight * 0.95, 18, 1, false, Math.PI, Math.PI),
    mats.yellowBody
  );
  counterweight.name = "counterweight_rear";
  counterweight.rotation.y = Math.PI / 2;
  counterweight.position.set(0, 0.0035 + D.bodyHeight * 0.48, -0.036);
  counterweight.castShadow = true;
  platformGroup.add(counterweight);

  // Cubierta gris oscura superior del motor (foto 2 y 3)
  const engineHood = new THREE.Mesh(
    new THREE.BoxGeometry(D.hoodWidth, D.hoodHeight, D.hoodLength),
    mats.charcoalGrey
  );
  engineHood.name = "engine_hood_grey";
  engineHood.position.set(0.002, 0.0035 + D.bodyHeight + D.hoodHeight / 2 - 0.001, -0.014);
  engineHood.castShadow = true;
  platformGroup.add(engineHood);

  // Detalle superior trasero: boton de encendido + puerto USB Tipo-C (foto 5)
  const powerBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.0024, 0.0026, 0.0018, 14), mats.rubberBlack);
  powerBtn.name = "power_button_detail";
  powerBtn.position.set(0.007, 0.0035 + D.bodyHeight + 0.0012, -0.034);
  platformGroup.add(powerBtn);

  const usbPort = new THREE.Mesh(new THREE.BoxGeometry(0.0055, 0.0012, 0.0024), mats.rubberBlack);
  usbPort.name = "usb_c_port_detail";
  usbPort.position.set(-0.004, 0.0035 + D.bodyHeight + 0.0008, -0.034);
  platformGroup.add(usbPort);

  const chargeLed = new THREE.Mesh(new THREE.SphereGeometry(0.0008, 8, 8), mats.ledRed);
  chargeLed.position.set(-0.004, 0.0035 + D.bodyHeight + 0.0012, -0.031);
  platformGroup.add(chargeLed);

  // Barandillas tubulares negras a lo largo del borde izquierdo superior del motor
  const railBar = new THREE.Mesh(new THREE.CylinderGeometry(0.0007, 0.0007, 0.030, 8), mats.rubberBlack);
  railBar.name = "handrail_left";
  railBar.rotation.x = Math.PI / 2;
  railBar.position.set(-D.bodyWidth * 0.42, 0.0035 + D.bodyHeight + 0.0038, -0.018);
  platformGroup.add(railBar);
  for (let i = 0; i < 4; i++) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.0006, 0.0006, 0.0038, 8), mats.rubberBlack);
    post.position.set(-D.bodyWidth * 0.42, 0.0035 + D.bodyHeight + 0.0019, -0.031 + i * 0.0085);
    platformGroup.add(post);
  }

  // CABINA BLANCA (Lado izquierdo -X, rasgo distintivo de la 970 TOP)
  const cabinGroup = new THREE.Group();
  cabinGroup.name = "cabin_white";
  cabinGroup.position.set(-0.011, 0.0035, 0.011);
  platformGroup.add(cabinGroup);

  const cabinShell = new THREE.Mesh(
    new THREE.BoxGeometry(D.cabinWidth, D.cabinHeight, D.cabinLength),
    mats.cabinWhite
  );
  cabinShell.position.y = D.cabinHeight / 2;
  cabinShell.castShadow = true;
  cabinShell.receiveShadow = true;
  cabinGroup.add(cabinShell);

  // Ventana lateral oscura dividida (puerta de cabina blanca)
  const sideWin1 = new THREE.Mesh(new THREE.BoxGeometry(0.0008, 0.012, 0.008), mats.windowGlass);
  sideWin1.position.set(-D.cabinWidth / 2 - 0.0002, D.cabinHeight * 0.56, 0.004);
  cabinGroup.add(sideWin1);

  const sideWin2 = new THREE.Mesh(new THREE.BoxGeometry(0.0008, 0.012, 0.006), mats.windowGlass);
  sideWin2.position.set(-D.cabinWidth / 2 - 0.0002, D.cabinHeight * 0.56, -0.006);
  cabinGroup.add(sideWin2);

  // Parabrisas frontal oscuro + Rejilla protectora gris oscura de 5 barrotes (foto 1, 3, 5)
  const frontGlass = new THREE.Mesh(new THREE.BoxGeometry(D.cabinWidth * 0.82, D.cabinHeight * 0.65, 0.001), mats.windowGlass);
  frontGlass.position.set(0, D.cabinHeight * 0.55, D.cabinLength / 2 + 0.0003);
  cabinGroup.add(frontGlass);

  const grilleGroup = new THREE.Group();
  grilleGroup.name = "cabin_guard_grille";
  cabinGroup.add(grilleGroup);

  const grilleTopBar = new THREE.Mesh(new THREE.BoxGeometry(D.cabinWidth * 0.96, 0.0018, 0.0022), mats.charcoalGrey);
  grilleTopBar.position.set(0, D.cabinHeight * 0.88, D.cabinLength / 2 + 0.0016);
  grilleGroup.add(grilleTopBar);

  const grilleBotBar = new THREE.Mesh(new THREE.BoxGeometry(D.cabinWidth * 0.96, 0.002, 0.0022), mats.charcoalGrey);
  grilleBotBar.position.set(0, D.cabinHeight * 0.18, D.cabinLength / 2 + 0.0016);
  grilleGroup.add(grilleBotBar);

  for (let i = -2; i <= 2; i++) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.0014, D.cabinHeight * 0.72, 0.0018), mats.charcoalGrey);
    bar.position.set(i * 0.0032, D.cabinHeight * 0.53, D.cabinLength / 2 + 0.0018);
    grilleGroup.add(bar);
  }

  // Techo rejilla gris oscuro sobre la cabina blanca
  const roofGuard = new THREE.Mesh(new THREE.BoxGeometry(D.cabinWidth * 1.04, 0.002, D.cabinLength * 1.06), mats.charcoalGrey);
  roofGuard.name = "cabin_roof_guard";
  roofGuard.position.set(0, D.cabinHeight + 0.001, 0);
  roofGuard.castShadow = true;
  cabinGroup.add(roofGuard);

  // Indicador luminoso / Baliza LED amarilla (controlado por comando LUCES ID 25)
  const beaconMesh = new THREE.Mesh(new THREE.SphereGeometry(0.0026, 14, 12), mats.beaconOff);
  beaconMesh.name = "beacon_led";
  beaconMesh.position.set(0, D.cabinHeight + 0.0036, -0.005);
  cabinGroup.add(beaconMesh);

  const beaconLight = new THREE.PointLight(0xffb703, 0, 0.14);
  beaconLight.position.set(0, D.cabinHeight + 0.007, -0.005);
  cabinGroup.add(beaconLight);

  // Soporte delantero derecho para anclaje del brazo principal y pistones gemelos
  const boomMount = new THREE.Mesh(new THREE.BoxGeometry(0.017, 0.014, 0.022), mats.yellowBody);
  boomMount.name = "boom_mount_block";
  boomMount.position.set(P.boomPivotLocal.x, 0.009, 0.015);
  boomMount.castShadow = true;
  platformGroup.add(boomMount);

  // Anclajes fijos en plataforma para los 2 pistones inferiores gemelos del boom
  const anchorBoomCylLeftBase = new THREE.Object3D();
  anchorBoomCylLeftBase.position.set(P.boomPivotLocal.x - 0.0068, 0.007, 0.023);
  platformGroup.add(anchorBoomCylLeftBase);

  const anchorBoomCylRightBase = new THREE.Object3D();
  anchorBoomCylRightBase.position.set(P.boomPivotLocal.x + 0.0068, 0.007, 0.023);
  platformGroup.add(anchorBoomCylRightBase);

  // ==========================================================================
  // 3. BRAZO PRINCIPAL (BOOM) CON ETIQUETA "TRUCK"
  // ==========================================================================
  const boomPivot = new THREE.Group();
  boomPivot.name = "boom_pivot";
  boomPivot.position.set(P.boomPivotLocal.x, P.boomPivotLocal.y, P.boomPivotLocal.z);
  platformGroup.add(boomPivot);

  const boomGroup = new THREE.Group();
  boomGroup.name = "boom_group";
  boomPivot.add(boomGroup);

  const boomSideMat = new THREE.MeshStandardMaterial({ map: boomTex, roughness: 0.36, metalness: 0.14 });
  const boomMats = [boomSideMat, boomSideMat, mats.yellowBody, mats.yellowBody, mats.yellowBody, mats.yellowBody];

  // Tramo 1 del boom (desde pasador base hasta codo)
  const boomLower = new THREE.Mesh(new THREE.BoxGeometry(D.boomWidth, D.boomHeight, 0.038), mats.yellowBody);
  boomLower.position.set(0, 0.003, 0.018);
  boomLower.rotation.x = -0.18;
  boomLower.castShadow = true;
  boomGroup.add(boomLower);

  // Tramo 2 del boom (desde codo hasta pasador stick, con decal "TRUCK")
  const boomUpper = new THREE.Mesh(new THREE.BoxGeometry(D.boomWidth * 0.94, D.boomHeight * 0.92, 0.040), boomMats);
  boomUpper.position.set(0, 0.0075, 0.052);
  boomUpper.rotation.x = 0.08;
  boomUpper.castShadow = true;
  boomGroup.add(boomUpper);

  // Tapones/pasadores plateados en el codo del boom (donde anclan los pistones gemelos)
  const elbowPin = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0028, 0.0028, D.boomWidth + 0.007, 14).rotateZ(Math.PI / 2),
    mats.chrome
  );
  elbowPin.position.set(0, 0.007, 0.032);
  boomGroup.add(elbowPin);

  // Anclajes en el boom para los 2 pistones inferiores + base del piston superior del stick
  const anchorBoomCylLeftTop = new THREE.Object3D();
  anchorBoomCylLeftTop.position.set(-0.0068, 0.007, 0.032);
  boomGroup.add(anchorBoomCylLeftTop);

  const anchorBoomCylRightTop = new THREE.Object3D();
  anchorBoomCylRightTop.position.set(0.0068, 0.007, 0.032);
  boomGroup.add(anchorBoomCylRightTop);

  const anchorStickCylBase = new THREE.Object3D();
  anchorStickCylBase.position.set(0, 0.0145, 0.031);
  boomGroup.add(anchorStickCylBase);

  // ==========================================================================
  // 4. BRAZO SECUNDARIO (STICK / DIPPER)
  // ==========================================================================
  const stickPivot = new THREE.Group();
  stickPivot.name = "stick_pivot";
  stickPivot.position.set(P.stickPivotOnBoom.x, P.stickPivotOnBoom.y, P.stickPivotOnBoom.z);
  boomGroup.add(stickPivot);

  const stickGroup = new THREE.Group();
  stickGroup.name = "stick_group";
  stickPivot.add(stickGroup);

  // Pasador de articulacion boom -> stick
  const stickJointPin = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0026, 0.0026, D.boomWidth + 0.003, 14).rotateZ(Math.PI / 2),
    mats.charcoalGrey
  );
  stickGroup.add(stickJointPin);

  // Cabeza superior del stick (sobresale por encima del pasador para el piston del stick)
  const stickHead = new THREE.Mesh(new THREE.BoxGeometry(D.stickWidth, 0.015, 0.009), mats.yellowBody);
  stickHead.position.set(0, 0.006, 0.0);
  stickHead.castShadow = true;
  stickGroup.add(stickHead);

  // Cuerpo principal del stick descendiendo hacia -Y
  const stickArm = new THREE.Mesh(new THREE.BoxGeometry(D.stickWidth, D.stickLength, D.stickHeight), mats.yellowBody);
  stickArm.position.set(0, -D.stickLength / 2, 0.0025);
  stickArm.rotation.x = -0.09;
  stickArm.castShadow = true;
  stickGroup.add(stickArm);

  // Anclajes en el stick: punta del piston del stick y base del piston del cucharon
  const anchorStickCylTop = new THREE.Object3D();
  anchorStickCylTop.position.set(0, 0.013, -0.003);
  stickGroup.add(anchorStickCylTop);

  const anchorBucketCylBase = new THREE.Object3D();
  anchorBucketCylBase.position.set(0, 0.009, 0.005);
  stickGroup.add(anchorBucketCylBase);

  // ==========================================================================
  // 5. CUCHARON DE ALEACION METALICA GRIS (LOMO ACANALADO + 5 DIENTES)
  // ==========================================================================
  const bucketPivot = new THREE.Group();
  bucketPivot.name = "bucket_pivot";
  bucketPivot.position.set(P.bucketPivotOnStick.x, P.bucketPivotOnStick.y, P.bucketPivotOnStick.z);
  stickGroup.add(bucketPivot);

  const bucketGroup = new THREE.Group();
  bucketGroup.name = "bucket_alloy_5teeth";
  bucketPivot.add(bucketGroup);

  // Orejetas de anclaje gris oscuro (bieleta H-link)
  const bucketPin = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0024, 0.0024, D.stickWidth + 0.005, 12).rotateZ(Math.PI / 2),
    mats.charcoalGrey
  );
  bucketGroup.add(bucketPin);

  const hLink = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.011, 0.005), mats.charcoalGrey);
  hLink.name = "bucket_linkage";
  hLink.position.set(0, 0.005, 0.006);
  hLink.rotation.x = 0.4;
  bucketGroup.add(hLink);

  const anchorBucketCylTop = new THREE.Object3D();
  anchorBucketCylTop.position.set(0, 0.009, 0.008);
  bucketGroup.add(anchorBucketCylTop);

  // Paredes laterales, fondo curvo acanalado y boca de excavacion del cucharon de aleacion
  const bucketBack = new THREE.Mesh(new THREE.BoxGeometry(D.bucketWidth, 0.014, 0.0025), mats.alloyBucket);
  bucketBack.position.set(0, -0.008, 0.006);
  bucketBack.rotation.x = 0.25;
  bucketBack.castShadow = true;
  bucketGroup.add(bucketBack);

  const bucketBottom = new THREE.Mesh(new THREE.BoxGeometry(D.bucketWidth, 0.0025, 0.020), mats.alloyBucket);
  bucketBottom.position.set(0, -0.015, -0.003);
  bucketBottom.castShadow = true;
  bucketGroup.add(bucketBottom);

  for (const s of [-1, 1]) {
    const cheek = new THREE.Mesh(new THREE.BoxGeometry(0.0024, 0.014, 0.019), mats.alloyBucket);
    cheek.position.set(s * (D.bucketWidth / 2 - 0.0012), -0.0085, -0.002);
    cheek.castShadow = true;
    bucketGroup.add(cheek);
  }

  // Costillas/acanalado horizontal en el lomo trasero (fiel a foto 5: "Cubo de aleación")
  for (let i = 0; i < 5; i++) {
    const rib = new THREE.Mesh(new THREE.BoxGeometry(D.bucketWidth * 0.88, 0.001, 0.0014), mats.charcoalGrey);
    rib.position.set(0, -0.004 - i * 0.0023, 0.0076 - i * 0.0005);
    bucketGroup.add(rib);
  }

  // 5 dientes metalicos de excavacion (fiel a foto 2, 4 y 5)
  for (let i = -2; i <= 2; i++) {
    const tooth = new THREE.Mesh(new THREE.BoxGeometry(0.0022, 0.0018, 0.0055), mats.alloyBucket);
    tooth.position.set(i * 0.0042, -0.0152, -0.015);
    tooth.rotation.x = 0.15;
    tooth.castShadow = true;
    bucketGroup.add(tooth);
  }

  // ==========================================================================
  // 6. LOS 4 PISTONES HIDRAULICOS DINAMICOS ENTRE ANCLAJES REALES
  // ==========================================================================
  const pistonBoomLeft = createHydraulicPiston(THREE, "piston_boom_left", 0.0022, 0.0012, 0.021, mats);
  const pistonBoomRight = createHydraulicPiston(THREE, "piston_boom_right", 0.0022, 0.0012, 0.021, mats);
  platformGroup.add(pistonBoomLeft.group, pistonBoomRight.group);

  const pistonStick = createHydraulicPiston(THREE, "piston_stick", 0.0021, 0.0011, 0.022, mats);
  boomGroup.add(pistonStick.group);

  const pistonBucket = createHydraulicPiston(THREE, "piston_bucket", 0.0019, 0.0010, 0.020, mats);
  stickGroup.add(pistonBucket.group);

  // Marcadores opcionales de pivotes reales (visibles en el validador de Fase 1)
  const pivotHelpers = [];
  for (const node of [platformPivot, boomPivot, stickPivot, bucketPivot]) {
    const helper = new THREE.Group();
    helper.name = `${node.name}_helper`;
    helper.add(new THREE.Mesh(new THREE.SphereGeometry(0.0028, 10, 10), mats.pivotHelper));
    helper.add(new THREE.AxesHelper(0.018));
    helper.visible = false;
    node.add(helper);
    pivotHelpers.push(helper);
  }

  // ==========================================================================
  // 7. ACTUALIZADOR DE POSE Y SINCRONIZACION DE PISTONES + ORUGAS
  // ==========================================================================
  function applyPose(pose) {
    // 1. Posicion y orientacion global del chasis
    root.position.set(pose.x || 0, 0, pose.z || 0);
    root.rotation.y = (pose.headingDeg || 0) * DEG_TO_RAD;

    // 2. Animacion independiente de bandas de goma y ruedas
    const uvScale = 22.0;
    trackLeft.texture.offset.y = (pose.trackLeftOffset || 0) * uvScale;
    trackRight.texture.offset.y = (pose.trackRightOffset || 0) * uvScale;
    const wheelAngleL = (pose.trackLeftOffset || 0) / (D.trackHeight / 2);
    const wheelAngleR = (pose.trackRightOffset || 0) / (D.trackHeight / 2);
    trackLeft.frontWheel.rotation.x = wheelAngleL;
    trackLeft.rearWheel.rotation.x = wheelAngleL;
    trackRight.frontWheel.rotation.x = wheelAngleR;
    trackRight.rearWheel.rotation.x = wheelAngleR;

    // 3. Giro de plataforma/cabina (310° reales = ±155°)
    platformPivot.rotation.y = (pose.turretYawDeg || 0) * DEG_TO_RAD;

    // 4. Articulaciones de brazo principal, secundario y cucharon
    // En Three.js con frente en +Z: rotacion X negativa eleva la punta del brazo hacia +Y
    boomPivot.rotation.x = -(pose.boomPitchDeg || 0) * DEG_TO_RAD;
    stickPivot.rotation.x = (pose.stickPitchDeg || 0) * DEG_TO_RAD;
    bucketPivot.rotation.x = (pose.bucketPitchDeg || 0) * DEG_TO_RAD;

    // 5. Indicador luminoso (baliza LED amarilla superior)
    const lightsOn = Boolean(pose.lightsOn);
    beaconMesh.material = lightsOn ? mats.beaconOn : mats.beaconOff;
    beaconLight.intensity = lightsOn ? 1.8 : 0.0;

    // 6. Actualizar matrices del grafo y alinear los 4 pistones entre pasadores reales
    root.updateMatrixWorld(true);
    pistonBoomLeft.updateBetweenAnchors(anchorBoomCylLeftBase, anchorBoomCylLeftTop);
    pistonBoomRight.updateBetweenAnchors(anchorBoomCylRightBase, anchorBoomCylRightTop);
    pistonStick.updateBetweenAnchors(anchorStickCylBase, anchorStickCylTop);
    pistonBucket.updateBetweenAnchors(anchorBucketCylBase, anchorBucketCylTop);
  }

  function setShowPivots(visible) {
    for (const h of pivotHelpers) {
      h.visible = Boolean(visible);
    }
  }

  applyPose(spec.initialPose);

  return {
    root,
    parts: {
      chassisGroup,
      trackLeft: trackLeft.group,
      trackRight: trackRight.group,
      platformPivot,
      platformGroup,
      cabinGroup,
      beaconMesh,
      boomPivot,
      boomGroup,
      stickPivot,
      stickGroup,
      bucketPivot,
      bucketGroup,
      pistons: [pistonBoomLeft.group, pistonBoomRight.group, pistonStick.group, pistonBucket.group]
    },
    applyPose,
    setShowPivots
  };
}
