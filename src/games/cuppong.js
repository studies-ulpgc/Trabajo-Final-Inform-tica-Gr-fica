import * as THREE from "three";
import * as TWEEN from "@tweenjs/tween.js";
import { createRigidBody, removeRigidBody, updatePhysics, AmmoLib } from "../physics.js";
import { onlineState, sendOnlineMessage } from "../online.js";
import {
  playCupPongTableBounceSound,
  playCupRimHitSound,
  playWaterSplashSound,
  playApplauseSound,
  playAwwSound,
  playVictoryFanfare,
  stopIntroMusic,
} from "../audio.js";

const TABLE_WIDTH = 9.0;
const TABLE_DEPTH = 4.2;
const BALL_RADIUS = 0.11;
const CUP_BOTTOM_R = 0.20;
const CUP_TOP_R = 0.28;
const CUP_HEIGHT = 0.52;
const CUP_LIQUID_Y = 0.34;
const GRAVITY = 9.8;
const MIN_SPEED = 5.2;
const MAX_SPEED = 12.6;
const MIN_PITCH = THREE.MathUtils.degToRad(22);
const MAX_PITCH = THREE.MathUtils.degToRad(68);
const DEFAULT_PITCH = THREE.MathUtils.degToRad(42);
const ARC_POINTS = 20;
const INITIAL_POWER = 0.08;

const DIFF_SETTINGS = {
  easy: { yawErrorRad: 0.14, pitchErrorRad: 0.09, powerJitter: 0.13 },
  medium: { yawErrorRad: 0.06, pitchErrorRad: 0.045, powerJitter: 0.06 },
  hard: { yawErrorRad: 0.015, pitchErrorRad: 0.015, powerJitter: 0.02 },
};

const DIFF_LABELS = {
  easy: "Fácil",
  medium: "Medio",
  hard: "Difícil",
};

let ctx = null;
let mode = "pvp"; // "practice" | "pvp" | "bot"
let botDifficulty = "medium";
let turn = 1;
let gameOver = false;
let winner = null;
let practiceScore = 0;

let tableGroup = null;
let cupsGroup = null;
let ballMesh = null;
let arcGroup = null;
let arcDots = [];
let cups = []; // { id, owner, x, z, mesh, liquidMesh, scored }
let splashParticles = [];

// Estado de tiro
let aimYaw = 0;
let aimPitch = DEFAULT_PITCH;
let power = 0;
let isCharging = false;
let isBallInFlight = false;
let flightTime = 0;
let scoredThisTurn = false;
let splashTriggeredThisTurn = false;
let bouncedOnTableThisTurn = false;
let streak = { 1: 0, 2: 0 };
let reracked = { 1: false, 2: false };
let lastTableBounceTime = 0;
let lastRimHitTime = 0;
let botThinking = false;
let victoryOrbitAngle = 0;

// Sincronización online
let lastAimSendTime = 0;
let lastSentYaw = null;
let lastSentPitch = null;
let lastSentPower = null;
let remoteTargetYaw = null;
let remoteTargetPitch = null;
let remotePower = 0;

function getLaunchOrigin(player = turn) {
  const x = player === 1 ? -TABLE_WIDTH / 2 + 0.45 : TABLE_WIDTH / 2 - 0.45;
  return new THREE.Vector3(x, 0.78, 0);
}

function getBaseYaw(player = turn) {
  return player === 1 ? 0 : Math.PI;
}

function clampYawForPlayer(yaw, player = turn) {
  const base = getBaseYaw(player);
  let diff = (yaw - base) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  const maxOffset = ctx?.getActiveRules?.().noBackElbow ? Math.PI * 0.28 : Math.PI * 0.42;
  return base + THREE.MathUtils.clamp(diff, -maxOffset, maxOffset);
}

function isBotTurn() {
  return mode === "bot" && turn === 2 && !gameOver && !isBallInFlight;
}

function canLocalPlayerAct() {
  if (gameOver || ctx.getIsPaused() || ctx.isStartModalOpen()) return false;
  if (ctx.getIsARSession() && !ctx.getArPlaced()) return false;
  if (isBotTurn()) return false;
  if (onlineState.active && (!onlineState.connected || turn !== onlineState.playerNum)) {
    return false;
  }
  return true;
}

function canUseTurbo() {
  if (gameOver || ctx.getIsPaused() || ctx.isStartModalOpen()) return false;
  if (ctx.getIsARSession() && !ctx.getArPlaced()) return false;
  if (onlineState.active) return false;
  if (mode === "bot") return true;
  return true;
}

function getRemainingCups(owner) {
  return cups.filter((c) => c.owner === owner && !c.scored).length;
}

function createCupPongTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 512;
  const c = canvas.getContext("2d");

  // Madera cálida estilo mesa de juegos
  const grad = c.createLinearGradient(0, 0, 1024, 512);
  grad.addColorStop(0, "#1e3a5f");
  grad.addColorStop(0.5, "#1d4ed8");
  grad.addColorStop(1, "#1e3a5f");
  c.fillStyle = grad;
  c.fillRect(0, 0, 1024, 512);

  // Borde blanco exterior
  c.strokeStyle = "rgba(255, 255, 255, 0.85)";
  c.lineWidth = 10;
  c.strokeRect(18, 18, 988, 476);

  // Línea central
  c.strokeStyle = "rgba(255, 255, 255, 0.7)";
  c.lineWidth = 6;
  c.beginPath();
  c.moveTo(512, 18);
  c.lineTo(512, 494);
  c.stroke();

  // Círculo central
  c.beginPath();
  c.arc(512, 256, 62, 0, Math.PI * 2);
  c.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function buildCupPongTable(parent) {
  tableGroup = new THREE.Group();

  const topMat = new THREE.MeshStandardMaterial({
    map: createCupPongTexture(),
    roughness: 0.8,
    metalness: 0,
  });
  const topGeo = new THREE.BoxGeometry(TABLE_WIDTH, 0.3, TABLE_DEPTH);
  const topMesh = new THREE.Mesh(topGeo, topMat);
  topMesh.receiveShadow = true;
  createRigidBody(
    topMesh,
    new AmmoLib.btBoxShape(new AmmoLib.btVector3(TABLE_WIDTH / 2, 0.15, TABLE_DEPTH / 2)),
    0,
    new THREE.Vector3(0, -0.15, 0),
    null,
    { restitution: 0.82, friction: 0.25, rollingFriction: 0.04 }
  );
  tableGroup.add(topMesh);

  // Marco decorativo debajo de la superficie
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.5 });
  const frameMesh = new THREE.Mesh(new THREE.BoxGeometry(TABLE_WIDTH + 0.18, 0.14, TABLE_DEPTH + 0.18), frameMat);
  frameMesh.position.set(0, -0.24, 0);
  tableGroup.add(frameMesh);

  parent.add(tableGroup);
}

