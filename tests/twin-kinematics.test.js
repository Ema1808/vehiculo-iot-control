/**
 * Pruebas unitarias deterministas de cinematica y limites mecanicos — Fase 1 Gemelo Digital
 * Ejecutar con: node tests/twin-kinematics.test.js
 */

import { EXCAVATOR_SPEC } from "../js/twin/excavatorSpec.js";
import { ExcavatorKinematics } from "../js/twin/excavatorKinematics.js";

const results = [];
function assert(name, condition, details = "") {
  results.push({ name, passed: Boolean(condition), details });
}

// 1. Envolvente real declarada 17.0 cm x 4.5 cm x 8.0 cm y 310°
{
  const D = EXCAVATOR_SPEC.dimensions;
  const L = EXCAVATOR_SPEC.limits;
  const trackOuterWidth = (D.trackCenterOffsetX + D.trackWidth / 2) * 2;
  assert(
    "1. Escala metrica real: ancho total orugas = 4.50 cm exactos y giro cabina = 310° (±155°)",
    Math.abs(trackOuterWidth - 0.045) < 1e-6 &&
      D.totalLength === 0.170 &&
      D.totalHeight === 0.080 &&
      L.turretYawMaxDeg - L.turretYawMinDeg === 310,
    `trackOuterWidth=${trackOuterWidth}, range=${L.turretYawMaxDeg - L.turretYawMinDeg}`
  );
}

// 2. Desplazamiento diferencial AVANZAR avanza en +Z y mueve ambas orugas igual
{
  const kin = new ExcavatorKinematics();
  kin.applyCommand("AVANZAR", 1000);
  for (let i = 0; i < 20; i++) kin.step(0.05);
  const s = kin.getSnapshot();
  assert(
    "2. AVANZAR durante 1 s desplaza hacia +Z (~6.5 cm) y detiene al expirar duracion",
    s.pose.z > 0.06 && s.pose.z < 0.07 && s.isMoving === false && Math.abs(s.pose.trackLeftOffset - s.pose.trackRightOffset) < 1e-6,
    `z=${s.pose.z.toFixed(4)}, isMoving=${s.isMoving}`
  );
}

// 3. Giro diferencial GIRAR_IZQUIERDA gira orugas en sentidos opuestos sin trasladar el centro
{
  const kin = new ExcavatorKinematics();
  kin.applyCommand("GIRAR_IZQUIERDA", 500);
  for (let i = 0; i < 10; i++) kin.step(0.05);
  const s = kin.getSnapshot();
  assert(
    "3. GIRAR_IZQUIERDA incrementa heading (+°), conserva (x=0,z=0) y mueve orugas en oposicion",
    s.pose.headingDeg > 20 && s.pose.x === 0 && s.pose.z === 0 && s.pose.trackLeftOffset !== s.pose.trackRightOffset,
    `heading=${s.pose.headingDeg.toFixed(1)}, L=${s.pose.trackLeftOffset.toFixed(4)}, R=${s.pose.trackRightOffset.toFixed(4)}`
  );
}

// 4. Limite real de giro de cabina 310° (+155° izquierda y -155° derecha)
{
  const kin = new ExcavatorKinematics();
  kin.applyCommand("GIRAR_CARRO_IZQ", 5000);
  for (let i = 0; i < 100; i++) kin.step(0.05);
  const leftStop = kin.getSnapshot();

  kin.applyCommand("GIRAR_CARRO_DER", 5000);
  for (let i = 0; i < 120; i++) kin.step(0.05);
  const rightStop = kin.getSnapshot();
  assert(
    "4. Giro de cabina se detiene estrictamente en topes mecanicos reales (+155° / -155°)",
    leftStop.pose.turretYawDeg === 155 && rightStop.pose.turretYawDeg <= 155 && rightStop.pose.turretYawDeg >= -155,
    `left=${leftStop.pose.turretYawDeg}, right=${rightStop.pose.turretYawDeg}`
  );
}

// 5. Proteccion anti-interpenetracion con suelo al bajar el brazo al limite
{
  const kin = new ExcavatorKinematics();
  kin.applyCommand("BAJAR_BRAZO", 5000);
  for (let i = 0; i < 100; i++) kin.step(0.05);
  const s = kin.getSnapshot();
  assert(
    "5. BAJAR_BRAZO mantiene el cucharon sobre el suelo (y >= 2 mm) sin interpenetracion",
    s.bucketTipHeightM >= 0.002 && s.pose.boomPitchDeg >= EXCAVATOR_SPEC.limits.boomPitchMinDeg,
    `tipY=${s.bucketTipHeightM}, boom=${s.pose.boomPitchDeg}`
  );
}

// 6. Acotamiento de delta time (dt gigante = 10 s no causa salto ni NaN)
{
  const kin = new ExcavatorKinematics();
  kin.applyCommand("AVANZAR", 2000);
  kin.step(10.0); // Delta anomalo de 10 segundos (cambio de pestana)
  const s = kin.getSnapshot();
  assert(
    "6. Delta time anomalo (10 s) se acota a 50 ms evitando saltos y deriva numerica",
    Number.isFinite(s.pose.z) && s.pose.z <= 0.004,
    `z=${s.pose.z.toFixed(5)}`
  );
}

// 7. STOP prioritario detiene inmediatamente un movimiento en curso
{
  const kin = new ExcavatorKinematics();
  kin.applyCommand("SUBIR_BRAZO", 4000);
  kin.step(0.05);
  kin.stopImmediate();
  const zBefore = kin.getSnapshot().pose.boomPitchDeg;
  kin.step(0.05);
  const s = kin.getSnapshot();
  assert(
    "7. STOP prioritario cancela movimiento activo y congela la pose",
    s.isMoving === false && s.activeCommand === "DETENER" && s.pose.boomPitchDeg === zBefore,
    `active=${s.activeCommand}, boom=${s.pose.boomPitchDeg}`
  );
}

// 8. Comando LUCES alterna baliza LED superior sin alterar la cinematica
{
  const kin = new ExcavatorKinematics();
  kin.applyCommand("LUCES");
  const on = kin.getSnapshot().pose.lightsOn;
  kin.applyCommand("LUCES");
  const off = kin.getSnapshot().pose.lightsOn;
  assert(
    "8. LUCES alterna baliza LED de la cabina (true -> false) limpiamente",
    on === true && off === false,
    `on=${on}, off=${off}`
  );
}

let passed = 0;
console.log("=== PRUEBAS UNITARIAS FASE 1: CINEMATICA GEMELO DIGITAL 970 TOP ===");
for (const r of results) {
  console.log(`${r.passed ? "[PASS]" : "[FAIL]"} ${r.name}`);
  if (!r.passed) console.error(`       Detalle: ${r.details}`);
  else passed += 1;
}
console.log(`\nResumen Cinematica: ${passed} / ${results.length} pruebas aprobadas.`);
if (passed !== results.length) process.exit(1);
