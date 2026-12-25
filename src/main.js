import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { ARButton } from "three/examples/jsm/webxr/ARButton.js";
import * as TWEEN from "@tweenjs/tween.js";
import { initPhysics, clearAllPhysicsBodies } from "./physics.js";
import {
  onlineState,
  initOnlineCallbacks,
  hostOnlineRoom,
  joinOnlineRoom,
  getRoomFromURL,
  sendOnlineMessage,
  disconnectOnline,
} from "./online.js";
import {
  initAudioSystem,
  startIntroMusic,
  cycleSoundMode,
} from "./audio.js";
import { billiardsGame } from "./games/billiards.js";
import { airHockeyGame } from "./games/airhockey.js";
import { cupPongGame } from "./games/cuppong.js";
import { pingPongGame } from "./games/pingpong.js";
import {
  RULES_SCHEMA,
  createDefaultActiveRules,
  applyPresetToGameRules,
  detectPresetForGame,
} from "./config/rulesConfig.js";

const GAMES = {
  billiards: billiardsGame,
  airhockey: airHockeyGame,
  cuppong: cupPongGame,
  pingpong: pingPongGame,
};

let selectedGameId = "billiards";
let currentGame = null;

export const activeRules = createDefaultActiveRules();

let scene, camera, renderer, controls;
let lampLight = null;
export const worldGroup = new THREE.Group();

const clock = new THREE.Clock();
let cameraMode = 1;
let pipCamera = null;
let pipRenderer = null;
let pipMode = 0; // 0 = Oculto, 1 = Cenital, 2 = Desde la Bola
let pipRotated = false;
let cenitalVertical = false;
let keysPressed = {};
let touchTurboActive = false;
let touchAimDir = 0;
let touchElevDir = 0;
let touchBrakeActive = false;
let isTouchDevice = "ontouchstart" in window || navigator.maxTouchPoints > 0;
let confettiParticles = [];

let introOrbitAngle = 0;
let isPaused = false;

// --- Variables WebXR / AR ---
let isARSession = false;
let arPlaced = false;
let reticle = null;
let hitTestSource = null;
let localSpace = null;
let hitTestSourceInitialized = false;
let arController = null;
let arHintEl = null;

const AR_SCALES = [
  { label: "S", value: 0.075 }, // ~75 cm (encima de una mesa real)
  { label: "M", value: 0.14 },  // ~1.40 m (salón / suelo)
  { label: "L", value: 0.22 },  // ~2.20 m (tamaño casi real)
];
let currentScaleIdx = 1;

function clearConfettiParticles() {
  confettiParticles.forEach((p) => worldGroup.remove(p.mesh));
  confettiParticles = [];
}

export function clearCurrentGame() {
  if (currentGame?.destroy) {
    currentGame.destroy();
  }
  currentGame = null;

  clearConfettiParticles();
  clearAllPhysicsBodies();

  const toRemove = [];
  worldGroup.children.forEach((child) => {
    if (child !== lampLight && child !== lampLight?.target) {
      toRemove.push(child);
    }
  });
  toRemove.forEach((child) => worldGroup.remove(child));
}

function createGameContext() {
  return {
    scene,
    worldGroup,
    camera,
    controls,
    renderer,
    keysPressed,
    isTouchDevice,
    getIsARSession: () => isARSession,
    getArPlaced: () => arPlaced,
    getIsPaused: () => isPaused,
    setPaused: (v) => { isPaused = v; },
    isStartModalOpen,
    getCameraMode: () => cameraMode,
    setCameraMode,
    getCenitalVertical: () => cenitalVertical,
    getTouchTurboActive: () => touchTurboActive,
    setTouchTurboActive: (v) => { touchTurboActive = v; },
    getTouchAimDir: () => touchAimDir,
    setTouchAimDir: (v) => { touchAimDir = v; },
    getTouchElevDir: () => touchElevDir,
    setTouchElevDir: (v) => { touchElevDir = v; },
    getTouchBrakeActive: () => touchBrakeActive,
    setTouchBrakeActive: (v) => { touchBrakeActive = v; },
    getConfettiParticles: () => confettiParticles,
    clearConfettiParticles,
    getActiveRules: () => activeRules,
    pauseGameBy: (playerNum) => {
      if (isStartModalOpen() || currentGame?.isGameOver?.()) return;
      isPaused = true;
      const sub = document.getElementById("pause-subtitle");
      if (sub) sub.textContent = `Pausado por Jugador ${playerNum}`;
      document.getElementById("pause-modal")?.classList.remove("hidden");
    },
    surrenderGameBy: (playerNum) => {
      currentGame?.onSurrender?.(playerNum);
    },
    showWiiAnnouncement,
    showGameOverModal,
    playVictoryAnimation,
  };
}

function resetPipMode() {
  pipMode = 0;
  const btn = document.getElementById("btn-pip-mode");
  const rotBtn = document.getElementById("btn-pip-rot");
  if (btn) {
    btn.textContent = "PiP: Off";
    btn.classList.remove("active");
  }
  rotBtn?.classList.add("hidden");
  document.getElementById("pip-wrapper")?.classList.add("hidden");
}

function loadGame(gameId) {
  const gameModule = GAMES[gameId];
  if (!gameModule) return false;
  resetPipMode();
  clearCurrentGame();
  currentGame = gameModule;
  currentGame.init(createGameContext());
  return true;
}

async function init() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x141820);
  scene.add(worldGroup);

  camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.01, 100);
  camera.position.set(-6, 3.2, 0);
  initAudioSystem(camera);

  pipCamera = new THREE.PerspectiveCamera(45, 16 / 10, 0.01, 100);

  pipRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  pipRenderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  pipRenderer.shadowMap.enabled = true;
  const pipFrameEl = document.getElementById("pip-frame");
  if (pipFrameEl) {
    pipFrameEl.appendChild(pipRenderer.domElement);
  }

  // alpha: true es indispensable para ver la cámara real en AR
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.xr.enabled = true;
  document.body.appendChild(renderer.domElement);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI / 2 - 0.05;
  controls.minDistance = 2;
  controls.maxDistance = 22;

  scene.add(new THREE.AmbientLight(0xffffff, 0.75));
  lampLight = new THREE.DirectionalLight(0xfff5e4, 1.25);
  lampLight.position.set(0, 10, 2);
  lampLight.castShadow = true;
  lampLight.shadow.mapSize.set(2048, 2048);
  lampLight.shadow.camera.near = 0.5;
  lampLight.shadow.camera.far = 25;
  lampLight.shadow.camera.left = -6;
  lampLight.shadow.camera.right = 6;
  lampLight.shadow.camera.top = 6;
  lampLight.shadow.camera.bottom = -6;
  lampLight.shadow.bias = -0.0005;
  worldGroup.add(lampLight);
  worldGroup.add(lampLight.target);

  await initPhysics();

  setupWebXR();
  setupControls();
  loadGame("billiards");

  window.addEventListener("resize", () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  // WebXR requiere setAnimationLoop en lugar de requestAnimationFrame
  renderer.setAnimationLoop(animate);
}

