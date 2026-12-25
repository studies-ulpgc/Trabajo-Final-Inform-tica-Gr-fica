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
  playAirHockeyPaddleHitSound,
  playAirHockeyWallBounceSound,
  playAirHockeyGoalHornSound,
  playApplauseSound,
  playAwwSound,
  playVictoryFanfare,
  stopIntroMusic,
} from "../audio.js";

const TABLE_WIDTH = 11.2;
const TABLE_DEPTH = 6.0;
const GOAL_WIDTH = 2.05;
const PUCK_RADIUS = 0.25;
const PUCK_HEIGHT = 0.08;
const PADDLE_RADIUS = 0.40;
const PADDLE_HEIGHT = 0.18;
const MAX_PUCK_SPEED = 11.5;

function getWinScore() {
  return ctx?.getActiveRules?.().targetScore || 5;
}

function getMaxPuckSpeed() {
  if (ctx?.getActiveRules?.().fastSpeed) return 14.5;
  return mode === "practice" ? 10.2 : MAX_PUCK_SPEED;
}

const DIFF_SETTINGS = {
  easy: { speed: 4.5, attackSpeed: 6.2, errorZ: 0.42, reaction: 0.08 },
  medium: { speed: 7.2, attackSpeed: 9.5, errorZ: 0.18, reaction: 0.16 },
  hard: { speed: 10.5, attackSpeed: 13.5, errorZ: 0.04, reaction: 0.28 },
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
let goalCooldown = 0;

let tableGroup = null;
let puckMesh = null;
let paddle1 = null;
let paddle2 = null;

// Posiciones objetivo y velocidades de las mazas
const p1Pos = new THREE.Vector3(-TABLE_WIDTH / 2 + 0.85, PADDLE_HEIGHT / 2, 0);
const p2Pos = new THREE.Vector3(TABLE_WIDTH / 2 - 0.85, PADDLE_HEIGHT / 2, 0);
const p1Prev = p1Pos.clone();
const p2Prev = p2Pos.clone();
const p1Vel = new THREE.Vector3();
const p2Vel = new THREE.Vector3();

// Estado online
const remotePuckTarget = new THREE.Vector3();
const remoteP1Target = p1Pos.clone();
const remoteP2Target = p2Pos.clone();
let lastNetSendTime = 0;
let lastPaddleSendTime = 0;
let lastHitSoundTime = 0;
let lastWallSoundTime = 0;
let prevPuckVx = 0;
let prevPuckVz = 0;
let cornerStuckTime = 0;
let aiRetreatTimer = 0;
let victoryOrbitAngle = 0;

// Raycasting y punteros táctiles/ratón
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const tablePlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const invWorldMatrix = new THREE.Matrix4();
const activePointers = new Map(); // pointerId -> { player: 1 | 2, x, z }
let pointerListenersBound = false;

function clampPaddlePos(player, x, z) {
  const marginX = PADDLE_RADIUS + 0.08;
  const marginZ = PADDLE_RADIUS + 0.14;
  const maxZ = TABLE_DEPTH / 2 - marginZ;

  let minX, maxX;
  if (player === 1) {
    minX = -TABLE_WIDTH / 2 + marginX;
    maxX = -PADDLE_RADIUS - 0.04;
  } else {
    minX = PADDLE_RADIUS + 0.04;
    maxX = TABLE_WIDTH / 2 - marginX;
  }

  return {
    x: THREE.MathUtils.clamp(x, minX, maxX),
    z: THREE.MathUtils.clamp(z, -maxZ, maxZ),
  };
}

function screenToTableLocal(clientX, clientY, customCam = null, customNdcX = null, customNdcY = null) {
  if (!ctx?.renderer || !ctx?.camera || !ctx?.worldGroup) return null;
  const rect = ctx.renderer.domElement.getBoundingClientRect();
  ndc.x = customNdcX !== null ? customNdcX : ((clientX - rect.left) / rect.width) * 2 - 1;
  ndc.y = customNdcY !== null ? customNdcY : -((clientY - rect.top) / rect.height) * 2 + 1;

  raycaster.setFromCamera(ndc, customCam || ctx.camera);

  // Transformar el rayo al espacio local de worldGroup (soporte AR + rotaciones)
  ctx.worldGroup.updateMatrixWorld(true);
  invWorldMatrix.copy(ctx.worldGroup.matrixWorld).invert();
  const localRay = raycaster.ray.clone().applyMatrix4(invWorldMatrix);

  const hit = new THREE.Vector3();
  if (localRay.intersectPlane(tablePlane, hit)) {
    return hit;
  }
  return null;
}

function isLocalPvp() {
  return mode === "pvp" && !onlineState.active;
}

function getSplitPose(player, camMode, cenitalRot = false) {
  const sign = player === 2 ? 1 : -1;
  if (camMode === 2) {
    return {
      pos: new THREE.Vector3(0, 12.2, 0.15),
      target: new THREE.Vector3(0, 0, 0),
      up: cenitalRot
        ? new THREE.Vector3(0, 0, player === 1 ? -1 : 1)
        : new THREE.Vector3(player === 1 ? 1 : -1, 0, 0),
    };
  }
  if (camMode === 3) {
    const yaw = (player === 1 ? splitState.orbitYawP1 : splitState.orbitYawP2) + (player === 2 ? Math.PI : 0);
    const pitch = player === 1 ? splitState.orbitPitchP1 : splitState.orbitPitchP2;
    const dist = 10.5;
    return {
      pos: new THREE.Vector3(
        -Math.cos(yaw) * Math.cos(pitch) * dist,
        Math.sin(pitch) * dist,
        Math.sin(yaw) * Math.cos(pitch) * dist
      ),
      target: new THREE.Vector3(0, 0, 0),
    };
  }
  return {
    pos: new THREE.Vector3(sign * 10.8, 7.2, 0),
    target: new THREE.Vector3(0, 0, 0),
  };
}

function canUsePointer() {
  if (!ctx || gameOver || ctx.getIsPaused() || ctx.isStartModalOpen()) return false;
  if (ctx.getIsARSession() && !ctx.getArPlaced()) return false;
  // En Libre 3D con ratón izquierdo reservado a rotar cámara, permitimos mover maza con Shift o en Vista 1/2 o táctil
  return true;
}

function resolvePointerPlayer(localX) {
  if (onlineState.active) return onlineState.playerNum;
  if (mode === "practice" || mode === "bot") return 1;
  // En 1 vs 1 Local: mitad izquierda = J1, mitad derecha = J2
  return localX <= 0 ? 1 : 2;
}

function onPointerDown(e) {
  if (e.pointerType === "mouse") return;
  if (!canUsePointer()) return;
  if (e.target !== ctx.renderer.domElement) return;

  let hit, player;
  if (isSplitActive(isLocalPvp(), ctx)) {
    const rect = ctx.renderer.domElement.getBoundingClientRect();
    const target = getSplitPointerTarget(e.clientX, e.clientY, rect, ctx);
    player = target.player;
    hit = screenToTableLocal(e.clientX, e.clientY, target.cam, target.ndcX, target.ndcY);
  } else {
    hit = screenToTableLocal(e.clientX, e.clientY);
    if (!hit) return;
    player = resolvePointerPlayer(hit.x);
  }
  if (!hit) return;

  const clamped = clampPaddlePos(player, hit.x, hit.z);
  activePointers.set(e.pointerId, { player, x: clamped.x, z: clamped.z });
}

function onPointerMove(e) {
  if (e.pointerType === "mouse") return;
  if (!canUsePointer()) return;

  const entry = activePointers.get(e.pointerId);
  if (!entry) return;

  let hit;
  if (isSplitActive(isLocalPvp(), ctx)) {
    const rect = ctx.renderer.domElement.getBoundingClientRect();
    const target = getSplitPointerTarget(e.clientX, e.clientY, rect, ctx);
    hit = screenToTableLocal(e.clientX, e.clientY, target.cam, target.ndcX, target.ndcY);
  } else {
    hit = screenToTableLocal(e.clientX, e.clientY);
  }
  if (!hit) return;

  const clamped = clampPaddlePos(entry.player, hit.x, hit.z);
  entry.x = clamped.x;
  entry.z = clamped.z;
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

function createAirHockeyTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 512;
  const c = canvas.getContext("2d");

  // Superficie blanca hielo con ligero degradado azulado
  const grad = c.createLinearGradient(0, 0, 1024, 512);
  grad.addColorStop(0, "#f0f9ff");
  grad.addColorStop(0.5, "#ffffff");
  grad.addColorStop(1, "#f0f9ff");
  c.fillStyle = grad;
  c.fillRect(0, 0, 1024, 512);

  // Cuadrícula sutil de mesa de aire
  c.strokeStyle = "rgba(186, 230, 253, 0.35)";
  c.lineWidth = 1;
  for (let x = 32; x < 1024; x += 32) {
    c.beginPath();
    c.moveTo(x, 0);
    c.lineTo(x, 512);
    c.stroke();
  }
  for (let y = 32; y < 512; y += 32) {
    c.beginPath();
    c.moveTo(0, y);
    c.lineTo(1024, y);
    c.stroke();
  }

  // Línea central roja
  c.strokeStyle = "#ef4444";
  c.lineWidth = 8;
  c.beginPath();
  c.moveTo(512, 0);
  c.lineTo(512, 512);
  c.stroke();

  // Círculo central azul
  c.strokeStyle = "#0ea5e9";
  c.lineWidth = 6;
  c.beginPath();
  c.arc(512, 256, 78, 0, Math.PI * 2);
  c.stroke();

  c.fillStyle = "#0ea5e9";
  c.beginPath();
  c.arc(512, 256, 10, 0, Math.PI * 2);
  c.fill();

  // Áreas de portería (semicírculos)
  c.strokeStyle = "#0284c7";
  c.lineWidth = 6;
  c.beginPath();
  c.arc(0, 256, 95, -Math.PI / 2, Math.PI / 2);
  c.stroke();

  c.strokeStyle = "#e11d48";
  c.beginPath();
  c.arc(1024, 256, 95, Math.PI / 2, -Math.PI / 2);
  c.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function buildAirHockeyTable(parent) {
  tableGroup = new THREE.Group();

  // 1. Superficie de juego (Y = 0)
  const surfMat = new THREE.MeshStandardMaterial({
    map: createAirHockeyTexture(),
    roughness: 0.8,
    metalness: 0,
  });
  const surfGeo = new THREE.BoxGeometry(TABLE_WIDTH, 0.35, TABLE_DEPTH);
  const surfMesh = new THREE.Mesh(surfGeo, surfMat);
  surfMesh.receiveShadow = true;
  createRigidBody(
    surfMesh,
    new AmmoLib.btBoxShape(new AmmoLib.btVector3(TABLE_WIDTH / 2, 0.175, TABLE_DEPTH / 2)),
    0,
    new THREE.Vector3(0, -0.175, 0),
    null,
    { restitution: 0.1, friction: 0.0, rollingFriction: 0.0 }
  );
  tableGroup.add(surfMesh);

  // 2. Bandas elásticas y marco más altos para contener el disco
  const railH = 0.65;
  const railThick = 0.30;
  const railMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.35, metalness: 0.2 });
  const neonBlueMat = new THREE.MeshStandardMaterial({ color: 0x0ea5e9, emissive: 0x0284c7, emissiveIntensity: 0.35 });
  const neonRedMat = new THREE.MeshStandardMaterial({ color: 0xf43f5e, emissive: 0xe11d48, emissiveIntensity: 0.35 });

  const addWall = (w, d, x, z, mat = railMat) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, railH, d), mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    createRigidBody(
      mesh,
      new AmmoLib.btBoxShape(new AmmoLib.btVector3(w / 2, railH / 2, d / 2)),
      0,
      new THREE.Vector3(x, railH / 2, z),
      null,
      { restitution: 0.94, friction: 0.0 }
    );
    tableGroup.add(mesh);
  };

  // Bandas largas (superior e inferior en Z)
  addWall(TABLE_WIDTH + railThick * 2, railThick, 0, -TABLE_DEPTH / 2 - railThick / 2);
  addWall(TABLE_WIDTH + railThick * 2, railThick, 0, TABLE_DEPTH / 2 + railThick / 2);

  // Bandas cortas con hueco de portería en el centro (Z)
  const endWallLen = (TABLE_DEPTH - GOAL_WIDTH) / 2;
  const endWallZ = GOAL_WIDTH / 2 + endWallLen / 2;

  // Lado J1 (izquierda, X < 0)
  addWall(railThick, endWallLen, -TABLE_WIDTH / 2 - railThick / 2, -endWallZ, neonBlueMat);
  addWall(railThick, endWallLen, -TABLE_WIDTH / 2 - railThick / 2, endWallZ, neonBlueMat);

  // Lado J2 (derecha, X > 0)
  addWall(railThick, endWallLen, TABLE_WIDTH / 2 + railThick / 2, -endWallZ, neonRedMat);
  addWall(railThick, endWallLen, TABLE_WIDTH / 2 + railThick / 2, endWallZ, neonRedMat);

  // Marcos visuales de portería (detrás de la línea de gol)
  const goalBoxGeo = new THREE.BoxGeometry(0.32, 0.04, GOAL_WIDTH);
  const g1 = new THREE.Mesh(goalBoxGeo, new THREE.MeshBasicMaterial({ color: 0x0284c7 }));
  g1.position.set(-TABLE_WIDTH / 2 - 0.16, 0.01, 0);
  const g2 = new THREE.Mesh(goalBoxGeo, new THREE.MeshBasicMaterial({ color: 0xe11d48 }));
  g2.position.set(TABLE_WIDTH / 2 + 0.16, 0.01, 0);
  tableGroup.add(g1, g2);

  // Techo invisible más alto para que el disco nunca salte fuera
  const ceilingMesh = new THREE.Mesh(
    new THREE.BoxGeometry(TABLE_WIDTH + 2, 0.25, TABLE_DEPTH + 2),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  createRigidBody(
    ceilingMesh,
    new AmmoLib.btBoxShape(new AmmoLib.btVector3((TABLE_WIDTH + 2) / 2, 0.125, (TABLE_DEPTH + 2) / 2)),
    0,
    new THREE.Vector3(0, 0.56, 0),
    null,
    { restitution: 0.1 }
  );
  tableGroup.add(ceilingMesh);

  parent.add(tableGroup);
}

