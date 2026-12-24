import * as THREE from "three";

export const camP1 = new THREE.PerspectiveCamera(45, 1, 0.01, 100);
export const camP2 = new THREE.PerspectiveCamera(45, 1, 0.01, 100);
const pipCamSplit = new THREE.PerspectiveCamera(45, 16 / 10, 0.01, 100);

export const splitState = {
  camModeP1: 1, // 1: Tiro, 2: Cenital, 3: Libre 3D
  camModeP2: 1,
  cenitalRotP1: false,
  cenitalRotP2: false,
  pipP1: false,
  pipP2: false,
  unified: false,
};

let bound = false;

export function resetSplitState() {
  splitState.camModeP1 = 1;
  splitState.camModeP2 = 1;
  splitState.cenitalRotP1 = false;
  splitState.cenitalRotP2 = false;
  splitState.pipP1 = false;
  splitState.pipP2 = false;
  splitState.unified = false;
}

export function isHorizontalSplit(ctx) {
  return !!(ctx?.isTouchDevice || window.innerWidth <= 900);
}

export function isSplitActive(enabledForMatch, ctx) {
  if (!enabledForMatch || !ctx) return false;
  if (ctx.getIsARSession() || ctx.isStartModalOpen()) return false;
  if (splitState.unified) return false;
  return true;
}

export function bindSplitUI(handlers) {
  if (bound) return;
  bound = true;

  const cb = typeof handlers === "function" ? { onChange: handlers } : (handlers || {});

  document.getElementById("btn-split-p1-collapse")?.addEventListener("click", (e) => {
    e.stopPropagation();
    const bar = document.getElementById("split-bar-p1");
    const btn = document.getElementById("btn-split-p1-collapse");
    const collapsed = bar?.classList.toggle("collapsed");
    if (btn) btn.textContent = collapsed ? "▲" : "▼";
  });

  document.getElementById("btn-split-p2-collapse")?.addEventListener("click", (e) => {
    e.stopPropagation();
    const bar = document.getElementById("split-bar-p2");
    const btn = document.getElementById("btn-split-p2-collapse");
    const collapsed = bar?.classList.toggle("collapsed");
    if (btn) btn.textContent = collapsed ? "▲" : "▼";
  });

  [1, 2, 3].forEach((m) => {
    document.getElementById(`btn-split-p1-cam-${m}`)?.addEventListener("click", (e) => {
      e.stopPropagation();
      splitState.camModeP1 = m;
      cb.onChange?.();
    });
    document.getElementById(`btn-split-p2-cam-${m}`)?.addEventListener("click", (e) => {
      e.stopPropagation();
      splitState.camModeP2 = m;
      cb.onChange?.();
    });
  });

  document.getElementById("btn-split-p1-hv")?.addEventListener("click", (e) => {
    e.stopPropagation();
    splitState.cenitalRotP1 = !splitState.cenitalRotP1;
    splitState.camModeP1 = 2;
    cb.onChange?.();
  });

  document.getElementById("btn-split-p2-hv")?.addEventListener("click", (e) => {
    e.stopPropagation();
    splitState.cenitalRotP2 = !splitState.cenitalRotP2;
    splitState.camModeP2 = 2;
    cb.onChange?.();
  });

  document.getElementById("btn-split-p1-pip")?.addEventListener("click", (e) => {
    e.stopPropagation();
    splitState.pipP1 = !splitState.pipP1;
    cb.onChange?.();
  });

  document.getElementById("btn-split-p2-pip")?.addEventListener("click", (e) => {
    e.stopPropagation();
    splitState.pipP2 = !splitState.pipP2;
    cb.onChange?.();
  });

  const unify = (e) => {
    e.stopPropagation();
    splitState.unified = true;
    cb.onChange?.();
  };
  document.getElementById("btn-split-p1-unify")?.addEventListener("click", unify);
  document.getElementById("btn-split-p2-unify")?.addEventListener("click", unify);

  document.getElementById("btn-split-p1-pause")?.addEventListener("click", (e) => {
    e.stopPropagation();
    cb.onPause?.(1);
  });
  document.getElementById("btn-split-p2-pause")?.addEventListener("click", (e) => {
    e.stopPropagation();
    cb.onPause?.(2);
  });

  document.getElementById("btn-split-p1-surrender")?.addEventListener("click", (e) => {
    e.stopPropagation();
    cb.onSurrender?.(1);
  });
  document.getElementById("btn-split-p2-surrender")?.addEventListener("click", (e) => {
    e.stopPropagation();
    cb.onSurrender?.(2);
  });

  document.getElementById("btn-split-toggle")?.addEventListener("click", (e) => {
    e.stopPropagation();
    splitState.unified = !splitState.unified;
    cb.onChange?.();
  });
}

