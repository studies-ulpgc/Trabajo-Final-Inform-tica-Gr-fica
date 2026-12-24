import * as THREE from "three";
import * as TWEEN from "@tweenjs/tween.js";
import {
  updatePhysics,
  getCueBallContacts,
  removeRigidBody,
  AmmoLib,
} from "../physics.js";
import {
  buildTable,
  POCKETS,
  POCKET_RADIUS,
  TABLE_WIDTH,
  TABLE_DEPTH,
} from "../table.js";
import { spawnBalls, balls, cueBall, BALL_RADIUS } from "../balls.js";
import {
  initCue,
  destroyCue,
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
  englishSpin,
  setEnglishSpin,
  adjustEnglishSpin,
} from "../cue.js";
import { onlineState, sendOnlineMessage } from "../online.js";
import {
  gameState,
  resetGameState,
  saveTurnSnapshot,
  rewindLastShot,
  registerBallPocketed,
  registerFirstBallHit,
  registerRailContact,
  evaluateTurnEnd,
  getRemainingCount,
  surrenderGame,
} from "../rules.js";
import {
  playBallCollisionSound,
  playPocketSound,
  playApplauseSound,
  playAwwSound,
  playVictoryFanfare,
  stopIntroMusic,
} from "../audio.js";
import { isBotTurn, triggerBotTurn } from "../bot.js";

const BALL_HEX = {
  1: "#f5b800", 2: "#1d4ed8", 3: "#dc2626", 4: "#581c87",
  5: "#f97316", 6: "#15803d", 7: "#7f1d1d", 8: "#111111",
};

const DIFF_LABELS = {
  easy: "Fácil",
  medium: "Medio",
  hard: "Difícil",
};

let ctx = null;
let wasMoving = false;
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
let lastPocketPos = new THREE.Vector3();
let lastPocketIdx = null;
let lastEightPocketIdx = null;
let targetPocketRing = null;
let freeBallPending = false;
let jumpShotArmed = false;
let freeBallListenerBound = false;
const fbRaycaster = new THREE.Raycaster();
const fbNdc = new THREE.Vector2();
const fbPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const fbInvMat = new THREE.Matrix4();

function canLocalPlayerAct() {
  if (gameState.gameOver || ctx.getIsPaused() || ctx.isStartModalOpen()) return false;
  if (ctx.getIsARSession() && !ctx.getArPlaced()) return false;
  if (isBotTurn()) return false;
  if (onlineState.active && (!onlineState.connected || gameState.turn !== onlineState.playerNum)) {
    return false;
  }
  return true;
}

function canUseTurbo() {
  if (gameState.gameOver || ctx.getIsPaused() || ctx.isStartModalOpen()) return false;
  if (ctx.getIsARSession() && !ctx.getArPlaced()) return false;
  if (gameState.mode === "bot") return true;
  if (onlineState.active && (!onlineState.connected || gameState.turn !== onlineState.playerNum)) {
    return false;
  }
  return true;
}

function areAllBallsStopped() {
  for (const ball of balls) {
    if (ball.userData.ballInfo.pocketed) continue;
    const vel = ball.userData.physicsBody.getLinearVelocity();
    if (vel.length() > 0.04) return false;
  }
  return true;
}