function createPuck(parent) {
  const geo = new THREE.CylinderGeometry(PUCK_RADIUS, PUCK_RADIUS, PUCK_HEIGHT, 32);
  const mat = new THREE.MeshStandardMaterial({
    color: 0xfacc15,
    roughness: 0.25,
    metalness: 0.15,
  });
  puckMesh = new THREE.Mesh(geo, mat);
  puckMesh.castShadow = true;
  puckMesh.receiveShadow = true;

  const shape = new AmmoLib.btCylinderShape(
    new AmmoLib.btVector3(PUCK_RADIUS, PUCK_HEIGHT / 2, PUCK_RADIUS)
  );
  const body = createRigidBody(
    puckMesh,
    shape,
    0.15,
    new THREE.Vector3(0, PUCK_HEIGHT / 2 + 0.005, 0),
    null,
    {
      restitution: 0.94,
      friction: 0.0,
      rollingFriction: 0.0,
      damping: { linear: 0.035, angular: 0.2 },
    }
  );
  // Mantener el disco plano sobre el plano XZ
  body.setLinearFactor(new AmmoLib.btVector3(1, 0, 1));
  body.setAngularFactor(new AmmoLib.btVector3(0, 1, 0));

  parent.add(puckMesh);
}

function createPaddle(parent, colorHex, initialPos) {
  const group = new THREE.Group();

  const baseGeo = new THREE.CylinderGeometry(PADDLE_RADIUS, PADDLE_RADIUS * 1.03, PADDLE_HEIGHT * 0.55, 32);
  const baseMat = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.25, metalness: 0.1 });
  const baseMesh = new THREE.Mesh(baseGeo, baseMat);
  baseMesh.castShadow = true;
  baseMesh.receiveShadow = true;
  group.add(baseMesh);

  const knobGeo = new THREE.CylinderGeometry(PADDLE_RADIUS * 0.36, PADDLE_RADIUS * 0.42, PADDLE_HEIGHT * 0.85, 24);
  const knobMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.2 });
  const knobMesh = new THREE.Mesh(knobGeo, knobMat);
  knobMesh.position.y = PADDLE_HEIGHT * 0.55;
  knobMesh.castShadow = true;
  group.add(knobMesh);

  const shape = new AmmoLib.btCylinderShape(
    new AmmoLib.btVector3(PADDLE_RADIUS, PADDLE_HEIGHT / 2, PADDLE_RADIUS)
  );
  const body = createRigidBody(
    group,
    shape,
    0,
    initialPos.clone(),
    null,
    { restitution: 0.92, friction: 0.0 }
  );
  // CF_KINEMATIC_OBJECT (2) + DISABLE_DEACTIVATION (4)
  body.setCollisionFlags(body.getCollisionFlags() | 2);
  body.setActivationState(4);

  parent.add(group);
  return group;
}

