import { DurableObject } from 'cloudflare:workers';
import {
  applyAction,
  createMatch,
  sanitizeStateForSeat,
  startNextHand,
} from '../../src/engine/game.js';

/**
 * Blackjack+ — Cheat-Proof Online PvP Backend (Cloudflare Free Plan)
 *
 * Uses SQLite-backed Durable Objects (new_sqlite_classes) + WebSocket Hibernation API.
 * All shuffling, dealing, and turn validation run server-side inside the room's Durable Object.
 * Each seat receives ONLY a seat-masked view so opponent hole cards are never exposed over the wire.
 */

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_MESSAGE_BYTES = 64 * 1024;

function corsHeaders(extra = {}) {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    ...extra,
  };
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: corsHeaders({ 'Content-Type': 'application/json; charset=utf-8' }),
  });
}

function generateRoomCode(length = 6) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += ROOM_ALPHABET[bytes[i] % ROOM_ALPHABET.length];
  }
  return out;
}

function generateSeatToken() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(str) {
  const enc = new TextEncoder().encode(String(str || ''));
  const digest = await crypto.subtle.digest('SHA-256', enc);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function constantTimeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) {
    return false;
  }
  const enc = new TextEncoder();
  const bufA = enc.encode(a);
  const bufB = enc.encode(b);
  if (typeof crypto.subtle.timingSafeEqual === 'function') {
    return crypto.subtle.timingSafeEqual(bufA, bufB);
  }
  let diff = 0;
  for (let i = 0; i < bufA.length; i++) {
    diff |= bufA[i] ^ bufB[i];
  }
  return diff === 0;
}

function sanitizeName(raw, fallback) {
  const clean = String(raw || '').trim().slice(0, 20);
  return clean || fallback;
}

function sanitizeAvatarPath(raw) {
  const s = String(raw || '').trim();
  if (/^\.\/assets\/avatars\/opp_\d{2}\.jpg$/.test(s)) {
    return s;
  }
  return './assets/avatars/opp_01.jpg';
}

