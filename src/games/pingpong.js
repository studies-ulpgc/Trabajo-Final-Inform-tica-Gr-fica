import * as THREE from "three";
import { createRigidBody, updatePhysics, AmmoLib } from "../physics.js";
import { onlineState, sendOnlineMessage } from "../online.js";
import {
  bindSplitUI,
  resetSplitState,
  isSplitActive,
  updateSplitOverlay,
  hideSplitOverlay,
  renderSplitView,
  getSplitPointerTarget,
  splitState,
} from "../splitScreen.js";
import {
  playPingPongTableBounceSound,
  playPingPongPaddleHitSound,
  playApplauseSound,
  playAwwSound,
  playVictoryFanfare,
  stopIntroMusic,
} from "../audio.js";

const TABLE_WIDTH = 4.2;
const TABLE_DEPTH = 8.4;
const NET_HEIGHT = 0.34;
const BALL_RADIUS = 0.10;
const PADDLE_RADIUS = 0.36;
const GRAVITY = 9.8;

function getWinScore() {
  return ctx?.getActiveRules?.().targetScore || 5;
}

const DIFF_SETTINGS = {
  easy: { trackSpeed: 5.0, errorXY: 0.34, returnSpeed: 6.4 },
  medium: { trackSpeed: 8.2, errorXY: 0.16, returnSpeed: 7.8 },
  hard: { trackSpeed: 12.5, errorXY: 0.04, returnSpeed: 9.2 },
};

const DIFF_LABELS = {
  easy: "Fácil",
  medium: "Medio",
  hard: "Difícil",
};

let ctx = null;
let mode = "pvp"; // "practice" | "pvp" | "bot"
let botDifficulty = "medium";
let scores = { 1: 0, 2: 0 };
let rallyCount = 0;
let bestRally = 0;
let gameOver = false;
let winner = null;

let server = 1; // 1 | 2
let waitingForServe = true;
let serveIndicator = null;
let pointCooldown = 0;

let tableGroup = null;
let ballMesh = null;
let paddle1 = null;
let paddle2 = null;

// Posiciones de palas (X: izq/der, Y: altura, Z: profundidad asistida)
const p1Pos = new THREE.Vector3(0, 0.72, TABLE_DEPTH / 2 + 0.25);
const p2Pos = new THREE.Vector3(0, 0.72, -(TABLE_DEPTH / 2 + 0.25));
const p1Prev = p1Pos.clone();
const p2Prev = p2Pos.clone();
const p1Vel = new THREE.Vector3();
const p2Vel = new THREE.Vector3();

// Estado de peloteo
let lastHitter = 1;
let bouncesOnP1 = 0;
let bouncesOnP2 = 0;
let lastBounceTime = 0;
let lastHitTime = 0;
let rallyTime = 0;
let victoryOrbitAngle = 0;

// Online
const remoteBallTarget = new THREE.Vector3(0, 0.75, TABLE_DEPTH / 2 - 0.3);
const remoteP1Target = p1Pos.clone();
const remoteP2Target = p2Pos.clone();
let lastNetSendTime = 0;
let lastPaddleSendTime = 0;

// Punteros / ratón / táctil
const ndc = new THREE.Vector2();
const activePointers = new Map();
let pointerListenersBound = false;

function clampPaddleXY(x, y) {
  return {
    x: THREE.MathUtils.clamp(x, -TABLE_WIDTH / 2 - 0.45, TABLE_WIDTH / 2 + 0.45),
    y: THREE.MathUtils.clamp(y, 0.26, 1.55),
  };
}

function getAssistedZ(player, currentZ) {
  const readyZ = player === 1 ? TABLE_DEPTH / 2 + 0.25 : -(TABLE_DEPTH / 2 + 0.25);
  if (!ballMesh || waitingForServe) return readyZ;

  const body = ballMesh.userData.physicsBody;
  const vel = body ? body.getLinearVelocity() : null;
  const vz = vel ? vel.z() : 0;

  let targetZ = readyZ;
  if (player === 1 && ballMesh.position.z > 0.6 && vz > 0) {
    targetZ = THREE.MathUtils.clamp(ballMesh.position.z + 0.16, TABLE_DEPTH / 2 - 0.75, TABLE_DEPTH / 2 + 0.85);
  } else if (player === 2 && ballMesh.position.z < -0.6 && vz < 0) {
    targetZ = THREE.MathUtils.clamp(ballMesh.position.z - 0.16, -(TABLE_DEPTH / 2 + 0.85), -(TABLE_DEPTH / 2 - 0.75));
  }
  return THREE.MathUtils.lerp(currentZ, targetZ, 0.18);
}

function mapPointerToXY(clientX, clientY, player, customNdcX = null, customNdcY = null, rotated180 = false) {
  if (!ctx?.renderer) return null;
  const rect = ctx.renderer.domElement.getBoundingClientRect();
  ndc.x = customNdcX !== null ? customNdcX : ((clientX - rect.left) / rect.width) * 2 - 1;
  ndc.y = customNdcY !== null ? customNdcY : -((clientY - rect.top) / rect.height) * 2 + 1;

  // En horizontal cara a cara (J2 rotado 180°), invertimos X e Y para que su lado sea natural
  const effectiveX = rotated180 ? -ndc.x : ndc.x;
  const effectiveY = rotated180 ? -ndc.y : ndc.y;

  // Si mira desde el lado J2 (online guest o split P2), invertir X en el mundo
  const invertX = player === 2 && ((onlineState.active && onlineState.playerNum === 2) || isSplitActive(isLocalPvp(), ctx));
  const x = (invertX ? -effectiveX : effectiveX) * (TABLE_WIDTH / 2 + 0.45);
  const y = 0.78 + effectiveY * 0.58;
  return clampPaddleXY(x, y);
}

function isLocalPvp() {
  return mode === "pvp" && !onlineState.active;
}

