# Plataforma Web de Control, Monitoreo y Administración IoT · Excavadora (Mobile First)

Aplicación web integral, modular, reactiva y responsiva desarrollada como evolución de las prácticas 4.1 y 4.2, integrando la tercera aplicación de **ADMINISTRACIÓN COMERCIAL IoT (Práctica 4.3)**. El sistema se conecta a servicios REST y WebSocket seguros (WSS) desplegados en **Amazon EC2** y persistidos en **Amazon RDS for MySQL**.

* **Frontend Producción (GitHub Pages):** [https://ema1808.github.io/vehiculo-iot-control/](https://ema1808.github.io/vehiculo-iot-control/)
* **Backend API Swagger:** [https://vehiculo-iot-excavadora.duckdns.org/docs](https://vehiculo-iot-excavadora.duckdns.org/docs)
* **Desarrollado por:** Emanuel González Mayorga · 2026

---

## 1. Arquitectura del Sistema

```mermaid
flowchart TD
    subgraph Frontend["Frontend Unificado (GitHub Pages)"]
        Nav["Barra de Navegación Compacta + Modal de Autenticación"]
        UI_Control["1. CONTROL
(Cabina Dual Joystick, Sonido Web Audio, Luces LED, DETENER, DEMO)"]
        UI_Monitoreo["2. MONITOREO
(Último Estado, Historial 10 RDS, Sincronización WSS)"]
        UI_Admin["3. ADMINISTRACIÓN
(Dashboard Métricas, Modelos, Unidades, Mis Vehículos, Invitado)"]
        WSC["Cliente WebSocket Seguro
(WSS / Canal por Vehículo con Token)"]
        HTTPC["Cliente REST Fetch
(Bearer JWT / AbortController / Timeout)"]
    end

    subgraph AWS_EC2["Amazon EC2 (Windows Server)"]
        Caddy["Proxy Inverso Caddy
(SSL TLS Let's Encrypt / HTTPS DuckDNS)"]
        FastAPI["Backend FastAPI v2.0 (Python)
(RBAC, Anti-BOLA/IDOR, 21 Stored Procedures, WSS Broadcast)"]
    end

    subgraph AWS_RDS["Amazon RDS"]
        MySQL[("MySQL 8.4 Engine
Base: vehiculo_iot (12 Tablas)")]
    end

    Nav --> UI_Control
    Nav --> UI_Monitoreo
    Nav --> UI_Admin

    UI_Control --> HTTPC
    UI_Monitoreo --> HTTPC
    UI_Admin --> HTTPC
    UI_Control -.-> WSC
    UI_Monitoreo -.-> WSC

    HTTPC -->|HTTPS / REST / JWT| Caddy
    WSC <-->|WSS / Bidireccional| Caddy
    Caddy --> FastAPI
    FastAPI <-->|PyMySQL Pool Parametrizado| MySQL
```

---

## 2. Tres Vistas Integradas

### 1. Vista de CONTROL (Práctica 4.1)
* **Cabina Dual Joystick Táctil:**
  * **Joystick Izquierdo (Dirección):** Avanzar, Reversa, Giro Izquierda, Giro Derecha. Retorno elástico a neutral (`DETENER`).
  * **Joystick Derecho (Actuadores):** Subir Brazo, Bajar Brazo, Abrir Pala, Cerrar Pala. Retorno elástico a neutral.
  * **Soporte Multi-Touch Simultáneo:** Operación independiente con ambos pulgares en pantallas móviles.
* **Botones Auxiliares de Cabina:**
  * **🔊 Sonido de Excavadora:** Síntesis sonora en tiempo real de motor diésel mediante la *Web Audio API* nativa del navegador y emisión del comando `SONIDO`.
  * **💡 Luces LED Frontales:** Alternancia visual con halo dorado luminoso y emisión del comando `LUCES`.
* **Parada de Emergencia Prioritaria:** Botón rojo prominente `DETENER VEHÍCULO`.
* **Rutinas DEMO Autónomas:** Selector, inicio y cancelación en una sola fila compacta.
* **Diseño Zero-Scroll:** 100% visible en pantallas móviles sin necesidad de deslizar hacia abajo.

### 2. Vista de MONITOREO (Práctica 4.2)
* **Tarjeta de Último Movimiento / Estado:** Indicador en tiempo real del comando activo, código numérico, origen del evento y fecha/hora del servidor.
* **Tabla de los 10 Movimientos Persistidos:** Consulta semántica a Amazon RDS for MySQL (`sp_obtener_historial`) con diseño responsivo anti-desbordamiento.
* **Sincronización Reactiva:** Actualización instantánea ante eventos manuales o remotos mediante WebSocket seguro sin polling destructivo.

### 3. Vista de ADMINISTRACIÓN y RBAC (Práctica 4.3)
Adaptación dinámica de la interfaz según el rol del usuario autenticado:
* **Modo ADMINISTRADOR (`admin@iot.com`):**
  * Dashboard de métricas consolidadas (modelos, unidades totales, vendidas, exhibición, clientes, movimientos históricos).
  * Catálogo de modelos comerciales y microcontrolador base.
  * Inventario de unidades físicas con números de serie y estado comercial (`DISPONIBLE`, `VENDIDO`, `EXHIBICION`).
  * Asignación de vehículos a clientes y bitácora de auditoría.
* **Modo USUARIO / COMPRADOR (`comprador@iot.com`):**
  * Portal **Mis Vehículos** con tarjetas de unidades asignadas.
  * Conmutador para **Autorizar Soporte Técnico** al personal de la empresa.
  * Botón para cambiar de vehículo activo, adaptando el control y reconectando el canal WebSocket.
* **Modo INVITADO (`invitado@iot.com`):**
  * Catálogo comercial público con especificaciones técnicas.
  * Reserva temporal exclusiva de **3 minutos** en la unidad física de exhibición (`Excavadora Expo`), con temporizador de cuenta regresiva en vivo y detención automática al expirar.

---

## 3. Credenciales de Prueba por Rol

| Rol | Correo Electrónico | Contraseña | Alcance de Permisos |
| :--- | :--- | :--- | :--- |
| **ADMINISTRADOR** | `admin@iot.com` | `admin123` | Inventario, modelos, unidades, clientes, asignaciones y auditoría. *(No opera unidades vendidas sin soporte autorizado).* |
| **USUARIO** | `comprador@iot.com` | `comprador123` | Acceso exclusivo a sus unidades compradas, autorización de soporte, control y monitoreo privado. *(Protección Anti-BOLA/IDOR).* |
| **INVITADO** | `invitado@iot.com` | `invitado123` | Catálogo comercial público y prueba temporal de 3 minutos en unidad de exhibición. |

> El modal de inicio de sesión (`#modal-auth`) cuenta con 3 botones de acceso rápido para rellenar e iniciar sesión con un solo clic.

---

## 4. Estructura de Archivos del Frontend

```plaintext
vehiculo-iot-control/
├── .github/
│   └── workflows/
│       └── static.yml        # CI/CD de despliegue automático a GitHub Pages
├── .gitignore
├── .nojekyll                 # Bypass para Jekyll en GitHub Pages
├── favicon.svg               # Favicon vectorial oficial
├── index.html                # Estructura semántica con 3 vistas y modal de autenticación
├── README.md                 # Documentación técnica completa
├── css/
│   └── styles.css            # Estilos Mobile First, cabina dual joystick, brillo y tablas
└── js/
    ├── app.js                # Orquestador del ciclo de vida, joysticks, audio y eventos globales
    ├── config.js             # Configuración centralizada de endpoints y WebSocket
    ├── api/
    │   ├── apiClient.js      # Cliente Fetch con inyección automática de Bearer Token JWT
    │   └── vehicleService.js # Consumo de APIs REST (salud, comandos, estado, admin, portal)
    ├── components/
    │   ├── actionButtons.js  # Gestor de botones auxiliares
    │   ├── adminView.js      # Vista adaptativa de Administración por rol (Admin/User/Guest)
    │   ├── demoController.js # Controlador de secuencias DEMO autónomas
    │   ├── joystick.js       # Clase VirtualJoystick táctil multi-touch
    │   ├── monitoringView.js # Vista de Monitoreo (tarjeta y tabla de 10 registros)
    │   ├── navigation.js     # Gestor de pestañas accesibles (Control / Monitoreo / Admin)
    │   └── statusPanel.js    # Tira de conectividad (WSS, AWS API, RDS)
    ├── utils/
    │   └── dateFormatter.js  # Formateo de fecha y hora localizada
    └── ws/
        └── wsClient.js       # Cliente WebSocket seguro con reconexión y soporte de token
```

---

## 5. Indicadores de Conectividad Independientes

La aplicación cuenta con 3 indicadores independientes en el encabezado:
1. **Canal WSS (`#lbl-status-ws`):** Verifica el socket activo del navegador (`En línea`, `Reconectando`, `Desconectado`).
2. **Servidor AWS (`#lbl-status-api`):** Verifica la disponibilidad de la API REST en Amazon EC2 (`Disponible`, `Comprobando`, `No disponible`).
3. **Base RDS (`#lbl-status-rds`):** Diagnóstico reportado por el backend sobre la conexión a MySQL en Amazon RDS (`Disponible`, `No disponible`, `Sin verificar`).


---

## 6. Gemelo Digital 3D e Integración Multimodal en `CONTROL`

Se integró un **Gemelo Digital 3D** directamente dentro de la vista **Control** (sin crear una aplicación independiente ni modificar las 21 APIs ni Amazon RDS), modelado a **escala métrica real 1:1** (`1 unidad = 1 metro`) a partir de las fotografías y especificaciones de la **Mini Excavadora física `970 TOP / TRUCK`** (`17.0 cm × 4.5 cm × 8.0 cm`, giro real `310° = ±155°`, cabina blanca con rejilla protectora y baliza LED superior, carrocería amarillo ocre, orugas de goma independientes, 4 pistones hidráulicos dinámicos y cucharón de aleación metálica de 5 dientes).

### 6.1 Árbol de Módulos del Gemelo Digital (ES6+ / SOLID)
```text
vehiculo-iot-control/
├── twin-phase1-validator.html           # Inspector de Fase 1 (6 vistas ortogonales, pivotes y BBox real)
├── js/twin/
│   ├── excavatorSpec.js                 # Dimensiones 1:1, pivotes, límites reales (±155°) y supuestos
│   ├── excavatorKinematics.js           # Motor cinemático puro (diferencial, anti-interpenetración, dt ≤ 50 ms)
│   ├── excavatorModelBuilder.js         # Réplica Three.js PBR (970 TOP) con 4 pistones y orugas animadas
│   ├── digitalTwinViewer.js             # Visor Three.js (OrbitControls, sombras, cámaras, zoom, FPS, fullscreen)
│   ├── twinSyncController.js            # Coordinador central: 4 entradas, DEMO/REAL, WSS dedup sin replay
│   └── inputAdapters.js                 # Adaptadores integrados: Gestos (5.1), Giroscopio (5.2), IA Voz (5.3)
└── tests/
    ├── twin-kinematics.test.js          # 8 pruebas unitarias de cinemática y límites
    └── twin-sync.test.js                # 7 pruebas unitarias de WSS, seguridad y control multimodal
```

### 6.2 Tabla de Medidas, Desviaciones y Supuestos Declarados

| Componente | Medida real | Modelo 3D | Desviación | Origen |
| :--- | :---: | :---: | :---: | :--- |
| Largo total (reposo) | 17.0 cm | 16.9 cm | −0.1 cm | Foto técnica directa (*Tamaño del producto*) |
| Ancho total (orugas) | 4.5 cm | 4.5 cm | 0.0 cm | Foto técnica directa (*Tamaño del producto*) |
| Alto total (reposo) | 8.0 cm | 8.0 cm | 0.0 cm | Foto técnica directa (*Tamaño del producto*) |
| Giro total de cabina | 310° (±155°) | 310° | 0.0° | Foto técnica directa (*310° Rotation*) |
| Oruga / Cabina / Brazos / Cucharón | 7.2 / 6.8 / 7.4 / 4.8 / 2.5 cm | Igual | 0.0 cm | Supuesto proporcional (fotogrametría vistas 1–5) |

> **Supuestos declarados:** Las vistas trasera pura, superior pura e inferior pura se derivaron por continuidad; las velocidades iniciales son calibrables en **DEMO**; y al no existir encoders físicos en el vehículo real, en modo **REAL** toda pose mostrada se etiqueta explícitamente como **`Pose estimada (sin sensores físicos)`**.

### 6.3 Tabla Real de Movimientos (Catálogo Amazon RDS `id_vehiculo = 1`)

| ID RDS | Comando | Efecto en el Gemelo Digital 3D |
| :---: | :--- | :--- |
| **1** | `AVANZAR` | Desplazamiento longitudinal `+Z` y avance sincronizado de ambas bandas de goma |
| **2** | `RETROCEDER` | Desplazamiento `-Z` y retroceso sincronizado de ambas bandas de goma |
| **3** | `GIRAR_IZQUIERDA` | Giro diferencial del chasis `+Yaw` (oruga izq atrás, oruga der adelante) |
| **4** | `GIRAR_DERECHA` | Giro diferencial del chasis `-Yaw` (oruga izq adelante, oruga der atrás) |
| **5** | `SUBIR_BRAZO` | Elevación acoplada de boom/stick/cucharón + extensión dinámica de 4 pistones |
| **6** | `BAJAR_BRAZO` | Descenso acoplado con protección anti-interpenetración sobre el suelo (`y ≥ 2 mm`) |
| **7** | `GIRAR_CARRO_IZQ` | Rotación de plataforma/cabina a la izquierda con tope real `+155°` |
| **8** | `GIRAR_CARRO_DER` | Rotación de plataforma/cabina a la derecha con tope real `−155°` |
| **9** | `DETENER` | Parada prioritaria inmediata (desarma REAL y detiene la cinemática) |
| **25** | `LUCES` | Enciende/apaga la baliza LED amarilla superior de la cabina blanca |
| **26** | `SONIDO` | Alterna el sonido sintetizado de motor en el navegador |

### 6.4 Seguridad Operativa y Pruebas
- **Una sola entrada activa a la vez:** Selector exclusivo (`Joystick` | `Gestos` | `Giroscopio` | `IA Voz`) que ejecuta **STOP** automáticamente al cambiar de modalidad y exige confirmación explícita para propuestas de voz.
- **DEMO vs REAL:** Inicia en **`DEMO Local`** (cero escrituras a AWS/RDS). El modo **`REAL`** inicia **desarmado**, exige confirmar *Watchdog / Sin hardware* y canal **WSS** activo, distingue aceptación HTTP 200 de evento WSS recibido, deduplica eventos, ignora obsoletos, desarma y solicita STOP ante pérdida WSS o pantalla oculta, y nunca hace *replay* al reconectar.
- **Pruebas unitarias ejecutadas (15 / 15 PASS):**
  ```powershell
  node tests/twin-kinematics.test.js   # 8 / 8 PASS
  node tests/twin-sync.test.js         # 7 / 7 PASS
  ```
- **Publicación en GitHub Pages:** https://ema1808.github.io/vehiculo-iot-control/