function setupWebXR() {
  const ringGeo = new THREE.RingGeometry(0.12, 0.17, 32).rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide });
  reticle = new THREE.Mesh(ringGeo, ringMat);
  reticle.matrixAutoUpdate = false;
  reticle.visible = false;
  scene.add(reticle);

  arHintEl = document.createElement("div");
  arHintEl.className = "ar-hint-banner hidden";
  arHintEl.textContent = "Apunta al suelo o a una mesa y toca la pantalla para colocar el billar";
  document.body.appendChild(arHintEl);

  const arBtn = ARButton.createButton(renderer, {
    requiredFeatures: ["hit-test"],
    optionalFeatures: ["dom-overlay"],
    domOverlay: { root: document.body },
  });
  document.body.appendChild(arBtn);

  arController = renderer.xr.getController(0);
  arController.addEventListener("select", onXRSelect);
  scene.add(arController);

  renderer.xr.addEventListener("sessionstart", () => {
    isARSession = true;
    arPlaced = false;
    scene.background = null;
    controls.enabled = false;
    document.getElementById("start-modal")?.classList.add("hidden");

    worldGroup.visible = false;
    worldGroup.scale.setScalar(AR_SCALES[currentScaleIdx].value);

    document.getElementById("btn-cam-1")?.classList.add("hidden");
    document.getElementById("btn-cam-2")?.classList.add("hidden");
    document.getElementById("btn-cenital-rot")?.classList.add("hidden");
    document.getElementById("btn-cam-3")?.classList.add("hidden");
    document.getElementById("btn-ar-scale")?.classList.remove("hidden");
    document.getElementById("btn-ar-place")?.classList.remove("hidden");
    arHintEl.classList.remove("hidden");
  });

  renderer.xr.addEventListener("sessionend", () => {
    isARSession = false;
    arPlaced = false;
    hitTestSourceInitialized = false;
    hitTestSource = null;
    if (reticle) reticle.visible = false;
    arHintEl?.classList.add("hidden");

    scene.background = new THREE.Color(0x141820);
    worldGroup.visible = true;
    worldGroup.position.set(0, 0, 0);
    worldGroup.rotation.set(0, 0, 0);
    worldGroup.scale.setScalar(1);

    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    controls.enabled = true;

    document.getElementById("btn-cam-1")?.classList.remove("hidden");
    document.getElementById("btn-cam-2")?.classList.remove("hidden");
    document.getElementById("btn-cenital-rot")?.classList.remove("hidden");
    document.getElementById("btn-cam-3")?.classList.remove("hidden");
    document.getElementById("btn-ar-scale")?.classList.add("hidden");
    document.getElementById("btn-ar-place")?.classList.add("hidden");

    setCameraMode(cameraMode || 1);

    if (onlineState.active && !onlineState.isHost) {
      sendOnlineMessage({ type: "request_sync" });
    }
  });
}

async function initializeHitTestSource() {
  const session = renderer.xr.getSession();
  if (!session) return;

  const viewerSpace = await session.requestReferenceSpace("viewer");
  hitTestSource = await session.requestHitTestSource({ space: viewerSpace });
  localSpace = await session.requestReferenceSpace("local");
  hitTestSourceInitialized = true;

  session.addEventListener("end", () => {
    hitTestSourceInitialized = false;
    hitTestSource = null;
  });
}

function onXRSelect() {
  if (!isARSession || isStartModalOpen() || isPaused) return;

  if (!arPlaced && reticle && reticle.visible) {
    worldGroup.position.setFromMatrixPosition(reticle.matrix);

    const camWorldPos = new THREE.Vector3();
    camera.getWorldPosition(camWorldPos);
    const angleToUser = Math.atan2(
      camWorldPos.x - worldGroup.position.x,
      camWorldPos.z - worldGroup.position.z
    );
    worldGroup.rotation.set(0, angleToUser, 0);

    worldGroup.visible = true;
    arPlaced = true;
    reticle.visible = false;
    arHintEl.classList.add("hidden");

    if (onlineState.active && !onlineState.isHost) {
      sendOnlineMessage({ type: "request_sync" });
    }
  }
}

function enableARRelocate() {
  if (!isARSession) return;
  arPlaced = false;
  worldGroup.visible = false;
  arHintEl.classList.remove("hidden");
}

function cycleARScale() {
  currentScaleIdx = (currentScaleIdx + 1) % AR_SCALES.length;
  const cfg = AR_SCALES[currentScaleIdx];
  if (isARSession) {
    worldGroup.scale.setScalar(cfg.value);
  }
  const btn = document.getElementById("btn-ar-scale");
  if (btn) btn.textContent = `📏 Escala: ${cfg.label}`;
}

function isStartModalOpen() {
  const modal = document.getElementById("start-modal");
  return modal && !modal.classList.contains("hidden");
}

function showWiiAnnouncement({ title, sub, type = "solid", badgeText = "" }) {
  const el = document.getElementById("wii-announcement");
  const badge = document.getElementById("wii-ann-badge");
  const titleEl = document.getElementById("wii-ann-title");
  const subEl = document.getElementById("wii-ann-sub");

  el.classList.remove("hidden", "foul");
  badge.className = "wii-ann-badge";

  if (type === "foul") {
    el.classList.add("foul");
    badge.classList.add("foul");
    badge.textContent = "!";
  } else {
    badge.classList.add(type);
    badge.textContent = badgeText;
  }

  titleEl.textContent = title;
  subEl.textContent = sub;

  const state = { scale: 0.4, opacity: 0 };
  new TWEEN.Tween(state)
    .to({ scale: 1, opacity: 1 }, 420)
    .easing(TWEEN.Easing.Elastic.Out)
    .onUpdate(() => {
      el.style.opacity = state.opacity;
      el.style.transform = `translate(-50%, -50%) scale(${state.scale})`;
    })
    .onComplete(() => {
      setTimeout(() => {
        new TWEEN.Tween(state)
          .to({ scale: 0.85, opacity: 0 }, 300)
          .easing(TWEEN.Easing.Quadratic.In)
          .onUpdate(() => {
            el.style.opacity = state.opacity;
            el.style.transform = `translate(-50%, -50%) scale(${state.scale})`;
          })
          .onComplete(() => el.classList.add("hidden"))
          .start();
      }, 1600);
    })
    .start();
}

