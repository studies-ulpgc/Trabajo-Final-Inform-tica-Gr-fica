import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { ARButton } from "three/examples/jsm/webxr/ARButton.js";
import * as TWEEN from "@tweenjs/tween.js";
import {
  initPhysics,
  updatePhysics,
  getCueBallContacts,
  removeRigidBody,
  AmmoLib
} from "./physics.js";
import { buildTable, POCKETS, POCKET_RADIUS, TABLE_WIDTH, TABLE_DEPTH } from "./table.js";
import { spawnBalls, balls, cueBall, BALL_RADIUS } from "./balls.js";
import {
  initCue,
  updateCue,
  aimAngle,
  setAimAngle,
  startCharge,
  releaseShot,
  cancelCharge,
  isCharging,
  isShooting,
  getChargePower,
  applyRemoteChargeAndShot,
  setRemotePower,
} from "./cue.js";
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
  gameState,
  resetGameState,
  saveTurnSnapshot,
  rewindLastShot,
  registerBallPocketed,
  registerFirstBallHit,
  evaluateTurnEnd,
  getRemainingCount,
  surrenderGame,
} from "./rules.js";
import {
  initAudioSystem,
  playBallCollisionSound,
  playPocketSound,
  playApplauseSound,
  playAwwSound,
  playVictoryFanfare,
  startIntroMusic,
  stopIntroMusic,
  cycleSoundMode,
} from "./audio.js";
import { isBotTurn, triggerBotTurn } from "./bot.js";

let scene, camera, renderer, controls;
export const worldGroup = new THREE.Group();

const clock = new THREE.Clock();
let cameraMode = 1;
let pipCamera = null;
let pipRenderer = null;
let pipMode = 0; // 0 = Oculto, 1 = Cenital, 2 = Desde la Bola
let pipRotated = false;
let cenitalVertical = false;
let wasMoving = false;
let keysPressed = {};
let touchTurboActive = false;
let touchAimDir = 0;
let touchBrakeActive = false;
let isTouchDevice = "ontouchstart" in window || navigator.maxTouchPoints > 0;
let confettiParticles = [];
let victoryOrbitAngle = 0;
let lastCollisionSoundTime = 0;
let lastSentAimAngle = null;
let lastSentAimPower = null;
let lastSentTurbo = null;
let lastSentAimDir = 0;
let lastSentCharging = false;
let lastSentBraking = false;
let lastSentAimFast = false;
let lastBallSyncTime = 0;
let lastAimSendTime = 0;
let remoteTargetAimAngle = null;

let introOrbitAngle = 0;
let isPaused = false;
let lastPocketPos = new THREE.Vector3();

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

const BALL_HEX = {
  1: "#f5b800", 2: "#1d4ed8", 3: "#dc2626", 4: "#581c87",
  5: "#f97316", 6: "#15803d", 7: "#7f1d1d", 8: "#111111",
};

const DIFF_LABELS = {
  easy: "Fácil",
  medium: "Medio",
  hard: "Difícil",
};

function canLocalPlayerAct() {
  if (gameState.gameOver || isPaused || isStartModalOpen()) return false;
  if (isARSession && !arPlaced) return false;
  if (isBotTurn()) return false;
  if (onlineState.active && (!onlineState.connected || gameState.turn !== onlineState.playerNum)) {
    return false;
  }
  return true;
}

function canUseTurbo() {
  if (gameState.gameOver || isPaused || isStartModalOpen()) return false;
  if (isARSession && !arPlaced) return false;
  if (gameState.mode === "bot") return true;
  if (onlineState.active && (!onlineState.connected || gameState.turn !== onlineState.playerNum)) {
    return false;
  }
  return true;
}