function syncKinematicBody(mesh, pos) {
  mesh.position.copy(pos);
  const body = mesh.userData.physicsBody;
  if (!body) return;

  const t = new AmmoLib.btTransform();
  t.setIdentity();
  t.setOrigin(new AmmoLib.btVector3(pos.x, pos.y, pos.z));
  body.setWorldTransform(t);
  const ms = body.getMotionState();
  if (ms) ms.setWorldTransform(t);
  body.activate();
}

function resetPuck(serveToPlayer = 0) {
  if (!puckMesh) return;
  cornerStuckTime = 0;
  aiRetreatTimer = 0;
  const xOffset = serveToPlayer === 1 ? -0.9 : serveToPlayer === 2 ? 0.9 : 0;
  puckMesh.position.set(xOffset, PUCK_HEIGHT / 2 + 0.005, 0);
  remotePuckTarget.copy(puckMesh.position);

  const body = puckMesh.userData.physicsBody;
  if (body) {
    const t = new AmmoLib.btTransform();
    t.setIdentity();
    t.setOrigin(new AmmoLib.btVector3(xOffset, PUCK_HEIGHT / 2 + 0.005, 0));
    body.setWorldTransform(t);
    body.setLinearVelocity(new AmmoLib.btVector3(0, 0, 0));
    body.setAngularVelocity(new AmmoLib.btVector3(0, 0, 0));
    body.activate();
  }
}