function playVictoryAnimation(result, areaWidth = 10, areaDepth = 5.4) {
  const colors = result.winner === 1 ? [0x0ea5e9, 0x38bdf8, 0xfacc15] : [0xf43f5e, 0xfb7185, 0xfacc15];
  const geo = new THREE.BoxGeometry(0.12, 0.02, 0.08);

  for (let i = 0; i < 90; i++) {
    const mat = new THREE.MeshBasicMaterial({ color: colors[i % colors.length] });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(
      (Math.random() - 0.5) * areaWidth,
      2.5 + Math.random() * 4,
      (Math.random() - 0.5) * areaDepth
    );
    worldGroup.add(mesh);
    confettiParticles.push({
      mesh,
      vy: -(0.8 + Math.random() * 1.4),
      rotSpeed: (Math.random() - 0.5) * 6,
    });
  }

  showGameOverModal(result, "🏆");
}

function showGameOverModal(result, icon) {
  const mode = currentGame?.getMode?.() || "pvp";
  const isBot = mode === "bot";
  const isOnline = onlineState.active;

  const localLost =
    (isBot && result.winner === 2) ||
    (isOnline && result.winner !== onlineState.playerNum);

  const winnerLabel =
    isBot && result.winner === 2
      ? "el Bot"
      : isOnline
        ? (result.winner === onlineState.playerNum ? "Tú" : `Jugador ${result.winner}`)
        : `Jugador ${result.winner}`;

  const reasonText = isBot ? result.reason.replace("Jugador 2", "el Bot") : result.reason;

  document.getElementById("gameover-icon").textContent = localLost ? "☠️" : icon;
  const titleEl = document.getElementById("gameover-title");
  titleEl.textContent = localLost ? "¡Perdiste!" : `¡Ganador: ${winnerLabel}!`;
  titleEl.style.color = result.winner === 1 ? "#0284c7" : "#e11d48";
  document.getElementById("gameover-reason").textContent = reasonText;
  document.getElementById("gameover-modal").classList.remove("hidden");
}

function setCameraMode(mode) {
  if (isARSession) return;

  cameraMode = mode;
  document.getElementById("btn-cam-1").classList.toggle("active", mode === 1);
  document.getElementById("btn-cam-2").classList.toggle("active", mode === 2);
  document.getElementById("btn-cam-3").classList.toggle("active", mode === 3);

  if (mode === 1) {
    const coords = currentGame?.getShotCameraCoords?.();
    if (coords) {
      controls.enabled = false;
      const { targetPos, lookAtPos } = coords;

      new TWEEN.Tween(camera.position)
        .to({ x: targetPos.x, y: targetPos.y, z: targetPos.z }, 500)
        .easing(TWEEN.Easing.Cubic.InOut)
        .start();

      new TWEEN.Tween(controls.target)
        .to({ x: lookAtPos.x, y: lookAtPos.y, z: lookAtPos.z }, 500)
        .easing(TWEEN.Easing.Cubic.InOut)
        .onUpdate(() => camera.lookAt(controls.target))
        .start();
      return;
    }
  }

  controls.enabled = true;
  let targetPos, lookAtPos;

  if (mode === 2) {
    controls.enableRotate = false;
    controls.enablePan = true;
    controls.screenSpacePanning = true;
    controls.mouseButtons = {
      LEFT: THREE.MOUSE.PAN,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.PAN,
    };
    targetPos = cenitalVertical
      ? new THREE.Vector3(-0.15, 13.5, 0)
      : new THREE.Vector3(0, 12.2, 0.15);
    lookAtPos = new THREE.Vector3(0, 0, 0);
    const isP2Online = onlineState.active && onlineState.playerNum === 2;
    const flipCenital = isP2Online && (currentGame?.id === "pingpong" || currentGame?.id === "airhockey");
    targetPos = cenitalVertical
      ? new THREE.Vector3(flipCenital ? 0.15 : -0.15, 13.5, 0)
      : new THREE.Vector3(0, 12.2, flipCenital ? -0.15 : 0.15);
  } else {
    controls.enableRotate = true;
    controls.enablePan = true;
    controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.PAN,
    };
    const twoFingerOnly = isTouchDevice && (currentGame?.id === "pingpong" || currentGame?.id === "airhockey");
    controls.touches = twoFingerOnly
      ? { ONE: null, TWO: THREE.TOUCH.DOLLY_ROTATE }
      : { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    controls.update();
    targetPos = new THREE.Vector3(0, 7.2, 8.8);
    lookAtPos = new THREE.Vector3(0, 0, 0);
  }

  new TWEEN.Tween(camera.position)
    .to({ x: targetPos.x, y: targetPos.y, z: targetPos.z }, 550)
    .easing(TWEEN.Easing.Cubic.InOut)
    .start();

  new TWEEN.Tween(controls.target)
    .to({ x: lookAtPos.x, y: lookAtPos.y, z: lookAtPos.z }, 550)
    .easing(TWEEN.Easing.Cubic.InOut)
    .start();
}

function ensureSelectedGameReady() {
  if (!GAMES[selectedGameId]) {
    const sub = document.getElementById("start-subtitle");
    if (sub) {
      sub.textContent = "Este juego estará disponible en la siguiente fase. Selecciona Billar 8 para jugar.";
    }
    return false;
  }
  if (currentGame?.id !== selectedGameId) {
    loadGame(selectedGameId);
  }
  return true;
}