function updateMobileControlsVisibility() {
  const panel = document.getElementById("mobile-controls");
  if (!panel) return;

  // Lo mostramos en dispositivos táctiles o siempre que estemos en sesión AR en móvil
  const showPanel = (isTouchDevice || isARSession) && !isStartModalOpen() && !gameState.gameOver && (!isARSession || arPlaced);
  panel.classList.toggle("hidden", !showPanel);

  if (!showPanel) return;

  const canAct = canLocalPlayerAct();
  const isClientOnline = onlineState.active && !onlineState.isHost;
  const stopped = isClientOnline
    ? (!onlineState.remoteMoving && !isShooting)
    : (areAllBallsStopped() && !isShooting);

  // El Turbo solo se permite si es tu turno (o en práctica / vs bot cuando es tu turno)
  const turboBtn = document.getElementById("btn-touch-turbo");
  if (turboBtn) {
    turboBtn.classList.toggle("hidden", !canUseTurbo());
    turboBtn.classList.toggle("active", touchTurboActive);
  }

  // Apuntar y disparar solo cuando las bolas están quietas y es tu turno
  const aimPad = document.getElementById("mobile-aim-pad");
  const shootBtn = document.getElementById("btn-touch-shoot");
  const brakeBtn = document.getElementById("btn-touch-brake");
  const cancelBtn = document.getElementById("btn-touch-cancel");

  const canShootNow = canAct && stopped && !isShooting;
  if (aimPad) aimPad.style.visibility = canShootNow ? "visible" : "hidden";
  if (shootBtn) {
    shootBtn.style.visibility = canShootNow || isCharging ? "visible" : "hidden";
    shootBtn.classList.toggle("charging", isCharging);
    shootBtn.textContent = isCharging ? "SOLTAR" : "🎱 TIRO";
  }
  if (brakeBtn) brakeBtn.classList.toggle("hidden", !isCharging);
  if (cancelBtn) cancelBtn.classList.toggle("hidden", !isCharging);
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
  const lampLight = new THREE.DirectionalLight(0xfff5e4, 1.25);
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
  // Construimos todo dentro de worldGroup para poder escalarlo y moverlo en AR
  buildTable(worldGroup);
  worldGroup.traverse((child) => {
    if (child.isMesh) child.receiveShadow = true;
  });
  spawnBalls(worldGroup);
  initCue(worldGroup);

  setupWebXR();
  setupControls();
  resetGameState("pvp");
  saveTurnSnapshot();
  updateHUD("Turno: Jugador 1 (Mesa abierta)");
  setCameraMode(1);

  window.addEventListener("resize", () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  // WebXR requiere setAnimationLoop en lugar de requestAnimationFrame
  renderer.setAnimationLoop(animate);
}

function setupWebXR() {
  // Retícula de suelo/mesa (igual que en los apuntes de clase)
  const ringGeo = new THREE.RingGeometry(0.12, 0.17, 32).rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide });
  reticle = new THREE.Mesh(ringGeo, ringMat);
  reticle.matrixAutoUpdate = false;
  reticle.visible = false;
  scene.add(reticle);

  // Banner guía para AR
  arHintEl = document.createElement("div");
  arHintEl.className = "ar-hint-banner hidden";
  arHintEl.textContent = "Apunta al suelo o a una mesa y toca la pantalla para colocar el billar";
  document.body.appendChild(arHintEl);

  // Botón WebXR AR con Hit-Test y DOM Overlay (mantiene el HUD HTML visible en móvil)
  const arBtn = ARButton.createButton(renderer, {
    requiredFeatures: ["hit-test"],
    optionalFeatures: ["dom-overlay"],
    domOverlay: { root: document.body },
  });
  document.body.appendChild(arBtn);

  // Controlador XR para evento "select" (toque en pantalla AR o gatillo en gafas)
  arController = renderer.xr.getController(0);
  arController.addEventListener("select", onXRSelect);
  scene.add(arController);

  renderer.xr.addEventListener("sessionstart", () => {
    isARSession = true;
    arPlaced = false;
    scene.background = null; // Fondo transparente -> se ve el mundo real
    controls.enabled = false;

    // Ocultamos la mesa hasta que el usuario elija dónde colocarla
    worldGroup.visible = false;
    worldGroup.scale.setScalar(AR_SCALES[currentScaleIdx].value);

    // Ajustamos visibilidad de botones HUD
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

    // Restauramos escena, cámara y viewport de escritorio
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

  // Si aún no hemos colocado la mesa y la retícula detecta superficie, la anclamos ahí
  if (!arPlaced && reticle && reticle.visible) {
    worldGroup.position.setFromMatrixPosition(reticle.matrix);

    // Orientamos la mesa mirando hacia el jugador en el plano horizontal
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

function restartMatch(newMode = gameState.mode, newDiff = gameState.botDifficulty) {
  stopIntroMusic();
  isPaused = false;
  document.getElementById("pause-modal")?.classList.add("hidden");

  confettiParticles.forEach((p) => worldGroup.remove(p.mesh));
  confettiParticles = [];
  balls.forEach((b) => {
    removeRigidBody(b);
    worldGroup.remove(b);
  });

  wasMoving = false;
  resetGameState(newMode, newDiff);
  spawnBalls(worldGroup);
  saveTurnSnapshot();
  setAimAngle(0);

  document.getElementById("gameover-modal").classList.add("hidden");
  const startModal = document.getElementById("start-modal");
  if (startModal) startModal.classList.add("hidden");

  updateHUD(
    newMode === "practice"
      ? "Modo Práctica libre"
      : "Turno: Jugador 1 (Mesa abierta)"
  );
  if (!isARSession) setCameraMode(1);
}

function updateHUD(customBanner = null) {
  const isPractice = gameState.mode === "practice";
  const isBot = gameState.mode === "bot";

  document.getElementById("card-p2").classList.toggle("hidden", isPractice);
  document.getElementById("btn-rewind").classList.toggle("hidden", !isPractice);
  document.getElementById("btn-surrender").classList.toggle("hidden", isPractice);

  const p1Card = document.getElementById("card-p1");
  const p2Card = document.getElementById("card-p2");
  p1Card.classList.toggle("active", isPractice || gameState.turn === 1);
  p2Card.classList.toggle("active", !isPractice && gameState.turn === 2);

  const isOnline = onlineState.active;
  document.getElementById("name-p1").textContent = isPractice
    ? "Práctica"
    : isOnline
      ? (onlineState.playerNum === 1 ? "Tú (J1)" : "Rival (J1)")
      : "Jugador 1";

  const nameP2 = document.getElementById("name-p2");
  if (nameP2) {
    nameP2.textContent = isBot
      ? `Bot (${DIFF_LABELS[gameState.botDifficulty] || "Medio"})`
      : isOnline
        ? (onlineState.playerNum === 2 ? "Tú (J2)" : "Rival (J2)")
        : "Jugador 2";
  }

  const updatePlayerBadge = (player) => {
    const badge = document.getElementById(`badge-p${player}`);
    const sub = document.getElementById(`sub-p${player}`);
    const grp = gameState.groups[player];
    const rem = getRemainingCount(player);

    badge.className = "group-badge";
    if (isPractice) {
      badge.classList.add("open");
      badge.textContent = "";
      sub.textContent = `Metidas: ${gameState.allPocketed.length} / 14`;
      return;
    }

    if (!grp) {
      badge.classList.add("open");
      badge.textContent = "?";
      sub.textContent = "Mesa abierta";
    } else if (rem === 0) {
      badge.classList.add("eight");
      badge.textContent = "8";
      sub.textContent = "¡A por la Bola 8!";
    } else if (grp === "solid") {
      badge.classList.add("solid");
      badge.textContent = "";
      sub.textContent = `Lisas · ${rem} rest.`;
    } else {
      badge.classList.add("stripe");
      badge.textContent = "";
      sub.textContent = `Rayadas · ${rem} rest.`;
    }
  };

  updatePlayerBadge(1);
  if (!isPractice) updatePlayerBadge(2);

  if (customBanner) {
    let bannerText = customBanner;
    if (isBot) {
      bannerText = bannerText.replace("Jugador 2", "Bot");
    }
    document.getElementById("turn-banner").textContent = bannerText;
  }

  document.getElementById("pocketed-count").textContent = gameState.allPocketed.length;
  const listEl = document.getElementById("pocketed-list");
  if (gameState.allPocketed.length === 0) {
    listEl.innerHTML = `<span class="empty-msg">Aún no ha caído ninguna bola</span>`;
  } else {
    listEl.innerHTML = gameState.allPocketed
      .map((num) => {
        const isStripe = num > 8;
        const baseColor = BALL_HEX[isStripe ? num - 8 : num] || "#111";
        const bg = isStripe
          ? `linear-gradient(180deg, #f8fafc 22%, ${baseColor} 23%, ${baseColor} 77%, #f8fafc 78%)`
          : baseColor;
        return `<div class="mini-ball" style="background:${bg}"><span>${num}</span></div>`;
      })
      .join("");
  }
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

function playEarlyEightAnimation(pocketPos, result) {
  if (gameState.mode === "bot" && result.winner === 1) {
    playVictoryFanfare();
    playApplauseSound();
    playVictoryAnimation(result);
    return;
  }

  playAwwSound();

  const ringGeo = new THREE.RingGeometry(0.15, 0.28, 32);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xef4444,
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.set(pocketPos.x, 0.04, pocketPos.z);
  worldGroup.add(ring);

  new TWEEN.Tween(ring.scale)
    .to({ x: 6, y: 6, z: 6 }, 700)
    .easing(TWEEN.Easing.Quadratic.Out)
    .start();
  new TWEEN.Tween(ringMat)
    .to({ opacity: 0 }, 700)
    .onComplete(() => worldGroup.remove(ring))
    .start();

  // En AR no movemos la cámara del usuario para evitar mareos
  if (isARSession) {
    setTimeout(() => showGameOverModal(result, "💥"), 650);
    return;
  }

  controls.enabled = false;
  const camTarget = new THREE.Vector3(pocketPos.x * 0.6, 3.2, pocketPos.z * 0.6 + 2.6);
  new TWEEN.Tween(camera.position)
    .to({ x: camTarget.x, y: camTarget.y, z: camTarget.z }, 500)
    .easing(TWEEN.Easing.Cubic.Out)
    .onUpdate(() => {
      camera.position.x += (Math.random() - 0.5) * 0.14;
      camera.position.y += (Math.random() - 0.5) * 0.14;
      camera.lookAt(pocketPos);
    })
    .onComplete(() => showGameOverModal(result, "💥"))
    .start();
}

function playVictoryAnimation(result) {
  const colors = result.winner === 1 ? [0x0ea5e9, 0x38bdf8, 0xfacc15] : [0xf43f5e, 0xfb7185, 0xfacc15];
  const geo = new THREE.BoxGeometry(0.12, 0.02, 0.08);

  for (let i = 0; i < 90; i++) {
    const mat = new THREE.MeshBasicMaterial({ color: colors[i % colors.length] });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(
      (Math.random() - 0.5) * TABLE_WIDTH,
      2.5 + Math.random() * 4,
      (Math.random() - 0.5) * TABLE_DEPTH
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
  const isBot = gameState.mode === "bot";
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

function getShotCameraCoords() {
  const dist = 3.5;
  const targetPos = new THREE.Vector3(
    cueBall.position.x - Math.cos(aimAngle) * dist,
    1.75,
    cueBall.position.z - Math.sin(aimAngle) * dist
  );
  const lookAtPos = new THREE.Vector3(
    cueBall.position.x + Math.cos(aimAngle) * 1.8,
    0.1,
    cueBall.position.z + Math.sin(aimAngle) * 1.8
  );
  return { targetPos, lookAtPos };
}

function setCameraMode(mode) {
  if (isARSession) return; // En AR manda el dispositivo físico del usuario

  cameraMode = mode;
  document.getElementById("btn-cam-1").classList.toggle("active", mode === 1);
  document.getElementById("btn-cam-2").classList.toggle("active", mode === 2);
  document.getElementById("btn-cam-3").classList.toggle("active", mode === 3);

  if (mode === 1 && cueBall) {
    controls.enabled = false;
    const { targetPos, lookAtPos } = getShotCameraCoords();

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
  } else {
    controls.enableRotate = true;
    controls.enablePan = true;
    controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.PAN,
    };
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

function setupControls() {
  // --- Controles táctiles ---
  const bindAimBtn = (id, dir) => {
    const btn = document.getElementById(id);
    if (!btn) return;
    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!canLocalPlayerAct() || !areAllBallsStopped() || isShooting) return;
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

  const shootBtn = document.getElementById("btn-touch-shoot");
  if (shootBtn) {
    shootBtn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (canLocalPlayerAct() && areAllBallsStopped() && !isCharging && !isShooting) {
        saveTurnSnapshot();
        startCharge();
      }
    });
    const handleShootRelease = (e) => {
      e.stopPropagation();
      if (isCharging && canLocalPlayerAct()) {
        touchBrakeActive = false;
        releaseShot();
      }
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
    touchBrakeActive = false;
    cancelCharge();
  });

  document.getElementById("btn-touch-turbo")?.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
    if (!canUseTurbo()) return;
    touchTurboActive = !touchTurboActive;
  });

  const startModal = document.getElementById("start-modal");
  if (startModal) {
    startModal.addEventListener("pointerdown", () => startIntroMusic(), { once: true });
  }

  const togglePause = () => {
    if (isStartModalOpen() || gameState.gameOver) return;
    isPaused = !isPaused;
    document.getElementById("pause-modal")?.classList.toggle("hidden", !isPaused);
  };

  window.addEventListener("keydown", (e) => {
    if (e.code === "Escape") {
      togglePause();
      return;
    }
    if (isPaused) return;
    keysPressed[e.code] = true;

    if (
      e.code === "Space" &&
      areAllBallsStopped() &&
      !isCharging &&
      !isShooting &&
      !gameState.gameOver &&
      canLocalPlayerAct() &&
      !isStartModalOpen()
    ) {
      e.preventDefault();
      saveTurnSnapshot();
      startCharge();
    }
    if (e.key === "1") setCameraMode(1);
    if (e.key === "2") setCameraMode(2);
    if (e.key === "3") setCameraMode(3);
  });

  window.addEventListener("keyup", (e) => {
    keysPressed[e.code] = false;
    if (e.code === "Space" && isCharging && canLocalPlayerAct()) {
      releaseShot();
    }
  });

  document.getElementById("btn-pause")?.addEventListener("click", togglePause);
  document.getElementById("btn-resume")?.addEventListener("click", () => {
    isPaused = false;
    document.getElementById("pause-modal")?.classList.add("hidden");
  });
  document.getElementById("btn-pause-restart")?.addEventListener("click", () => {
    restartMatch(gameState.mode, gameState.botDifficulty);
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

  // Botones AR
  document.getElementById("btn-ar-scale")?.addEventListener("click", cycleARScale);
  document.getElementById("btn-ar-place")?.addEventListener("click", enableARRelocate);

  document.getElementById("btn-pocketed-toggle").addEventListener("click", () => {
    document.getElementById("pocketed-panel").classList.toggle("hidden");
  });
  document.getElementById("btn-help").addEventListener("click", () => {
    document.getElementById("help-modal").classList.remove("hidden");
  });
  document.getElementById("btn-close-help").addEventListener("click", () => {
    document.getElementById("help-modal").classList.add("hidden");
  });

  document.getElementById("btn-mode-practice")?.addEventListener("click", () => {
    disconnectOnline();
    restartMatch("practice");
  });
  document.getElementById("btn-mode-pvp")?.addEventListener("click", () => {
    disconnectOnline();
    restartMatch("pvp");
  });
  document.querySelectorAll(".diff-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      disconnectOnline();
      restartMatch("bot", btn.dataset.diff);
    });
  });

  document.getElementById("btn-rewind").addEventListener("click", () => {
    if (areAllBallsStopped() && rewindLastShot()) {
      updateHUD("Tiro rebobinado ⏪");
    }
  });
  document.getElementById("btn-surrender").addEventListener("click", () => {
    if (gameState.gameOver) return;
    if (gameState.mode === "bot") {
      const res = {
        event: "win",
        winner: 2,
        reason: "Jugador 1 se ha rendido ante el Bot",
      };
      gameState.gameOver = true;
      gameState.winner = 2;
      updateHUD(res.reason);
      playAwwSound();
      showGameOverModal(res, "☠️");
      return;
    }

    if (onlineState.active) {
      const loser = onlineState.playerNum;
      const winner = loser === 1 ? 2 : 1;
      const reason = `Jugador ${loser} se ha rendido`;
      gameState.gameOver = true;
      gameState.winner = winner;
      const res = { event: "win", winner, reason };

      sendOnlineMessage({ type: "surrender", winner, reason });
      updateHUD(reason);
      playAwwSound();
      showGameOverModal(res, "☠️");
      return;
    }

    const res = surrenderGame();
    if (res) {
      updateHUD(res.reason);
      playVictoryFanfare();
      playApplauseSound();
      playVictoryAnimation(res);
    }
  });

  document.getElementById("btn-play-again").addEventListener("click", () => {
    if (onlineState.active) sendOnlineMessage({ type: "restart" });
    restartMatch(gameState.mode, gameState.botDifficulty);
  });
  document.getElementById("btn-toggle-practice").addEventListener("click", () => {
    if (onlineState.active) disconnectOnline();
    if (startModal) {
      document.getElementById("gameover-modal").classList.add("hidden");
      startModal.classList.remove("hidden");
      startIntroMusic();
    } else {
      restartMatch("practice");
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
      restartMatch("pvp");
      updateHUD(isHost ? "¡Rival conectado! Tu turno (J1)" : "¡Conectado! Turno del Jugador 1");
    },
    onMessage: (msg) => {
      if (msg.type === "aim") {
        remoteTargetAimAngle = msg.angle;
        setRemotePower(msg.power || 0);
      } else if (msg.type === "request_sync" && onlineState.isHost) {
        sendOnlineMessage({
          type: "sync_balls",
          balls: balls.map((b) => ({
            x: b.position.x,
            y: b.position.y,
            z: b.position.z,
            qx: b.quaternion.x,
            qy: b.quaternion.y,
            qz: b.quaternion.z,
            qw: b.quaternion.w,
            pocketed: b.userData.ballInfo.pocketed,
          })),
        });
        sendOnlineMessage({
          type: "sync_state",
          state: {
            turn: gameState.turn,
            groups: gameState.groups,
            allPocketed: gameState.allPocketed,
            gameOver: gameState.gameOver,
            winner: gameState.winner,
          },
          banner: `Turno: Jugador ${gameState.turn}`,
        });
      } else if (msg.type === "shot") {
        onlineState.remoteAimDir = 0;
        remoteTargetAimAngle = null;
        setRemotePower(0);
        if (onlineState.isHost) {
          saveTurnSnapshot();
          sendOnlineMessage({ type: "moving", active: true });
        }
        applyRemoteChargeAndShot(msg.angle, msg.power);
      } else if (msg.type === "sync_balls" && !onlineState.isHost) {
        msg.balls.forEach((bData, idx) => {
          const b = balls[idx];
          if (!b) return;
          const wasPocketed = b.userData.ballInfo.pocketed;
          b.userData.ballInfo.pocketed = bData.pocketed;

          if (!wasPocketed && bData.pocketed) {
            b.userData.netTargetPos = null;
            playPocketSound();
            new TWEEN.Tween(b.scale)
              .to({ x: 0.2, y: 0.2, z: 0.2 }, 250)
              .onComplete(() => {
                b.visible = false;
                b.scale.set(1, 1, 1);
              })
              .start();
            return;
          }

          if (bData.pocketed) {
            b.visible = false;
            return;
          }

          b.visible = true;
          if (b.userData.pocketTweens) {
            b.userData.pocketTweens.forEach((tw) => tw.stop());
            b.userData.pocketTweens = null;
          }
          b.scale.set(1, 1, 1);

          if (msg.final) {
            b.userData.netTargetPos = null;
            b.userData.netTargetQuat = null;
            b.position.set(bData.x, bData.y, bData.z);
            if (bData.qx !== undefined) {
              b.quaternion.set(bData.qx, bData.qy, bData.qz, bData.qw);
            }
            const body = b.userData.physicsBody;
            const t = new AmmoLib.btTransform();
            t.setIdentity();
            t.setOrigin(new AmmoLib.btVector3(bData.x, bData.y, bData.z));
            if (bData.qx !== undefined) {
              t.setRotation(new AmmoLib.btQuaternion(bData.qx, bData.qy, bData.qz, bData.qw));
            }
            body.setWorldTransform(t);
            body.setLinearVelocity(new AmmoLib.btVector3(0, 0, 0));
            body.setAngularVelocity(new AmmoLib.btVector3(0, 0, 0));
          } else {
            if (!b.userData.netTargetPos) b.userData.netTargetPos = new THREE.Vector3();
            b.userData.netTargetPos.set(bData.x, bData.y, bData.z);
            if (bData.qx !== undefined) {
              if (!b.userData.netTargetQuat) b.userData.netTargetQuat = new THREE.Quaternion();
              b.userData.netTargetQuat.set(bData.qx, bData.qy, bData.qz, bData.qw);
            }
          }
        });
      } else if (msg.type === "sync_state" && !onlineState.isHost) {
        onlineState.remoteMoving = false;
        wasMoving = false;
        setRemotePower(0);
        balls.forEach((b) => {
          const body = b.userData.physicsBody;
          if (body) {
            body.setLinearVelocity(new AmmoLib.btVector3(0, 0, 0));
            body.setAngularVelocity(new AmmoLib.btVector3(0, 0, 0));
          }
        });
        Object.assign(gameState, msg.state);
        if (!isARSession && cameraMode === 1 && !gameState.gameOver) {
          setCameraMode(1);
        }
        updateHUD(msg.banner);
        if (msg.announcement) showWiiAnnouncement(msg.announcement);
        if (msg.result?.event === "win") playVictoryAnimation(msg.result);
        if (msg.result?.event === "early_eight_loss") showGameOverModal(msg.result, "💥");
      } else if (msg.type === "restart") {
        restartMatch("pvp");
      } else if (msg.type === "surrender") {
        gameState.gameOver = true;
        gameState.winner = msg.winner;
        const res = { event: "win", winner: msg.winner, reason: msg.reason };
        updateHUD(msg.reason);
        playVictoryFanfare();
        playApplauseSound();
        playVictoryAnimation(res);
      }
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

  // Si alguien abre la web con ?room=XXXX, se une automáticamente
  const roomFromUrl = getRoomFromURL();
  if (roomFromUrl) {
    joinOnlineRoom(roomFromUrl);
  }
}

function areAllBallsStopped() {
  for (const ball of balls) {
    if (ball.userData.ballInfo.pocketed) continue;
    const vel = ball.userData.physicsBody.getLinearVelocity();
    if (vel.length() > 0.04) return false;
  }
  return true;
}

function findFreeSpot(preferredX = -2.5, preferredZ = 0) {
  const minClearance = BALL_RADIUS * 2.6;
  const isSpotFree = (x, z) => {
    for (const b of balls) {
      if (b.userData.ballInfo.pocketed) continue;
      if (Math.hypot(b.position.x - x, b.position.z - z) < minClearance) return false;
    }
    return true;
  };

  if (isSpotFree(preferredX, preferredZ)) return new THREE.Vector3(preferredX, BALL_RADIUS, preferredZ);

  const candidateX = [-2.5, -2.0, -3.0, -1.5, -3.5, 0, 1.5, 2.5];
  const candidateZ = [0, 0.5, -0.5, 1.0, -1.0, 1.5, -1.5];

  for (const x of candidateX) {
    for (const z of candidateZ) {
      if (isSpotFree(x, z)) return new THREE.Vector3(x, BALL_RADIUS, z);
    }
  }
  return new THREE.Vector3(0, BALL_RADIUS, 0);
}

function checkBallCollisionsAudio() {
  const now = performance.now();
  const threshold = BALL_RADIUS * 2.08;

  for (let i = 0; i < balls.length; i++) {
    const b1 = balls[i];
    if (b1.userData.ballInfo.pocketed) continue;
    for (let j = i + 1; j < balls.length; j++) {
      const b2 = balls[j];
      if (b2.userData.ballInfo.pocketed) continue;

      const dist = b1.position.distanceTo(b2.position);
      if (dist <= threshold) {
        if (now - lastCollisionSoundTime >= 45) {
          const v1 = b1.userData.physicsBody.getLinearVelocity();
          const v2 = b2.userData.physicsBody.getLinearVelocity();
          const relSpeed = Math.hypot(v1.x() - v2.x(), v1.z() - v2.z());
          if (relSpeed > 0.35) {
            playBallCollisionSound(Math.min(1, relSpeed / 5));
            lastCollisionSoundTime = now;
          }
        }
      }
    }
  }
}

function checkOutOfBounds() {
  const limitX = TABLE_WIDTH / 2 + 0.35;
  const limitZ = TABLE_DEPTH / 2 + 0.35;

  balls.forEach((ball) => {
    if (ball.userData.ballInfo.pocketed) return;
    if (
      Math.abs(ball.position.x) > limitX ||
      Math.abs(ball.position.z) > limitZ ||
      ball.position.y < -0.2
    ) {
      const safePos = findFreeSpot(ball === cueBall ? -2.5 : 0, 0);
      ball.position.copy(safePos);
      ball.visible = true;
      ball.scale.set(1, 1, 1);

      const body = ball.userData.physicsBody;
      const t = new AmmoLib.btTransform();
      t.setIdentity();
      t.setOrigin(new AmmoLib.btVector3(safePos.x, safePos.y, safePos.z));
      body.setWorldTransform(t);
      body.setLinearVelocity(new AmmoLib.btVector3(0, 0, 0));
      body.setAngularVelocity(new AmmoLib.btVector3(0, 0, 0));
      body.activate();
    }
  });
}

function checkPockets() {
  balls.forEach((ball) => {
    if (ball.userData.ballInfo.pocketed) return;
    for (const pocket of POCKETS) {
      const dx = ball.position.x - pocket.x;
      const dz = ball.position.z - pocket.z;
      if (Math.hypot(dx, dz) < POCKET_RADIUS) {
        ball.userData.ballInfo.pocketed = true;
        lastPocketPos.copy(pocket);
        registerBallPocketed(ball);
        playPocketSound();

        const body = ball.userData.physicsBody;
        const t = new AmmoLib.btTransform();
        t.setIdentity();
        t.setOrigin(new AmmoLib.btVector3(0, -10, 0));
        body.setWorldTransform(t);
        body.setLinearVelocity(new AmmoLib.btVector3(0, 0, 0));
        body.setAngularVelocity(new AmmoLib.btVector3(0, 0, 0));

        const posTween = new TWEEN.Tween(ball.position)
          .to({ x: pocket.x, y: -0.45, z: pocket.z }, 320)
          .easing(TWEEN.Easing.Quadratic.In)
          .start();

        const scaleTween = new TWEEN.Tween(ball.scale)
          .to({ x: 0.2, y: 0.2, z: 0.2 }, 320)
          .easing(TWEEN.Easing.Quadratic.In)
          .onComplete(() => {
            if (ball.userData.ballInfo.pocketed) ball.visible = false;
            ball.scale.set(1, 1, 1);
          })
          .start();

        ball.userData.pocketTweens = [posTween, scaleTween];
      }
    }
  });
}

function respawnCueBallIfPocketed() {
  if (!cueBall || !cueBall.userData.ballInfo.pocketed) return;

  if (cueBall.userData.pocketTweens) {
    cueBall.userData.pocketTweens.forEach((tw) => tw.stop());
    cueBall.userData.pocketTweens = null;
  }

  const freePos = findFreeSpot(-2.5, 0);
  cueBall.userData.ballInfo.pocketed = false;
  cueBall.scale.set(1, 1, 1);
  cueBall.position.copy(freePos);
  cueBall.visible = true;

  const body = cueBall.userData.physicsBody;
  const t = new AmmoLib.btTransform();
  t.setIdentity();
  t.setOrigin(new AmmoLib.btVector3(freePos.x, freePos.y, freePos.z));
  body.setWorldTransform(t);
  body.setLinearVelocity(new AmmoLib.btVector3(0, 0, 0));
  body.setAngularVelocity(new AmmoLib.btVector3(0, 0, 0));
  body.activate();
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
  if (labelEl) {
    labelEl.textContent = pipMode === 1 ? "Vista Cenital" : "Vista Bola Blanca";
  }

  const winW = window.innerWidth;
  const winH = window.innerHeight;
  const isPortrait = winH > winW;

  const isVerticalPip = pipMode === 1 && pipRotated;
  const aspect = isVerticalPip ? 10 / 16 : 16 / 10;
  let pipW, pipH;

  if (isPortrait) {
    // En horizontal recupera su tamaño grande de antes; en vertical es más estrecho y compacto
    pipW = isVerticalPip ? 86 : Math.round(Math.min(winW * 0.40, 154));
    pipH = Math.round(pipW / aspect);
  } else {
    pipW = isVerticalPip ? 145 : Math.round(Math.min(winW * 0.24, 260));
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

  // Ajustamos tamaño del renderer secundario solo si ha cambiado
  const currentSize = pipRenderer.getSize(new THREE.Vector2());
  if (currentSize.x !== pipW || currentSize.y !== pipH) {
    pipRenderer.setSize(pipW, pipH, false);
  }

  worldGroup.updateMatrixWorld(true);
  pipCamera.aspect = pipW / pipH;
  pipCamera.updateProjectionMatrix();

  if (pipMode === 1) {
    const fovRad = THREE.MathUtils.degToRad(pipCamera.fov);
    const tableSpanX = pipRotated ? TABLE_DEPTH + 1.4 : TABLE_WIDTH + 1.6;
    const tableSpanZ = pipRotated ? TABLE_WIDTH + 1.6 : TABLE_DEPTH + 1.4;

    const distV = (tableSpanZ / 2) / Math.tan(fovRad / 2);
    const distH = (tableSpanX / 2) / (Math.tan(fovRad / 2) * pipCamera.aspect);
    const localHeight = Math.max(distV, distH);

    const localCamPos = new THREE.Vector3(0, localHeight, 0);
    const localLookAt = new THREE.Vector3(0, 0, 0);
    const localUp = pipRotated ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, -1);

    pipCamera.position.copy(localCamPos).applyMatrix4(worldGroup.matrixWorld);
    const worldLookAt = localLookAt.clone().applyMatrix4(worldGroup.matrixWorld);
    const worldUp = localUp.clone().transformDirection(worldGroup.matrixWorld);

    pipCamera.up.copy(worldUp);
    pipCamera.lookAt(worldLookAt);
  } else if (pipMode === 2 && cueBall) {
    pipCamera.up.set(0, 1, 0);
    const backDist = 1.65;
    const localCamPos = new THREE.Vector3(
      cueBall.position.x - Math.cos(aimAngle) * backDist,
      0.85,
      cueBall.position.z - Math.sin(aimAngle) * backDist
    );
    const localLookAt = new THREE.Vector3(
      cueBall.position.x + Math.cos(aimAngle) * 2.2,
      0.15,
      cueBall.position.z + Math.sin(aimAngle) * 2.2
    );

    pipCamera.position.copy(localCamPos).applyMatrix4(worldGroup.matrixWorld);
    const worldLookAt = localLookAt.clone().applyMatrix4(worldGroup.matrixWorld);
    pipCamera.lookAt(worldLookAt);
  }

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

  if (!canUseTurbo()) {
    touchTurboActive = false;
  }
  const localTurbo = canUseTurbo() && (!!keysPressed["Enter"] || touchTurboActive);
  const isTurbo = onlineState.active
    ? (gameState.turn === onlineState.playerNum ? localTurbo : onlineState.remoteTurbo)
    : localTurbo;
  const dt = isTurbo ? rawDt * 2.5 : rawDt;
  const isClientOnline = onlineState.active && !onlineState.isHost;
  const stopped = isClientOnline
    ? (!onlineState.remoteMoving && !isShooting)
    : (areAllBallsStopped() && !isShooting);

  const localAimDir =
    !isShooting && canLocalPlayerAct()
      ? (keysPressed["ArrowLeft"] || touchAimDir === -1 ? -1 : keysPressed["ArrowRight"] || touchAimDir === 1 ? 1 : 0)
      : 0;
  const localAimFast = !!(keysPressed["ShiftLeft"] || keysPressed["ShiftRight"] || touchAimDir !== 0);
  const localBraking = !!(keysPressed["ArrowDown"] || touchBrakeActive);

  if (onlineState.active && onlineState.connected && gameState.turn === onlineState.playerNum) {
    if (localTurbo !== lastSentTurbo) {
      lastSentTurbo = localTurbo;
      sendOnlineMessage({ type: "turbo", active: localTurbo });
    }
    if (localAimDir !== lastSentAimDir || localAimFast !== lastSentAimFast) {
      lastSentAimDir = localAimDir;
      lastSentAimFast = localAimFast;
      sendOnlineMessage({
        type: "aim_input",
        dir: localAimDir,
        fast: localAimFast,
        angle: aimAngle,
        power: isCharging ? getChargePower() : 0,
      });
    }
    if (isCharging !== lastSentCharging || localBraking !== lastSentBraking) {
      lastSentCharging = isCharging;
      lastSentBraking = localBraking;
      sendOnlineMessage({
        type: "charge_input",
        charging: isCharging,
        braking: localBraking,
        angle: aimAngle,
        power: isCharging ? getChargePower() : 0,
      });
    }
    if (stopped && !isShooting) {
      const curPow = isCharging ? getChargePower() : 0;
      const nowAim = performance.now();
      const roundedAngle = Math.round(aimAngle * 1000) / 1000;
      if ((roundedAngle !== lastSentAimAngle || curPow !== lastSentAimPower) && nowAim - lastAimSendTime >= 60) {
        lastSentAimAngle = roundedAngle;
        lastSentAimPower = curPow;
        lastAimSendTime = nowAim;
        sendOnlineMessage({ type: "aim", angle: aimAngle, power: curPow });
      }
    }
  }

  // Movimiento local del taco
  if (localAimDir !== 0) {
    const turnSpeed = localAimFast ? 1.85 : 1.1;
    setAimAngle(aimAngle + localAimDir * turnSpeed * dt);
  }

  const simSteps = !stopped && isTurbo ? 4 : 1;
  if (!isClientOnline) {
    for (let s = 0; s < simSteps; s++) {
      updatePhysics(rawDt);

      for (const ballNumber of getCueBallContacts()) {
        registerFirstBallHit(ballNumber);
      }
      checkPockets();
      checkOutOfBounds();
      checkBallCollisionsAudio();

      if (!isARSession && !areAllBallsStopped() && cameraMode === 1 && cueBall && !cueBall.userData.ballInfo.pocketed) {
        const followPos = new THREE.Vector3(
          cueBall.position.x - Math.cos(aimAngle) * 4.5,
          3.4,
          cueBall.position.z - Math.sin(aimAngle) * 4.5
        );
        camera.position.lerp(followPos, 0.08);
        controls.target.lerp(cueBall.position, 0.15);
        camera.lookAt(controls.target);
      }

      if (areAllBallsStopped()) break;
    }
  } else {
    // Interpolación suave sin ejecutar física duplicada (mantiene 60 FPS en móvil y rotación natural)
    const alpha = 1 - Math.exp(-55 * rawDt);
    for (const b of balls) {
      if (b.userData.ballInfo.pocketed) continue;
      if (b.userData.netTargetPos) {
        b.position.lerp(b.userData.netTargetPos, alpha);
      }
      if (b.userData.netTargetQuat) {
        b.quaternion.slerp(b.userData.netTargetQuat, alpha);
      }
    }

    if (!isARSession && onlineState.remoteMoving && cameraMode === 1 && cueBall && !cueBall.userData.ballInfo.pocketed) {
      const followPos = new THREE.Vector3(
        cueBall.position.x - Math.cos(aimAngle) * 4.5,
        3.4,
        cueBall.position.z - Math.sin(aimAngle) * 4.5
      );
      camera.position.lerp(followPos, 0.08);
      controls.target.lerp(cueBall.position, 0.15);
      camera.lookAt(controls.target);
    }
  }

  if (onlineState.active && onlineState.isHost && !stopped) {
    sendOnlineMessage({ type: "moving", active: true });
    const now = performance.now();
    if (now - lastBallSyncTime >= 25) {
      lastBallSyncTime = now;
      sendOnlineMessage({
        type: "sync_balls",
        balls: balls.map((b) => ({
          x: b.position.x,
          y: b.position.y,
          z: b.position.z,
          qx: b.quaternion.x,
          qy: b.quaternion.y,
          qz: b.quaternion.z,
          qw: b.quaternion.w,
          pocketed: b.userData.ballInfo.pocketed,
        })),
      });
    }
  }

  if (stopped && wasMoving) {
    wasMoving = false;
    respawnCueBallIfPocketed();

    if (!onlineState.active || onlineState.isHost) {
      const result = evaluateTurnEnd(findFreeSpot);
      if (result) {
        updateHUD(result.message || result.reason);

        if (result.event === "assigned") {
          const isBot = gameState.mode === "bot" && result.player === 2;
          const pName = isBot ? "BOT IA" : `JUGADOR ${result.player}`;
          const isSolid = result.assignedGroup === "solid";
          showWiiAnnouncement({
            title: `${pName}: ${isSolid ? "LISAS" : "RAYADAS"}`,
            sub: isSolid ? "Bolas 1 a 7" : "Bolas 9 a 15",
            type: isSolid ? "solid" : "stripe",
            badgeText: isSolid ? "1" : "9",
          });
          playApplauseSound();
        } else if (result.event === "keep_turn") {
          playApplauseSound();
        } else if (result.event === "foul") {
          showWiiAnnouncement({
            title: result.foulTitle,
            sub: result.foulSub,
            type: "foul",
          });
          playAwwSound();
        } else if (result.event === "switch_turn") {
          playAwwSound();
        } else if (result.event === "early_eight_loss") {
          playEarlyEightAnimation(lastPocketPos, result);
        } else if (result.event === "win") {
          playVictoryFanfare();
          playApplauseSound();
          playVictoryAnimation(result);
        }
      }

      if (onlineState.active && onlineState.isHost) {
        sendOnlineMessage({
          type: "sync_balls",
          final: true,
          balls: balls.map((b) => ({
            x: b.position.x,
            y: b.position.y,
            z: b.position.z,
            qx: b.quaternion.x,
            qy: b.quaternion.y,
            qz: b.quaternion.z,
            qw: b.quaternion.w,
            pocketed: b.userData.ballInfo.pocketed,
          })),
        });
        sendOnlineMessage({
          type: "sync_state",
          state: {
            turn: gameState.turn,
            groups: gameState.groups,
            allPocketed: gameState.allPocketed,
            gameOver: gameState.gameOver,
            winner: gameState.winner,
          },
          banner: result?.message || result?.reason || `Turno: Jugador ${gameState.turn}`,
          result,
        });
        sendOnlineMessage({ type: "moving", active: false });
      }
    }

    if (!isARSession && cameraMode === 1 && !gameState.gameOver) {
      setCameraMode(1);
    }
  } else if (!stopped) {
    wasMoving = true;
  }

  if (stopped && !isShooting && !gameState.gameOver && isBotTurn()) {
    triggerBotTurn((msg) => updateHUD(msg));
  }

  if (!isARSession && stopped && !isShooting && !gameState.gameOver) {
    if (cameraMode === 1 && cueBall) {
      const { targetPos, lookAtPos } = getShotCameraCoords();
      camera.position.lerp(targetPos, 0.22);
      controls.target.lerp(lookAtPos, 0.25);
      camera.lookAt(controls.target);
    }
  }

  if (gameState.gameOver && gameState.winner && confettiParticles.length > 0) {
    if (!isARSession) {
      victoryOrbitAngle += rawDt * 0.4;
      camera.position.set(Math.cos(victoryOrbitAngle) * 9, 6.5, Math.sin(victoryOrbitAngle) * 9);
      camera.lookAt(0, 0, 0);
    }

    confettiParticles.forEach((p) => {
      p.mesh.position.y += p.vy * rawDt;
      p.mesh.rotation.x += p.rotSpeed * rawDt;
      p.mesh.rotation.y += p.rotSpeed * rawDt;
      if (p.mesh.position.y < 0.05) p.mesh.position.y = 5.5;
    });
  }

  TWEEN.update();
  if (onlineState.active && gameState.turn !== onlineState.playerNum && !isShooting) {
    if (onlineState.remoteAimDir !== 0) {
      const remoteSpeed = onlineState.remoteAimFast ? 1.85 : 1.1;
      setAimAngle(aimAngle + onlineState.remoteAimDir * remoteSpeed * dt);
    } else if (remoteTargetAimAngle !== null) {
      // Camino más corto (-PI a PI) para evitar giros de 360 grados
      let diff = (remoteTargetAimAngle - aimAngle) % (Math.PI * 2);
      if (diff > Math.PI) diff -= Math.PI * 2;
      if (diff < -Math.PI) diff += Math.PI * 2;

      if (Math.abs(diff) < 0.003) {
        setAimAngle(remoteTargetAimAngle);
      } else {
        setAimAngle(aimAngle + diff * (1 - Math.exp(-25 * rawDt)));
      }
    }
  } else {
    remoteTargetAimAngle = null;
  }
  updateCue(dt, stopped && !gameState.gameOver, !!(keysPressed["ArrowDown"] || touchBrakeActive));
  updateMobileControlsVisibility();

  if (!isARSession && controls.enabled) controls.update();
  renderer.render(scene, camera);
  renderPipView();

  const session = renderer.xr.getSession();
  if (session && arPlaced && canLocalPlayerAct() && !isShooting) {
    for (const source of session.inputSources) {
      if (source.gamepad && source.gamepad.axes.length >= 3) {
        const axisX = source.gamepad.axes[2] || source.gamepad.axes[0] || 0;
        if (Math.abs(axisX) > 0.15) {
          setAimAngle(aimAngle + axisX * 1.5 * dt);
        }
      }
    }
  }
}

init();