export function updateSplitOverlay({ enabledForMatch, ctx, keysP1 = "WASD", keysP2 = "↑ ↓ ← →" }) {
  const overlay = document.getElementById("split-overlay");
  const toggleBtn = document.getElementById("btn-split-toggle");
  const hudBottom = document.getElementById("hud-bottom");
  const btnPause = document.getElementById("btn-pause");
  const btnSurrender = document.getElementById("btn-surrender");

  const showInMatch = !!(enabledForMatch && ctx && !ctx.getIsARSession() && !ctx.isStartModalOpen());
  const splitNow = showInMatch && !splitState.unified;

  if (hudBottom) {
    hudBottom.classList.toggle("hidden", splitNow);
  }
  if (showInMatch) {
    btnPause?.classList.toggle("hidden", splitNow);
    btnSurrender?.classList.toggle("hidden", splitNow);
  }

  if (overlay) {
    overlay.classList.toggle("hidden", !splitNow);
    if (splitNow) {
      const horiz = isHorizontalSplit(ctx);
      overlay.classList.toggle("horizontal", horiz);
      overlay.classList.toggle("vertical", !horiz);

      const k1 = document.getElementById("split-p1-keys");
      const k2 = document.getElementById("split-p2-keys");
      if (k1) k1.textContent = `J1 · ${keysP1}`;
      if (k2) k2.textContent = `J2 · ${keysP2}`;

      [1, 2, 3].forEach((m) => {
        document.getElementById(`btn-split-p1-cam-${m}`)?.classList.toggle("active", splitState.camModeP1 === m);
        document.getElementById(`btn-split-p2-cam-${m}`)?.classList.toggle("active", splitState.camModeP2 === m);
      });
      document.getElementById("btn-split-p1-hv")?.classList.toggle("active", splitState.cenitalRotP1);
      document.getElementById("btn-split-p2-hv")?.classList.toggle("active", splitState.cenitalRotP2);

      const p1Pip = document.getElementById("btn-split-p1-pip");
      const p2Pip = document.getElementById("btn-split-p2-pip");
      if (p1Pip) {
        p1Pip.textContent = splitState.pipP1 ? "PiP: Cenital" : "PiP: Off";
        p1Pip.classList.toggle("active", splitState.pipP1);
      }
      if (p2Pip) {
        p2Pip.textContent = splitState.pipP2 ? "PiP: Cenital" : "PiP: Off";
        p2Pip.classList.toggle("active", splitState.pipP2);
      }

      const showUnify = splitState.camModeP1 !== 1 || splitState.camModeP2 !== 1;
      document.getElementById("btn-split-p1-unify")?.classList.toggle("hidden", !showUnify);
      document.getElementById("btn-split-p2-unify")?.classList.toggle("hidden", !showUnify);
    }
  }

  if (toggleBtn) {
    const canUnify =
      showInMatch &&
      (splitState.unified ||
        splitState.camModeP1 !== 1 ||
        splitState.camModeP2 !== 1 ||
        ctx.getCameraMode() !== 1);
    toggleBtn.classList.toggle("hidden", !canUnify);
    toggleBtn.textContent = splitState.unified ? "⊟ Dividir" : "⊞ Unificar";
  }
}

export function hideSplitOverlay() {
  document.getElementById("split-overlay")?.classList.add("hidden");
  document.getElementById("btn-split-toggle")?.classList.add("hidden");
  document.getElementById("hud-bottom")?.classList.remove("hidden");
  document.getElementById("btn-pause")?.classList.remove("hidden");
}

function renderSplitPip(renderer, scene, getPose, player, cenitalRot, vpX, vpY, vpW, vpH, invertUp) {
  const pipW = Math.max(120, Math.round(Math.min(vpW * 0.36, 220)));
  const pipH = Math.round(pipW * 0.62);
  const margin = 12;
  const x = vpX + (player === 1 ? margin : vpW - pipW - margin);
  const y = vpY + vpH - pipH - margin;

  const cenitalPose = getPose(player, 2, cenitalRot);
  pipCamSplit.aspect = pipW / pipH;
  pipCamSplit.updateProjectionMatrix();
  pipCamSplit.position.copy(cenitalPose.pos);
  const baseUp = cenitalPose.up ? cenitalPose.up.clone() : new THREE.Vector3(0, 1, 0);
  pipCamSplit.up.copy(invertUp ? baseUp.negate() : baseUp);
  pipCamSplit.lookAt(cenitalPose.target);

  renderer.clearDepth();
  renderer.setViewport(x, y, pipW, pipH);
  renderer.setScissor(x, y, pipW, pipH);
  renderer.render(scene, pipCamSplit);
}