function updatePresetButtonsState(gameId = selectedGameId) {
  const gameCfg = RULES_SCHEMA[gameId];
  if (!gameCfg) return;

  const preset = detectPresetForGame(activeRules, gameId);

  document.getElementById("btn-preset-normal")?.classList.toggle("active", preset === "normal");
  document.getElementById("btn-preset-hardcore")?.classList.toggle("active", preset === "hardcore");
  document.getElementById("btn-screen-normal")?.classList.toggle("active", preset === "normal");
  document.getElementById("btn-screen-hardcore")?.classList.toggle("active", preset === "hardcore");
  document.getElementById("rules-custom-dot")?.classList.toggle("hidden", preset !== "custom");

  const titleEl = document.getElementById("rules-modal-title");
  if (titleEl) titleEl.textContent = `Reglas · ${gameCfg.label}`;

  const pillEl = document.getElementById("rules-modal-preset-pill");
  if (pillEl) {
    pillEl.className = "rules-preset-pill";
    if (preset === "hardcore") {
      pillEl.classList.add("hardcore");
      pillEl.textContent = "Hardcore";
    } else if (preset === "custom") {
      pillEl.classList.add("custom");
      pillEl.textContent = "Personalizado";
    } else {
      pillEl.textContent = "Normal";
    }
  }
}

function syncRulesPanelUI(gameId = selectedGameId) {
  const container = document.getElementById("rules-sections-container");
  const gameCfg = RULES_SCHEMA[gameId];
  if (!container || !gameCfg) return;

  container.innerHTML = "";

  gameCfg.sections.forEach((sec) => {
    const secEl = document.createElement("div");
    secEl.className = "rules-section";

    const checkboxRules = sec.rules.filter((r) => r.type === "checkbox");

    // Cabecera de sección con checkbox maestro estilo Google Fotos (si tiene checkboxes)
    const headerEl = document.createElement("label");
    headerEl.className = "rules-section-header";

    let masterChk = null;
    if (checkboxRules.length > 0) {
      masterChk = document.createElement("input");
      masterChk.type = "checkbox";
      masterChk.className = "section-master-chk";

      const updateMasterState = () => {
        const checkedCount = checkboxRules.filter((r) => !!activeRules[r.key]).length;
        masterChk.checked = checkedCount === checkboxRules.length;
        masterChk.indeterminate = checkedCount > 0 && checkedCount < checkboxRules.length;
      };
      updateMasterState();

      masterChk.addEventListener("change", () => {
        const nextVal = masterChk.checked;
        checkboxRules.forEach((r) => {
          activeRules[r.key] = nextVal;
        });
        syncRulesPanelUI(gameId);
      });

      headerEl.appendChild(masterChk);
    }

    const titleSpan = document.createElement("span");
    titleSpan.textContent = sec.title;
    headerEl.appendChild(titleSpan);
    secEl.appendChild(headerEl);

    const listEl = document.createElement("div");
    listEl.className = "rules-section-list";

    sec.rules.forEach((rule) => {
      if (rule.type === "checkbox") {
        const label = document.createElement("label");
        label.className = "rule-check";

        const input = document.createElement("input");
        input.type = "checkbox";
        input.checked = !!activeRules[rule.key];
        input.addEventListener("change", () => {
          activeRules[rule.key] = input.checked;
          if (masterChk) {
            const checkedCount = checkboxRules.filter((r) => !!activeRules[r.key]).length;
            masterChk.checked = checkedCount === checkboxRules.length;
            masterChk.indeterminate = checkedCount > 0 && checkedCount < checkboxRules.length;
          }
          updatePresetButtonsState(gameId);
        });

        const textSpan = document.createElement("span");
        textSpan.textContent = rule.label;

        label.appendChild(input);
        label.appendChild(textSpan);
        listEl.appendChild(label);
      } else if (rule.type === "points") {
        const row = document.createElement("div");
        row.className = "rule-points-row";

        const labelSpan = document.createElement("span");
        labelSpan.textContent = `${rule.label}:`;

        const btnRow = document.createElement("div");
        btnRow.className = "points-btn-row";

        rule.options.forEach((pts) => {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "pts-btn";
          b.textContent = String(pts);
          b.classList.toggle("active", activeRules[rule.key] === pts);
          b.addEventListener("click", () => {
            activeRules[rule.key] = pts;
            syncRulesPanelUI(gameId);
          });
          btnRow.appendChild(b);
        });

        row.appendChild(labelSpan);
        row.appendChild(btnRow);
        listEl.appendChild(row);
      }
    });

    secEl.appendChild(listEl);
    container.appendChild(secEl);
  });

  updatePresetButtonsState(gameId);
}

const GAME_ORDER = ["billiards", "airhockey", "cuppong", "pingpong"];