function createSingleCup(id, owner, x, z) {
  const cupGroup = new THREE.Group();
  const cupColor = owner === 1 ? 0x0284c7 : 0xdc2626;

  // Cuerpo exterior cónico abierto por arriba
  const outerGeo = new THREE.CylinderGeometry(CUP_TOP_R, CUP_BOTTOM_R, CUP_HEIGHT, 24, 1, true);
  const outerMat = new THREE.MeshStandardMaterial({
    color: cupColor,
    roughness: 0.3,
    side: THREE.DoubleSide,
  });
  const outerMesh = new THREE.Mesh(outerGeo, outerMat);
  outerMesh.position.y = CUP_HEIGHT / 2;
  outerMesh.castShadow = true;
  outerMesh.receiveShadow = true;
  cupGroup.add(outerMesh);

  // Base del vaso
  const bottomGeo = new THREE.CircleGeometry(CUP_BOTTOM_R, 24);
  bottomGeo.rotateX(-Math.PI / 2);
  const bottomMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4, side: THREE.DoubleSide });
  const bottomMesh = new THREE.Mesh(bottomGeo, bottomMat);
  bottomMesh.position.y = 0.015;
  cupGroup.add(bottomMesh);

  // Aro blanco superior
  const rimGeo = new THREE.TorusGeometry(CUP_TOP_R, 0.016, 10, 28);
  rimGeo.rotateX(Math.PI / 2);
  const rimMesh = new THREE.Mesh(rimGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25 }));
  rimMesh.position.y = CUP_HEIGHT;
  cupGroup.add(rimMesh);

  // Agua simulada (disco azul semitransparente animado)
  const liquidR = THREE.MathUtils.lerp(CUP_BOTTOM_R, CUP_TOP_R, CUP_LIQUID_Y / CUP_HEIGHT) * 0.94;
  const liquidGeo = new THREE.CircleGeometry(liquidR, 24);
  liquidGeo.rotateX(-Math.PI / 2);
  const liquidMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.65,
    side: THREE.DoubleSide,
  });
  const liquidMesh = new THREE.Mesh(liquidGeo, liquidMat);
  liquidMesh.position.y = CUP_LIQUID_Y;
  cupGroup.add(liquidMesh);

  // Collider hueco compuesto: base + 8 paredes inclinadas finas
  const compound = new AmmoLib.btCompoundShape();
  const baseShape = new AmmoLib.btCylinderShape(new AmmoLib.btVector3(CUP_BOTTOM_R, 0.02, CUP_BOTTOM_R));
  const baseT = new AmmoLib.btTransform();
  baseT.setIdentity();
  baseT.setOrigin(new AmmoLib.btVector3(0, 0.02, 0));
  compound.addChildShape(baseT, baseShape);

  const segments = 8;
  const midR = (CUP_BOTTOM_R + CUP_TOP_R) / 2;
  const wallThick = 0.02;
  const wallWidth = (2 * Math.PI * midR) / segments + 0.02;
  const tiltAngle = Math.atan2(CUP_TOP_R - CUP_BOTTOM_R, CUP_HEIGHT);
  const wallShape = new AmmoLib.btBoxShape(
    new AmmoLib.btVector3(wallWidth / 2, CUP_HEIGHT / 2, wallThick / 2)
  );

  for (let i = 0; i < segments; i++) {
    const theta = (i / segments) * Math.PI * 2;
    const wt = new AmmoLib.btTransform();
    wt.setIdentity();
    wt.setOrigin(new AmmoLib.btVector3(Math.sin(theta) * midR, CUP_HEIGHT / 2, Math.cos(theta) * midR));

    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-tiltAngle, theta, 0, "YXZ"));
    wt.setRotation(new AmmoLib.btQuaternion(q.x, q.y, q.z, q.w));
    compound.addChildShape(wt, wallShape);
  }

  createRigidBody(
    cupGroup,
    compound,
    0,
    new THREE.Vector3(x, 0, z),
    null,
    { restitution: 0.62, friction: 0.2 }
  );

  cupsGroup.add(cupGroup);
  return { id, owner, x, z, mesh: cupGroup, liquidMesh, scored: false };
}