function getSplitPose(player, camMode, cenitalRot = false) {
  const sign = player === 2 ? -1 : 1;
  if (camMode === 2) {
    return {
      pos: new THREE.Vector3(0, 12.2, 0.15),
      target: new THREE.Vector3(0, 0, 0),
      up: cenitalRot
        ? new THREE.Vector3(player === 1 ? 1 : -1, 0, 0)
        : new THREE.Vector3(0, 0, player === 1 ? -1 : 1),
    };
  }
  if (camMode === 3) {
    const yaw = (player === 1 ? splitState.orbitYawP1 : splitState.orbitYawP2) + (player === 2 ? Math.PI : 0);
    const pitch = player === 1 ? splitState.orbitPitchP1 : splitState.orbitPitchP2;
    const dist = 9.2;
    return {
      pos: new THREE.Vector3(
        Math.sin(yaw) * Math.cos(pitch) * dist,
        Math.sin(pitch) * dist,
        Math.cos(yaw) * Math.cos(pitch) * dist
      ),
      target: new THREE.Vector3(0, 0.2, 0),
    };
  }
  const isPortraitMobile = window.innerHeight > window.innerWidth && window.innerWidth <= 900;
  return {
    pos: new THREE.Vector3(
      0,
      isPortraitMobile ? 3.55 : 2.85,
      sign * (TABLE_DEPTH / 2 + (isPortraitMobile ? 5.2 : 3.65))
    ),
    target: new THREE.Vector3(0, 0.25, -sign * 0.8),
  };
}

function canUsePointer() {
  if (!ctx || gameOver || ctx.getIsPaused() || ctx.isStartModalOpen()) return false;
  if (ctx.getIsARSession() && !ctx.getArPlaced()) return false;
  return true;
}

function onPointerDown(e) {
  if (e.pointerType === "mouse") return;
  if (!canUsePointer()) return;
  if (e.target !== ctx.renderer.domElement) return;

  // Tocar saca si está esperando saque
  if (waitingForServe) {
    const canServe =
      !onlineState.active
        ? (mode !== "bot" || server === 1)
        : (server === onlineState.playerNum);
    if (canServe) {
      triggerServe();
    }
  }

  let player, mapped;
  if (isSplitActive(isLocalPvp(), ctx)) {
    const rect = ctx.renderer.domElement.getBoundingClientRect();
    const target = getSplitPointerTarget(e.clientX, e.clientY, rect, ctx);
    player = target.player;
    mapped = mapPointerToXY(e.clientX, e.clientY, player, target.ndcX, target.ndcY, target.rotated180);
  } else {
    player = onlineState.active
      ? onlineState.playerNum
      : mode === "pvp"
        ? (e.clientY > window.innerHeight * 0.5 ? 1 : 2)
        : 1;
    mapped = mapPointerToXY(e.clientX, e.clientY, player);
  }
  if (!mapped) return;
  activePointers.set(e.pointerId, { player, x: mapped.x, y: mapped.y });
}

function onPointerMove(e) {
  if (e.pointerType === "mouse") return;
  if (!canUsePointer()) return;

  const entry = activePointers.get(e.pointerId);
  if (entry) {
    let mapped;
    if (isSplitActive(isLocalPvp(), ctx)) {
      const rect = ctx.renderer.domElement.getBoundingClientRect();
      const target = getSplitPointerTarget(e.clientX, e.clientY, rect, ctx);
      mapped = mapPointerToXY(e.clientX, e.clientY, entry.player, target.ndcX, target.ndcY, target.rotated180);
    } else {
      mapped = mapPointerToXY(e.clientX, e.clientY, entry.player);
    }
    if (mapped) {
      entry.x = mapped.x;
      entry.y = mapped.y;
    }
  }
}

function onPointerUp(e) {
  activePointers.delete(e.pointerId);
}

function bindPointerListeners() {
  if (pointerListenersBound || !ctx?.renderer) return;
  const dom = ctx.renderer.domElement;
  dom.addEventListener("pointerdown", onPointerDown);
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerUp);
  pointerListenersBound = true;
}

function unbindPointerListeners() {
  if (!pointerListenersBound || !ctx?.renderer) return;
  const dom = ctx.renderer.domElement;
  dom.removeEventListener("pointerdown", onPointerDown);
  window.removeEventListener("pointermove", onPointerMove);
  window.removeEventListener("pointerup", onPointerUp);
  window.removeEventListener("pointercancel", onPointerUp);
  activePointers.clear();
  pointerListenersBound = false;
}

function createPingPongTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 1024;
  const c = canvas.getContext("2d");

  c.fillStyle = "#0f5132";
  c.fillRect(0, 0, 512, 1024);

  // Líneas blancas reglamentarias
  c.strokeStyle = "#f8fafc";
  c.lineWidth = 10;
  c.strokeRect(14, 14, 484, 996);

  // Línea central divisoria de dobles
  c.lineWidth = 5;
  c.beginPath();
  c.moveTo(256, 14);
  c.lineTo(256, 1010);
  c.stroke();

  // Línea bajo la red
  c.strokeStyle = "rgba(255,255,255,0.45)";
  c.beginPath();
  c.moveTo(14, 512);
  c.lineTo(498, 512);
  c.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function buildPingPongTable(parent) {
  tableGroup = new THREE.Group();

  // Superficie (Y = 0)
  const surfMat = new THREE.MeshStandardMaterial({
    map: createPingPongTexture(),
    roughness: 0.8,
    metalness: 0,
  });
  const surfGeo = new THREE.BoxGeometry(TABLE_WIDTH, 0.28, TABLE_DEPTH);
  const surfMesh = new THREE.Mesh(surfGeo, surfMat);
  surfMesh.receiveShadow = true;
  createRigidBody(
    surfMesh,
    new AmmoLib.btBoxShape(new AmmoLib.btVector3(TABLE_WIDTH / 2, 0.14, TABLE_DEPTH / 2)),
    0,
    new THREE.Vector3(0, -0.14, 0),
    null,
    { restitution: 0.88, friction: 0.12, rollingFriction: 0.02 }
  );
  tableGroup.add(surfMesh);

  // Red central con collider
  const netMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    transparent: true,
    opacity: 0.72,
    roughness: 0.7,
  });
  const netMesh = new THREE.Mesh(
    new THREE.BoxGeometry(TABLE_WIDTH + 0.2, NET_HEIGHT, 0.04),
    netMat
  );
  netMesh.castShadow = true;
  createRigidBody(
    netMesh,
    new AmmoLib.btBoxShape(new AmmoLib.btVector3((TABLE_WIDTH + 0.2) / 2, NET_HEIGHT / 2, 0.02)),
    0,
    new THREE.Vector3(0, NET_HEIGHT / 2, 0),
    null,
    { restitution: 0.32, friction: 0.2 }
  );
  tableGroup.add(netMesh);

  // Cinta blanca superior de la red y postes laterales
  const tape = new THREE.Mesh(
    new THREE.BoxGeometry(TABLE_WIDTH + 0.22, 0.035, 0.05),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3 })
  );
  tape.position.set(0, NET_HEIGHT, 0);
  tableGroup.add(tape);

  const postGeo = new THREE.CylinderGeometry(0.03, 0.03, NET_HEIGHT + 0.06, 12);
  const postMat = new THREE.MeshStandardMaterial({ color: 0x1e293b });
  const leftPost = new THREE.Mesh(postGeo, postMat);
  leftPost.position.set(-TABLE_WIDTH / 2 - 0.1, (NET_HEIGHT + 0.06) / 2, 0);
  const rightPost = leftPost.clone();
  rightPost.position.x = TABLE_WIDTH / 2 + 0.1;
  tableGroup.add(leftPost, rightPost);

  // Indicador visual de saque (anillo luminoso en el campo del sacador)
  const ringGeo = new THREE.RingGeometry(0.24, 0.32, 32);
  ringGeo.rotateX(-Math.PI / 2);
  serveIndicator = new THREE.Mesh(
    ringGeo,
    new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide, transparent: true, opacity: 0.9 })
  );
  serveIndicator.position.set(0, 0.02, TABLE_DEPTH / 2 - 0.3);
  tableGroup.add(serveIndicator);

  parent.add(tableGroup);
}

function createPaddleMesh(colorHex) {
  const group = new THREE.Group();

  const bladeGeo = new THREE.CylinderGeometry(PADDLE_RADIUS, PADDLE_RADIUS, 0.04, 28);
  bladeGeo.rotateX(Math.PI / 2);
  const bladeMat = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.4 });
  const blade = new THREE.Mesh(bladeGeo, bladeMat);
  blade.castShadow = true;
  group.add(blade);

  const handleGeo = new THREE.CylinderGeometry(0.045, 0.055, 0.28, 12);
  const handleMat = new THREE.MeshStandardMaterial({ color: 0xd9a066, roughness: 0.5 });
  const handle = new THREE.Mesh(handleGeo, handleMat);
  handle.position.y = -PADDLE_RADIUS - 0.10;
  handle.castShadow = true;
  group.add(handle);

  return group;
}

function createBall(parent) {
  const geo = new THREE.SphereGeometry(BALL_RADIUS, 24, 24);
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.22,
    metalness: 0.05,
  });
  ballMesh = new THREE.Mesh(geo, mat);
  ballMesh.castShadow = true;
  ballMesh.receiveShadow = true;

  const shape = new AmmoLib.btSphereShape(BALL_RADIUS);
  const body = createRigidBody(
    ballMesh,
    shape,
    0.035,
    new THREE.Vector3(0, 0.75, TABLE_DEPTH / 2 - 0.35),
    null,
    {
      restitution: 0.90,
      friction: 0.1,
      rollingFriction: 0.02,
      damping: { linear: 0.02, angular: 0.08 },
    }
  );
  body.setGravity(new AmmoLib.btVector3(0, 0, 0));
  parent.add(ballMesh);
}

function setupServe(srv) {
  server = srv;
  waitingForServe = true;
  bouncesOnP1 = 0;
  bouncesOnP2 = 0;
  rallyTime = 0;
  lastHitter = srv;

  const z = srv === 1 ? TABLE_DEPTH / 2 - 0.35 : -(TABLE_DEPTH / 2 - 0.35);
  const x = srv === 1 ? p1Pos.x : p2Pos.x;

  if (serveIndicator) {
    serveIndicator.visible = true;
    serveIndicator.position.set(x, 0.02, z);
    serveIndicator.material.color.setHex(srv === 1 ? 0x38bdf8 : 0xf43f5e);
  }

  if (ballMesh) {
    ballMesh.position.set(x, 0.72, z);
    const body = ballMesh.userData.physicsBody;
    if (body) {
      const t = new AmmoLib.btTransform();
      t.setIdentity();
      t.setOrigin(new AmmoLib.btVector3(x, 0.72, z));
      body.setWorldTransform(t);
      body.setGravity(new AmmoLib.btVector3(0, 0, 0));
      body.setLinearVelocity(new AmmoLib.btVector3(0, 0, 0));
      body.setAngularVelocity(new AmmoLib.btVector3(0, 0, 0));
      body.activate();
    }
  }
}

function triggerServe() {
  if (!waitingForServe || !ballMesh || gameOver) return;

  if (onlineState.active && !onlineState.isHost) {
    if (server === onlineState.playerNum) {
      sendOnlineMessage({ type: "pp_serve" });
    }
    return;
  }

  waitingForServe = false;
  if (serveIndicator) serveIndicator.visible = false;

  lastHitter = server;
  bouncesOnP1 = 0;
  bouncesOnP2 = 0;
  rallyTime = 0;

  const body = ballMesh.userData.physicsBody;
  if (!body) return;

  const sx = server === 1 ? p1Pos.x : p2Pos.x;
  const sz = server === 1 ? TABLE_DEPTH / 2 - 0.35 : -(TABLE_DEPTH / 2 - 0.35);
  ballMesh.position.set(sx, 0.72, sz);
  const t = new AmmoLib.btTransform();
  t.setIdentity();
  t.setOrigin(new AmmoLib.btVector3(sx, 0.72, sz));
  body.setWorldTransform(t);

  // Saque limpio con un bote en campo rival
  const dirZ = server === 1 ? -1 : 1;
  const targetX = THREE.MathUtils.clamp(-sx * 0.45 + (Math.random() - 0.5) * 0.8, -1.3, 1.3);
  const vx = (targetX - sx) * 0.9;
  const vy = 3.2;
  const vz = dirZ * 7.4;

  body.setGravity(new AmmoLib.btVector3(0, -GRAVITY, 0));
  body.setLinearVelocity(new AmmoLib.btVector3(vx, vy, vz));
  body.activate();
  playPingPongPaddleHitSound(0.7);
}