const HELP_CONTENT = {
  billiards: {
    title: "Billar 8 · Controles y Reglas",
    pc: [
      "<strong>← / →</strong>: Apuntar el taco (mantén <strong>Shift</strong> para giro rápido).",
      "<strong>Mantener Espacio</strong>: Cargar potencia (de verde a rojo) y soltar para golpear.",
      "<strong>↓ (Flecha Abajo)</strong>: Frenar / reducir potencia mientras cargas.",
      "<strong>J (Salto / Jump Shot)</strong>: Pulsa <strong>J</strong> antes de tirar (si está activo en Reglas) y luego carga/suelta con <strong>Espacio</strong> para que la bola salte.",
      "<strong>Q / E (Efecto lateral)</strong>: Regula el efecto lateral (English Spin) sobre la bola blanca si está activo en Reglas.",
      "<strong>Enter / Shift</strong>: Modo Turbo (acelera giro, carga y movimiento).",
      "<strong>1 · 2 · 3</strong>: Vista Tiro, Cenital 2D (H/V) y Libre 3D.",
      "<strong>Esc</strong>: Pausar partida o volver al menú principal.",
    ],
    mobile: [
      "<strong>◀ / ▶</strong>: Girar y apuntar el taco alrededor de la bola blanca.",
      "<strong>Mantener 🎱 TIRO</strong>: Cargar potencia y soltar para golpear.",
      "<strong>↓ Frenar / ✕</strong>: Bajar potencia o cancelar el tiro mientras cargas.",
      "<strong>⚡ Turbo</strong>: Activa o desactiva la cámara rápida durante tu turno.",
      "<strong>Modo AR</strong>: Apunta al suelo o mesa y toca la pantalla para colocar el billar.",
      "<strong>Vista Libre 3D</strong>: Usa <strong>1 dedo</strong> para rotar la cámara (2 dedos para zoom/pan).",
    ],
    rules: [
      "<strong>Objetivo</strong>: Mete todas tus bolas (Lisas 1–7 o Rayadas 9–15) y por último la <strong>Bola 8</strong>.",
      "<strong>Faltas</strong>: Meter la blanca o no tocar primero tu grupo cede el turno al rival.",
    ],
  },
  airhockey: {
    title: "Air Hockey · Controles y Reglas",
    pc: [
      "<strong>W A S D</strong>: Mover la maza del Jugador 1 (en Práctica/Bot/Online también sirven las <strong>Flechas</strong>).",
      "<strong>↑ ↓ ← →</strong>: Mover la maza del Jugador 2 en 1 vs 1 Local.",
      "<strong>1 · 2 · 3</strong>: Vista Principal, Cenital 2D y Libre 3D.",
      "<strong>Esc</strong>: Pausar partida o volver al menú principal.",
    ],
    mobile: [
      "<strong>Arrastrar con el dedo</strong>: Mueve tu maza libremente dentro de tu mitad de campo.",
      "<strong>1 vs 1 Local</strong>: Cada jugador arrastra en su mitad de la mesa (multi-touch).",
      "<strong>Vista Libre 3D</strong>: Usa <strong>2 dedos</strong> para rotar/zoom; <strong>1 dedo</strong> siempre mueve tu maza.",
      "<strong>Modo AR</strong>: Coloca la mesa sobre una superficie y juega con el dedo.",
    ],
    rules: [
      "<strong>Objetivo</strong>: Marca goles en la portería rival. Gana quien alcance la meta (3, 5 o 7 goles).",
      "<strong>Zona</strong>: Cada maza está limitada a su propio campo.",
    ],
  },
  cuppong: {
    title: "Cup Pong · Controles y Reglas",
    pc: [
      "<strong>← / →</strong>: Ajustar dirección horizontal (mantén <strong>Shift</strong> para giro rápido).",
      "<strong>W / S</strong> o <strong>↑ / ↓</strong>: Subir o bajar el arco de lanzamiento.",
      "<strong>Mantener Espacio</strong>: Cargar potencia y soltar para lanzar la pelota.",
      "<strong>Enter</strong>: Modo Turbo.",
      "<strong>1 · 2 · 3</strong>: Vista Principal, Cenital 2D y Libre 3D.",
    ],
    mobile: [
      "<strong>◀ / ▶</strong>: Girar dirección horizontal.",
      "<strong>▲ / ▼</strong>: Subir o bajar la elevación del arco.",
      "<strong>Mantener 🎯 TIRO</strong>: Cargar potencia y soltar para lanzar.",
      "<strong>↓ Frenar / ✕</strong>: Reducir potencia o cancelar el lanzamiento.",
      "<strong>Vista Libre 3D</strong>: Usa <strong>1 dedo</strong> para rotar la cámara (2 dedos para zoom/pan).",
    ],
    rules: [
      "<strong>Objetivo</strong>: Elimina los 6 vasos del rival. Si aciertas, vuelves a tirar.",
      "<strong>Reglas extra</strong>: Configura bote doble, re-rack en 3 vasos y racha (Heating Up) en ⚙ Reglas.",
    ],
  },
  pingpong: {
    title: "Ping-Pong · Controles y Reglas",
    pc: [
      "<strong>Espacio</strong>: Sacar cuando sea tu turno de saque.",
      "<strong>A / D</strong> o <strong>← / →</strong>: Mover la pala lateralmente (en 1 vs 1 Local: A/D para J1 y ←/→ para J2).",
      "<strong>1 · 2 · 3</strong>: Vista Principal, Cenital 2D y Libre 3D.",
      "<strong>Esc</strong>: Pausar partida o volver al menú principal.",
    ],
    mobile: [
      "<strong>Tocar pantalla</strong>: Sacar cuando el anillo indicador esté activo.",
      "<strong>Arrastrar con el dedo</strong>: Mover la pala lateralmente (profundidad Z asistida).",
      "<strong>1 vs 1 Local</strong>: Mitad inferior controla J1; mitad superior controla J2.",
      "<strong>Vista Libre 3D</strong>: Usa <strong>2 dedos</strong> para rotar/zoom; <strong>1 dedo</strong> siempre mueve tu pala.",
    ],
    rules: [
      "<strong>Objetivo</strong>: Primero en alcanzar la meta (3, 5 o 7 puntos) con saque alterno.",
      "<strong>Faltas</strong>: Punto para el rival si la pelota no pasa la red, sale fuera sin botar o da doble bote.",
    ],
  },
};

function updateHelpModal(gameId = selectedGameId) {
  const cfg = HELP_CONTENT[gameId] || HELP_CONTENT.billiards;
  const titleEl = document.getElementById("help-modal-title");
  const bodyEl = document.getElementById("help-modal-body");
  if (titleEl) titleEl.textContent = cfg.title;
  if (!bodyEl) return;

  const renderList = (items) =>
    `<ul class="help-list">${items.map((item) => `<li>${item}</li>`).join("")}</ul>`;

  bodyEl.innerHTML = `
    <h4 style="margin: 10px 0 6px; color: #0284c7;">En PC</h4>
    ${renderList(cfg.pc)}
    <h4 style="margin: 14px 0 6px; color: #0284c7;">En Móvil y Realidad Aumentada (AR)</h4>
    ${renderList(cfg.mobile)}
    <h4 style="margin: 14px 0 6px; color: #0284c7;">Reglas del juego</h4>
    ${renderList(cfg.rules)}
  `;
}

let rulesUiBound = false;

function setupRulesUI() {
  if (rulesUiBound) return;
  const rulesModal = document.getElementById("rules-modal");
  if (!rulesModal) return;
  rulesUiBound = true;

  const setPreset = (preset) => {
    applyPresetToGameRules(activeRules, selectedGameId, preset);
    syncRulesPanelUI(selectedGameId);
  };

  document.getElementById("btn-preset-normal")?.addEventListener("click", () => setPreset("normal"));
  document.getElementById("btn-preset-hardcore")?.addEventListener("click", () => setPreset("hardcore"));
  document.getElementById("btn-screen-normal")?.addEventListener("click", () => setPreset("normal"));
  document.getElementById("btn-screen-hardcore")?.addEventListener("click", () => setPreset("hardcore"));

  document.getElementById("btn-open-rules")?.addEventListener("click", () => {
    syncRulesPanelUI(selectedGameId);
    rulesModal.classList.remove("hidden");
  });
  document.getElementById("btn-rules-back")?.addEventListener("click", () => {
    rulesModal.classList.add("hidden");
  });

  syncRulesPanelUI(selectedGameId);
}

