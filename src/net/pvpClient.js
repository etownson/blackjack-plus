/**
 * Online PvP WebSocket Client for Blackjack+
 * Connects to the cheat-proof Cloudflare Worker + SQLite Durable Object backend.
 */

export const WORKER_URL_STORAGE_KEY = 'blackjack_plus_worker_url_v1';
export const SESSION_STORAGE_KEY = 'blackjack_plus_pvp_session_v1';

// Deployed Cloudflare Workers Free-Tier PvP server
export const DEFAULT_PVP_WORKER_URL = 'https://blackjack-plus-pvp.arturopius.workers.dev';

export function getPvpWorkerUrl() {
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem(WORKER_URL_STORAGE_KEY);
      if (saved && saved.trim()) return saved.trim().replace(/\/+$/, '');
    }
  } catch {
    // Ignore storage errors
  }
  return DEFAULT_PVP_WORKER_URL.replace(/\/+$/, '');
}

export function setPvpWorkerUrl(url) {
  try {
    if (typeof localStorage !== 'undefined') {
      const clean = String(url || '').trim().replace(/\/+$/, '');
      if (clean) localStorage.setItem(WORKER_URL_STORAGE_KEY, clean);
      else localStorage.removeItem(WORKER_URL_STORAGE_KEY);
    }
  } catch {
    // Ignore
  }
}

export function httpToWsUrl(httpUrl) {
  const clean = String(httpUrl || '').trim().replace(/\/+$/, '');
  if (clean.startsWith('https://')) return `wss://${clean.slice(8)}`;
  if (clean.startsWith('http://')) return `ws://${clean.slice(7)}`;
  return clean;
}

export function buildInviteLink(roomCode) {
  if (typeof window === 'undefined') return `?room=${roomCode}`;
  const url = new URL(window.location.href);
  url.searchParams.set('room', roomCode);
  return url.toString();
}

export function savePvpSession(session) {
  try {
    if (typeof sessionStorage !== 'undefined') {
      if (session) sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
      else sessionStorage.removeItem(SESSION_STORAGE_KEY);
    }
  } catch {
    // Ignore
  }
}

export function loadPvpSession() {
  try {
    if (typeof sessionStorage !== 'undefined') {
      const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    }
  } catch {
    // Ignore
  }
  return null;
}

export class PvpClient {
  constructor({
    workerUrl = getPvpWorkerUrl(),
    onState = () => {},
    onRoomMeta = () => {},
    onStatus = () => {},
    onError = () => {},
  } = {}) {
    this.workerUrl = workerUrl.replace(/\/+$/, '');
    this.onState = onState;
    this.onRoomMeta = onRoomMeta;
    this.onStatus = onStatus;
    this.onError = onError;

    this.ws = null;
    this.roomCode = null;
    this.seat = null;
    this.seatToken = null;
    this.closedIntentionally = false;
    this.reconnectTimer = null;
    this.pingTimer = null;
    this.reconnectAttempts = 0;
  }

  async checkHealth() {
    const res = await fetch(`${this.workerUrl}/health`, { method: 'GET' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  async createRoom({ playerName, avatarId, avatarPath, config }) {
    const res = await fetch(`${this.workerUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerName, avatarId, avatarPath, config }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Failed to create room (HTTP ${res.status})`);
    }
    this.roomCode = data.roomCode;
    this.seat = data.seat;
    this.seatToken = data.seatToken;
    savePvpSession({
      workerUrl: this.workerUrl,
      roomCode: this.roomCode,
      seat: this.seat,
      seatToken: this.seatToken,
    });
    this.connect();
    return data;
  }

  async joinRoom({ roomCode, playerName, avatarId, avatarPath }) {
    const cleanCode = String(roomCode || '').trim().toUpperCase();
    const res = await fetch(`${this.workerUrl}/api/rooms/${encodeURIComponent(cleanCode)}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerName, avatarId, avatarPath }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Failed to join room (HTTP ${res.status})`);
    }
    this.roomCode = data.roomCode;
    this.seat = data.seat;
    this.seatToken = data.seatToken;
    savePvpSession({
      workerUrl: this.workerUrl,
      roomCode: this.roomCode,
      seat: this.seat,
      seatToken: this.seatToken,
    });
    this.connect();
    return data;
  }

  resumeSession(session) {
    this.workerUrl = (session.workerUrl || this.workerUrl).replace(/\/+$/, '');
    this.roomCode = session.roomCode;
    this.seat = session.seat;
    this.seatToken = session.seatToken;
    this.connect();
  }

  connect() {
    if (!this.roomCode || this.seat === null || !this.seatToken) return;
    this.closedIntentionally = false;
    clearTimeout(this.reconnectTimer);

    const wsBase = httpToWsUrl(this.workerUrl);
    const params = new URLSearchParams({
      seat: String(this.seat),
      token: this.seatToken,
    });
    const wsUrl = `${wsBase}/api/rooms/${encodeURIComponent(this.roomCode)}/ws?${params}`;

    this.onStatus('connecting');
    try {
      this.ws = new WebSocket(wsUrl);
    } catch (err) {
      this.onStatus('disconnected');
      this.onError(err?.message || 'Unable to open WebSocket');
      return;
    }

    this.ws.addEventListener('open', () => {
      this.reconnectAttempts = 0;
      this.onStatus('connected');
      clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => {
        this.send({ type: 'ping' });
      }, 25000);
    });

    this.ws.addEventListener('message', (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      if (msg.type === 'state') {
        this.onState(msg.state);
      } else if (msg.type === 'room_meta') {
        this.onRoomMeta(msg);
      } else if (msg.type === 'error') {
        this.onError(msg.error || 'Server rejected action');
      }
    });

    this.ws.addEventListener('close', (ev) => {
      clearInterval(this.pingTimer);
      if (this.closedIntentionally) {
        this.onStatus('disconnected');
        return;
      }
      // 4403 / 4404 indicate expired or unauthorized room; stop retrying
      if (ev.code === 4403 || ev.code === 4404) {
        savePvpSession(null);
        this.onStatus('disconnected');
        this.onError('Room expired or closed.');
        return;
      }
      this.onStatus('reconnecting');
      const delay = Math.min(6000, 800 * Math.pow(1.6, this.reconnectAttempts));
      this.reconnectAttempts += 1;
      this.reconnectTimer = setTimeout(() => this.connect(), delay);
    });

    this.ws.addEventListener('error', () => {
      // Close event handles reconnect
    });
  }

  send(payload) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }

  sendAction(action) {
    return this.send({ type: 'action', action });
  }

  sendNextHandReady() {
    return this.send({ type: 'ready_next_hand' });
  }

  sendRematchRequest() {
    return this.send({ type: 'rematch' });
  }

  disconnect({ clearSavedSession = true } = {}) {
    this.closedIntentionally = true;
    clearTimeout(this.reconnectTimer);
    clearInterval(this.pingTimer);
    if (this.ws) {
      try {
        this.ws.close(1000, 'Client left');
      } catch {
        // Ignore
      }
      this.ws = null;
    }
    if (clearSavedSession) {
      savePvpSession(null);
    }
    this.onStatus('disconnected');
  }
}
