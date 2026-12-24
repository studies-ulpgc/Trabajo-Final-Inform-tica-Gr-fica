import * as THREE from "three";

export const camP1 = new THREE.PerspectiveCamera(45, 1, 0.01, 100);
export const camP2 = new THREE.PerspectiveCamera(45, 1, 0.01, 100);

export const splitState = {
  camModeP1: 1, // 1: Principal, 2: Cenital, 3: Libre 3D
  camModeP2: 1,
  unified: false,
};

let bound = false;

const MODE_LABELS = {
  1: "Vista Tiro",
  2: "Cenital",
  3: "Libre 3D",
};

export function resetSplitState() {
  splitState.camModeP1 = 1;
  splitState.camModeP2 = 1;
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

export function bindSplitUI(onChange) {
  if (bound) return;
  bound = true;

  document.getElementById("btn-split-p1-cam")?.addEventListener("click", (e) => {
    e.stopPropagation();
    splitState.camModeP1 = (splitState.camModeP1 % 3) + 1;
    onChange?.();
  });

  document.getElementById("btn-split-p2-cam")?.addEventListener("click", (e) => {
    e.stopPropagation();
    splitState.camModeP2 = (splitState.camModeP2 % 3) + 1;
    onChange?.();
  });

  document.getElementById("btn-split-toggle")?.addEventListener("click", (e) => {
    e.stopPropagation();
    splitState.unified = !splitState.unified;
    onChange?.();
  });
}

export function updateSplitOverlay({ enabledForMatch, ctx, keysP1 = "WASD", keysP2 = "↑ ↓ ← →" }) {
  const overlay = document.getElementById("split-overlay");
  const toggleBtn = document.getElementById("btn-split-toggle");

  const showInMatch = !!(enabledForMatch && ctx && !ctx.getIsARSession() && !ctx.isStartModalOpen());
  const splitNow = showInMatch && !splitState.unified;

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

      const c1 = document.getElementById("btn-split-p1-cam");
      const c2 = document.getElementById("btn-split-p2-cam");
      if (c1) c1.textContent = MODE_LABELS[splitState.camModeP1] || "Vista Tiro";
      if (c2) c2.textContent = MODE_LABELS[splitState.camModeP2] || "Vista Tiro";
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
}

export function renderSplitView(renderer, scene, ctx, getPose) {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const horiz = isHorizontalSplit(ctx);

  const pose1 = getPose(1, splitState.camModeP1);
  const pose2 = getPose(2, splitState.camModeP2);

  renderer.setScissorTest(true);

  if (horiz) {
    // Móvil / Tablet: división horizontal cara a cara
    // Mitad inferior (y = 0 .. hh): J1 orientación normal
    const hh = Math.floor(h / 2);
    camP1.aspect = w / Math.max(1, hh);
    camP1.updateProjectionMatrix();
    camP1.position.copy(pose1.pos);
    camP1.up.copy(pose1.up || new THREE.Vector3(0, 1, 0));
    camP1.lookAt(pose1.target);
    renderer.setViewport(0, 0, w, hh);
    renderer.setScissor(0, 0, w, hh);
    renderer.render(scene, camP1);

    // Mitad superior (y = hh .. h): J2 rotada 180° (al revés para el amigo enfrente)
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
  } else {
    // PC / Desktop: división vertical (J1 izquierda, J2 derecha)
    const hw = Math.floor(w / 2);
    camP1.aspect = hw / Math.max(1, h);
    camP1.updateProjectionMatrix();
    camP1.position.copy(pose1.pos);
    camP1.up.copy(pose1.up || new THREE.Vector3(0, 1, 0));
    camP1.lookAt(pose1.target);
    renderer.setViewport(0, 0, hw, h);
    renderer.setScissor(0, 0, hw, h);
    renderer.render(scene, camP1);

    const rightW = w - hw;
    camP2.aspect = rightW / Math.max(1, h);
    camP2.updateProjectionMatrix();
    camP2.position.copy(pose2.pos);
    camP2.up.copy(pose2.up || new THREE.Vector3(0, 1, 0));
    camP2.lookAt(pose2.target);
    renderer.setViewport(hw, 0, rightW, h);
    renderer.setScissor(hw, 0, rightW, h);
    renderer.render(scene, camP2);
  }

  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, w, h);
}

export function getSplitPointerTarget(clientX, clientY, rect, ctx) {
  const horiz = isHorizontalSplit(ctx);
  if (horiz) {
    const midY = rect.top + rect.height / 2;
    if (clientY >= midY) {
      // Mitad inferior -> J1
      const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
      const ndcY = -(((clientY - midY) / (rect.height / 2)) * 2 - 1);
      return { player: 1, cam: camP1, ndcX, ndcY, rotated180: false };
    }
    // Mitad superior -> J2 (rotada 180°)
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