function checkPaddleHit(player, paddlePos, paddleVel) {
  if (!ballMesh || waitingForServe) return;
  const now = performance.now();
  if (now - lastHitTime < 180) return;

  const body = ballMesh.userData.physicsBody;
  if (!body) return;
  const vel = body.getLinearVelocity();

  // Solo golpear si la pelota viene hacia este jugador
  if (player === 1 && vel.z() <= 0) return;
  if (player === 2 && vel.z() >= 0) return;

  const dz = Math.abs(ballMesh.position.z - paddlePos.z);
  const dxy = Math.hypot(ballMesh.position.x - paddlePos.x, ballMesh.position.y - paddlePos.y);

  if (dz < 0.28 && dxy < PADDLE_RADIUS + BALL_RADIUS + 0.08) {
    lastHitTime = now;
    lastHitter = player;
    bouncesOnP1 = 0;
    bouncesOnP2 = 0;

    const dirZ = player === 1 ? -1 : 1;
    const fastMult = ctx?.getActiveRules?.().fastSpeed ? 1.18 : 1.0;
    const speedBase = (mode === "bot" && player === 2
      ? (DIFF_SETTINGS[botDifficulty]?.returnSpeed || 7.6)
      : 8.1) * fastMult;

    // La altura Y de la pala regula el arco; el ángulo lateral devuelve siempre hacia el centro/mesa
    const heightRatio = THREE.MathUtils.clamp((paddlePos.y - 0.26) / 1.25, 0, 1);
    const vy = THREE.MathUtils.lerp(4.3, 2.8, heightRatio);
    const hitOffset = THREE.MathUtils.clamp((ballMesh.position.x - paddlePos.x) / (PADDLE_RADIUS + BALL_RADIUS), -1, 1);
    const inwardPull = -ballMesh.position.x * 0.58;
    const rawVx = inwardPull + hitOffset * 2.35 + paddleVel.x * 0.14;
    const vx = THREE.MathUtils.clamp(rawVx, -2.7, 2.7);
    const vz = dirZ * speedBase;

    body.setLinearVelocity(new AmmoLib.btVector3(vx, vy, vz));
    body.activate();
    playPingPongPaddleHitSound(0.85);

    if (mode === "practice") {
      rallyCount += 1;
      if (rallyCount > bestRally) bestRally = rallyCount;
      updateHUD(`Práctica · Peloteo: ${rallyCount} (Récord: ${bestRally})`);
    }
  }
}

function updateKeyboardPaddles(dt) {
  const turboActive =
    !!ctx.keysPressed["Enter"] ||
    !!ctx.keysPressed["ShiftLeft"] ||
    !!ctx.keysPressed["ShiftRight"];
  const speed = turboActive ? 8.8 : 5.4;

  const canP1 = !onlineState.active || onlineState.playerNum === 1;
  if (canP1) {
    let dx = 0;
    if (ctx.keysPressed["KeyA"]) dx -= 1;
    if (ctx.keysPressed["KeyD"]) dx += 1;

    if (mode !== "pvp" || onlineState.active) {
      if (ctx.keysPressed["ArrowLeft"]) dx -= 1;
      if (ctx.keysPressed["ArrowRight"]) dx += 1;
    }

    if (dx !== 0) {
      const next = clampPaddleXY(p1Pos.x + dx * speed * dt, p1Pos.y);
      p1Pos.x = next.x;
    }
  }

  const canP2 =
    (mode === "pvp" && !onlineState.active) ||
    (onlineState.active && onlineState.playerNum === 2);

  if (canP2) {
    let dx = 0;
    if (ctx.keysPressed["ArrowLeft"]) dx -= 1;
    if (ctx.keysPressed["ArrowRight"]) dx += 1;

    if (onlineState.active && onlineState.playerNum === 2) {
      if (ctx.keysPressed["KeyA"]) dx -= 1;
      if (ctx.keysPressed["KeyD"]) dx += 1;
    }

    if (dx !== 0) {
      const next = clampPaddleXY(p2Pos.x + dx * speed * dt, p2Pos.y);
      p2Pos.x = next.x;
    }
  }
}

function updateBotPaddle(dt) {
  if (!ballMesh || gameOver) return;

  if (mode === "practice") {
    // En práctica, el rival solo se mueve lateralmente y devuelve todo siempre
    const targetX = THREE.MathUtils.clamp(ballMesh.position.x, -TABLE_WIDTH / 2, TABLE_WIDTH / 2);
    p2Pos.x = THREE.MathUtils.lerp(p2Pos.x, targetX, Math.min(1, dt * 18));
    p2Pos.y = 0.72;

    const body = ballMesh.userData.physicsBody;
    const vel = body ? body.getLinearVelocity() : null;
    if (vel && vel.z() < 0 && ballMesh.position.z <= -(TABLE_DEPTH / 2 - 0.15)) {
      lastHitter = 2;
      bouncesOnP1 = 0;
      bouncesOnP2 = 0;
      const vx = THREE.MathUtils.clamp(-ballMesh.position.x * 0.75, -2.2, 2.2);
      body.setLinearVelocity(new AmmoLib.btVector3(vx, 3.25, 7.8));
      body.activate();
      playPingPongPaddleHitSound(0.75);
    }
    return;
  }

  if (mode !== "bot") return;
  const cfg = DIFF_SETTINGS[botDifficulty] || DIFF_SETTINGS.medium;

  const targetX = ballMesh.position.x + Math.sin(performance.now() * 0.004) * cfg.errorXY;
  const clamped = clampPaddleXY(targetX, 0.72);

  const dx = clamped.x - p2Pos.x;
  if (Math.abs(dx) > 0.001) {
    const step = Math.min(Math.abs(dx), cfg.trackSpeed * dt);
    p2Pos.x += Math.sign(dx) * step;
  }
  p2Pos.y = 0.72;
}