export class BlackjackMatchRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS room_meta (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          room_code TEXT NOT NULL,
          seat0_token_hash TEXT NOT NULL,
          seat1_token_hash TEXT,
          ready_next_json TEXT NOT NULL DEFAULT '[false,false]',
          rematch_json TEXT NOT NULL DEFAULT '[false,false]',
          created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS match_state (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          state_json TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );
      `);
    });
  }

  getMeta() {
    const rows = this.ctx.storage.sql
      .exec(
        'SELECT room_code, seat0_token_hash, seat1_token_hash, ready_next_json, rematch_json, created_at FROM room_meta WHERE id = 1'
      )
      .toArray();
    return rows[0] || null;
  }

  getState() {
    const rows = this.ctx.storage.sql
      .exec('SELECT state_json FROM match_state WHERE id = 1')
      .toArray();
    if (!rows[0]) return null;
    return JSON.parse(rows[0].state_json);
  }

  saveState(state) {
    this.ctx.storage.sql.exec(
      `INSERT INTO match_state (id, state_json, updated_at) VALUES (1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET state_json = excluded.state_json, updated_at = excluded.updated_at`,
      JSON.stringify(state),
      Date.now()
    );
  }

  updateFlags({ readyNextHand, rematchRequested }) {
    if (readyNextHand) {
      this.ctx.storage.sql.exec(
        'UPDATE room_meta SET ready_next_json = ? WHERE id = 1',
        JSON.stringify(readyNextHand)
      );
    }
    if (rematchRequested) {
      this.ctx.storage.sql.exec(
        'UPDATE room_meta SET rematch_json = ? WHERE id = 1',
        JSON.stringify(rematchRequested)
      );
    }
  }

  /**
   * RPC: Host initializes a brand-new room.
   */
  async initRoom({ roomCode, seat0TokenHash, hostInfo, config }) {
    if (this.getMeta()) {
      return { ok: false, error: 'Room already exists' };
    }
    const now = Date.now();
    const state = createMatch({
      player0: {
        name: sanitizeName(hostInfo?.name, 'Host'),
        avatarId: hostInfo?.avatarId || 'opp_01',
        avatarPath: sanitizeAvatarPath(hostInfo?.avatarPath),
        styleLabel: 'Room Host',
        isAI: false,
      },
      player1: {
        name: 'Waiting...',
        avatarId: 'opp_02',
        avatarPath: './assets/avatars/opp_02.jpg',
        styleLabel: 'Challenger',
        isAI: false,
      },
      config: {
        startingChips: 1000,
        maxHands: config?.maxHands === 0 ? 0 : Math.min(25, Math.max(4, Number(config?.maxHands) || 10)),
        bettingStreets: Number(config?.bettingStreets) === 2 ? 2 : 1,
      },
      mode: 'pvp',
      waitForGuest: true,
    });

    this.ctx.storage.sql.exec(
      `INSERT INTO room_meta (id, room_code, seat0_token_hash, seat1_token_hash, ready_next_json, rematch_json, created_at)
       VALUES (1, ?, ?, NULL, '[false,false]', '[false,false]', ?)`,
      roomCode,
      seat0TokenHash,
      now
    );
    this.saveState(state);
    await this.ctx.storage.setAlarm(now + ROOM_TTL_MS);

    console.log(JSON.stringify({ event: 'room_created', roomCode }));
    return { ok: true };
  }

  /**
   * RPC: Guest joins an open room as Seat 1 and triggers Hand 1 deal immediately!
   */
  async joinRoom({ seat1TokenHash, guestInfo }) {
    const meta = this.getMeta();
    if (!meta) {
      return { ok: false, status: 404, error: 'Room not found or expired.' };
    }
    if (meta.seat1_token_hash) {
      return { ok: false, status: 409, error: 'This table already has two players.' };
    }

    const state = this.getState();
    if (!state) {
      return { ok: false, status: 500, error: 'Room state missing.' };
    }

    state.players[1].name = sanitizeName(guestInfo?.name, 'Challenger');
    state.players[1].avatarId = guestInfo?.avatarId || 'opp_02';
    state.players[1].avatarPath = sanitizeAvatarPath(guestInfo?.avatarPath);
    state.players[1].styleLabel = 'Online Rival';

    // Deal Hand 1 immediately!
    startNextHand(state);

    // Persist FIRST before broadcasting
    this.ctx.storage.sql.exec(
      'UPDATE room_meta SET seat1_token_hash = ? WHERE id = 1',
      seat1TokenHash
    );
    this.saveState(state);
    await this.ctx.storage.setAlarm(Date.now() + ROOM_TTL_MS);

    this.broadcastState(state);
    this.broadcastMeta();

    console.log(JSON.stringify({ event: 'guest_joined', roomCode: meta.room_code }));
    return { ok: true };
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return jsonResponse({ error: 'Expected WebSocket upgrade' }, 426);
    }

    const meta = this.getMeta();
    if (!meta) {
      return jsonResponse({ error: 'Room not found or expired' }, 404);
    }

    const seatParam = url.searchParams.get('seat');
    const seat = seatParam === '0' ? 0 : seatParam === '1' ? 1 : -1;
    if (seat !== 0 && seat !== 1) {
      return jsonResponse({ error: 'Invalid seat' }, 400);
    }

    const token = url.searchParams.get('token') || '';
    const tokenHash = await sha256Hex(token);
    const expectedHash = seat === 0 ? meta.seat0_token_hash : meta.seat1_token_hash;
    if (!expectedHash || !constantTimeEqualHex(tokenHash, expectedHash)) {
      return jsonResponse({ error: 'Invalid seat token' }, 403);
    }

    const tag = `seat:${seat}`;
    for (const existing of this.ctx.getWebSockets(tag)) {
      try {
        existing.close(1000, 'Replaced by reconnecting session');
      } catch {
        // Ignore already-closed sockets
      }
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    this.ctx.acceptWebSocket(server, [tag]);
    server.serializeAttachment({ seat });

    await this.ctx.storage.setAlarm(Date.now() + ROOM_TTL_MS);

    const state = this.getState();
    if (state) {
      try {
        server.send(
          JSON.stringify({
            type: 'state',
            state: sanitizeStateForSeat(state, seat),
          })
        );
      } catch {
        // Ignore send failure on closing socket
      }
    }

    this.broadcastMeta();
    console.log(JSON.stringify({ event: 'ws_connected', roomCode: meta.room_code, seat }));
    return new Response(null, { status: 101, webSocket: client });
  }

  broadcastState(state) {
    for (const seat of [0, 1]) {
      const payload = JSON.stringify({
        type: 'state',
        state: sanitizeStateForSeat(state, seat),
      });
      for (const ws of this.ctx.getWebSockets(`seat:${seat}`)) {
        try {
          ws.send(payload);
        } catch {
          // Ignore broken sockets
        }
      }
    }
  }

  broadcastMeta() {
    const meta = this.getMeta();
    if (!meta) return;
    const msg = JSON.stringify({
      type: 'room_meta',
      roomCode: meta.room_code,
      seatsConnected: [
        this.ctx.getWebSockets('seat:0').length > 0,
        this.ctx.getWebSockets('seat:1').length > 0,
      ],
      readyNextHand: JSON.parse(meta.ready_next_json || '[false,false]'),
      rematchRequested: JSON.parse(meta.rematch_json || '[false,false]'),
    });
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(msg);
      } catch {
        // Ignore broken sockets
      }
    }
  }

  async webSocketMessage(ws, rawMessage) {
    if (typeof rawMessage !== 'string' || rawMessage.length > MAX_MESSAGE_BYTES) {
      return;
    }

    let msg;
    try {
      msg = JSON.parse(rawMessage);
    } catch {
      return;
    }

    if (msg.type === 'ping') {
      try {
        ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
      } catch {
        // Ignore
      }
      return;
    }

    const att = ws.deserializeAttachment() || {};
    const seat = att.seat;
    if (seat !== 0 && seat !== 1) return;

    const meta = this.getMeta();
    const state = this.getState();
    if (!meta || !state) return;

    if (msg.type === 'action' && msg.action) {
      try {
        // Reject next_hand via raw action so both players can view showdown via ready_next_hand
        if (msg.action.type === 'next_hand') {
          throw new Error('Use ready_next_hand in PvP mode');
        }
        applyAction(state, seat, msg.action);
        this.saveState(state);
        this.updateFlags({ readyNextHand: [false, false] });
        this.broadcastState(state);
        this.broadcastMeta();
      } catch (err) {
        try {
          ws.send(JSON.stringify({ type: 'error', error: err?.message || 'Invalid action' }));
        } catch {
          // Ignore
        }
      }
      return;
    }

    if (msg.type === 'ready_next_hand') {
      if (state.phase !== 'showdown' || state.matchOver) return;
      const ready = JSON.parse(meta.ready_next_json || '[false,false]');
      ready[seat] = true;

      if (ready[0] && ready[1]) {
        startNextHand(state);
        this.saveState(state);
        this.updateFlags({ readyNextHand: [false, false] });
        this.broadcastState(state);
        this.broadcastMeta();
      } else {
        this.updateFlags({ readyNextHand: ready });
        this.broadcastMeta();
      }
      return;
    }

    if (msg.type === 'rematch') {
      if (!state.matchOver) return;
      const rematch = JSON.parse(meta.rematch_json || '[false,false]');
      rematch[seat] = true;

      if (rematch[0] && rematch[1]) {
        const fresh = createMatch({
          player0: {
            name: state.players[0].name,
            avatarId: state.players[0].avatarId,
            avatarPath: state.players[0].avatarPath,
            styleLabel: 'Room Host',
            isAI: false,
          },
          player1: {
            name: state.players[1].name,
            avatarId: state.players[1].avatarId,
            avatarPath: state.players[1].avatarPath,
            styleLabel: 'Online Rival',
            isAI: false,
          },
          config: state.config,
          mode: 'pvp',
          waitForGuest: false,
        });
        this.saveState(fresh);
        this.updateFlags({
          readyNextHand: [false, false],
          rematchRequested: [false, false],
        });
        this.broadcastState(fresh);
        this.broadcastMeta();
        console.log(JSON.stringify({ event: 'pvp_rematch_started', roomCode: meta.room_code }));
      } else {
        this.updateFlags({ rematchRequested: rematch });
        this.broadcastMeta();
      }
    }
  }

  async webSocketClose(ws) {
    try {
      ws.close();
    } catch {
      // Ignore
    }
    this.broadcastMeta();
  }

  async webSocketError(ws) {
    try {
      ws.close(1011, 'Socket error');
    } catch {
      // Ignore
    }
    this.broadcastMeta();
  }

  async alarm() {
    if (this.ctx.getWebSockets().length === 0) {
      this.ctx.storage.sql.exec('DELETE FROM match_state');
      this.ctx.storage.sql.exec('DELETE FROM room_meta');
      console.log(JSON.stringify({ event: 'room_expired_cleanup' }));
    } else {
      await this.ctx.storage.setAlarm(Date.now() + ROOM_TTL_MS);
    }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }

    if (url.pathname === '/health' && request.method === 'GET') {
      return jsonResponse({ ok: true, service: 'blackjack-plus-pvp' });
    }

    // Create a new PvP room (Seat 0 = Host)
    if (url.pathname === '/api/rooms' && request.method === 'POST') {
      let body = {};
      try {
        body = await request.json();
      } catch {
        // Optional body
      }

      for (let attempt = 0; attempt < 5; attempt++) {
        const roomCode = generateRoomCode(6);
        const seatToken = generateSeatToken();
        const seat0TokenHash = await sha256Hex(seatToken);
        const stub = env.MATCH_ROOM.getByName(roomCode);
        const res = await stub.initRoom({
          roomCode,
          seat0TokenHash,
          hostInfo: {
            name: body.playerName,
            avatarId: body.avatarId,
            avatarPath: body.avatarPath,
          },
          config: body.config || {},
        });
        if (res.ok) {
          return jsonResponse({ roomCode, seat: 0, seatToken }, 201);
        }
      }
      return jsonResponse({ error: 'Could not allocate unique room code, please retry.' }, 503);
    }

    // Join an existing PvP room (Seat 1 = Guest)
    const joinMatch = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]{4,10})\/join$/i);
    if (joinMatch && request.method === 'POST') {
      const roomCode = joinMatch[1].toUpperCase();
      let body = {};
      try {
        body = await request.json();
      } catch {
        // Optional body
      }
      const seatToken = generateSeatToken();
      const seat1TokenHash = await sha256Hex(seatToken);
      const stub = env.MATCH_ROOM.getByName(roomCode);
      const res = await stub.joinRoom({
        seat1TokenHash,
        guestInfo: {
          name: body.playerName,
          avatarId: body.avatarId,
          avatarPath: body.avatarPath,
        },
      });
      if (!res.ok) {
        return jsonResponse({ error: res.error }, res.status || 400);
      }
      return jsonResponse({ roomCode, seat: 1, seatToken }, 200);
    }

    // WebSocket upgrade for Seat 0 or Seat 1
    const wsMatch = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]{4,10})\/ws$/i);
    if (wsMatch && request.method === 'GET') {
      const roomCode = wsMatch[1].toUpperCase();
      const stub = env.MATCH_ROOM.getByName(roomCode);
      return stub.fetch(request);
    }

    return jsonResponse({ error: 'Not Found' }, 404);
  },
};