function spawnAllCups() {
  clearCups();
  cupsGroup = new THREE.Group();
  ctx.worldGroup.add(cupsGroup);

  const spacingZ = CUP_TOP_R * 2.15;
  const spacingX = spacingZ * 0.866;

  // 6 vasos en triángulo para J1 (izquierda, X < 0) excepto en modo Práctica
  if (mode !== "practice") {
    const apex1X = -2.35;
    let id1 = 1;
    for (let col = 0; col < 3; col++) {
      const count = col + 1;
      const x = apex1X - col * spacingX;
      const zStart = -((count - 1) * spacingZ) / 2;
      for (let r = 0; r < count; r++) {
        cups.push(createSingleCup(`p1-${id1++}`, 1, x, zStart + r * spacingZ));
      }
    }
  }

  // 6 vasos en triángulo para J2 (derecha, X > 0)
  const apex2X = 2.35;
  let id2 = 1;
  for (let col = 0; col < 3; col++) {
    const count = col + 1;
    const x = apex2X + col * spacingX;
    const zStart = -((count - 1) * spacingZ) / 2;
    for (let r = 0; r < count; r++) {
      cups.push(createSingleCup(`p2-${id2++}`, 2, x, zStart + r * spacingZ));
    }
  }
}

function clearCups() {
  cups.forEach((c) => {
    if (c.mesh) {
      removeRigidBody(c.mesh);
      cupsGroup?.remove(c.mesh);
    }
  });
  cups = [];
  if (cupsGroup) {
    ctx.worldGroup.remove(cupsGroup);
    cupsGroup = null;
  }
}

function createBall(parent) {
  const geo = new THREE.SphereGeometry(BALL_RADIUS, 24, 24);
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.25,
    metalness: 0.05,
  });
  ballMesh = new THREE.Mesh(geo, mat);
  ballMesh.castShadow = true;
  ballMesh.receiveShadow = true;

  const shape = new AmmoLib.btSphereShape(BALL_RADIUS);
  const start = getLaunchOrigin(1);
  const body = createRigidBody(
    ballMesh,
    shape,
    0.045,
    start,
    null,
    {
      restitution: 0.84,
      friction: 0.2,
      rollingFriction: 0.03,
      damping: { linear: 0.04, angular: 0.1 },
    }
  );
  // Desactivar gravedad hasta que se lance la pelota
  body.setGravity(new AmmoLib.btVector3(0, 0, 0));
  parent.add(ballMesh);
}

function initPredictiveArc(parent) {
  arcGroup = new THREE.Group();
  arcDots = [];
  const dotGeo = new THREE.SphereGeometry(0.038, 10, 10);

  for (let i = 0; i < ARC_POINTS; i++) {
    const dotMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.9 - (i / ARC_POINTS) * 0.55,
    });
    const dot = new THREE.Mesh(dotGeo, dotMat);
    dot.visible = false;
    arcGroup.add(dot);
    arcDots.push(dot);
  }
  parent.add(arcGroup);
}

function updatePredictiveArc() {
  if (!arcGroup) return;
  const showArc = !isBallInFlight && !gameOver;
  arcGroup.visible = showArc;
  if (!showArc) return;

  const origin = getLaunchOrigin(turn);
  const activePower = isCharging ? power : remotePower > 0 ? remotePower : INITIAL_POWER;
  const speed = MIN_SPEED + activePower * (MAX_SPEED - MIN_SPEED);
  const vx = Math.cos(aimPitch) * Math.cos(aimYaw) * speed;
  const vy = Math.sin(aimPitch) * speed;
  const vz = Math.cos(aimPitch) * Math.sin(aimYaw) * speed;

  const color = new THREE.Color();
  if (isCharging || remotePower > 0) {
    if (activePower < 0.5) {
      color.lerpColors(new THREE.Color(0x22c55e), new THREE.Color(0xeab308), activePower * 2);
    } else {
      color.lerpColors(new THREE.Color(0xeab308), new THREE.Color(0xef4444), (activePower - 0.5) * 2);
    }
  } else {
    color.setHex(0xe0f2fe);
  }

  for (let i = 0; i < ARC_POINTS; i++) {
    // Mostrar solo la mitad del recorrido y difuminar suavemente hasta opacity 0
    const t = (i + 1) * 0.036;
    const x = origin.x + vx * t;
    const y = origin.y + vy * t - 0.5 * GRAVITY * t * t;
    const z = origin.z + vz * t;

    const dot = arcDots[i];
    if (y < 0.04) {
      dot.visible = false;
      continue;
    }
    dot.visible = true;
    dot.position.set(x, y, z);
    dot.material.color.copy(color);
    dot.material.opacity = Math.max(0, (1 - i / (ARC_POINTS - 1)) * 0.9);
  }
}

function resetBallToShooter(player = turn) {
  if (!ballMesh) return;
  const pos = getLaunchOrigin(player);
  ballMesh.position.copy(pos);
  ballMesh.visible = true;
  ballMesh.scale.set(1, 1, 1);

  const body = ballMesh.userData.physicsBody;
  if (body) {
    const t = new AmmoLib.btTransform();
    t.setIdentity();
    t.setOrigin(new AmmoLib.btVector3(pos.x, pos.y, pos.z));
    body.setWorldTransform(t);
    body.setLinearVelocity(new AmmoLib.btVector3(0, 0, 0));
    body.setAngularVelocity(new AmmoLib.btVector3(0, 0, 0));
    body.setDamping(0.04, 0.1);
    body.setGravity(new AmmoLib.btVector3(0, 0, 0));
    body.activate();
  }
}

function spawnSplash(x, y, z) {
  const geo = new THREE.SphereGeometry(0.032, 8, 8);
  for (let i = 0; i < 14; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: i % 2 === 0 ? 0x38bdf8 : 0xe0f2fe,
      transparent: true,
      opacity: 0.95,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    ctx.worldGroup.add(mesh);

    const angle = (i / 14) * Math.PI * 2 + Math.random() * 0.3;
    const radial = 0.7 + Math.random() * 1.1;
    splashParticles.push({
      mesh,
      vx: Math.cos(angle) * radial,
      vy: 1.4 + Math.random() * 1.6,
      vz: Math.sin(angle) * radial,
      life: 0.55,
      maxLife: 0.55,
    });
  }
}