function resetPaddles() {
  p1Pos.set(-TABLE_WIDTH / 2 + 0.85, PADDLE_HEIGHT / 2, 0);
  p2Pos.set(TABLE_WIDTH / 2 - 0.85, PADDLE_HEIGHT / 2, 0);
  p1Prev.copy(p1Pos);
  p2Prev.copy(p2Pos);
  p1Vel.set(0, 0, 0);
  p2Vel.set(0, 0, 0);
  remoteP1Target.copy(p1Pos);
  remoteP2Target.copy(p2Pos);
  if (paddle1) syncKinematicBody(paddle1, p1Pos);
  if (paddle2) syncKinematicBody(paddle2, p2Pos);
}

function resolvePaddlePuckCollision(paddlePos, paddleVel, playerNum = 1) {
  if (!puckMesh || !puckMesh.userData.physicsBody) return;
  const body = puckMesh.userData.physicsBody;

  const dx = puckMesh.position.x - paddlePos.x;
  const dz = puckMesh.position.z - paddlePos.z;
  const minDist = PADDLE_RADIUS + PUCK_RADIUS;
  const distSq = dx * dx + dz * dz;

  if (distSq >= minDist * minDist || distSq < 0.000001) return;

  const dist = Math.sqrt(distSq);
  const nx = dx / dist;
  const nz = dz / dist;

  // Separar disco fuera de la maza para evitar tunneling
  const overlap = minDist - dist + 0.01;
  puckMesh.position.x += nx * overlap;
  puckMesh.position.z += nz * overlap;

  const t = new AmmoLib.btTransform();
  t.setIdentity();
  t.setOrigin(new AmmoLib.btVector3(puckMesh.position.x, PUCK_HEIGHT / 2 + 0.005, puckMesh.position.z));
  body.setWorldTransform(t);

  const curVel = body.getLinearVelocity();
  const relVx = curVel.x() - paddleVel.x;
  const relVz = curVel.z() - paddleVel.z;
  const relNormal = relVx * nx + relVz * nz;

  if (relNormal < 0) {
    const restitution = 0.94;
    const impulse = -(1 + restitution) * relNormal;
    let newVx = curVel.x() + impulse * nx;
    let newVz = curVel.z() + impulse * nz;

    // Limitar velocidad máxima
    const maxSpd = getMaxPuckSpeed();
    const speed = Math.hypot(newVx, newVz);
    if (speed > maxSpd) {
      newVx = (newVx / speed) * maxSpd;
      newVz = (newVz / speed) * maxSpd;
    }

    body.setLinearVelocity(new AmmoLib.btVector3(newVx, 0, newVz));
    body.activate();

    const now = performance.now();
    if (now - lastHitSoundTime > 55) {
      playAirHockeyPaddleHitSound(Math.min(1, speed / 12));
      lastHitSoundTime = now;
      if (mode === "practice" && playerNum === 1) {
        rallyCount += 1;
        if (rallyCount > bestRally) bestRally = rallyCount;
        updateHUD(`Práctica · Toques: ${rallyCount} (Récord: ${bestRally})`);
      }
    }
  }
}