function updateMobileControlsVisibility() {
  const panel = document.getElementById("mobile-controls");
  if (!panel) return;

  const isAR = ctx.getIsARSession();
  const arPlaced = ctx.getArPlaced();
  const showPanel = (ctx.isTouchDevice || isAR) && !ctx.isStartModalOpen() && !gameState.gameOver && (!isAR || arPlaced);
  panel.classList.toggle("hidden", !showPanel);

  if (!showPanel) return;

  const canAct = canLocalPlayerAct();
  const isClientOnline = onlineState.active && !onlineState.isHost;
  const stopped = isClientOnline
    ? (!onlineState.remoteMoving && !isShooting)
    : (areAllBallsStopped() && !isShooting);

  const turboBtn = document.getElementById("btn-touch-turbo");
  if (turboBtn) {
    turboBtn.classList.toggle("hidden", !canUseTurbo());
    turboBtn.classList.toggle("active", ctx.getTouchTurboActive());
  }

  const aimPad = document.getElementById("mobile-aim-pad");
  const shootBtn = document.getElementById("btn-touch-shoot");
  const brakeBtn = document.getElementById("btn-touch-brake");
  const cancelBtn = document.getElementById("btn-touch-cancel");
  const jumpBtn = document.getElementById("btn-touch-jump");

  const canShootNow = canAct && stopped && !isShooting;
  const rules = ctx?.getActiveRules?.() || {};
  if (aimPad) aimPad.style.visibility = canShootNow ? "visible" : "hidden";
  if (shootBtn) {
    shootBtn.style.visibility = canShootNow || isCharging ? "visible" : "hidden";
    shootBtn.classList.toggle("charging", isCharging);
    shootBtn.textContent = isCharging ? "SOLTAR" : "🎱 TIRO";
  }
  if (jumpBtn) {
    jumpBtn.classList.toggle("hidden", !(rules.jumpShot && canShootNow));
    jumpBtn.classList.toggle("active", jumpShotArmed);
  }
  if (brakeBtn) brakeBtn.classList.toggle("hidden", !isCharging);
  if (cancelBtn) cancelBtn.classList.toggle("hidden", !isCharging);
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

function playEarlyEightAnimation(pocketPos, result) {
  if (gameState.mode === "bot" && result.winner === 1) {
    playVictoryFanfare();
    playApplauseSound();
    ctx.playVictoryAnimation(result, TABLE_WIDTH, TABLE_DEPTH);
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
  ctx.worldGroup.add(ring);

  new TWEEN.Tween(ring.scale)
    .to({ x: 6, y: 6, z: 6 }, 700)
    .easing(TWEEN.Easing.Quadratic.Out)
    .start();
  new TWEEN.Tween(ringMat)
    .to({ opacity: 0 }, 700)
    .onComplete(() => ctx.worldGroup.remove(ring))
    .start();

  if (ctx.getIsARSession()) {
    setTimeout(() => ctx.showGameOverModal(result, "💥"), 650);
    return;
  }

  ctx.controls.enabled = false;
  const camTarget = new THREE.Vector3(pocketPos.x * 0.6, 3.2, pocketPos.z * 0.6 + 2.6);
  new TWEEN.Tween(ctx.camera.position)
    .to({ x: camTarget.x, y: camTarget.y, z: camTarget.z }, 500)
    .easing(TWEEN.Easing.Cubic.Out)
    .onUpdate(() => {
      ctx.camera.position.x += (Math.random() - 0.5) * 0.14;
      ctx.camera.position.y += (Math.random() - 0.5) * 0.14;
      ctx.camera.lookAt(pocketPos);
    })
    .onComplete(() => ctx.showGameOverModal(result, "💥"))
    .start();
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
    for (let idx = 0; idx < POCKETS.length; idx++) {
      const pocket = POCKETS[idx];
      const dx = ball.position.x - pocket.x;
      const dz = ball.position.z - pocket.z;
      if (Math.hypot(dx, dz) < POCKET_RADIUS) {
        ball.userData.ballInfo.pocketed = true;
        lastPocketPos.copy(pocket);
        if (ball.userData.ballInfo.number === 8) {
          lastEightPocketIdx = idx;
        } else if (ball.userData.ballInfo.number !== 0) {
          lastPocketIdx = idx;
        }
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

function onTablePointerDownForFreeBall(e) {
  if (!freeBallPending || !canLocalPlayerAct() || !areAllBallsStopped() || isShooting) return;
  if (e.target !== ctx.renderer.domElement) return;

  const rect = ctx.renderer.domElement.getBoundingClientRect();
  fbNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  fbNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  fbRaycaster.setFromCamera(fbNdc, ctx.camera);

  ctx.worldGroup.updateMatrixWorld(true);
  fbInvMat.copy(ctx.worldGroup.matrixWorld).invert();
  const localRay = fbRaycaster.ray.clone().applyMatrix4(fbInvMat);
  const hit = new THREE.Vector3();
  if (!localRay.intersectPlane(fbPlane, hit)) return;

  const maxX = TABLE_WIDTH / 2 - BALL_RADIUS - 0.16;
  const maxZ = TABLE_DEPTH / 2 - BALL_RADIUS - 0.16;
  const px = THREE.MathUtils.clamp(hit.x, -maxX, maxX);
  const pz = THREE.MathUtils.clamp(hit.z, -maxZ, maxZ);

  const minClear = BALL_RADIUS * 2.15;
  for (const b of balls) {
    if (b === cueBall || b.userData.ballInfo.pocketed) continue;
    if (Math.hypot(b.position.x - px, b.position.z - pz) < minClear) return;
  }

  cueBall.position.set(px, BALL_RADIUS, pz);
  const body = cueBall.userData.physicsBody;
  if (body) {
    const t = new AmmoLib.btTransform();
    t.setIdentity();
    t.setOrigin(new AmmoLib.btVector3(px, BALL_RADIUS, pz));
    body.setWorldTransform(t);
    body.setLinearVelocity(new AmmoLib.btVector3(0, 0, 0));
    body.setAngularVelocity(new AmmoLib.btVector3(0, 0, 0));
    body.activate();
  }
  freeBallPending = false;
  updateHUD(`Bola colocada · Turno: Jugador ${gameState.turn}`);
  if (onlineState.active) {
    sendOnlineMessage({
      type: "sync_balls",
      final: true,
      balls: balls.map((b) => ({
        x: b.position.x, y: b.position.y, z: b.position.z,
        qx: b.quaternion.x, qy: b.quaternion.y, qz: b.quaternion.z, qw: b.quaternion.w,
        pocketed: b.userData.ballInfo.pocketed,
      })),
    });
  }
}

export const billiardsGame = {
  id: "billiards",
  name: "Billar 8",

  init(context) {
    ctx = context;
    wasMoving = false;
    victoryOrbitAngle = 0;
    lastCollisionSoundTime = 0;
    lastSentAimAngle = null;
    lastSentAimPower = null;
    lastSentTurbo = null;
    lastSentAimDir = 0;
    lastSentCharging = false;
    lastSentBraking = false;
    lastSentAimFast = false;
    lastBallSyncTime = 0;
    lastAimSendTime = 0;
    remoteTargetAimAngle = null;
    lastPocketIdx = null;
    lastEightPocketIdx = null;
    freeBallPending = false;
    jumpShotArmed = false;
    setEnglishSpin(0);

    buildTable(ctx.worldGroup);
    ctx.worldGroup.traverse((child) => {
      if (child.isMesh) child.receiveShadow = true;
    });
    spawnBalls(ctx.worldGroup);
    initCue(ctx.worldGroup);

    const ringGeo = new THREE.RingGeometry(POCKET_RADIUS * 0.85, POCKET_RADIUS * 1.15, 28);
    ringGeo.rotateX(-Math.PI / 2);
    targetPocketRing = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide, transparent: true, opacity: 0.9 })
    );
    targetPocketRing.visible = false;
    ctx.worldGroup.add(targetPocketRing);

    if (!freeBallListenerBound && ctx.renderer) {
      ctx.renderer.domElement.addEventListener("pointerdown", onTablePointerDownForFreeBall);
      freeBallListenerBound = true;
    }

    resetGameState("pvp");
    saveTurnSnapshot();
    updateHUD("Turno: Jugador 1 (Mesa abierta)");
    ctx.setCameraMode(1);
  },

  restart(newMode = gameState.mode, newDiff = gameState.botDifficulty) {
    stopIntroMusic();
    ctx.setPaused(false);
    document.getElementById("pause-modal")?.classList.add("hidden");

    ctx.clearConfettiParticles();
    balls.forEach((b) => {
      removeRigidBody(b);
      ctx.worldGroup.remove(b);
    });

    wasMoving = false;
    lastPocketIdx = null;
    lastEightPocketIdx = null;
    freeBallPending = false;
    jumpShotArmed = false;
    setEnglishSpin(0);
    if (targetPocketRing) targetPocketRing.visible = false;
    resetGameState(newMode, newDiff);
    spawnBalls(ctx.worldGroup);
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
    if (!ctx.getIsARSession()) ctx.setCameraMode(1);
  },

  updateHUD,

  getShotCameraCoords() {
    if (!cueBall) return null;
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
  },

  updatePipCamera(pipCamera, pipMode, pipRotated, labelEl) {
    if (labelEl) {
      labelEl.textContent = pipMode === 1 ? "Vista Cenital" : "Vista Bola Blanca";
    }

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

      pipCamera.position.copy(localCamPos).applyMatrix4(ctx.worldGroup.matrixWorld);
      const worldLookAt = localLookAt.clone().applyMatrix4(ctx.worldGroup.matrixWorld);
      const worldUp = localUp.clone().transformDirection(ctx.worldGroup.matrixWorld);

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

      pipCamera.position.copy(localCamPos).applyMatrix4(ctx.worldGroup.matrixWorld);
      const worldLookAt = localLookAt.clone().applyMatrix4(ctx.worldGroup.matrixWorld);
      pipCamera.lookAt(worldLookAt);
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
    const isTurbo = onlineState.active
      ? (gameState.turn === onlineState.playerNum ? localTurbo : onlineState.remoteTurbo)
      : localTurbo;
    const dt = isTurbo ? rawDt * 2.5 : rawDt;
    const isClientOnline = onlineState.active && !onlineState.isHost;
    const stopped = isClientOnline
      ? (!onlineState.remoteMoving && !isShooting)
      : (areAllBallsStopped() && !isShooting);

    const touchAimDir = ctx.getTouchAimDir();
    const localAimDir =
      !isShooting && canLocalPlayerAct()
        ? (ctx.keysPressed["ArrowLeft"] || touchAimDir === -1 ? -1 : ctx.keysPressed["ArrowRight"] || touchAimDir === 1 ? 1 : 0)
        : 0;
    const localAimFast = !!(ctx.keysPressed["ShiftLeft"] || ctx.keysPressed["ShiftRight"] || touchAimDir !== 0);
    const localBraking = !!(ctx.keysPressed["ArrowDown"] || ctx.getTouchBrakeActive());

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

    if (localAimDir !== 0) {
      const turnSpeed = localAimFast ? 1.85 : 1.1;
      setAimAngle(aimAngle + localAimDir * turnSpeed * dt);
    }

    const isARSession = ctx.getIsARSession();
    const cameraMode = ctx.getCameraMode();
    const camera = ctx.camera;
    const controls = ctx.controls;

    const simSteps = !stopped && isTurbo ? 4 : 1;
    if (!isClientOnline) {
      for (let s = 0; s < simSteps; s++) {
        updatePhysics(rawDt);

        for (const ballNumber of getCueBallContacts()) {
          registerFirstBallHit(ballNumber);
        }
        if (gameState.firstBallHit !== null && !gameState.railTouchedAfterContact) {
          const railLimitX = TABLE_WIDTH / 2 - BALL_RADIUS - 0.28;
          const railLimitZ = TABLE_DEPTH / 2 - BALL_RADIUS - 0.28;
          for (const b of balls) {
            if (b.userData.ballInfo.pocketed) continue;
            if (Math.abs(b.position.x) >= railLimitX || Math.abs(b.position.z) >= railLimitZ) {
              registerRailContact();
              break;
            }
          }
        }
        // Aplicar rebote lateral por efecto (englishSpin) cuando la blanca toca banda
        if (cueBall && !cueBall.userData.ballInfo.pocketed && cueBall.userData.englishSpin) {
          const spin = cueBall.userData.englishSpin;
          const limitX = TABLE_WIDTH / 2 - BALL_RADIUS - 0.19;
          const limitZ = TABLE_DEPTH / 2 - BALL_RADIUS - 0.19;
          if (Math.abs(cueBall.position.z) >= limitZ || Math.abs(cueBall.position.x) >= limitX) {
            const body = cueBall.userData.physicsBody;
            if (body) {
              const v = body.getLinearVelocity();
              const kick = spin * 1.15;
              if (Math.abs(cueBall.position.z) >= limitZ) {
                body.setLinearVelocity(new AmmoLib.btVector3(v.x() + kick, v.y(), v.z()));
              } else {
                body.setLinearVelocity(new AmmoLib.btVector3(v.x(), v.y(), v.z() + kick));
              }
            }
            cueBall.userData.englishSpin = 0;
          }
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
        const rules = ctx?.getActiveRules?.() || {};
        let result = evaluateTurnEnd(findFreeSpot, rules);

        // Regla Hardcore: Tronera obligatoria opuesta para la Bola 8
        if (
          rules.callPocketEight &&
          result?.event === "win" &&
          lastPocketIdx !== null &&
          lastEightPocketIdx !== null &&
          lastEightPocketIdx !== (5 - lastPocketIdx)
        ) {
          const loser = gameState.turn;
          const opp = loser === 1 ? 2 : 1;
          gameState.gameOver = true;
          gameState.winner = opp;
          result = {
            event: "early_eight_loss",
            winner: opp,
            reason: `Jugador ${loser} metió la Bola 8 en tronera incorrecta`,
          };
        }

        if (result) {
          if (rules.ballInHandFree && result.event === "foul" && gameState.mode !== "practice") {
            freeBallPending = true;
            updateHUD(`${result.message || result.reason} · Clic en mesa: bola en mano`);
          } else {
            updateHUD(result.message || result.reason);
          }

          if (result.event === "assigned") {
            const isBot = gameState.mode === "bot" && result.player === 2;
            const pName = isBot ? "BOT IA" : `JUGADOR ${result.player}`;
            const isSolid = result.assignedGroup === "solid";
            ctx.showWiiAnnouncement({
              title: `${pName}: ${isSolid ? "LISAS" : "RAYADAS"}`,
              sub: isSolid ? "Bolas 1 a 7" : "Bolas 9 a 15",
              type: isSolid ? "solid" : "stripe",
              badgeText: isSolid ? "1" : "9",
            });
            playApplauseSound();
          } else if (result.event === "keep_turn") {
            playApplauseSound();
          } else if (result.event === "foul") {
            ctx.showWiiAnnouncement({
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
            ctx.playVictoryAnimation(result, TABLE_WIDTH, TABLE_DEPTH);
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
        ctx.setCameraMode(1);
      }
    } else if (!stopped) {
      wasMoving = true;
    }

    if (stopped && !isShooting && !gameState.gameOver && isBotTurn()) {
      triggerBotTurn((msg) => updateHUD(msg));
    }

    if (!isARSession && stopped && !isShooting && !gameState.gameOver) {
      if (cameraMode === 1 && cueBall) {
        const { targetPos, lookAtPos } = this.getShotCameraCoords();
        camera.position.lerp(targetPos, 0.22);
        controls.target.lerp(lookAtPos, 0.25);
        camera.lookAt(controls.target);
      }
    }

    const confettiParticles = ctx.getConfettiParticles();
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

    if (onlineState.active && gameState.turn !== onlineState.playerNum && !isShooting) {
      if (onlineState.remoteAimDir !== 0) {
        const remoteSpeed = onlineState.remoteAimFast ? 1.85 : 1.1;
        setAimAngle(aimAngle + onlineState.remoteAimDir * remoteSpeed * dt);
      } else if (remoteTargetAimAngle !== null) {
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

    // Mostrar anillo en tronera obligatoria de la Bola 8 si aplica la regla
    if (targetPocketRing) {
      const rules = ctx?.getActiveRules?.() || {};
      const onEight = gameState.mode !== "practice" && gameState.groups[gameState.turn] && getRemainingCount(gameState.turn) === 0;
      if (rules.callPocketEight && onEight && lastPocketIdx !== null && !gameState.gameOver) {
        const reqPocket = POCKETS[5 - lastPocketIdx];
        targetPocketRing.visible = true;
        targetPocketRing.position.set(reqPocket.x, 0.025, reqPocket.z);
      } else {
        targetPocketRing.visible = false;
      }
    }

    updateCue(dt, stopped && !gameState.gameOver, !!(ctx.keysPressed["ArrowDown"] || ctx.getTouchBrakeActive()));
    updateMobileControlsVisibility();

    const session = ctx.renderer.xr.getSession();
    if (session && ctx.getArPlaced() && canLocalPlayerAct() && !isShooting) {
      for (const source of session.inputSources) {
        if (source.gamepad && source.gamepad.axes.length >= 3) {
          const axisX = source.gamepad.axes[2] || source.gamepad.axes[0] || 0;
          if (Math.abs(axisX) > 0.15) {
            setAimAngle(aimAngle + axisX * 1.5 * dt);
          }
        }
      }
    }
  },

  onKeyDown(e) {
    const rules = ctx?.getActiveRules?.() || {};
    if (e.code === "KeyJ" && rules.jumpShot && canLocalPlayerAct() && areAllBallsStopped() && !isShooting) {
      jumpShotArmed = !jumpShotArmed;
      updateHUD(
        jumpShotArmed
          ? "Salto armado ⤴: carga y suelta con Espacio para saltar"
          : `Turno: Jugador ${gameState.turn}`
      );
      return;
    }
    if ((e.code === "KeyQ" || e.code === "KeyE") && rules.englishSpin && canLocalPlayerAct() && areAllBallsStopped() && !isShooting) {
      adjustEnglishSpin(e.code === "KeyQ" ? -0.25 : 0.25);
      const pct = Math.round(englishSpin * 100);
      const dirLabel = pct === 0 ? "Centro" : pct < 0 ? `Izq ${Math.abs(pct)}%` : `Der ${pct}%`;
      updateHUD(`Efecto lateral: ${dirLabel}`);
      return;
    }
    if (
      e.code === "Space" &&
      areAllBallsStopped() &&
      !isCharging &&
      !isShooting &&
      !gameState.gameOver &&
      canLocalPlayerAct() &&
      !ctx.isStartModalOpen()
    ) {
      e.preventDefault();
      freeBallPending = false;
      saveTurnSnapshot();
      startCharge();
    }
  },

  onKeyUp(e) {
    if (e.code === "Space" && isCharging && canLocalPlayerAct()) {
      const doJump = jumpShotArmed;
      jumpShotArmed = false;
      releaseShot();
      if (doJump && cueBall?.userData.physicsBody) {
        setTimeout(() => {
          const body = cueBall?.userData.physicsBody;
          if (!body) return;
          const v = body.getLinearVelocity();
          body.setLinearVelocity(new AmmoLib.btVector3(v.x(), 4.1, v.z()));
          body.activate();
        }, 115);
      }
    }
  },

  canStartTouchAim() {
    return canLocalPlayerAct() && areAllBallsStopped() && !isShooting;
  },

  onTouchShootStart() {
    if (canLocalPlayerAct() && areAllBallsStopped() && !isCharging && !isShooting) {
      saveTurnSnapshot();
      startCharge();
    }
  },

  onTouchShootEnd() {
    if (isCharging && canLocalPlayerAct()) {
      ctx.setTouchBrakeActive(false);
      const doJump = jumpShotArmed;
      jumpShotArmed = false;
      releaseShot();
      if (doJump && cueBall?.userData.physicsBody) {
        setTimeout(() => {
          const body = cueBall?.userData.physicsBody;
          if (!body) return;
          const v = body.getLinearVelocity();
          body.setLinearVelocity(new AmmoLib.btVector3(v.x(), 4.1, v.z()));
          body.activate();
        }, 115);
      }
    }
  },

  onTouchCancel() {
    ctx.setTouchBrakeActive(false);
    cancelCharge();
  },

  onTouchJump() {
    const rules = ctx?.getActiveRules?.() || {};
    if (!rules.jumpShot || !canLocalPlayerAct() || !areAllBallsStopped() || isShooting) return;
    jumpShotArmed = !jumpShotArmed;
    updateHUD(
      jumpShotArmed
        ? "Salto armado ⤴: mantén 🎱 TIRO y suelta para saltar"
        : `Turno: Jugador ${gameState.turn}`
    );
  },

  canUseTurbo,

  onRewind() {
    if (areAllBallsStopped() && rewindLastShot()) {
      updateHUD("Tiro rebobinado ⏪");
    }
  },

  onSurrender() {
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
      ctx.showGameOverModal(res, "☠️");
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
      ctx.showGameOverModal(res, "☠️");
      return;
    }

    const res = surrenderGame();
    if (res) {
      updateHUD(res.reason);
      playVictoryFanfare();
      playApplauseSound();
      ctx.playVictoryAnimation(res, TABLE_WIDTH, TABLE_DEPTH);
    }
  },

  onOnlineMessage(msg) {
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
      if (!ctx.getIsARSession() && ctx.getCameraMode() === 1 && !gameState.gameOver) {
        ctx.setCameraMode(1);
      }
      updateHUD(msg.banner);
      if (msg.announcement) ctx.showWiiAnnouncement(msg.announcement);
      if (msg.result?.event === "win") ctx.playVictoryAnimation(msg.result, TABLE_WIDTH, TABLE_DEPTH);
      if (msg.result?.event === "early_eight_loss") ctx.showGameOverModal(msg.result, "💥");
    } else if (msg.type === "restart") {
      this.restart("pvp");
    } else if (msg.type === "surrender") {
      gameState.gameOver = true;
      gameState.winner = msg.winner;
      const res = { event: "win", winner: msg.winner, reason: msg.reason };
      updateHUD(msg.reason);
      playVictoryFanfare();
      playApplauseSound();
      ctx.playVictoryAnimation(res, TABLE_WIDTH, TABLE_DEPTH);
    }
  },

  isGameOver() {
    return gameState.gameOver;
  },

  getMode() {
    return gameState.mode;
  },

  getBotDifficulty() {
    return gameState.botDifficulty;
  },

  destroy() {
    document.getElementById("btn-touch-jump")?.classList.add("hidden");
    destroyCue();
    if (freeBallListenerBound && ctx?.renderer) {
      ctx.renderer.domElement.removeEventListener("pointerdown", onTablePointerDownForFreeBall);
      freeBallListenerBound = false;
    }
    targetPocketRing = null;
    freeBallPending = false;
    jumpShotArmed = false;
    wasMoving = false;
    remoteTargetAimAngle = null;
    balls.length = 0;
  },
};