function selectGameById(gameId) {
  if (!GAMES[gameId]) return;
  const gameBtns = document.querySelectorAll("#game-selector .game-btn");
  const startSubtitle = document.getElementById("start-subtitle");

  selectedGameId = gameId;
  gameBtns.forEach((b) => b.classList.toggle("active", b.dataset.game === gameId));
  syncRulesPanelUI(gameId);
  updateHelpModal(gameId);

  if (startSubtitle) {
    startSubtitle.textContent = "Elige un juego y pulsa en cualquier modo para empezar";
  }
  if (currentGame?.id !== gameId) {
    loadGame(gameId);
  }
}

function setupControls() {
  // --- Selector de Juego ---
  const gameBtns = document.querySelectorAll("#game-selector .game-btn");
  const startSubtitle = document.getElementById("start-subtitle");
  gameBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const gameId = btn.dataset.game;
      if (GAMES[gameId]) {
        selectGameById(gameId);
      } else {
        selectedGameId = gameId;
        gameBtns.forEach((b) => b.classList.toggle("active", b === btn));
        syncRulesPanelUI(gameId);
        if (startSubtitle) {
          startSubtitle.textContent = `${btn.querySelector(".game-name")?.textContent || gameId} estará disponible en la siguiente fase. Selecciona Billar 8 para jugar.`;
        }
      }
    });
  });

  setupRulesUI();
  updateHelpModal(selectedGameId);

  // --- Controles táctiles ---
  const bindAimBtn = (id, dir) => {
    const btn = document.getElementById(id);
    if (!btn) return;
    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!currentGame?.canStartTouchAim?.()) return;
      touchAimDir = dir;
      btn.setPointerCapture(e.pointerId);
    });
    const stopAim = () => {
      if (touchAimDir === dir) touchAimDir = 0;
    };
    btn.addEventListener("pointerup", stopAim);
    btn.addEventListener("pointercancel", stopAim);
  };
  bindAimBtn("btn-aim-left", -1);
  bindAimBtn("btn-aim-right", 1);

  const bindElevBtn = (id, dir) => {
    const btn = document.getElementById(id);
    if (!btn) return;
    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!currentGame?.canStartTouchAim?.()) return;
      touchElevDir = dir;
      btn.setPointerCapture(e.pointerId);
    });
    const stopElev = () => {
      if (touchElevDir === dir) touchElevDir = 0;
    };
    btn.addEventListener("pointerup", stopElev);
    btn.addEventListener("pointercancel", stopElev);
  };
  bindElevBtn("btn-aim-up", 1);
  bindElevBtn("btn-aim-down", -1);

  const shootBtn = document.getElementById("btn-touch-shoot");
  if (shootBtn) {
    shootBtn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      currentGame?.onTouchShootStart?.();
    });
    const handleShootRelease = (e) => {
      e.stopPropagation();
      currentGame?.onTouchShootEnd?.();
    };
    shootBtn.addEventListener("pointerup", handleShootRelease);
    shootBtn.addEventListener("pointercancel", handleShootRelease);
  }

  const brakeBtn = document.getElementById("btn-touch-brake");
  if (brakeBtn) {
    brakeBtn.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      touchBrakeActive = true;
    });
    const stopBrake = () => { touchBrakeActive = false; };
    brakeBtn.addEventListener("pointerup", stopBrake);
    brakeBtn.addEventListener("pointercancel", stopBrake);
  }

  document.getElementById("btn-touch-cancel")?.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
    currentGame?.onTouchCancel?.();
  });

  document.getElementById("btn-touch-turbo")?.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
    if (!currentGame?.canUseTurbo?.()) return;
    touchTurboActive = !touchTurboActive;
  });

  document.getElementById("btn-touch-jump")?.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
    currentGame?.onTouchJump?.();
  });

  const startModal = document.getElementById("start-modal");
  if (startModal) {
    startModal.addEventListener("pointerdown", () => startIntroMusic(), { once: true });
  }

  const togglePause = () => {
    if (isStartModalOpen() || currentGame?.isGameOver?.()) return;
    isPaused = !isPaused;
    const sub = document.getElementById("pause-subtitle");
    if (sub) sub.textContent = "La partida está detenida";
    document.getElementById("pause-modal")?.classList.toggle("hidden", !isPaused);
  };

  window.addEventListener("keydown", (e) => {
    if (isStartModalOpen()) {
      const rulesOpen = !document.getElementById("rules-modal")?.classList.contains("hidden");
      const onlineOpen = !document.getElementById("online-modal")?.classList.contains("hidden");
      const helpOpen = !document.getElementById("help-modal")?.classList.contains("hidden");

      if (!rulesOpen && !onlineOpen && !helpOpen) {
        if (e.code === "ArrowLeft" || e.code === "ArrowRight") {
          e.preventDefault();
          const curIdx = Math.max(0, GAME_ORDER.indexOf(selectedGameId));
          const dir = e.code === "ArrowRight" ? 1 : -1;
          const nextId = GAME_ORDER[(curIdx + dir + GAME_ORDER.length) % GAME_ORDER.length];
          selectGameById(nextId);
          return;
        }
        if (e.code === "Enter") {
          const activeEl = document.activeElement;
          const isModeButton = activeEl && (activeEl.classList.contains("mode-btn") || activeEl.classList.contains("diff-btn"));
          if (!isModeButton) {
            e.preventDefault();
            if (ensureSelectedGameReady()) {
              disconnectOnline();
              currentGame.restart("pvp");
            }
          }
          return;
        }
      }
    }

    if (e.code === "Escape") {
      togglePause();
      return;
    }
    if (isPaused) return;
    keysPressed[e.code] = true;

    currentGame?.onKeyDown?.(e);

    if (e.key === "1") setCameraMode(1);
    if (e.key === "2") setCameraMode(2);
    if (e.key === "3") setCameraMode(3);
  });

  window.addEventListener("keyup", (e) => {
    keysPressed[e.code] = false;
    currentGame?.onKeyUp?.(e);
  });

  document.getElementById("btn-pause")?.addEventListener("click", togglePause);
  document.getElementById("btn-resume")?.addEventListener("click", () => {
    isPaused = false;
    document.getElementById("pause-modal")?.classList.add("hidden");
  });
  document.getElementById("btn-pause-restart")?.addEventListener("click", () => {
    currentGame?.restart?.(currentGame.getMode?.(), currentGame.getBotDifficulty?.());
  });
  document.getElementById("btn-pause-menu")?.addEventListener("click", () => {
    if (onlineState.active) disconnectOnline();
    isPaused = false;
    document.getElementById("pause-modal")?.classList.add("hidden");
    startModal?.classList.remove("hidden");
    startIntroMusic();
  });

  const btnSoundMode = document.getElementById("btn-sound-mode");
  if (btnSoundMode) {
    btnSoundMode.addEventListener("click", () => {
      const mode = cycleSoundMode();
      if (mode === "show") {
        btnSoundMode.textContent = "👥 Audiencia";
        if (isStartModalOpen()) startIntroMusic();
      } else if (mode === "table") {
        btnSoundMode.textContent = "Solo Mesa";
      } else {
        btnSoundMode.textContent = "🔇 Silencio";
      }
    });
  }

  document.getElementById("btn-cam-1").addEventListener("click", () => setCameraMode(1));
  document.getElementById("btn-cam-2").addEventListener("click", () => setCameraMode(2));
  document.getElementById("btn-cenital-rot").addEventListener("click", () => {
    cenitalVertical = !cenitalVertical;
    setCameraMode(2);
  });
  document.getElementById("btn-cam-3").addEventListener("click", () => setCameraMode(3));

  const hudBottom = document.getElementById("hud-bottom");
  const btnToggleCamBar = document.getElementById("btn-toggle-cam-bar");
  btnToggleCamBar?.addEventListener("click", () => {
    const collapsed = hudBottom?.classList.toggle("collapsed");
    btnToggleCamBar.textContent = collapsed ? "▲" : "▼";
    btnToggleCamBar.title = collapsed ? "Mostrar vistas" : "Ocultar vistas";
  });

  document.getElementById("btn-ar-scale")?.addEventListener("click", cycleARScale);
  document.getElementById("btn-ar-place")?.addEventListener("click", enableARRelocate);

  document.getElementById("btn-pocketed-toggle").addEventListener("click", () => {
    document.getElementById("pocketed-panel").classList.toggle("hidden");
  });
  document.getElementById("btn-help").addEventListener("click", () => {
    updateHelpModal(selectedGameId);
    document.getElementById("help-modal").classList.remove("hidden");
  });
  document.getElementById("btn-close-help").addEventListener("click", () => {
    document.getElementById("help-modal").classList.add("hidden");
  });

  document.getElementById("btn-mode-practice")?.addEventListener("click", () => {
    if (!ensureSelectedGameReady()) return;
    resetPipMode();
    disconnectOnline();
    currentGame.restart("practice");
  });
  document.getElementById("btn-mode-pvp")?.addEventListener("click", () => {
    if (!ensureSelectedGameReady()) return;
    resetPipMode();
    disconnectOnline();
    currentGame.restart("pvp");
  });
  document.querySelectorAll(".diff-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!ensureSelectedGameReady()) return;
      resetPipMode();
      disconnectOnline();
      currentGame.restart("bot", btn.dataset.diff);
    });
  });

  document.getElementById("btn-rewind").addEventListener("click", () => {
    currentGame?.onRewind?.();
  });
  document.getElementById("btn-surrender").addEventListener("click", () => {
    currentGame?.onSurrender?.();
  });

  document.getElementById("btn-play-again").addEventListener("click", () => {
    if (onlineState.active) sendOnlineMessage({ type: "restart", rules: { ...activeRules } });
    currentGame?.restart?.(currentGame.getMode?.(), currentGame.getBotDifficulty?.());
  });
  document.getElementById("btn-toggle-practice").addEventListener("click", () => {
    if (onlineState.active) disconnectOnline();
    if (startModal) {
      document.getElementById("gameover-modal").classList.add("hidden");
      startModal.classList.remove("hidden");
      startIntroMusic();
    } else {
      currentGame?.restart?.("practice");
    }
  });

  document.getElementById("btn-pip-mode")?.addEventListener("click", () => {
    pipMode = (pipMode + 1) % 3;
    const btn = document.getElementById("btn-pip-mode");
    const rotBtn = document.getElementById("btn-pip-rot");
    if (btn) {
      btn.textContent = pipMode === 0 ? "PiP: Off" : pipMode === 1 ? " PiP: Cenital" : " PiP: Bola";
      btn.classList.toggle("active", pipMode !== 0);
    }
    if (rotBtn) {
      rotBtn.classList.toggle("hidden", pipMode !== 1);
    }
    if (pipMode === 0) {
      document.getElementById("pip-wrapper")?.classList.add("hidden");
    }
  });

  document.getElementById("btn-pip-rot")?.addEventListener("click", () => {
    pipRotated = !pipRotated;
  });

  const onlineModal = document.getElementById("online-modal");
  const onlineTitle = document.getElementById("online-modal-title");
  const onlineStatus = document.getElementById("online-modal-status");
  const onlineShareBox = document.getElementById("online-share-box");
  const onlineInput = document.getElementById("online-link-input");

  initOnlineCallbacks({
    onWaitingForGuest: (shareUrl) => {
      document.getElementById("start-modal")?.classList.add("hidden");
      onlineModal?.classList.remove("hidden");
      onlineShareBox?.classList.remove("hidden");
      if (onlineTitle) onlineTitle.textContent = "Sala creada";
      if (onlineStatus) onlineStatus.textContent = "Comparte este enlace. La partida empezará en cuanto entre tu rival:";
      if (onlineInput) onlineInput.value = shareUrl;
      const qrCanvas = document.getElementById("online-qr-canvas");
      const qrBox = document.getElementById("online-qr-box");
      const qrText = onlineInput?.value || shareUrl;
      if (qrCanvas && window.QRCode?.toCanvas) {
        qrBox?.classList.remove("hidden");
        window.QRCode.toCanvas(qrCanvas, qrText, { width: 160, margin: 1 }, (err) => {
          if (err && qrBox) qrBox.classList.add("hidden");
        });
      } else if (qrBox) {
        qrBox.classList.add("hidden");
      }
    },
    onConnectingToHost: (code) => {
      document.getElementById("start-modal")?.classList.add("hidden");
      onlineModal?.classList.remove("hidden");
      onlineShareBox?.classList.add("hidden");
      if (onlineTitle) onlineTitle.textContent = "Conectando...";
      if (onlineStatus) onlineStatus.textContent = `Uniéndose a la sala ${code}...`;
    },
    onConnected: (isHost) => {
      onlineModal?.classList.add("hidden");
      resetPipMode();
      if (isHost && currentGame?.id) {
        sendOnlineMessage({
          type: "game_select",
          gameId: currentGame.id,
          rules: { ...activeRules },
        });
      }
      currentGame?.restart?.("pvp");
      currentGame?.updateHUD?.(isHost ? "¡Rival conectado! Tu turno (J1)" : "¡Conectado! Turno del Jugador 1");
    },
    onMessage: (msg) => {
      if (msg.type === "game_select" && !onlineState.isHost) {
        if (msg.rules) {
          Object.assign(activeRules, msg.rules);
          syncRulesPanelUI(msg.gameId || selectedGameId);
        }
        if (msg.gameId && GAMES[msg.gameId] && currentGame?.id !== msg.gameId) {
          selectedGameId = msg.gameId;
          document.querySelectorAll("#game-selector .game-btn").forEach((b) => {
            b.classList.toggle("active", b.dataset.game === msg.gameId);
          });
          syncRulesPanelUI(msg.gameId);
          loadGame(msg.gameId);
          currentGame?.restart?.("pvp");
        }
        return;
      }
      if (msg.type === "restart" && msg.rules) {
        Object.assign(activeRules, msg.rules);
        syncRulesPanelUI(selectedGameId);
      }
      currentGame?.onOnlineMessage?.(msg);
    },
    onDisconnected: () => {
      disconnectOnline();
      document.getElementById("online-modal")?.classList.add("hidden");
      document.getElementById("gameover-modal")?.classList.add("hidden");
      document.getElementById("start-modal")?.classList.remove("hidden");
      startIntroMusic();
    },
    onError: (errText) => {
      if (onlineStatus) onlineStatus.textContent = errText;
    },
  });

  document.getElementById("btn-mode-online")?.addEventListener("click", () => {
    if (!ensureSelectedGameReady()) return;
    hostOnlineRoom();
  });

  document.getElementById("btn-copy-link")?.addEventListener("click", async () => {
    if (!onlineInput) return;
    await navigator.clipboard.writeText(onlineInput.value);
    const btn = document.getElementById("btn-copy-link");
    if (btn) {
      btn.textContent = "✅ ¡Copiado!";
      setTimeout(() => (btn.textContent = "📋 Copiar enlace"), 1800);
    }
  });

  document.getElementById("btn-share-link")?.addEventListener("click", () => {
    if (navigator.share && onlineInput) {
      navigator.share({
        title: "Billar 3D AR - Juega conmigo",
        text: "¡Únete a mi partida de Billar 3D!",
        url: onlineInput.value,
      }).catch(() => {});
    }
  });

  document.getElementById("btn-cancel-online")?.addEventListener("click", () => {
    disconnectOnline();
    onlineModal?.classList.add("hidden");
    document.getElementById("start-modal")?.classList.remove("hidden");
  });

  const roomFromUrl = getRoomFromURL();
  if (roomFromUrl) {
    joinOnlineRoom(roomFromUrl);
  }
}

