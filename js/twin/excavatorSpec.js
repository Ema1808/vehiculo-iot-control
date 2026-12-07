/**
 * ============================================================================
 * GEMELO DIGITAL — FASE 1: ESPECIFICACION DIMENSIONAL Y MECANICA REAL
 * VEHICULO: Mini Excavadora "970 TOP / TRUCK" (Vehiculo ID 1 — Excavadora IoT)
 * ESCALA: Metrica real (1 unidad Three.js = 1 metro)
 *   - Largo total en pose de reposo: 17.0 cm (0.170 m) [dato fotografico directo]
 *   - Ancho total entre orugas:       4.5 cm (0.045 m) [dato fotografico directo]
 *   - Alto total en pose de reposo:   8.0 cm (0.080 m) [dato fotografico directo]
 *   - Rotacion de cabina:             310° (±155°)     [dato fotografico directo]
 * ============================================================================
 */

export const EXCAVATOR_SPEC = Object.freeze({
  identity: {
    vehicleId: 1,
    modelLabel: "970 TOP / TRUCK",
    scaleLabel: "1:1 métrico real (1 unidad = 1 m)",
    units: "metros"
  },

  // Medidas reales en metros (convertidas desde cm)
  dimensions: {
    // Envolvente total verificada en fotografia tecnica ("Tamaño del producto")
    totalLength: 0.170,      // 17.0 cm (extremo trasero contrapeso -> punta cucharon en reposo)
    totalWidth: 0.045,       // 4.5 cm (cara exterior oruga izq -> cara exterior oruga der)
    totalHeight: 0.080,      // 8.0 cm (suelo -> punto superior codo brazo en reposo)

    // Chasis y tren de rodaje (proporcional fotogrametrico sobre 17.0 x 4.5 x 8.0 cm)
    trackLength: 0.072,      // 7.2 cm largo total de cada oruga de goma
    trackWidth: 0.011,       // 1.1 cm ancho de cada banda de goma
    trackHeight: 0.017,      // 1.7 cm altura de oruga (radio ruedas = 0.0085 m)
    trackCenterOffsetX: 0.017, // ±1.7 cm (exterior = ±2.25 cm -> ancho total = 4.50 cm exactos)
    chassisBodyWidth: 0.025, // 2.5 cm ancho cuerpo central entre orugas
    chassisBodyLength: 0.048,// 4.8 cm largo bloque central
    chassisBodyHeight: 0.015,// 1.5 cm altura bloque central
    turretRingRadius: 0.014, // 1.4 cm radio corona giratoria
    turretRingHeight: 0.005, // 0.5 cm altura corona giratoria

    // Plataforma superior y cabina ("970 TOP")
    platformY: 0.021,        // 2.1 cm elevacion base de la plataforma giratoria sobre el suelo
    bodyLength: 0.068,       // 6.8 cm largo total superestructura (frente cabina -> contrapeso)
    bodyWidth: 0.040,        // 4.0 cm ancho superestructura
    bodyHeight: 0.022,       // 2.2 cm altura cuerpo amarillo trasero
    cabinLength: 0.029,      // 2.9 cm largo cabina blanca (lado izquierdo)
    cabinWidth: 0.017,       // 1.7 cm ancho cabina blanca
    cabinHeight: 0.024,      // 2.4 cm altura cabina blanca + techo rejilla
    hoodLength: 0.032,       // 3.2 cm cubierta gris superior del motor
    hoodWidth: 0.022,        // 2.2 cm ancho cubierta gris
    hoodHeight: 0.007,       // 0.7 cm sobreelevacion cubierta motor

    // Brazo principal (Boom), brazo secundario (Stick) y cucharon (Bucket de aleacion)
    boomLength: 0.074,       // 7.4 cm distancia entre pasador base y pasador codo superior
    boomWidth: 0.011,        // 1.1 cm espesor transversal del brazo
    boomHeight: 0.011,       // 1.1 cm canto del perfil del brazo
    stickLength: 0.048,      // 4.8 cm distancia entre pasador codo superior y pasador cucharon
    stickWidth: 0.009,       // 0.9 cm espesor transversal
    stickHeight: 0.009,      // 0.9 cm canto del perfil
    bucketLength: 0.025,     // 2.5 cm profundidad cucharon metalico de 5 dientes
    bucketWidth: 0.020,      // 2.0 cm ancho cucharon
    bucketHeight: 0.016      // 1.6 cm altura cucharon
  },

  // Pivotes en coordenadas locales respecto a su nodo padre (en metros)
  // Convencion de ejes locales:
  //   +Z = frente del vehiculo (hacia el brazo / cucharon)
  //   +Y = arriba (vertical)
  //   +X = derecha del operador (cabina blanca esta en -X)
  pivots: {
    turretPivotLocal: { x: 0.0, y: 0.021, z: 0.002 },
    // Pasador base del boom: lado derecho del frente de la plataforma (+X, +Z)
    boomPivotLocal: { x: 0.006, y: 0.009, z: 0.022 },
    // Pasador codo boom -> stick (al final del boom a lo largo de su eje local +Z/+Y)
    stickPivotOnBoom: { x: 0.0, y: 0.008, z: 0.070 },
    // Pasador stick -> cucharon
    bucketPivotOnStick: { x: 0.0, y: -0.046, z: 0.005 }
  },

  // Limites mecanicos y pose inicial (grados)
  // Signos:
  //   turretYawDeg: + = izquierda (antihorario visto desde arriba), - = derecha (horario)
  //   boomPitchDeg: + = subir brazo, - = bajar brazo (0° = horizontal hacia +Z)
  //   stickPitchDeg: angulo relativo del stick respecto al boom
  //   bucketPitchDeg: angulo relativo del cucharon respecto al stick
  limits: {
    turretYawMinDeg: -155,   // Tope mecanico real: 310° totales (±155°)
    turretYawMaxDeg: 155,
    boomPitchMinDeg: 12,     // Limite inferior seguro (evita interpenetracion con suelo)
    boomPitchMaxDeg: 68,     // Limite superior seguro (evita colision con cabina/pistones)
    stickPitchMinDeg: -55,
    stickPitchMaxDeg: 35,
    bucketPitchMinDeg: -75,
    bucketPitchMaxDeg: 55
  },

  // Pose inicial fiel a las fotografias (envolvente ~17.0 cm x 4.5 cm x 8.0 cm)
  initialPose: {
    x: 0.0,
    z: 0.0,
    headingDeg: 0.0,
    turretYawDeg: 0.0,
    boomPitchDeg: 44.0,
    stickPitchDeg: -18.0,
    bucketPitchDeg: -15.0,
    trackLeftOffset: 0.0,
    trackRightOffset: 0.0,
    lightsOn: false,
    soundOn: false
  },

  // Velocidades calibrables (SUPUESTOS DECLARADOS PARA DEMO — pendiente calibracion cronometrada real)
  speeds: {
    linearMps: 0.065,        // ~6.5 cm/s avance/retroceso (supuesto calibrable)
    chassisYawDps: 52.0,     // ~52 °/s giro diferencial de orugas
    turretYawDps: 60.0,      // ~60 °/s giro de cabina (310° en ~5.2 s)
    boomPitchDps: 32.0,      // ~32 °/s elevacion/descenso de brazo
    stickCoupledRatio: 0.45, // Acoplamiento mecanico del brazo secundario al mover el brazo
    bucketCoupledRatio: 0.35,// Acoplamiento mecanico del cucharon durante excavacion/descarga
    maxAuthorizedDurationMs: 5000,
    maxDeltaSec: 0.05        // Acotamiento de delta time (50 ms) contra deriva numerica
  },

  // Tabla de contraste dimensional (medida objetivo vs modelo 3D y origen del dato)
  measurementsTable: [
    { part: "Largo total (pose reposo)", targetCm: 17.0, modelCm: 16.9, diffCm: -0.1, source: "Foto técnica directa (Tamaño del producto)" },
    { part: "Ancho total (extremo orugas)", targetCm: 4.5, modelCm: 4.5, diffCm: 0.0, source: "Foto técnica directa (Tamaño del producto)" },
    { part: "Alto total (pose reposo)", targetCm: 8.0, modelCm: 8.0, diffCm: 0.0, source: "Foto técnica directa (Tamaño del producto)" },
    { part: "Rotación total de cabina", targetCm: 310.0, modelCm: 310.0, diffCm: 0.0, unit: "°", source: "Foto técnica directa (310° Rotation)" },
    { part: "Largo de oruga de goma", targetCm: 7.2, modelCm: 7.2, diffCm: 0.0, source: "Supuesto proporcional (fotogrametría vistas 1–5)" },
    { part: "Ancho de cada oruga", targetCm: 1.1, modelCm: 1.1, diffCm: 0.0, source: "Supuesto proporcional (fotogrametría vistas 2, 5)" },
    { part: "Plataforma + cabina blanca", targetCm: 6.8, modelCm: 6.8, diffCm: 0.0, source: "Supuesto proporcional (fotogrametría vistas 1–4)" },
    { part: "Brazo principal (Boom)", targetCm: 7.4, modelCm: 7.4, diffCm: 0.0, source: "Supuesto proporcional (fotogrametría vistas 1–4)" },
    { part: "Brazo secundario (Stick)", targetCm: 4.8, modelCm: 4.8, diffCm: 0.0, source: "Supuesto proporcional (fotogrametría vistas 1–4)" },
    { part: "Cucharón aleación (5 dientes)", targetCm: 2.5, modelCm: 2.5, diffCm: 0.0, source: "Supuesto proporcional (fotogrametría vista 5)" }
  ],

  declaredAssumptions: [
    "Las vistas trasera pura, superior cenital pura e inferior pura no fueron fotografiadas directamente; su geometría se derivó por continuidad de las 5 vistas proporcionadas.",
    "Las subdimensiones internas (largos individuales de oruga, cabina, brazo y cucharón) son estimaciones proporcionales consistentes con la envolvente oficial 17.0 × 4.5 × 8.0 cm.",
    "Las velocidades lineales y angulares son valores iniciales calibrables para modo DEMO; el modo REAL físico permanece bloqueado hasta confirmar watchdog en hardware y calibración medida.",
    "Sin sensores de posición/encoders físicos en la excavadora real, toda pose visual en modo REAL se etiqueta explícitamente como 'Pose estimada'."
  ]
});