function awardPoint(scorer, reasonText) {
  if (gameOver || pointCooldown > 0) return;
  pointCooldown = 0.9;

  if (mode === "practice") {
    rallyCount = 0;
    setupServe(1);
    updateHUD(`Práctica · Récord: ${bestRally} (Pulsa Espacio/Toca para sacar)`);
    return;
  }

  scores[scorer] += 1;
  const isBot = mode === "bot" && scorer === 2;
  const scorerLabel = isBot ? "BOT IA" : `JUGADOR ${scorer}`;

  // Saque alterno
  server = server === 1 ? 2 : 1;

  const winPts = getWinScore();
  const suddenDeath = !!ctx?.getActiveRules?.().suddenDeath;
  const hasWon = suddenDeath
    ? scores[scorer] >= 1
    : (scores[scorer] >= winPts && (Math.abs(scores[1] - scores[2]) >= 2 || (scores[1] < winPts - 1 && scores[2] < winPts - 1)));

  if (hasWon) {
    gameOver = true;
    winner = scorer;
    const result = {
      event: "win",
      winner: scorer,
      reason: suddenDeath
        ? `⚡ ¡Muerte Súbita! ${scorerLabel} gana ${scores[1]} - ${scores[2]}`
        : `${scorerLabel} gana ${scores[1]} - ${scores[2]}`,
    };
    updateHUD(result.reason);

    if (onlineState.active && onlineState.isHost) {
      sendOnlineMessage({
        type: "pp_point",
        scorer,
        scores: { ...scores },
        server,
        result,
      });
    }

    if (isBot || (onlineState.active && scorer !== onlineState.playerNum)) {
      playAwwSound();
      ctx.showGameOverModal(result, "☠️");
    } else {
      playVictoryFanfare();
      playApplauseSound();
      ctx.playVictoryAnimation(result, TABLE_WIDTH, TABLE_DEPTH);
    }
    return;
  }

  if (isBot) playAwwSound();
  else playApplauseSound();

  const isSuddenDeathNow = suddenDeath && scores[1] === winPts - 1 && scores[2] === winPts - 1;
  const banner = isSuddenDeathNow
    ? `⚡ ¡MUERTE SÚBITA! (${scores[1]} - ${scores[2]}) · Saque: ${mode === "bot" && server === 2 ? "Bot" : `J${server}`}`
    : `${reasonText} · Saque: ${mode === "bot" && server === 2 ? "Bot" : `J${server}`}`;
  updateHUD(banner);
  ctx.showWiiAnnouncement({
    title: isSuddenDeathNow ? "⚡ ¡MUERTE SÚBITA!" : `PUNTO: ${scorerLabel}`,
    sub: isSuddenDeathNow ? "Punto de oro · El siguiente gana" : `${scores[1]} - ${scores[2]} · Saque J${server}`,
    type: isSuddenDeathNow ? "foul" : scorer === 1 ? "p1" : "p2",
    badgeText: isSuddenDeathNow ? "⚡" : String(scores[scorer]),
  });

  if (onlineState.active && onlineState.isHost) {
    sendOnlineMessage({
      type: "pp_point",
      scorer,
      scores: { ...scores },
      server,
      banner,
    });
  }

  setupServe(server);
}

function checkBouncesAndOut() {
  if (!ballMesh || waitingForServe || gameOver || pointCooldown > 0) return;

  const bx = ballMesh.position.x;
  const by = ballMesh.position.y;
  const bz = ballMesh.position.z;
  const onTableFootprint = Math.abs(bx) <= TABLE_WIDTH / 2 + 0.05 && Math.abs(bz) <= TABLE_DEPTH / 2 + 0.05;

  // Detectar bote sobre la mesa
  const now = performance.now();
  if (onTableFootprint && by <= BALL_RADIUS + 0.045 && now - lastBounceTime > 140) {
    lastBounceTime = now;
    playPingPongTableBounceSound(0.65);

    if (bz > 0) {
      bouncesOnP1 += 1;
      if (lastHitter === 1 && bouncesOnP1 >= 1 && rallyTime > 0.15) {
        // Pelota dio en campo propio sin cruzar o tras dar en red
        awardPoint(2, "Falta de J1");
        return;
      }
      if (bouncesOnP1 >= 2) {
        awardPoint(2, "Doble bote en campo de J1");
        return;
      }
    } else if (bz < 0) {
      if (mode === "practice") return;
      bouncesOnP2 += 1;
      if (lastHitter === 2 && bouncesOnP2 >= 1 && rallyTime > 0.15) {
        awardPoint(1, "Falta de J2");
        return;
      }
      if (bouncesOnP2 >= 2) {
        awardPoint(1, "Doble bote en campo de J2");
        return;
      }
    }
  }

  const body = ballMesh.userData.physicsBody;
  const speed = body ? body.getLinearVelocity().length() : 0;
  const outOfBounds =
    by < -0.35 ||
    Math.abs(bx) > TABLE_WIDTH / 2 + 1.3 ||
    Math.abs(bz) > TABLE_DEPTH / 2 + 1.6 ||
    (rallyTime > 0.7 && speed < 0.28);

  if (outOfBounds) {
    if (mode === "practice") {
      // Si la bola salió por el lado del rival o se frenó en su lado, no romper la racha de J1
      if (bz < 0) {
        lastHitter = 2;
        bouncesOnP1 = 0;
        bouncesOnP2 = 0;
        const body2 = ballMesh.userData.physicsBody;
        if (body2) {
          const t = new AmmoLib.btTransform();
          t.setIdentity();
          t.setOrigin(new AmmoLib.btVector3(0, 0.72, -(TABLE_DEPTH / 2 - 0.35)));
          body2.setWorldTransform(t);
          body2.setLinearVelocity(new AmmoLib.btVector3(0, 3.2, 7.6));
          body2.activate();
        }
        return;
      }
      awardPoint(2, "Fallo en práctica");
      return;
    }
    if (lastHitter === 1) {
      if (bouncesOnP2 >= 1) {
        awardPoint(1, "¡Punto de J1!");
      } else {
        awardPoint(2, "Fuera / Red de J1");
      }
    } else {
      if (bouncesOnP1 >= 1) {
        awardPoint(2, "¡Punto de J2!");
      } else {
        awardPoint(1, "Fuera / Red de J2");
      }
    }
  }
}