function updateSplashParticles(dt) {
  for (let i = splashParticles.length - 1; i >= 0; i--) {
    const p = splashParticles[i];
    p.life -= dt;
    if (p.life <= 0) {
      ctx.worldGroup.remove(p.mesh);
      splashParticles.splice(i, 1);
      continue;
    }
    p.vy -= GRAVITY * 0.7 * dt;
    p.mesh.position.x += p.vx * dt;
    p.mesh.position.y += p.vy * dt;
    p.mesh.position.z += p.vz * dt;
    p.mesh.material.opacity = Math.max(0, p.life / p.maxLife);
  }
}

function throwBall(customPower = null, customYaw = null, customPitch = null) {
  if (!ballMesh || isBallInFlight) return;
  const finalPower = customPower !== null ? customPower : Math.max(power, 0.08);
  const yaw = customYaw !== null ? customYaw : aimYaw;
  const pitch = customPitch !== null ? customPitch : aimPitch;

  if (customPower === null && onlineState.active) {
    sendOnlineMessage({ type: "cp_shot", yaw, pitch, power: finalPower });
  }

  isCharging = false;
  power = 0;
  remotePower = 0;
  isBallInFlight = true;
  flightTime = 0;
  scoredThisTurn = false;
  splashTriggeredThisTurn = false;
  bouncedOnTableThisTurn = false;

  const origin = getLaunchOrigin(turn);
  ballMesh.position.copy(origin);

  const speed = MIN_SPEED + finalPower * (MAX_SPEED - MIN_SPEED);
  const vx = Math.cos(pitch) * Math.cos(yaw) * speed;
  const vy = Math.sin(pitch) * speed;
  const vz = Math.cos(pitch) * Math.sin(yaw) * speed;

  const body = ballMesh.userData.physicsBody;
  if (body) {
    const t = new AmmoLib.btTransform();
    t.setIdentity();
    t.setOrigin(new AmmoLib.btVector3(origin.x, origin.y, origin.z));
    body.setWorldTransform(t);
    body.setGravity(new AmmoLib.btVector3(0, -GRAVITY, 0));
    body.setDamping(0.04, 0.1);
    body.setLinearVelocity(new AmmoLib.btVector3(vx, vy, vz));
    body.setAngularVelocity(new AmmoLib.btVector3(0, 0, 0));
    body.activate();
  }

  playCupPongTableBounceSound(0.45);
}

function removeCupWithAnimation(cup) {
  if (!cup || cup.scored) return;
  cup.scored = true;
  removeRigidBody(cup.mesh);

  new TWEEN.Tween(cup.mesh.position)
    .to({ y: 0.45 }, 380)
    .easing(TWEEN.Easing.Quadratic.Out)
    .start();

  new TWEEN.Tween(cup.mesh.scale)
    .to({ x: 0.05, y: 0.05, z: 0.05 }, 380)
    .easing(TWEEN.Easing.Quadratic.In)
    .onComplete(() => {
      cupsGroup?.remove(cup.mesh);
    })
    .start();
}

function checkLiquidTriggers() {
  if (!ballMesh || !isBallInFlight || splashTriggeredThisTurn) return;

  for (const cup of cups) {
    if (cup.scored) continue;
    // Solo cuentan vasos del lado objetivo (en práctica o pvp/bot el lado rival)
    const targetOwner = mode === "practice" ? 2 : turn === 1 ? 2 : 1;
    if (cup.owner !== targetOwner) continue;

    const dx = ballMesh.position.x - cup.x;
    const dz = ballMesh.position.z - cup.z;
    const horizDist = Math.hypot(dx, dz);

    if (
      horizDist < CUP_TOP_R * 0.92 &&
      ballMesh.position.y <= CUP_LIQUID_Y + BALL_RADIUS * 0.9 &&
      ballMesh.position.y >= 0.04
    ) {
      splashTriggeredThisTurn = true;
      scoredThisTurn = true;

      // Damping alto + frenado suave para simular flotación en agua
      const body = ballMesh.userData.physicsBody;
      if (body) {
        body.setDamping(0.92, 0.92);
        const v = body.getLinearVelocity();
        body.setLinearVelocity(new AmmoLib.btVector3(v.x() * 0.25, Math.max(0.15, v.y() * 0.15), v.z() * 0.25));
      }

      spawnSplash(cup.x, CUP_LIQUID_Y + 0.05, cup.z);
      playWaterSplashSound();
      removeCupWithAnimation(cup);
      break;
    }
  }
}

function rerackThreeCups(owner) {
  const remaining = cups.filter((c) => c.owner === owner && !c.scored);
  if (remaining.length !== 3) return;

  const spacingZ = CUP_TOP_R * 2.15;
  const spacingX = spacingZ * 0.866;
  const apexX = owner === 1 ? -2.45 : 2.45;
  const dir = owner === 1 ? -1 : 1;
  const positions = [
    { x: apexX, z: 0 },
    { x: apexX + dir * spacingX, z: -spacingZ / 2 },
    { x: apexX + dir * spacingX, z: spacingZ / 2 },
  ];

  remaining.forEach((cup, idx) => {
    const pos = positions[idx];
    cup.x = pos.x;
    cup.z = pos.z;
    cup.mesh.position.set(pos.x, 0, pos.z);
    const body = cup.mesh.userData.physicsBody;
    if (body) {
      const t = new AmmoLib.btTransform();
      t.setIdentity();
      t.setOrigin(new AmmoLib.btVector3(pos.x, 0, pos.z));
      body.setWorldTransform(t);
      body.activate();
    }
  });
}