function renderPipView() {
  const wrapperEl = document.getElementById("pip-wrapper");
  const frameEl = document.getElementById("pip-frame");
  const labelEl = document.getElementById("pip-label");

  const shouldShow =
    pipMode !== 0 &&
    !isStartModalOpen() &&
    !isPaused &&
    (!isARSession || arPlaced);

  if (!shouldShow || !pipCamera || !pipRenderer) {
    wrapperEl?.classList.add("hidden");
    return;
  }

  wrapperEl?.classList.remove("hidden");

  const winW = window.innerWidth;
  const winH = window.innerHeight;
  const isPortrait = winH > winW;

  const isVerticalPip = pipMode === 1 && pipRotated;
  const aspect = isVerticalPip ? 10 / 16 : 16 / 10;
  let pipW, pipH;

  if (isPortrait) {
    pipW = isVerticalPip ? 112 : Math.round(Math.min(winW * 0.48, 210));
    pipH = Math.round(pipW / aspect);
  } else {
    pipW = isVerticalPip ? 185 : Math.round(Math.min(winW * 0.30, 340));
    pipH = Math.round(pipW / aspect);
  }

  const marginLeft = 10;
  const marginTop = isPortrait ? 126 : 84;

  if (wrapperEl) {
    wrapperEl.style.left = `${marginLeft}px`;
    wrapperEl.style.top = `${marginTop}px`;
  }
  if (frameEl) {
    frameEl.style.width = `${pipW}px`;
    frameEl.style.height = `${pipH}px`;
  }

  const currentSize = pipRenderer.getSize(new THREE.Vector2());
  if (currentSize.x !== pipW || currentSize.y !== pipH) {
    pipRenderer.setSize(pipW, pipH, false);
  }

  worldGroup.updateMatrixWorld(true);
  pipCamera.aspect = pipW / pipH;
  pipCamera.updateProjectionMatrix();

  currentGame?.updatePipCamera?.(pipCamera, pipMode, pipRotated, labelEl);

  pipRenderer.setClearColor(0x0f172a, 1);
  pipRenderer.render(scene, pipCamera);
}