export function renderSplitView(renderer, scene, ctx, getPose) {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const horiz = isHorizontalSplit(ctx);

  const pose1 = getPose(1, splitState.camModeP1, splitState.cenitalRotP1);
  const pose2 = getPose(2, splitState.camModeP2, splitState.cenitalRotP2);

  renderer.setScissorTest(true);

  if (horiz) {
    const hh = Math.floor(h / 2);
    camP1.aspect = w / Math.max(1, hh);
    camP1.updateProjectionMatrix();
    camP1.position.copy(pose1.pos);
    camP1.up.copy(pose1.up || new THREE.Vector3(0, 1, 0));
    camP1.lookAt(pose1.target);
    renderer.setViewport(0, 0, w, hh);
    renderer.setScissor(0, 0, w, hh);
    renderer.render(scene, camP1);
    if (splitState.pipP1) {
      renderSplitPip(renderer, scene, getPose, 1, splitState.cenitalRotP1, 0, 0, w, hh, false);
    }

    const topH = h - hh;
    camP2.aspect = w / Math.max(1, topH);
    camP2.updateProjectionMatrix();
    camP2.position.copy(pose2.pos);
    const baseUp2 = pose2.up ? pose2.up.clone() : new THREE.Vector3(0, 1, 0);
    camP2.up.copy(baseUp2.negate());
    camP2.lookAt(pose2.target);
    renderer.setViewport(0, hh, w, topH);
    renderer.setScissor(0, hh, w, topH);
    renderer.render(scene, camP2);
    if (splitState.pipP2) {
      renderSplitPip(renderer, scene, getPose, 2, splitState.cenitalRotP2, 0, hh, w, topH, true);
    }
  } else {
    const hw = Math.floor(w / 2);
    camP1.aspect = hw / Math.max(1, h);
    camP1.updateProjectionMatrix();
    camP1.position.copy(pose1.pos);
    camP1.up.copy(pose1.up || new THREE.Vector3(0, 1, 0));
    camP1.lookAt(pose1.target);
    renderer.setViewport(0, 0, hw, h);
    renderer.setScissor(0, 0, hw, h);
    renderer.render(scene, camP1);
    if (splitState.pipP1) {
      renderSplitPip(renderer, scene, getPose, 1, splitState.cenitalRotP1, 0, 0, hw, h, false);
    }

    const rightW = w - hw;
    camP2.aspect = rightW / Math.max(1, h);
    camP2.updateProjectionMatrix();
    camP2.position.copy(pose2.pos);
    camP2.up.copy(pose2.up || new THREE.Vector3(0, 1, 0));
    camP2.lookAt(pose2.target);
    renderer.setViewport(hw, 0, rightW, h);
    renderer.setScissor(hw, 0, rightW, h);
    renderer.render(scene, camP2);
    if (splitState.pipP2) {
      renderSplitPip(renderer, scene, getPose, 2, splitState.cenitalRotP2, hw, 0, rightW, h, false);
    }
  }

  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, w, h);
}

export function getSplitPointerTarget(clientX, clientY, rect, ctx) {
  const horiz = isHorizontalSplit(ctx);
  if (horiz) {
    const midY = rect.top + rect.height / 2;
    if (clientY >= midY) {
      const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
      const ndcY = -(((clientY - midY) / (rect.height / 2)) * 2 - 1);
      return { player: 1, cam: camP1, ndcX, ndcY, rotated180: false };
    }
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -(((clientY - rect.top) / (rect.height / 2)) * 2 - 1);
    return { player: 2, cam: camP2, ndcX, ndcY, rotated180: true };
  }

  const midX = rect.left + rect.width / 2;
  if (clientX < midX) {
    const ndcX = ((clientX - rect.left) / (rect.width / 2)) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    return { player: 1, cam: camP1, ndcX, ndcY, rotated180: false };
  }
  const ndcX = ((clientX - midX) / (rect.width / 2)) * 2 - 1;
  const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
  return { player: 2, cam: camP2, ndcX, ndcY, rotated180: false };
}