function finishTurn() {
  isBallInFlight = false;
  flightTime = 0;

  if (onlineState.active && !onlineState.isHost) {
    return;
  }

  const rules = ctx?.getActiveRules?.() || {};

  // Aplicar reglas extra al acertar (tiro con bote doble, heating up)
  let bonusRemoved = 0;
  if (scoredThisTurn && mode !== "practice") {
    streak[turn] = (streak[turn] || 0) + 1;
    if (rules.bounceDouble && bouncedOnTableThisTurn) {
      bonusRemoved += 1;
    }
    if (rules.heatingUp && streak[turn] >= 3) {
      bonusRemoved += 1;
    }
    if (bonusRemoved > 0) {
      const targetOwner = turn === 1 ? 2 : 1;
      for (let b = 0; b < bonusRemoved; b++) {
        const extra = cups.find((c) => c.owner === targetOwner && !c.scored);
        if (extra) removeCupWithAnimation(extra);
      }
    }
  } else if (!scoredThisTurn && mode !== "practice") {
    streak[turn] = 0;
  }

  if (mode === "practice") {
    if (scoredThisTurn) {
      practiceScore += 1;
      playApplauseSound();
      const rem = getRemainingCups(2);
      if (rem === 0) {
        ctx.showWiiAnnouncement({
          title: "¡MESA LIMPIA!",
          sub: `Racha total: ${practiceScore} vasos`,
          type: "p1",
          badgeText: "★",
        });
        spawnAllCups();
      } else {
        ctx.showWiiAnnouncement({
          title: "¡VASO DENTRO!",
          sub: `Quedan ${rem} vasos`,
          type: "p1",
          badgeText: "✓",
        });
      }
      updateHUD(`Práctica · Vasos metidos: ${practiceScore}`);
    } else {
      updateHUD(`Práctica · Vasos metidos: ${practiceScore}`);
    }
    aimYaw = getBaseYaw(1);
    aimPitch = DEFAULT_PITCH;
    resetBallToShooter(1);
    return;
  }

  const targetOwner = turn === 1 ? 2 : 1;
  const remTarget = getRemainingCups(targetOwner);
  let announcement = null;
  let result = null;
  let banner = "";

  if (scoredThisTurn && remTarget === 0) {
    gameOver = true;
    winner = turn;
    isCharging = false;
    botThinking = false;
    if (arcGroup) arcGroup.visible = false;
    if (ballMesh) ballMesh.visible = false;
    const isBotWin = mode === "bot" && turn === 2;
    const winnerName = isBotWin ? "el Bot" : `Jugador ${turn}`;
    result = {
      event: "win",
      winner: turn,
      reason: `¡${winnerName} eliminó los 6 vasos rivales!`,
    };
    banner = result.reason;
    updateHUD(banner);

    if (isBotWin || (onlineState.active && turn !== onlineState.playerNum)) {
      playAwwSound();
      ctx.showGameOverModal(result, "☠️");
    } else {
      playVictoryFanfare();
      playApplauseSound();
      ctx.playVictoryAnimation(result, TABLE_WIDTH, TABLE_DEPTH);
    }
  } else if (scoredThisTurn) {
    if (rules.autoRerack && remTarget === 3 && !reracked[targetOwner]) {
      reracked[targetOwner] = true;
      rerackThreeCups(targetOwner);
    }

    const isBot = mode === "bot" && turn === 2;
    const pName = isBot ? "BOT IA" : `JUGADOR ${turn}`;
    let title = `¡${pName} ACIERTA!`;
    let sub = `Quedan ${remTarget} vasos · Tira otra vez`;
    if (rules.bounceDouble && bouncedOnTableThisTurn) {
      title = `¡TIRO CON BOTE x2!`;
    } else if (rules.heatingUp && streak[turn] >= 3) {
      title = `🔥🔥 ¡${pName} ON FIRE!`;
      sub = `Racha x${streak[turn]} (+1 vaso extra) · Quedan ${remTarget}`;
    } else if (rules.heatingUp && streak[turn] === 2) {
      title = `🔥 ¡${pName} HEATING UP!`;
    }
    announcement = {
      title,
      sub,
      type: turn === 1 ? "p1" : "p2",
      badgeText: String(6 - remTarget),
    };
    banner = `${isBot ? "Bot" : `Jugador ${turn}`} acierta · ¡Tira otra vez!`;
    playApplauseSound();
    ctx.showWiiAnnouncement(announcement);
    updateHUD(banner);
  } else {
    turn = turn === 1 ? 2 : 1;
    const isBot = mode === "bot" && turn === 2;
    banner = `Turno: ${isBot ? "Bot" : `Jugador ${turn}`}`;
    playAwwSound();
    updateHUD(banner);
  }

  if (!gameOver) {
    aimYaw = getBaseYaw(turn);
    aimPitch = DEFAULT_PITCH;
    resetBallToShooter(turn);
    if (!ctx.getIsARSession() && ctx.getCameraMode() === 1) {
      ctx.setCameraMode(1);
    }
  }

  if (onlineState.active && onlineState.isHost) {
    sendOnlineMessage({
      type: "cp_state",
      turn,
      scoredIds: cups.filter((c) => c.scored).map((c) => c.id),
      cupPositions: cups.map((c) => ({ id: c.id, x: c.x, z: c.z })),
      gameOver,
      winner,
      banner,
      announcement,
      result,
    });
  }
}

