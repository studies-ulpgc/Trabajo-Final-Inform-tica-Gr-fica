/* global Peer */

export const onlineState = {
  active: false,
  isHost: false,
  playerNum: 1, // 1 = Host, 2 = Guest
  roomCode: null,
  connected: false,
  remoteTurbo: false,
  remoteMoving: false,
  remoteAimDir: 0,
  remoteAimFast: false,
  remoteCharging: false,
  remoteBraking: false,
};

let peer = null;
let conn = null;
let keepAliveTimer = null;
let callbacks = {};

// Configuración ICE con STUN + TURN para atravesar redes móviles (CGNAT / 4G / 5G)
const PEER_CONFIG = {
  debug: 1,
  config: {
    iceServers: [
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:stun1.l.google.com:19302" },
      { urls: "stun:global.stun.twilio.com:3478" },
      {
        urls: "turn:openrelay.metered.ca:80",
        username: "openrelayproject",
        credential: "openrelayproject",
      },
      {
        urls: "turn:openrelay.metered.ca:443",
        username: "openrelayproject",
        credential: "openrelayproject",
      },
      {
        urls: "turn:openrelay.metered.ca:443?transport=tcp",
        username: "openrelayproject",
        credential: "openrelayproject",
      },
    ],
  },
};

export function initOnlineCallbacks(cbs) {
  callbacks = cbs;
}

function generateRoomCode() {
  const rand = Math.random().toString(36).substring(2, 8).toUpperCase();
  return `billar-ar-${rand}`;
}

export function getRoomFromURL() {
  const params = new URLSearchParams(window.location.search);
  return params.get("room");
}

function setRoomInURL(code) {
  const url = new URL(window.location.href);
  if (code) {
    url.searchParams.set("room", code);
  } else {
    url.searchParams.delete("room");
  }
  window.history.replaceState({}, "", url.toString());
}

function startKeepAlive() {
  stopKeepAlive();
  keepAliveTimer = setInterval(() => {
    if (conn && conn.open) {
      conn.send({ type: "ping" });
    }
  }, 4000);
}

function stopKeepAlive() {
  if (keepAliveTimer) {
    clearInterval(keepAliveTimer);
    keepAliveTimer = null;
  }
}

export function hostOnlineRoom() {
  disconnectOnline();
  const code = generateRoomCode();
  onlineState.active = true;
  onlineState.isHost = true;
  onlineState.playerNum = 1;
  onlineState.roomCode = code;
  onlineState.connected = false;
  onlineState.remoteTurbo = false;
  onlineState.remoteMoving = false;
  onlineState.remoteAimDir = 0; 
  onlineState.remoteAimFast = false;
  onlineState.remoteCharging = false;
  onlineState.remoteBraking = false;

  setRoomInURL(code);
  const shareUrl = window.location.href;
  callbacks.onWaitingForGuest?.(shareUrl, code);

  peer = new Peer(code, PEER_CONFIG);

  peer.on("connection", (incomingConn) => {
    if (conn && conn.open) {
      incomingConn.close();
      return;
    }
    conn = incomingConn;
    setupConnectionEvents();
  });

  peer.on("error", (err) => {
    callbacks.onError?.(`Error de sala (${err.type || err.message}). Pulsa Cancelar e inténtalo de nuevo.`);
  });

  peer.on("disconnected", () => {
    if (peer && !peer.destroyed) {
      try { peer.reconnect(); } catch (_) {}
    }
  });
}

export function joinOnlineRoom(code) {
  disconnectOnline();
  onlineState.active = true;
  onlineState.isHost = false;
  onlineState.playerNum = 2;
  onlineState.roomCode = code;
  onlineState.connected = false;
  onlineState.remoteTurbo = false;
  onlineState.remoteMoving = false;
  onlineState.remoteAimDir = 0;
  onlineState.remoteAimFast = false;
  onlineState.remoteCharging = false;
  onlineState.remoteBraking = false;

  callbacks.onConnectingToHost?.(code);

  peer = new Peer(PEER_CONFIG);

  peer.on("open", () => {
    conn = peer.connect(code, { reliable: true });
    setupConnectionEvents();
  });

  peer.on("error", (err) => {
    setRoomInURL(null);
    callbacks.onError?.(`La sala ya no existe o expiró (${err.type || "error"}). Crea una nueva.`);
  });

  peer.on("disconnected", () => {
    if (peer && !peer.destroyed) {
      try { peer.reconnect(); } catch (_) {}
    }
  });
}

function setupConnectionEvents() {
  if (!conn) return;

  conn.on("open", () => {
    onlineState.connected = true;
    startKeepAlive();
    callbacks.onConnected?.(onlineState.isHost);
  });

  conn.on("data", (msg) => {
    if (!msg || !msg.type || msg.type === "ping") return;
    if (msg.type === "turbo") {
      onlineState.remoteTurbo = !!msg.active;
      return;
    }
    if (msg.type === "moving") {
      onlineState.remoteMoving = !!msg.active;
      return;
    }
    if (msg.type === "aim_input") {
      onlineState.remoteAimDir = msg.dir || 0;
      onlineState.remoteAimFast = !!msg.fast;
      if (typeof msg.angle === "number") {
        callbacks.onMessage?.({ type: "aim", angle: msg.angle, power: msg.power || 0 });
      }
      return;
    }
    if (msg.type === "charge_input") {
      onlineState.remoteCharging = !!msg.charging;
      onlineState.remoteBraking = !!msg.braking;
      if (typeof msg.power === "number") {
        callbacks.onMessage?.({ type: "aim", angle: msg.angle, power: msg.power });
      }
      return;
    }
    callbacks.onMessage?.(msg);
  });

  conn.on("close", () => {
    stopKeepAlive();
    onlineState.connected = false;
    onlineState.remoteTurbo = false;
    onlineState.remoteMoving = false;
    onlineState.remoteAimDir = 0;
    onlineState.remoteAimFast = false;
    onlineState.remoteCharging = false;
    onlineState.remoteBraking = false;
    setRoomInURL(null);
    callbacks.onDisconnected?.();
  });
}

export function sendOnlineMessage(data) {
  if (onlineState.active && onlineState.connected && conn && conn.open) {
    conn.send(data);
  }
}

export function disconnectOnline() {
  stopKeepAlive();
  if (conn) {
    try { conn.close(); } catch (_) {}
    conn = null;
  }
  if (peer) {
    try { peer.destroy(); } catch (_) {}
    peer = null;
  }
  onlineState.active = false;
  onlineState.isHost = false;
  onlineState.playerNum = 1;
  onlineState.roomCode = null;
  onlineState.connected = false;
  onlineState.remoteTurbo = false;
  onlineState.remoteMoving = false;
  onlineState.remoteAimDir = 0;
  onlineState.remoteAimFast = false;
  onlineState.remoteCharging = false;
  onlineState.remoteBraking = false;
  setRoomInURL(null);
}