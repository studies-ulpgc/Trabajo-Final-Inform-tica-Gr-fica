<div align="center">

<img src="readme_media/assets/ulpgc.png" alt="Escudo ULPGC" width="140" />

### UNIVERSIDAD DE LAS PALMAS DE GRAN CANARIA
**Grado en Ingeniería Informática — Asignatura: Informática Gráfica**  
*Curso Académico 2026/2027*

---

# · BILLAR 3D — AMPLIACIÓN ·

**Autora:** [Dácil Santana Ortega](https://github.com/studies-ulpgc)

![Three.js](https://img.shields.io/badge/Three.js-WebGL_3D-0ea5e9?style=flat-square&logo=three.js)
![WebXR](https://img.shields.io/badge/WebXR-Realidad_Aumentada-8b5cf6?style=flat-square)
![PeerJS](https://img.shields.io/badge/PeerJS-WebRTC_Online-10b981?style=flat-square)
![Ammo.js](https://img.shields.io/badge/Ammo.js-Bullet_Physics-ef4444?style=flat-square)

**[Probar la aplicación desplegada en Vercel](https://igs12.vercel.app/)**

</div>

---

## 1. Contexto y Proyecto Base

Este proyecto amplía el simulador de billar americano (Bola 8) desarrollado en la entrega anterior ([**ver README y documentación completa del proyecto base aquí**](https://github.com/studies-ulpgc/IG_S11)), incorporando soporte de **Realidad Aumentada mediante WebXR**, **multijugador online P2P**, **ventana flotante multi-vista (PiP)** e **interfaz táctil adaptativa** para dispositivos móviles y visores XR.

> [!NOTE]
> **Rendimiento:**  
> Las partidas **PC × PC**, **Móvil × Móvil** y los modos locales (*Práctica*, *1 vs 1 Local*, *Vs Bot*) funcionan con total fluidez. En partidas cruzadas **Móvil × PC** en modo Online —especialmente con la sesión **WebXR AR** activa—, la tasa de fotogramas y la sincronización pueden percibirse más lentas debido al enrutamiento de red entre redes distintas y a la carga simultánea de la cámara AR y el renderizado 3D en el dispositivo móvil.

---

## 2. Nuevas Funcionalidades Añadidas

- **Modo Realidad Aumentada (WebXR AR):**
  - Detección de superficies reales (suelo o mesa) mediante **Hit-Test** y retícula de posicionamiento.
  - Anclaje de la mesa orientado automáticamente hacia el jugador al tocar la pantalla (`select`) y posibilidad de reubicarla en cualquier momento.
  - Selector de **3 escalas en tiempo real** (`S`: ~75 cm sobre mesa, `M`: ~1.40 m, `L`: ~2.20 m) y soporte para controladores XR (`gamepad`).
  - Integración de **DOM Overlay** para mantener el marcador y los controles HTML visibles encima de la cámara real.
- **Multijugador 1 vs 1 Online (PeerJS / WebRTC):**
  - Creación de salas privadas con enlace compartible (`?room=...`) y conexión directa *peer-to-peer* con servidores STUN/TURN.
  - Sincronización en tiempo real del apuntado, potencia de tiro, estado de las 16 bolas, faltas, turnos y rendición.
- **Ventana Secundaria Picture-in-Picture (PiP):**
  - Renderizado simultáneo en una ventana flotante con **Vista Cenital** (rotable H/V) o **Vista desde la Bola Blanca**, disponible tanto en PC como en móvil y AR.
- **Controles Táctiles y HUD Responsivo:**
  - Botonera táctil dedicada para móvil/tablet/AR (giro fino izquierda/derecha, pulsación prolongada para cargar tiro, freno de potencia, cancelación y modo Turbo) y adaptación automática del HUD en pantallas pequeñas.

> [!TIP]
> **Guía rápida dentro de la app (`?`):**  
> Si tienes cualquier duda sobre los controles en **PC**, **móvil** o **Realidad Aumentada (AR)**, pulsa el botón **`?`** situado en la barra superior de la interfaz para consultar el tutorial integrado.

---

## 3. Estructura de Scripts

<pre><b>IG_S12/</b>
├── <a href="./src/">src/</a>
│   ├── <a href="./src/main.js">main.js</a>        # Escena Three.js, sesión WebXR AR (Hit-Test/Retícula), cámara PiP, HUD táctil y bucle principal
│   ├── <a href="./src/online.js">online.js</a>      # Gestión de salas P2P con PeerJS, servidores STUN/TURN y mensajería en tiempo real
│   ├── <a href="./src/cue.js">cue.js</a>         # Taco 3D, raycasting predictivo, carga de potencia y sincronización de tiro remoto
│   ├── <a href="./src/physics.js">physics.js</a>     # Motor físico Ammo.js, colisiones y detección de contactos (manifolds)
│   ├── <a href="./src/balls.js">balls.js</a>       # Generación de las 16 bolas con texturas procedurales en Canvas
│   ├── <a href="./src/table.js">table.js</a>       # Geometría de la mesa, bandas y troneras
│   ├── <a href="./src/rules.js">rules.js</a>       # Reglamento oficial de Bola 8, turnos, faltas y snapshots
│   ├── <a href="./src/bot.js">bot.js</a>         # IA para modo un jugador (3 niveles de dificultad)
│   └── <a href="./src/audio.js">audio.js</a>       # Síntesis procedural de sonido con Web Audio API
├── <a href="./index.html">index.html</a>         # Estructura HTML, modales online/pausa, PiP y controles táctiles
├── <a href="./styles.css">styles.css</a>         # Estilos adaptativos (PC, móvil y DOM Overlay AR)
└── <a href="./package.json">package.json</a>       # Dependencias del proyecto (Three.js, Tween.js)
</pre>

---

## 4. Bibliografía y Declaración de IA

- **Documentación y librerías:** [Three.js](https://threejs.org/docs/), [WebXR Device API](https://developer.mozilla.org/en-US/docs/Web/API/WebXR_Device_API), [PeerJS](https://peerjs.com/), [Ammo.js](https://github.com/kripken/ammo.js) y ejemplos base de la asignatura.
- **Declaración de uso de IA:** Se ha utilizado **Google Gemini** como herramienta de apoyo puntual para depurar la sincronización de red en WebRTC/PeerJS, ajustar el renderizado de la cámara secundaria PiP y adaptar el diseño responsivo de los controles táctiles en móvil.

---

<div align="center">
  <sub>Desarrollado por <strong>Dácil Santana Ortega</strong> · Informática Gráfica (ULPGC) · Licencia CC BY-NC 4.0</sub>
</div>