function triggerBotShot() {
  if (botThinking || !isBotTurn()) return;
  const targets = cups.filter((c) => c.owner === 1 && !c.scored);
  if (targets.length === 0) return;

  botThinking = true;
  updateHUD("Bot calculando arco...");

  const targetCup = targets[Math.floor(Math.random() * targets.length)];
  const origin = getLaunchOrigin(2);
  const dx = targetCup.x - origin.x;
  const dz = targetCup.z - origin.z;
  const distXZ = Math.hypot(dx, dz);
  const dy = CUP_LIQUID_Y - origin.y;

  const pitch = THREE.MathUtils.degToRad(44);
  const cosP = Math.cos(pitch);
  const tanP = Math.tan(pitch);
  const denom = 2 * cosP * cosP * (distXZ * tanP - dy);
  const idealSpeed = denom > 0.1 ? Math.sqrt((GRAVITY * distXZ * distXZ) / denom) : 8.5;
  const idealPower = THREE.MathUtils.clamp((idealSpeed - MIN_SPEED) / (MAX_SPEED - MIN_SPEED), 0.15, 0.95);
  const idealYaw = Math.atan2(dz, dx);

  const cfg = DIFF_SETTINGS[botDifficulty] || DIFF_SETTINGS.medium;
  const finalYaw = clampYawForPlayer(idealYaw + (Math.random() * 2 - 1) * cfg.yawErrorRad, 2);
  const finalPitch = THREE.MathUtils.clamp(pitch + (Math.random() * 2 - 1) * cfg.pitchErrorRad, MIN_PITCH, MAX_PITCH);
  const finalPower = THREE.MathUtils.clamp(idealPower + (Math.random() * 2 - 1) * cfg.powerJitter, 0.12, 0.98);

  setTimeout(() => {
    if (!isBotTurn()) {
      botThinking = false;
      return;
    }

    new TWEEN.Tween({ yaw: aimYaw, pitch: aimPitch })
      .to({ yaw: finalYaw, pitch: finalPitch }, 600)
      .easing(TWEEN.Easing.Cubic.InOut)
      .onUpdate((obj) => {
        if (!isBotTurn()) return;
        aimYaw = obj.yaw;
        aimPitch = obj.pitch;
      })
      .onComplete(() => {
        if (!isBotTurn()) {
          botThinking = false;
          return;
        }
        aimYaw = finalYaw;
        aimPitch = finalPitch;
        setTimeout(() => {
          botThinking = false;
          throwBall(finalPower, finalYaw, finalPitch);
        }, 220);
      })
      .start();
  }, 650);
}

function updateMobileControlsVisibility() {
  const panel = document.getElementById("mobile-controls");
  if (!panel) return;

  const isAR = ctx.getIsARSession();
  const arPlaced = ctx.getArPlaced();
  const showPanel = (ctx.isTouchDevice || isAR) && !ctx.isStartModalOpen() && !gameOver && (!isAR || arPlaced);
  panel.classList.toggle("hidden", !showPanel);
  if (!showPanel) return;

  const canAct = canLocalPlayerAct();
  const canShootNow = canAct && !isBallInFlight;

  const turboBtn = document.getElementById("btn-touch-turbo");
  if (turboBtn) {
    turboBtn.classList.toggle("hidden", !canUseTurbo());
    turboBtn.classList.toggle("active", ctx.getTouchTurboActive());
  }

  const aimPad = document.getElementById("mobile-aim-pad");
  const shootBtn = document.getElementById("btn-touch-shoot");
  const brakeBtn = document.getElementById("btn-touch-brake");
  const cancelBtn = document.getElementById("btn-touch-cancel");

  if (aimPad) aimPad.style.visibility = canShootNow ? "visible" : "hidden";
  if (shootBtn) {
    shootBtn.style.visibility = canShootNow || isCharging ? "visible" : "hidden";
    shootBtn.classList.toggle("charging", isCharging);
    shootBtn.textContent = isCharging ? "SOLTAR" : "🎯 TIRO";
  }
  if (brakeBtn) brakeBtn.classList.toggle("hidden", !isCharging);
  if (cancelBtn) cancelBtn.classList.toggle("hidden", !isCharging);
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
  p1Card?.classList.toggle("active", isPractice || turn === 1);
  p2Card?.classList.toggle("active", !isPractice && turn === 2);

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

  const remP1 = getRemainingCups(1);
  const remP2 = getRemainingCups(2);

  const b1 = document.getElementById("badge-p1");
  const s1 = document.getElementById("sub-p1");
  if (b1) {
    b1.className = "group-badge score-p1";
    b1.textContent = isPractice ? String(practiceScore) : String(6 - remP2);
  }
  if (s1) {
    s1.textContent = isPractice ? `Vasos restantes: ${remP2}` : `Vasos propios: ${remP1}/6`;
  }

  const b2 = document.getElementById("badge-p2");
  const s2 = document.getElementById("sub-p2");
  if (b2) {
    b2.className = "group-badge score-p2";
    b2.textContent = String(6 - remP1);
  }
  if (s2) {
    s2.textContent = `Vasos propios: ${remP2}/6`;
  }

  if (customBanner) {
    const bannerEl = document.getElementById("turn-banner");
    if (bannerEl) bannerEl.textContent = customBanner;
  }
}