function updateHUD(customBanner = null) {
  const isPractice = mode === "practice";
  const isBot = mode === "bot";
  const isOnline = onlineState.active;

  document.getElementById("card-p2")?.classList.toggle("hidden", isPractice);
  document.getElementById("btn-rewind")?.classList.add("hidden");
  document.getElementById("btn-surrender")?.classList.toggle("hidden", isPractice);

  const p1Card = document.getElementById("card-p1");
  const p2Card = document.getElementById("card-p2");
  p1Card?.classList.toggle("active", isPractice || server === 1);
  p2Card?.classList.toggle("active", !isPractice && server === 2);

  const nameP1 = document.getElementById("name-p1");
  if (nameP1) {
    nameP1.textContent = isPractice
      ? "Práctica"
      : isOnline
        ? (onlineState.playerNum === 1 ? "Tú (J1)" : "Rival (J1)")
        : "Jugador 1";
  }

  const nameP2 = document.getElementById("name-p2");
  if (nameP2) {
    nameP2.textContent = isBot
      ? `Bot (${DIFF_LABELS[botDifficulty] || "Medio"})`
      : isOnline
        ? (onlineState.playerNum === 2 ? "Tú (J2)" : "Rival (J2)")
        : "Jugador 2";
  }

  const b1 = document.getElementById("badge-p1");
  const s1 = document.getElementById("sub-p1");
  if (b1) {
    b1.className = "group-badge score-p1";
    b1.textContent = isPractice ? String(rallyCount) : String(scores[1]);
  }
  if (s1) {
    s1.textContent = isPractice ? `Récord: ${bestRally}` : `Puntos · Meta: ${getWinScore()}`;
  }

  const b2 = document.getElementById("badge-p2");
  const s2 = document.getElementById("sub-p2");
  if (b2) {
    b2.className = "group-badge score-p2";
    b2.textContent = String(scores[2]);
  }
  if (s2) {
    s2.textContent = `Puntos · Meta: ${getWinScore()}`;
  }

  if (customBanner) {
    const bannerEl = document.getElementById("turn-banner");
    if (bannerEl) bannerEl.textContent = customBanner;
  }
}