function updateBotAI(dt) {
  if (!puckMesh || gameOver) return;
  if (mode !== "bot" && mode !== "practice") return;

  const cfg = mode === "practice"
    ? { speed: 3.8, attackSpeed: 4.8, errorZ: 0.32, reaction: 0.08 }
    : (DIFF_SETTINGS[botDifficulty] || DIFF_SETTINGS.medium);

  const puckX = puckMesh.position.x;
  const puckZ = puckMesh.position.z;
  const body = puckMesh.userData.physicsBody;
  const puckVel = body ? body.getLinearVelocity() : null;
  const vx = puckVel ? puckVel.x() : 0;
  const vz = puckVel ? puckVel.z() : 0;

  // Detección de atasco en esquina/banda: retroceder hacia la portería para liberar el disco
  if (aiRetreatTimer > 0) {
    aiRetreatTimer = Math.max(0, aiRetreatTimer - dt);
    const retreatX = TABLE_WIDTH / 2 - 1.2;
    const dx = retreatX - p2Pos.x;
    const dz = 0 - p2Pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.01) {
      const step = Math.min(dist, cfg.speed * dt);
      p2Pos.x += (dx / dist) * step;
      p2Pos.z += (dz / dist) * step;
    }
    return;
  }

  const nearWall =
    Math.abs(puckZ) > TABLE_DEPTH / 2 - PUCK_RADIUS - 0.55 ||
    puckX > TABLE_WIDTH / 2 - PUCK_RADIUS - 0.55;
  const nearMallet = Math.hypot(puckX - p2Pos.x, puckZ - p2Pos.z) < PADDLE_RADIUS + PUCK_RADIUS + 0.38;
  const slowPuck = Math.hypot(vx, vz) < 1.15;

  if (puckX > 0.3 && nearWall && nearMallet && slowPuck) {
    cornerStuckTime += dt;
    if (cornerStuckTime >= 1.15) {
      aiRetreatTimer = 0.75;
      cornerStuckTime = 0;
      return;
    }
  } else {
    cornerStuckTime = Math.max(0, cornerStuckTime - dt * 2);
  }

  let targetX = TABLE_WIDTH / 2 - 0.85;
  let targetZ = 0;

  if (puckX > -0.15) {
    // Disco en campo del Bot: atacar hacia la portería de J1
    const aimToGoalX = -TABLE_WIDTH / 2 - puckX;
    const aimToGoalZ = 0 - puckZ;
    const len = Math.hypot(aimToGoalX, aimToGoalZ) || 1;
    // Colocarse ligeramente detrás del disco respecto a la portería rival
    targetX = puckX - (aimToGoalX / len) * (PADDLE_RADIUS + PUCK_RADIUS * 0.6);
    targetZ = puckZ - (aimToGoalZ / len) * (PADDLE_RADIUS + PUCK_RADIUS * 0.6);
    targetZ += Math.sin(performance.now() * 0.005) * cfg.errorZ;
  } else {
    // Disco en campo de J1: defender portería siguiendo Z predicho
    const predZ = puckZ + vz * cfg.reaction;
    targetZ = THREE.MathUtils.clamp(predZ, -GOAL_WIDTH * 0.48, GOAL_WIDTH * 0.48);
  }

  const clamped = clampPaddlePos(2, targetX, targetZ);
  const dx = clamped.x - p2Pos.x;
  const dz = clamped.z - p2Pos.z;
  const dist = Math.hypot(dx, dz);
  const moveSpeed = puckX > 0 ? cfg.attackSpeed : cfg.speed;
  const maxStep = moveSpeed * dt;

  if (dist > 0.001) {
    const step = Math.min(dist, maxStep);
    p2Pos.x += (dx / dist) * step;
    p2Pos.z += (dz / dist) * step;
  }
}