export const cupPongGame = {
  id: "cuppong",
  name: "Cup Pong",

  init(context) {
    ctx = context;
    mode = "pvp";
    botDifficulty = "medium";
    turn = 1;
    gameOver = false;
    winner = null;
    practiceScore = 0;
    isCharging = false;
    isBallInFlight = false;
    botThinking = false;
    streak = { 1: 0, 2: 0 };
    reracked = { 1: false, 2: false };
    power = 0;
    remotePower = 0;
    aimYaw = getBaseYaw(1);
    aimPitch = DEFAULT_PITCH;

    document.querySelector(".pocketed-dropdown-wrapper")?.classList.add("hidden");
    document.getElementById("mobile-aim-pad")?.classList.add("dpad-mode");
    document.getElementById("btn-aim-up")?.classList.remove("hidden");
    document.getElementById("btn-aim-down")?.classList.remove("hidden");

    buildCupPongTable(ctx.worldGroup);
    spawnAllCups();
    createBall(ctx.worldGroup);
    initPredictiveArc(ctx.worldGroup);
    resetBallToShooter(1);

    updateHUD("Cup Pong · Turno: Jugador 1");
    ctx.setCameraMode(1);
  },

  restart(newMode = mode, newDiff = botDifficulty) {
    stopIntroMusic();
    ctx.setPaused(false);
    document.getElementById("pause-modal")?.classList.add("hidden");
    ctx.clearConfettiParticles();

    mode = newMode || "pvp";
    botDifficulty = newDiff || "medium";
    turn = 1;
    gameOver = false;
    winner = null;
    practiceScore = 0;
    isCharging = false;
    isBallInFlight = false;
    botThinking = false;
    streak = { 1: 0, 2: 0 };
    reracked = { 1: false, 2: false };
    power = 0;
    remotePower = 0;
    aimYaw = getBaseYaw(1);
    aimPitch = DEFAULT_PITCH;

    spawnAllCups();
    resetBallToShooter(1);

    document.getElementById("gameover-modal")?.classList.add("hidden");
    document.getElementById("start-modal")?.classList.add("hidden");

    updateHUD(
      mode === "practice"
        ? "Cup Pong · Práctica libre"
        : "Cup Pong · Turno: Jugador 1"
    );
    if (!ctx.getIsARSession()) ctx.setCameraMode(1);
  },

  updateHUD,

  getShotCameraCoords() {
    const activeTurn = onlineState.active ? onlineState.playerNum : turn;
    const sign = activeTurn === 1 ? -1 : 1;
    return {
      targetPos: new THREE.Vector3(sign * (TABLE_WIDTH / 2 + 2.4), 3.1, 0),
      lookAtPos: new THREE.Vector3(-sign * 1.4, 0.35, 0),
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
      const localUp = pipRotated ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, -1);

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
    if (!canUseTurbo()) {
      ctx.setTouchTurboActive(false);
    }
    const localTurbo =
      canUseTurbo() &&
      (!!ctx.keysPressed["Enter"] ||
        !!ctx.keysPressed["ShiftLeft"] ||
        !!ctx.keysPressed["ShiftRight"] ||
        ctx.getTouchTurboActive());
    const dt = localTurbo ? rawDt * 2.4 : rawDt;

    // Animar suavemente los discos de agua
    const tNow = performance.now() * 0.004;
    for (const c of cups) {
      if (c.scored || !c.liquidMesh) continue;
      c.liquidMesh.position.y = CUP_LIQUID_Y + Math.sin(tNow + c.x * 2) * 0.006;
    }
    updateSplashParticles(rawDt);

    // Apuntar horizontal y elevación
    if (!isBallInFlight && !gameOver && canLocalPlayerAct()) {
      const yawDir =
        ctx.keysPressed["ArrowLeft"] || ctx.getTouchAimDir() === -1
          ? -1
          : ctx.keysPressed["ArrowRight"] || ctx.getTouchAimDir() === 1
            ? 1
            : 0;
      const yawFast = !!(ctx.keysPressed["ShiftLeft"] || ctx.keysPressed["ShiftRight"]);
      if (yawDir !== 0) {
        const sign = turn === 1 ? 1 : -1;
        aimYaw = clampYawForPlayer(aimYaw + yawDir * sign * (yawFast ? 1.5 : 0.85) * dt, turn);
      }

      const elevDir =
        ctx.keysPressed["KeyW"] || (!isCharging && ctx.keysPressed["ArrowUp"]) || ctx.getTouchElevDir() === 1
          ? 1
          : ctx.keysPressed["KeyS"] || (!isCharging && ctx.keysPressed["ArrowDown"]) || ctx.getTouchElevDir() === -1
            ? -1
            : 0;
      if (elevDir !== 0) {
        aimPitch = THREE.MathUtils.clamp(aimPitch + elevDir * 0.75 * dt, MIN_PITCH, MAX_PITCH);
      }

      if (isCharging) {
        const braking = !!(ctx.keysPressed["ArrowDown"] || ctx.getTouchBrakeActive());
        const rate = braking ? -0.9 : 0.8;
        power = THREE.MathUtils.clamp(power + dt * rate, 0.04, 1);
      }

      if (onlineState.active && onlineState.connected && turn === onlineState.playerNum) {
        const now = performance.now();
        const curPow = isCharging ? power : 0;
        if (
          (aimYaw !== lastSentYaw || aimPitch !== lastSentPitch || curPow !== lastSentPower) &&
          now - lastAimSendTime >= 60
        ) {
          lastSentYaw = aimYaw;
          lastSentPitch = aimPitch;
          lastSentPower = curPow;
          lastAimSendTime = now;
          sendOnlineMessage({ type: "cp_aim", yaw: aimYaw, pitch: aimPitch, power: curPow });
        }
      }
    }

    // Interpolación de puntería remota en online
    if (onlineState.active && turn !== onlineState.playerNum && !isBallInFlight) {
      const alpha = 1 - Math.exp(-22 * rawDt);
      if (remoteTargetYaw !== null) {
        aimYaw = THREE.MathUtils.lerp(aimYaw, remoteTargetYaw, alpha);
      }
      if (remoteTargetPitch !== null) {
        aimPitch = THREE.MathUtils.lerp(aimPitch, remoteTargetPitch, alpha);
      }
    }

    // Simulación física cuando la pelota está en vuelo (acelerada en modo Turbo)
    if (isBallInFlight && ballMesh) {
      const simSteps = localTurbo ? 3 : 1;
      for (let s = 0; s < simSteps; s++) {
        flightTime += rawDt;
        updatePhysics(rawDt);
        checkLiquidTriggers();
        if (splashTriggeredThisTurn) break;
      }

      const body = ballMesh.userData.physicsBody;
      const vel = body ? body.getLinearVelocity() : null;
      const speed = vel ? vel.length() : 0;

      // Detectar bote ligero en mesa o choque en borde de vaso para audio
      const nowSound = performance.now();
      const onTable =
        Math.abs(ballMesh.position.x) <= TABLE_WIDTH / 2 &&
        Math.abs(ballMesh.position.z) <= TABLE_DEPTH / 2;
      if (onTable && ballMesh.position.y <= BALL_RADIUS + 0.04 && nowSound - lastTableBounceTime > 120) {
        bouncedOnTableThisTurn = true;
        playCupPongTableBounceSound(Math.min(1, speed / 8));
        lastTableBounceTime = nowSound;
      } else if (
        ballMesh.position.y >= CUP_HEIGHT - 0.1 &&
        ballMesh.position.y <= CUP_HEIGHT + BALL_RADIUS + 0.08 &&
        nowSound - lastRimHitTime > 120
      ) {
        for (const c of cups) {
          if (c.scored) continue;
          const d = Math.hypot(ballMesh.position.x - c.x, ballMesh.position.z - c.z);
          if (d >= CUP_TOP_R - 0.05 && d <= CUP_TOP_R + BALL_RADIUS + 0.05) {
            playCupRimHitSound(Math.min(1, speed / 7));
            lastRimHitTime = nowSound;
            break;
          }
        }
      }
      const outOfBounds =
        ballMesh.position.y < -0.6 ||
        Math.abs(ballMesh.position.x) > TABLE_WIDTH / 2 + 1.4 ||
        Math.abs(ballMesh.position.z) > TABLE_DEPTH / 2 + 1.4;

      if (outOfBounds || (flightTime > 0.65 && speed < 0.14) || flightTime > 4.2) {
        finishTurn();
      }
    }

    if (!isBallInFlight && !gameOver && isBotTurn()) {
      triggerBotShot();
    }

    updatePredictiveArc();
    updateMobileControlsVisibility();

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
    if (
      e.code === "Space" &&
      !isBallInFlight &&
      !isCharging &&
      !gameOver &&
      canLocalPlayerAct() &&
      !ctx.isStartModalOpen()
    ) {
      e.preventDefault();
      isCharging = true;
      power = INITIAL_POWER;
    }
  },

  onKeyUp(e) {
    if (e.code === "Space" && isCharging && canLocalPlayerAct()) {
      throwBall();
    }
  },

  canStartTouchAim() {
    return canLocalPlayerAct() && !isBallInFlight;
  },

  onTouchShootStart() {
    if (canLocalPlayerAct() && !isBallInFlight && !isCharging) {
      isCharging = true;
      power = INITIAL_POWER;
    }
  },

  onTouchShootEnd() {
    if (isCharging && canLocalPlayerAct()) {
      ctx.setTouchBrakeActive(false);
      throwBall();
    }
  },

  onTouchCancel() {
    ctx.setTouchBrakeActive(false);
    isCharging = false;
    power = 0;
  },

  canUseTurbo,
  onRewind() {},

  onSurrender() {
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

    const loser = turn;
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
    if (msg.type === "cp_aim") {
      remoteTargetYaw = msg.yaw;
      remoteTargetPitch = msg.pitch;
      remotePower = msg.power || 0;
    } else if (msg.type === "cp_shot") {
      remoteTargetYaw = null;
      remoteTargetPitch = null;
      remotePower = 0;
      throwBall(msg.power, msg.yaw, msg.pitch);
    } else if (msg.type === "cp_state" && !onlineState.isHost) {
      isBallInFlight = false;
      turn = msg.turn;
      gameOver = !!msg.gameOver;
      winner = msg.winner ?? null;

      const scoredSet = new Set(msg.scoredIds || []);
      cups.forEach((c) => {
        if (scoredSet.has(c.id) && !c.scored) {
          removeCupWithAnimation(c);
        }
      });

      updateHUD(msg.banner);
      if (msg.announcement) ctx.showWiiAnnouncement(msg.announcement);

      if (msg.result?.event === "win") {
        if (winner !== onlineState.playerNum) {
          playAwwSound();
          ctx.showGameOverModal(msg.result, "☠️");
        } else {
          playVictoryFanfare();
          playApplauseSound();
          ctx.playVictoryAnimation(msg.result, TABLE_WIDTH, TABLE_DEPTH);
        }
      } else {
        aimYaw = getBaseYaw(turn);
        aimPitch = DEFAULT_PITCH;
        resetBallToShooter(turn);
        if (!ctx.getIsARSession() && ctx.getCameraMode() === 1) {
          ctx.setCameraMode(1);
        }
      }
      if (Array.isArray(msg.cupPositions)) {
        const posMap = new Map(msg.cupPositions.map((p) => [p.id, p]));
        cups.forEach((c) => {
          const p = posMap.get(c.id);
          if (!p || c.scored) return;
          if (c.x !== p.x || c.z !== p.z) {
            c.x = p.x;
            c.z = p.z;
            c.mesh.position.set(p.x, 0, p.z);
            const body = c.mesh.userData.physicsBody;
            if (body) {
              const t = new AmmoLib.btTransform();
              t.setIdentity();
              t.setOrigin(new AmmoLib.btVector3(p.x, 0, p.z));
              body.setWorldTransform(t);
              body.activate();
            }
          }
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

  destroy() {
    document.querySelector(".pocketed-dropdown-wrapper")?.classList.remove("hidden");
    document.getElementById("mobile-aim-pad")?.classList.remove("dpad-mode");
    document.getElementById("btn-aim-up")?.classList.add("hidden");
    document.getElementById("btn-aim-down")?.classList.add("hidden");
    splashParticles.forEach((p) => ctx.worldGroup.remove(p.mesh));
    splashParticles = [];
    clearCups();
    tableGroup = null;
    ballMesh = null;
    arcGroup = null;
    arcDots = [];
  },
};