export const pingPongGame = {
  id: "pingpong",
  name: "Ping-Pong",

  init(context) {
    ctx = context;
    mode = "pvp";
    botDifficulty = "medium";
    scores = { 1: 0, 2: 0 };
    rallyCount = 0;
    bestRally = 0;
    gameOver = false;
    winner = null;
    pointCooldown = 0;

    document.querySelector(".pocketed-dropdown-wrapper")?.classList.add("hidden");
    document.getElementById("mobile-controls")?.classList.add("hidden");

    buildPingPongTable(ctx.worldGroup);
    createBall(ctx.worldGroup);
    paddle1 = createPaddleMesh(0x0ea5e9);
    paddle2 = createPaddleMesh(0xf43f5e);
    ctx.worldGroup.add(paddle1, paddle2);

    p1Pos.set(0, 0.72, TABLE_DEPTH / 2 + 0.25);
    p2Pos.set(0, 0.72, -(TABLE_DEPTH / 2 + 0.25));
    paddle1.position.copy(p1Pos);
    paddle2.position.copy(p2Pos);

    setupServe(1);
    resetSplitState();
    bindSplitUI({
      onChange: () => updateSplitOverlay({ enabledForMatch: isLocalPvp(), ctx, keysP1: "WASD", keysP2: "↑ ↓ ← →" }),
      onPause: (p) => ctx.pauseGameBy?.(p),
      onSurrender: (p) => ctx.surrenderGameBy?.(p),
    });
    bindPointerListeners();
    updateHUD("Ping-Pong · Saque: J1 (Pulsa Espacio o Toca)");
    ctx.setCameraMode(1);
  },

  restart(newMode = mode, newDiff = botDifficulty) {
    stopIntroMusic();
    ctx.setPaused(false);
    document.getElementById("pause-modal")?.classList.add("hidden");
    ctx.clearConfettiParticles();

    mode = newMode || "pvp";
    botDifficulty = newDiff || "medium";
    scores = { 1: 0, 2: 0 };
    rallyCount = 0;
    gameOver = false;
    winner = null;
    pointCooldown = 0;

    p1Pos.set(0, 0.72, TABLE_DEPTH / 2 + 0.25);
    p2Pos.set(0, 0.72, -(TABLE_DEPTH / 2 + 0.25));
    activePointers.clear();
    setupServe(1);
    resetSplitState();
    updateSplitOverlay({ enabledForMatch: isLocalPvp(), ctx, keysP1: "WASD", keysP2: "↑ ↓ ← →" });

    document.getElementById("gameover-modal")?.classList.add("hidden");
    document.getElementById("start-modal")?.classList.add("hidden");

    updateHUD(
      mode === "practice"
        ? "Ping-Pong · Práctica (Pulsa Espacio o Toca)"
        : `Ping-Pong · Saque: J1 (Primero a ${getWinScore()})`
    );
    if (!ctx.getIsARSession()) ctx.setCameraMode(1);
  },

  updateHUD,

  getShotCameraCoords() {
    const isP2View = onlineState.active && onlineState.playerNum === 2;
    const sign = isP2View ? -1 : 1;
    const isPortraitMobile = window.innerHeight > window.innerWidth && window.innerWidth <= 900;
    return {
      targetPos: new THREE.Vector3(
        0,
        isPortraitMobile ? 3.5 : 2.75,
        sign * (TABLE_DEPTH / 2 + (isPortraitMobile ? 5.1 : 3.55))
      ),
      lookAtPos: new THREE.Vector3(0, 0.25, -sign * 0.8),
    };
  },

  updatePipCamera(pipCamera, pipMode, pipRotated, labelEl) {
    if (labelEl) {
      labelEl.textContent = pipMode === 1 ? "Vista Cenital" : "Vista Tiro";
    }

    if (pipMode === 1) {
      const fovRad = THREE.MathUtils.degToRad(pipCamera.fov);
      const tableSpanX = pipRotated ? TABLE_DEPTH + 1.2 : TABLE_WIDTH + 1.4;
      const tableSpanZ = pipRotated ? TABLE_WIDTH + 1.4 : TABLE_DEPTH + 1.2;

      const distV = (tableSpanZ / 2) / Math.tan(fovRad / 2);
      const distH = (tableSpanX / 2) / (Math.tan(fovRad / 2) * pipCamera.aspect);
      const localHeight = Math.max(distV, distH);

      const localCamPos = new THREE.Vector3(0, localHeight, 0);
      const localLookAt = new THREE.Vector3(0, 0, 0);
      const isP2View = onlineState.active && onlineState.playerNum === 2;
      const localUp = pipRotated
        ? new THREE.Vector3(isP2View ? -1 : 1, 0, 0)
        : new THREE.Vector3(0, 0, isP2View ? 1 : -1);

      pipCamera.position.copy(localCamPos).applyMatrix4(ctx.worldGroup.matrixWorld);
      pipCamera.up.copy(localUp.clone().transformDirection(ctx.worldGroup.matrixWorld));
      pipCamera.lookAt(localLookAt.clone().applyMatrix4(ctx.worldGroup.matrixWorld));
    } else if (pipMode === 2) {
      pipCamera.up.set(0, 1, 0);
      const { targetPos, lookAtPos } = this.getShotCameraCoords();
      pipCamera.position.copy(targetPos).applyMatrix4(ctx.worldGroup.matrixWorld);
      pipCamera.lookAt(lookAtPos.clone().applyMatrix4(ctx.worldGroup.matrixWorld));
    }
  },

  update(rawDt) {
    document.getElementById("mobile-controls")?.classList.add("hidden");
    updateSplitOverlay({ enabledForMatch: isLocalPvp(), ctx, keysP1: "WASD", keysP2: "↑ ↓ ← →" });

    if (pointCooldown > 0) {
      pointCooldown = Math.max(0, pointCooldown - rawDt);
    }

    if (!gameOver) {
      for (const entry of activePointers.values()) {
        if (entry.player === 1) {
          p1Pos.x = entry.x;
          p1Pos.y = entry.y;
        } else if (entry.player === 2) {
          p2Pos.x = entry.x;
          p2Pos.y = entry.y;
        }
      }

      updateKeyboardPaddles(rawDt);

      const isClientOnline = onlineState.active && !onlineState.isHost;
      if (!isClientOnline) {
        if (waitingForServe && mode === "bot" && server === 2 && pointCooldown <= 0) {
          triggerServe();
        }

        updateBotPaddle(rawDt);

        p1Pos.z = getAssistedZ(1, p1Pos.z);
        p2Pos.z = getAssistedZ(2, p2Pos.z);

        const safeDt = Math.max(rawDt, 0.001);
        p1Vel.subVectors(p1Pos, p1Prev).divideScalar(safeDt);
        p2Vel.subVectors(p2Pos, p2Prev).divideScalar(safeDt);
        p1Prev.copy(p1Pos);
        p2Prev.copy(p2Pos);

        if (paddle1) {
          paddle1.position.copy(p1Pos);
          paddle1.rotation.x = THREE.MathUtils.clamp((p1Pos.y - 0.72) * 0.35, -0.35, 0.35);
        }
        if (paddle2) {
          paddle2.position.copy(p2Pos);
          paddle2.rotation.x = THREE.MathUtils.clamp(-(p2Pos.y - 0.72) * 0.35, -0.35, 0.35);
        }

        if (waitingForServe && ballMesh) {
          const sx = server === 1 ? p1Pos.x : p2Pos.x;
          const sz = server === 1 ? TABLE_DEPTH / 2 - 0.35 : -(TABLE_DEPTH / 2 - 0.35);
          ballMesh.position.set(sx, 0.72, sz);
          const body = ballMesh.userData.physicsBody;
          if (body) {
            const t = new AmmoLib.btTransform();
            t.setIdentity();
            t.setOrigin(new AmmoLib.btVector3(sx, 0.72, sz));
            body.setWorldTransform(t);
          }
          if (serveIndicator) {
            serveIndicator.position.set(sx, 0.02, sz);
            const pulse = 1 + Math.sin(performance.now() * 0.008) * 0.14;
            serveIndicator.scale.set(pulse, pulse, 1);
          }
        } else {
          rallyTime += rawDt;
          updatePhysics(rawDt);
          checkPaddleHit(1, p1Pos, p1Vel);
          checkPaddleHit(2, p2Pos, p2Vel);
          checkBouncesAndOut();
        }

        if (onlineState.active && onlineState.isHost && onlineState.connected && ballMesh) {
          const now = performance.now();
          if (now - lastNetSendTime >= 25) {
            lastNetSendTime = now;
            sendOnlineMessage({
              type: "pp_state",
              bx: ballMesh.position.x,
              by: ballMesh.position.y,
              bz: ballMesh.position.z,
              p1x: p1Pos.x,
              p1y: p1Pos.y,
              p1z: p1Pos.z,
              p2z: p2Pos.z,
              waiting: waitingForServe,
              server,
            });
          }
        }
      } else {
        const now = performance.now();
        if (onlineState.connected && now - lastPaddleSendTime >= 25) {
          lastPaddleSendTime = now;
          sendOnlineMessage({ type: "pp_paddle", x: p2Pos.x, y: p2Pos.y });
        }

        const alpha = 1 - Math.exp(-36 * rawDt);
        p1Pos.lerp(remoteP1Target, alpha);
        p2Pos.z = THREE.MathUtils.lerp(p2Pos.z, remoteP2Target.z, alpha);
        if (paddle1) paddle1.position.copy(p1Pos);
        if (paddle2) paddle2.position.copy(p2Pos);
        if (ballMesh) ballMesh.position.lerp(remoteBallTarget, alpha);
        if (serveIndicator) serveIndicator.visible = waitingForServe;
      }
    }

    const confettiParticles = ctx.getConfettiParticles();
    if (gameOver && winner && confettiParticles.length > 0) {
      if (!ctx.getIsARSession()) {
        victoryOrbitAngle += rawDt * 0.4;
        ctx.camera.position.set(Math.cos(victoryOrbitAngle) * 8.5, 5.8, Math.sin(victoryOrbitAngle) * 8.5);
        ctx.camera.lookAt(0, 0, 0);
      }
      confettiParticles.forEach((p) => {
        p.mesh.position.y += p.vy * rawDt;
        p.mesh.rotation.x += p.rotSpeed * rawDt;
        p.mesh.rotation.y += p.rotSpeed * rawDt;
        if (p.mesh.position.y < 0.05) p.mesh.position.y = 5.0;
      });
    }
  },

  onKeyDown(e) {
    if (e.code === "Space" && waitingForServe && !gameOver && !ctx.isStartModalOpen()) {
      const canServe =
        !onlineState.active
          ? (mode !== "bot" || server === 1)
          : (server === onlineState.playerNum);
      if (canServe) {
        e.preventDefault();
        triggerServe();
      }
    }
  },

  onKeyUp() {},
  canStartTouchAim() { return false; },
  onTouchShootStart() {},
  onTouchShootEnd() {},
  onTouchCancel() {},
  canUseTurbo() { return false; },
  onRewind() {},

  onSurrender(surrenderingPlayer = null) {
    if (gameOver || mode === "practice") return;
    if (mode === "bot") {
      gameOver = true;
      winner = 2;
      const res = { event: "win", winner: 2, reason: "Jugador 1 se ha rendido ante el Bot" };
      updateHUD(res.reason);
      playAwwSound();
      ctx.showGameOverModal(res, "☠️");
      return;
    }

    if (onlineState.active) {
      const loser = onlineState.playerNum;
      const winPlayer = loser === 1 ? 2 : 1;
      const reason = `Jugador ${loser} se ha rendido`;
      gameOver = true;
      winner = winPlayer;
      const res = { event: "win", winner: winPlayer, reason };
      sendOnlineMessage({ type: "surrender", winner: winPlayer, reason });
      updateHUD(reason);
      playAwwSound();
      ctx.showGameOverModal(res, "☠️");
      return;
    }

    const loser = surrenderingPlayer === 2 ? 2 : 1;
    const winPlayer = loser === 1 ? 2 : 1;
    gameOver = true;
    winner = winPlayer;
    const res = { event: "win", winner: winPlayer, reason: `Jugador ${loser} se ha rendido` };
    updateHUD(res.reason);
    playVictoryFanfare();
    playApplauseSound();
    ctx.playVictoryAnimation(res, TABLE_WIDTH, TABLE_DEPTH);
  },

  onOnlineMessage(msg) {
    if (msg.type === "pp_paddle" && onlineState.isHost) {
      const clamped = clampPaddleXY(msg.x, msg.y);
      p2Pos.x = clamped.x;
      p2Pos.y = clamped.y;
    } else if (msg.type === "pp_serve" && onlineState.isHost) {
      if (waitingForServe && server === 2) triggerServe();
    } else if (msg.type === "pp_state" && !onlineState.isHost) {
      remoteBallTarget.set(msg.bx, msg.by, msg.bz);
      remoteP1Target.set(msg.p1x, msg.p1y, msg.p1z);
      remoteP2Target.z = msg.p2z;
      waitingForServe = !!msg.waiting;
      server = msg.server || server;
    } else if (msg.type === "pp_point" && !onlineState.isHost) {
      scores = msg.scores || scores;
      server = msg.server || server;
      if (msg.result?.event === "win") {
        gameOver = true;
        winner = msg.result.winner;
        updateHUD(msg.result.reason);
        if (winner !== onlineState.playerNum) {
          playAwwSound();
          ctx.showGameOverModal(msg.result, "☠️");
        } else {
          playVictoryFanfare();
          playApplauseSound();
          ctx.playVictoryAnimation(msg.result, TABLE_WIDTH, TABLE_DEPTH);
        }
      } else {
        if (msg.scorer === onlineState.playerNum) playApplauseSound();
        else playAwwSound();
        updateHUD(msg.banner);
        ctx.showWiiAnnouncement({
          title: `PUNTO: JUGADOR ${msg.scorer}`,
          sub: `${scores[1]} - ${scores[2]} · Saque J${server}`,
          type: msg.scorer === 1 ? "p1" : "p2",
          badgeText: String(scores[msg.scorer]),
        });
      }
    } else if (msg.type === "restart") {
      this.restart("pvp");
    } else if (msg.type === "surrender") {
      gameOver = true;
      winner = msg.winner;
      const res = { event: "win", winner: msg.winner, reason: msg.reason };
      updateHUD(msg.reason);
      playVictoryFanfare();
      playApplauseSound();
      ctx.playVictoryAnimation(res, TABLE_WIDTH, TABLE_DEPTH);
    }
  },

  isGameOver() { return gameOver; },
  getMode() { return mode; },
  getBotDifficulty() { return botDifficulty; },

  renderSplitScreen(renderer, scene) {
    if (!isSplitActive(isLocalPvp(), ctx)) return false;
    renderSplitView(renderer, scene, ctx, getSplitPose);
    return true;
  },

  destroy() {
    hideSplitOverlay();
    unbindPointerListeners();
    document.querySelector(".pocketed-dropdown-wrapper")?.classList.remove("hidden");
    tableGroup = null;
    serveIndicator = null;
    ballMesh = null;
    paddle1 = null;
    paddle2 = null;
  },
};