function updateKeyboardPaddles(dt) {
  const turboActive =
    !!ctx.keysPressed["Enter"] ||
    !!ctx.keysPressed["ShiftLeft"] ||
    !!ctx.keysPressed["ShiftRight"];
  const speed = turboActive ? 13.5 : 8.5;

  // J1 mira hacia +X: W/Arriba = +X (profundidad), S/Abajo = -X, D/Der = +Z (lateral), A/Izq = -Z
  const canControlP1 = !onlineState.active || onlineState.playerNum === 1;
  if (canControlP1) {
    let dx1 = 0;
    let dz1 = 0;
    if (ctx.keysPressed["KeyW"]) dx1 += 1;
    if (ctx.keysPressed["KeyS"]) dx1 -= 1;
    if (ctx.keysPressed["KeyD"]) dz1 += 1;
    if (ctx.keysPressed["KeyA"]) dz1 -= 1;

    if (mode !== "pvp" || onlineState.active) {
      if (ctx.keysPressed["ArrowUp"]) dx1 += 1;
      if (ctx.keysPressed["ArrowDown"]) dx1 -= 1;
      if (ctx.keysPressed["ArrowRight"]) dz1 += 1;
      if (ctx.keysPressed["ArrowLeft"]) dz1 -= 1;
    }

    if (dx1 !== 0 || dz1 !== 0) {
      const len = Math.hypot(dx1, dz1);
      const next = clampPaddlePos(1, p1Pos.x + (dx1 / len) * speed * dt, p1Pos.z + (dz1 / len) * speed * dt);
      p1Pos.x = next.x;
      p1Pos.z = next.z;
    }
  }

  // J2 mira hacia -X: Arriba/W = -X (profundidad), Abajo/S = +X, Der/D = -Z (lateral), Izq/A = +Z
  const canControlP2 =
    (mode === "pvp" && !onlineState.active) ||
    (onlineState.active && onlineState.playerNum === 2);

  if (canControlP2) {
    let dx2 = 0;
    let dz2 = 0;
    if (ctx.keysPressed["ArrowUp"]) dx2 -= 1;
    if (ctx.keysPressed["ArrowDown"]) dx2 += 1;
    if (ctx.keysPressed["ArrowRight"]) dz2 -= 1;
    if (ctx.keysPressed["ArrowLeft"]) dz2 += 1;

    if (onlineState.active && onlineState.playerNum === 2) {
      if (ctx.keysPressed["KeyW"]) dx2 -= 1;
      if (ctx.keysPressed["KeyS"]) dx2 += 1;
      if (ctx.keysPressed["KeyD"]) dz2 -= 1;
      if (ctx.keysPressed["KeyA"]) dz2 += 1;
    }

    if (dx2 !== 0 || dz2 !== 0) {
      const len = Math.hypot(dx2, dz2);
      const next = clampPaddlePos(2, p2Pos.x + (dx2 / len) * speed * dt, p2Pos.z + (dz2 / len) * speed * dt);
      p2Pos.x = next.x;
      p2Pos.z = next.z;
    }
  }
}

function checkOutOfBounds() {
  if (!puckMesh || goalCooldown > 0) return;

  const body = puckMesh.userData.physicsBody;
  const maxZ = TABLE_DEPTH / 2 - PUCK_RADIUS;
  const maxX = TABLE_WIDTH / 2 - PUCK_RADIUS;

  // Contención contra bandas laterales (Z)
  if (Math.abs(puckMesh.position.z) > maxZ) {
    puckMesh.position.z = Math.sign(puckMesh.position.z) * maxZ;
    if (body) {
      const v = body.getLinearVelocity();
      body.setLinearVelocity(new AmmoLib.btVector3(v.x(), 0, -Math.sign(puckMesh.position.z) * Math.abs(v.z()) * 0.92));
      const t = new AmmoLib.btTransform();
      t.setIdentity();
      t.setOrigin(new AmmoLib.btVector3(puckMesh.position.x, PUCK_HEIGHT / 2 + 0.005, puckMesh.position.z));
      body.setWorldTransform(t);
      body.activate();
    }
  }

  // Contención contra paredes cortas fuera de las porterías (X)
  if (Math.abs(puckMesh.position.z) > GOAL_WIDTH / 2 - PUCK_RADIUS * 0.2 && Math.abs(puckMesh.position.x) > maxX) {
    puckMesh.position.x = Math.sign(puckMesh.position.x) * maxX;
    if (body) {
      const v = body.getLinearVelocity();
      body.setLinearVelocity(new AmmoLib.btVector3(-Math.sign(puckMesh.position.x) * Math.abs(v.x()) * 0.92, 0, v.z()));
      const t = new AmmoLib.btTransform();
      t.setIdentity();
      t.setOrigin(new AmmoLib.btVector3(puckMesh.position.x, PUCK_HEIGHT / 2 + 0.005, puckMesh.position.z));
      body.setWorldTransform(t);
      body.activate();
    }
  }

  // Solo resetear si de verdad escapó muy lejos de la mesa
  const limitX = TABLE_WIDTH / 2 + 2.5;
  const limitZ = TABLE_DEPTH / 2 + 2.5;
  if (
    Math.abs(puckMesh.position.x) > limitX ||
    Math.abs(puckMesh.position.z) > limitZ
  ) {
    resetPuck(0);
  }
}

