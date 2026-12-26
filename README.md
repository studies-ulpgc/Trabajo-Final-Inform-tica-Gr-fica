<div align="center">

<img src="readme_media/assets/ulpgc.png" alt="Escudo ULPGC" width="160" />

### UNIVERSIDAD DE LAS PALMAS DE GRAN CANARIA
**Grado en Ingeniería Informática — Asignatura: Informática Gráfica**  
*Curso Académico 2026/2027*

---

<h1 style="color: #0284c7; font-size: 2.2rem; font-weight: bold; letter-spacing: 3px; text-shadow: 0 0 12px rgba(14, 165, 233, 0.35);">
  SALÓN DE JUEGOS 3D INTERACTIVO
</h1>

<h3 style="color: #0ea5e9; font-size: 1.1rem; letter-spacing: 2px;">
  Desarrollado por: <a href="https://github.com/studies-ulpgc" style="color: #0ea5e9; text-decoration: none; font-weight: bold;">Dácil Santana Ortega</a>
</h3>

![Three.js](https://img.shields.io/badge/Three.js-WebGL_3D-0ea5e9?style=flat-square&logo=three.js)
![Ammo.js](https://img.shields.io/badge/Ammo.js-Bullet_Physics-ef4444?style=flat-square)
![WebXR](https://img.shields.io/badge/WebXR-Realidad_Aumentada-8b5cf6?style=flat-square)
![PeerJS](https://img.shields.io/badge/PeerJS-WebRTC_Online-10b981?style=flat-square)
![Estado](https://img.shields.io/badge/Estado-Completado_100%25-brightgreen?style=flat-square)

<br />

**[Probar la aplicación desplegada en Vercel](https://trabajo-final-inform-tica-gr-fica-nine.vercel.app/)**

</div>

---

## Índice de Contenidos

1. [Evolución del Proyecto y Documentación Previa](#1-evoluci%C3%B3n-del-proyecto-y-documentaci%C3%B3n-previa)
2. [Resumen y Nuevas Funcionalidades](#2-resumen-y-nuevas-funcionalidades)
3. [Juegos Incluidos en el Salón 3D](#3-juegos-incluidos-en-el-sal%C3%B3n-3d)
4. [Capturas y Demostraciones](#4-capturas-y-demostraciones)
5. [Arquitectura y Estructura de Archivos](#5-arquitectura-y-estructura-de-archivos)
6. [Bibliografía, Declaración de IA y Autora](#6-bibliograf%C3%ADa-declaraci%C3%B3n-de-ia-y-autora)

---

## 1. Evolución del Proyecto y Documentación Previa

Este trabajo final consolida y amplía el simulador de billar desarrollado en las entregas anteriores de la asignatura. Para consultar el detalle técnico y los vídeos del **Billar 3D base** o de la ampliación **WebXR / Online**, accede directamente a sus repositorios:

| Entrega | Enfoque Principal | Documentación / Enlace |
| :--- | :--- | :---: |
| **Práctica 11 (`IG_S11`)** | Simulador de **Billar 3D (Bola 8)** con Three.js, Ammo.js, Tween.js, raycasting predictivo, audio procedural y 3 modos de juego. | [Ver README de IG_S11](https://github.com/studies-ulpgc/IG_S11) |
| **Práctica 12 (`IG_S12`)** | Ampliación del billar con **Realidad Aumentada (WebXR AR)**, **multijugador Online P2P (PeerJS)**, cámara secundaria **PiP** y controles táctiles. | [Ver README de IG_S12](https://github.com/studies-ulpgc/IG_S12) |
| **Trabajo Final (Este Repo)** | Evolución a **Salón de Juegos 3D** con 4 juegos, **pantalla dividida PvP local**, **online con código QR**, **reglas personalizables** y soporte completo en **PC, móvil y tablet**. | [Probar en Vercel](https://trabajo-final-inform-tica-gr-fica-nine.vercel.app/) |

---

## 2. Resumen y Nuevas Funcionalidades

Partiendo de la base de **Three.js**, **Ammo.js**, **WebXR** y **PeerJS**, esta versión final transforma la aplicación en un salón interactivo con **cuatro juegos tridimensionales** bajo una misma interfaz estilo *Wii Sports*, incorporando:

- **Multijugador Online con Código QR (`online.js`):** Creación de salas privadas P2P con enlace compartible y **código QR integrado**, permitiendo que un segundo jugador se una al instante escaneándolo desde su **móvil o tablet**.
- **Reglas Modificables Manualmente (`config/rulesConfig.js`):** Panel de configuración centralizado que permite personalizar los parámetros y reglas de las partidas antes de jugar.
- **Jugable en PC, Móvil y Tablet:** Diseño completamente responsivo con controles táctiles en pantalla, interfaz adaptativa y perspectivas de cámara ajustadas para orientación vertical en móviles (como en *Ping-Pong*).
- **Pantalla Dividida PvP Local (`splitScreen.js`):** Modo 1 vs 1 simultáneo en el mismo dispositivo con cámaras independientes, **vista Libre 3D orbital en cada mitad** (con 2 dedos en móvil/tablet o ratón en PC), barra de controles compacta y badges de jugador junto a la línea divisoria central.
- **Sistema de Audio Mixto (`audio.js` + `sounds/`):** Combinación de síntesis procedural en tiempo real (Web Audio API) con pistas de audio reales (`intro.mp3`, `applause.mp3`, `aww.mp3`, `win.mp3`) para mejorar la ambientación.

> [!NOTE]
> **Compatibilidad y Rendimiento:**  
> El proyecto es totalmente jugable en **PC / portátil**, **móvil** y **tablet** (incluyendo controles táctiles, pantalla dividida adaptativa y soporte **WebXR AR** en dispositivos compatibles).

---

## 3. Juegos Incluidos en el Salón 3D

> Todos los juegos son compatibles con **PC, móvil y tablet**, cuentan con **multijugador Online P2P con código QR** y **modo Realidad Aumentada (WebXR AR)**.

| Juego | Módulo | Características Destacadas |
| :--- | :--- | :--- |
| **Billar 3D (Bola 8)** | [`src/games/billiards.js`](./src/games/billiards.js) | Física rígida con **Ammo.js**, raycasting predictivo, modos *Práctica* (con rebobinado), *1 vs 1 Local*, *Vs Bot* (3 niveles), ventana *PiP* y controles táctiles de 1 dedo en Libre 3D. |
| **Air Hockey 3D** | [`src/games/airhockey.js`](./src/games/airhockey.js) | Mesa de aire con colisiones rápidas, PvP local en pantalla dividida con **Libre 3D independiente** (1 dedo mueve, 2 dedos orbitan) e IA con lógica anti-atasco en esquinas. |
| **Ping-Pong 3D** | [`src/games/pingpong.js`](./src/games/pingpong.js) | Simulación de peloteo con mesa 3D, PvP local en pantalla dividida con **Libre 3D independiente** y cámara dinámica adaptada a móvil/tablet en vertical. |
| **Cup Pong 3D** | [`src/games/cuppong.js`](./src/games/cuppong.js) | Dinámica de lanzamiento con físicas en tiempo real, detección de encestes, reglas personalizables (como *Sin codo atrás*) y cámara Libre 3D con 1 dedo. |

---

## 4. Capturas y Demostraciones

> [!TIP]
> **Consejo para ver las demos:** Si quieres consultar los vídeos detallados de las mecánicas base del **Billar 3D** (tiros, faltas, cámaras y finales de partida), puedes verlos directamente en el [README de IG_S11](https://github.com/studies-ulpgc/IG_S11#3-demostraciones-en-v%C3%ADdeo-y-funcionalidades).

### 4.1. Menú Principal / Salón 3D
Selector unificado de los cuatro juegos con estética inspirada en *Wii Sports* y acceso rápido a las opciones.

<div align="center">
  <img src="./readme_media/capturas/01_menu.png" alt="Menú Principal" width="750" />
</div>

### 4.2. Air Hockey (PvP)
Mesa de aire 3D con colisiones rápidas, modo pantalla dividida local (que también lo posee el Ping Pong).

<div align="center">
  <img src="./readme_media/capturas/02_airhockey_pc.png" alt="Air Hockey" width="750" />
</div>

<div align="center">
  <img src="./readme_media/capturas/02_airhockey_movil.png" alt="Air Hockey" width="750" />
</div>

<div align="center">
  <img src="./readme_media/capturas/02_airhockey_dividida_pc.png" alt="Air Hockey" width="750" />
</div>

<div align="center">
  <img src="./readme_media/capturas/02_airhockey_dividida_movil.png" alt="Air Hockey" width="750" />
</div>

### 4.3. Ping-Pong (Cámara Móvil / Split)
Simulación de peloteo con cámara dinámica adaptada tanto a escritorio como a móvil y tablet en vertical.

<div align="center">
  <img src="./readme_media/capturas/03_pingpong_PC.png" alt="Ping-Pong" width="750" />
</div>
<div align="center">
  <img src="./readme_media/capturas/03_pingpong_movil.png" alt="Ping-Pong" width="750" />
</div>

### 4.4. Cup Pong 3D
Dinámica de lanzamiento con físicas en tiempo real y detección de encestes sobre los vasos.

<div align="center">
  <img src="./readme_media/capturas/04_cuppong_pc.png" alt="Cup Pong 3D" width="750" />
</div>

<div align="center">
  <img src="./readme_media/capturas/04_cuppong_movil.png" alt="Cup Pong 3D" width="750" />
</div>

### 4.5. Modo Online con QR
Creación de salas privadas P2P con enlace compartible y código QR para unirse al instante desde móvil o tablet.

<div align="center">
  <img src="./readme_media/capturas/05_online_qr.png" alt="Modo Online con QR" width="750" />
</div>

### 4.6. Reglas Personalizables
Panel de configuración que permite modificar manualmente los parámetros y reglas de las partidas antes de empezar.

<div align="center">
  <img src="./readme_media/capturas/06_reglas_tipo1.png" alt="Reglas Manuales" width="750" />
</div>

<div align="center">
  <img src="./readme_media/capturas/06_reglas_tipo2.png" alt="Reglas Manuales" width="750" />
</div>

### 4.7. Modo AR
Tablero disponible en AR en todos los juegos, en este ejemplo se mostrará el billar.

<div align="center">
  <img src="./readme_media/capturas/07_billar_sin_ar.png" alt="Augmented Reality" width="750" />
</div>

<div align="center">
  <img src="./readme_media/capturas/07_ar.png" alt="Augmented Reality" width="750" />
</div>

---

## 5. Arquitectura y Estructura de Archivos

<pre><b>Trabajo_Final_IG/</b>
├── <a href="./readme_media/">readme_media/</a>                 # Recursos multimedia de la documentación
│   └── <a href="./readme_media/assets/">assets/</a>                   # Logotipo institucional ULPGC
├── <a href="./src/">src/</a>                          # Código fuente de la aplicación
│   ├── <a href="./src/config/">config/</a>
│   │   └── <a href="./src/config/rulesConfig.js">rulesConfig.js</a>        # Configuración centralizada y reglas modificables
│   ├── <a href="./src/games/">games/</a>                    # Módulos de los 4 juegos 3D
│   │   ├── <a href="./src/games/airhockey.js">airhockey.js</a>          # Lógica, física e IA anti-atasco de Air Hockey
│   │   ├── <a href="./src/games/billiards.js">billiards.js</a>          # Integración del simulador de Billar 3D
│   │   ├── <a href="./src/games/cuppong.js">cuppong.js</a>            # Mecánicas y detección de encestes de Cup Pong
│   │   └── <a href="./src/games/pingpong.js">pingpong.js</a>           # Ping-Pong 3D y cámara adaptativa en móvil
│   ├── <a href="./src/sounds/">sounds/</a>                   # Efectos y música en formato MP3
│   │   ├── applause.mp3
│   │   ├── aww.mp3
│   │   ├── intro.mp3
│   │   └── win.mp3
│   ├── <a href="./src/audio.js">audio.js</a>                  # Gestor de audio (Web Audio API + pistas MP3)
│   ├── <a href="./src/balls.js">balls.js</a>                  # Creación de bolas y texturas procedurales en Canvas
│   ├── <a href="./src/bot.js">bot.js</a>                    # IA de Billar (3 niveles de dificultad)
│   ├── <a href="./src/cue.js">cue.js</a>                    # Taco 3D, raycasting predictivo y potencia
│   ├── <a href="./src/main.js">main.js</a>                   # Escena Three.js, WebXR AR, PiP y bucle principal
│   ├── <a href="./src/online.js">online.js</a>                 # Multijugador P2P con PeerJS / WebRTC y salas con QR
│   ├── <a href="./src/physics.js">physics.js</a>                # Motor físico Ammo.js y lectura de manifolds
│   ├── <a href="./src/rules.js">rules.js</a>                  # Máquina de estados, reglas y snapshots
│   ├── <a href="./src/splitScreen.js">splitScreen.js</a>            # Gestión de pantalla dividida para PvP local
│   └── <a href="./src/table.js">table.js</a>                  # Geometría y colisionadores de la mesa de billar
├── <a href="./index.html">index.html</a>                    # Estructura HTML, HUD, modales y controles táctiles
├── <a href="./styles.css">styles.css</a>                    # Estilos responsivos (PC, móvil, tablet, split-screen y AR)
├── <a href="./package.json">package.json</a>                  # Dependencias del proyecto (Three.js, Tween.js)
└── <a href="./README.md">README.md</a>                     # Documentación principal
</pre>

---

## 6. Bibliografía, Declaración de IA y Autora

### 6.1. Bibliografía y Librerías
1. **Three.js:** [https://threejs.org/docs/](https://threejs.org/docs/)
2. **Ammo.js (Bullet Physics):** [https://github.com/kripken/ammo.js](https://github.com/kripken/ammo.js)
3. **Tween.js:** [https://github.com/tweenjs/tween.js](https://github.com/tweenjs/tween.js)
4. **WebXR Device API:** [https://developer.mozilla.org/en-US/docs/Web/API/WebXR_Device_API](https://developer.mozilla.org/en-US/docs/Web/API/WebXR_Device_API)
5. **PeerJS (WebRTC):** [https://peerjs.com/](https://peerjs.com/)
6. **Material base de la asignatura:** Repositorios del profesor Modesto Castrillón ([`otsedom`](https://github.com/otsedom)).

### 6.2. Declaración de Uso de IA
Se ha utilizado **Google Gemini** como asistente de apoyo puntual durante el desarrollo para la depuración de colisiones en Ammo.js, la lógica anti-atasco de la IA en *Air Hockey*, el ajuste de la cámara de *Ping-Pong* en pantallas verticales, la adaptación responsiva del CSS en pantalla dividida y la maquetación de esta documentación.

### 6.3. Autora

<div align="center">

| Desarrolladora | Rol | Perfil |
| :--- | :--- | :---: |
| **Dácil Santana Ortega** | Autora Principal y Programación Three.js / Ammo.js / WebXR | [![GitHub](https://img.shields.io/badge/GitHub-100000?style=for-the-badge&logo=github&logoColor=white)](https://github.com/studies-ulpgc) |

---

*Proyecto desarrollado para la asignatura de **Informática Gráfica** — Grado en Ingeniería Informática (ULPGC).*  
*Bajo licencia [Creative Commons Reconocimiento - No Comercial 4.0 Internacional (CC BY-NC 4.0)](https://creativecommons.org/licenses/by-nc/4.0/deed.es).*

</div>