function animate(timestamp, frame) {
  const rawDt = Math.min(clock.getDelta(), 0.05);

  // --- Hit-Test en cada frame de WebXR ---
  if (isARSession && frame) {
    if (!hitTestSourceInitialized) {
      initializeHitTestSource();
    } else if (hitTestSource && !arPlaced && !isStartModalOpen()) {
      const hitTestResults = frame.getHitTestResults(hitTestSource);
      if (hitTestResults.length > 0) {
        const pose = hitTestResults[0].getPose(localSpace);
        reticle.visible = true;
        reticle.matrix.fromArray(pose.transform.matrix);
      } else {
        reticle.visible = false;
      }
    }
  }

  if (isStartModalOpen()) {
    if (!isARSession) {
      introOrbitAngle += rawDt * 0.22;
      camera.position.set(Math.cos(introOrbitAngle) * 9.5, 5.2, Math.sin(introOrbitAngle) * 9.5);
      camera.lookAt(0, 0, 0);
    }
    renderer.render(scene, camera);
    renderPipView();
    return;
  }

  if (isPaused) {
    renderer.render(scene, camera);
    renderPipView();
    return;
  }

  currentGame?.update?.(rawDt);

  TWEEN.update();

  if (!isARSession && controls.enabled) controls.update();
  const didSplitRender = currentGame?.renderSplitScreen?.(renderer, scene);
  if (!didSplitRender) {
    renderer.render(scene, camera);
  }
  renderPipView();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => {
    setupRulesUI();
    init();
  });
} else {
  setupRulesUI();
  init();
}