function checkGoals() {
  if (!puckMesh || gameOver || goalCooldown > 0) return;

  const px = puckMesh.position.x;
  const pz = puckMesh.position.z;

  if (Math.abs(pz) > GOAL_WIDTH / 2 + 0.05) return;

  let scorer = 0;
  if (px > TABLE_WIDTH / 2 + PUCK_RADIUS * 0.4) {
    scorer = 1;
  } else if (px < -TABLE_WIDTH / 2 - PUCK_RADIUS * 0.4) {
    scorer = 2;
  }

  if (!scorer) return;

  playAirHockeyGoalHornSound();
  goalCooldown = 1.1;
  if (mode === "practice") {
    if (scorer === 1) {
      rallyCount += 1;
      if (rallyCount > bestRally) bestRally = rallyCount;
      playApplauseSound();
      updateHUD(`¡Gol en Práctica! · Récord: ${bestRally}`);
      ctx.showWiiAnnouncement({
        title: "¡GOL!",
        sub: `Racha: ${rallyCount} · Récord: ${bestRally}`,
        type: "p1",
        badgeText: String(rallyCount),
      });
      resetPuck(2);
    } else {
      rallyCount = 0;
      playAwwSound();
      updateHUD(`Práctica · Récord: ${bestRally}`);
      resetPuck(1);
    }
    return;
  }

  scores[scorer] += 1;
  const isBot = mode === "bot" && scorer === 2;
  const scorerLabel = isBot ? "BOT IA" : `JUGADOR ${scorer}`;

  const suddenDeath = !!ctx?.getActiveRules?.().suddenDeath;
  const winGoal = suddenDeath ? 1 : getWinScore();

  if (scores[scorer] >= winGoal) {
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
        type: "ah_goal",
        scorer,
        scores: { ...scores },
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

  updateHUD(`¡Gol de ${scorerLabel}! (${scores[1]} - ${scores[2]})`);
  ctx.showWiiAnnouncement({
    title: `¡GOL DE ${scorerLabel}!`,
    sub: `Marcador: ${scores[1]} - ${scores[2]}`,
    type: scorer === 1 ? "p1" : "p2",
    badgeText: String(scores[scorer]),
  });

  if (onlineState.active && onlineState.isHost) {
    sendOnlineMessage({
      type: "ah_goal",
      scorer,
      scores: { ...scores },
    });
  }

  resetPuck(scorer === 1 ? 2 : 1);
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
  p1Card?.classList.add("active");
  p2Card?.classList.toggle("active", !isPractice);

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
    s1.textContent = isPractice ? `Récord: ${bestRally}` : `Goles · Meta: ${getWinScore()}`;
  }

  const b2 = document.getElementById("badge-p2");
  const s2 = document.getElementById("sub-p2");
  if (b2) {
    b2.className = "group-badge score-p2";
    b2.textContent = String(scores[2]);
  }
  if (s2) {
    s2.textContent = `Goles · Meta: ${getWinScore()}`;
  }

  if (customBanner) {
    const bannerEl = document.getElementById("turn-banner");
    if (bannerEl) bannerEl.textContent = customBanner;
  }
}

export const airHockeyGame = {
  id: "airhockey",
  name: "Air Hockey",

  init(context) {
    ctx = context;
    mode = "pvp";
    botDifficulty = "medium";
    scores = { 1: 0, 2: 0 };
    gameOver = false;
    winner = null;
    goalCooldown = 0;

    document.querySelector(".pocketed-dropdown-wrapper")?.classList.add("hidden");
    document.getElementById("mobile-controls")?.classList.add("hidden");

    buildAirHockeyTable(ctx.worldGroup);
    createPuck(ctx.worldGroup);
    paddle1 = createPaddle(ctx.worldGroup, 0x0ea5e9, p1Pos);
    paddle2 = createPaddle(ctx.worldGroup, 0xf43f5e, p2Pos);

    resetPaddles();
    resetPuck(0);
    resetSplitState();
    bindSplitUI({
      onChange: () => updateSplitOverlay({ enabledForMatch: isLocalPvp(), ctx, keysP1: "WASD", keysP2: "↑ ↓ ← →" }),
      onPause: (p) => ctx.pauseGameBy?.(p),
      onSurrender: (p) => ctx.surrenderGameBy?.(p),
    });
    bindPointerListeners();
    updateHUD(`Air Hockey · Primero a ${getWinScore()}`);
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
    goalCooldown = 0;

    if (paddle2) {
      paddle2.visible = true;
    }
    resetPaddles();
    resetPuck(0);
    resetSplitState();
    updateSplitOverlay({ enabledForMatch: isLocalPvp(), ctx, keysP1: "WASD", keysP2: "↑ ↓ ← →" });

    document.getElementById("gameover-modal")?.classList.add("hidden");
    document.getElementById("start-modal")?.classList.add("hidden");

    updateHUD(
      mode === "practice"
        ? "Air Hockey · Práctica libre"
        : `Air Hockey · Primero a ${getWinScore()}`
    );
    if (!ctx.getIsARSession()) ctx.setCameraMode(1);
  },

  updateHUD,

  getShotCameraCoords() {
    // En online como J2, mirar desde el lado J2; por defecto desde el lado J1
    const isP2View = onlineState.active && onlineState.playerNum === 2;
    const sign = isP2View ? 1 : -1;
    return {
      targetPos: new THREE.Vector3(sign * 10.6, 7.0, 0),
      lookAtPos: new THREE.Vector3(0, 0, 0),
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

    if (goalCooldown > 0) {
      goalCooldown = Math.max(0, goalCooldown - rawDt);
    }

    if (!gameOver) {
      // Aplicar entradas táctiles activas
      for (const entry of activePointers.values()) {
        if (entry.player === 1) {
          p1Pos.x = entry.x;
          p1Pos.z = entry.z;
        } else if (entry.player === 2) {
          p2Pos.x = entry.x;
          p2Pos.z = entry.z;
        }
      }

      updateKeyboardPaddles(rawDt);

      const isClientOnline = onlineState.active && !onlineState.isHost;

      if (!isClientOnline) {
        if (mode === "bot" || mode === "practice") {
          updateBotAI(rawDt);
        }

        const safeDt = Math.max(rawDt, 0.001);
        p1Vel.subVectors(p1Pos, p1Prev).divideScalar(safeDt);
        p2Vel.subVectors(p2Pos, p2Prev).divideScalar(safeDt);
        p1Prev.copy(p1Pos);
        p2Prev.copy(p2Pos);

        if (paddle1) syncKinematicBody(paddle1, p1Pos);
        if (paddle2) syncKinematicBody(paddle2, p2Pos);

        updatePhysics(rawDt);

        resolvePaddlePuckCollision(p1Pos, p1Vel, 1);
        resolvePaddlePuckCollision(p2Pos, p2Vel, 2);

        // Mantener disco clavado en plano XZ (sin vuelo en Y) y detectar rebote en bandas
        if (puckMesh) {
          const targetY = PUCK_HEIGHT / 2 + 0.005;
          puckMesh.position.y = targetY;
          const body = puckMesh.userData.physicsBody;
          if (body) {
            const v = body.getLinearVelocity();
            let vx = v.x();
            let vz = v.z();
            const maxSpd = getMaxPuckSpeed();
            const spd = Math.hypot(vx, vz);
            if (spd > maxSpd) {
              vx = (vx / spd) * maxSpd;
              vz = (vz / spd) * maxSpd;
            }
            if (Math.abs(v.y()) > 0.001 || spd > maxSpd) {
              body.setLinearVelocity(new AmmoLib.btVector3(vx, 0, vz));
            }
            const hitZWall = Math.abs(puckMesh.position.z) > TABLE_DEPTH / 2 - PUCK_RADIUS - 0.08 && prevPuckVz * vz < 0;
            const hitXWall =
              Math.abs(puckMesh.position.x) > TABLE_WIDTH / 2 - PUCK_RADIUS - 0.08 &&
              Math.abs(puckMesh.position.z) > GOAL_WIDTH / 2 &&
              prevPuckVx * vx < 0;
            const nowWall = performance.now();
            if ((hitZWall || hitXWall) && nowWall - lastWallSoundTime > 65) {
              playAirHockeyWallBounceSound(Math.min(1, Math.hypot(vx, vz) / 10));
              lastWallSoundTime = nowWall;
            }
            prevPuckVx = vx;
            prevPuckVz = vz;
          }
        }

        checkGoals();
        checkOutOfBounds();

        if (onlineState.active && onlineState.isHost && onlineState.connected && puckMesh) {
          const now = performance.now();
          if (now - lastNetSendTime >= 25) {
            lastNetSendTime = now;
            sendOnlineMessage({
              type: "ah_state",
              px: puckMesh.position.x,
              pz: puckMesh.position.z,
              p1x: p1Pos.x,
              p1z: p1Pos.z,
            });
          }
        }
      } else {
        // Invitado online: envía su maza (J2) e interpola disco + maza J1
        const now = performance.now();
        if (onlineState.connected && now - lastPaddleSendTime >= 25) {
          lastPaddleSendTime = now;
          sendOnlineMessage({ type: "ah_paddle", x: p2Pos.x, z: p2Pos.z });
        }
        if (paddle2) syncKinematicBody(paddle2, p2Pos);

        const alpha = 1 - Math.exp(-38 * rawDt);
        p1Pos.lerp(remoteP1Target, alpha);
        if (paddle1) syncKinematicBody(paddle1, p1Pos);

        if (puckMesh) {
          puckMesh.position.lerp(remotePuckTarget, alpha);
          puckMesh.position.y = PUCK_HEIGHT / 2 + 0.005;
        }
      }
    }

    const confettiParticles = ctx.getConfettiParticles();
    if (gameOver && winner && confettiParticles.length > 0) {
      if (!ctx.getIsARSession()) {
        victoryOrbitAngle += rawDt * 0.4;
        ctx.camera.position.set(Math.cos(victoryOrbitAngle) * 8.5, 6.0, Math.sin(victoryOrbitAngle) * 8.5);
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

  onKeyDown() {},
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
    if (msg.type === "ah_paddle" && onlineState.isHost) {
      const clamped = clampPaddlePos(2, msg.x, msg.z);
      p2Pos.x = clamped.x;
      p2Pos.z = clamped.z;
    } else if (msg.type === "ah_state" && !onlineState.isHost) {
      remotePuckTarget.set(msg.px, PUCK_HEIGHT / 2 + 0.005, msg.pz);
      remoteP1Target.set(msg.p1x, PADDLE_HEIGHT / 2, msg.p1z);
    } else if (msg.type === "ah_goal" && !onlineState.isHost) {
      playAirHockeyGoalHornSound();
      scores = msg.scores || scores;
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
        const scorerLabel = `JUGADOR ${msg.scorer}`;
        if (msg.scorer === onlineState.playerNum) playApplauseSound();
        else playAwwSound();
        updateHUD(`¡Gol de ${scorerLabel}! (${scores[1]} - ${scores[2]})`);
        ctx.showWiiAnnouncement({
          title: `¡GOL DE ${scorerLabel}!`,
          sub: `Marcador: ${scores[1]} - ${scores[2]}`,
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
    puckMesh = null;
    paddle1 = null;
    paddle2 = null;
  },
};
