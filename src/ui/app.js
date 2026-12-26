/**
 * Blackjack+ Browser Application Controller
 * Supports both Solo vs. AI (random portrait from 50 avatars) and Online PvP (Cloudflare Edge).
 */

import {
  applyAction,
  createMatch,
  sanitizeStateForSeat,
  startNextHand,
  suitGlyph,
} from '../engine/game.js';
import { decideAIAction } from '../engine/ai.js';
import {
  OPPONENTS,
  getOpponentById,
  pickQuip,
  pickRandomOpponent,
} from '../data/opponents.js';
import {
  PvpClient,
  buildInviteLink,
  getPvpWorkerUrl,
  loadPvpSession,
  savePvpSession,
  setPvpWorkerUrl,
} from '../net/pvpClient.js';
import { sfx } from '../audio/sfx.js';

const PLAYER_NAME_KEY = 'blackjack_plus_player_name_v1';
const PLAYER_AVATAR_KEY = 'blackjack_plus_player_avatar_v1';

const ICON_SHUFFLE = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/></svg>`;
const ICON_SOUND_ON = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
const ICON_SOUND_OFF = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`;
const ICON_GEAR = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function loadSaved(key, fallback) {
  try {
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

function saveLocal(key, val) {
  try {
    localStorage.setItem(key, val);
  } catch {
    // Ignore
  }
}

// Initial player avatar & random AI challenger prior to match
const initialPlayerAvatar = getOpponentById(
  loadSaved(PLAYER_AVATAR_KEY, pickRandomOpponent().id)
);
const initialChallenger = pickRandomOpponent(initialPlayerAvatar.id);

const ui = {
  screen: 'lobby', // 'lobby' | 'game'
  mode: 'ai', // 'ai' | 'pvp'

  // Lobby settings
  playerName: loadSaved(PLAYER_NAME_KEY, 'Player'),
  playerAvatar: initialPlayerAvatar,
  aiChallenger: initialChallenger,
  maxHands: 10,
  bettingStreets: 1,
  joinCode: '',
  workerUrl: getPvpWorkerUrl(),
  serverHealth: 'checking', // 'checking' | 'online' | 'offline'
  showServerSettings: false,
  lobbyError: '',
  busy: false,

  // Active match state
  engineState: null, // Only used in local AI mode
  viewState: null,   // Seat-sanitized state used by BOTH AI and PvP!
  aiThinking: false,
  aiTimer: null,
  betAmount: 50,

  // PvP state
  pvpClient: null,
  pvpStatus: 'disconnected', // 'connecting' | 'connected' | 'reconnecting' | 'disconnected'
  pvpRoomCode: '',
  pvpSeat: 0,
  pvpMeta: {
    seatsConnected: [false, false],
    readyNextHand: [false, false],
    rematchRequested: [false, false],
  },

  // Overlays & UX helpers
  showRules: false,
  showLog: false,
  showMatchModal: false,
  toastText: '',
  toastTimer: null,
};

const appEl = document.getElementById('app');

function showToast(text) {
  ui.toastText = text;
  clearTimeout(ui.toastTimer);
  render();
  ui.toastTimer = setTimeout(() => {
    ui.toastText = '';
    render();
  }, 2400);
}

function syncBetBounds(view) {
  const legal = view?.legalActions;
  if (!legal) return;
  if (legal.canBet || legal.canRaise) {
    if (ui.betAmount < legal.minBetTo || ui.betAmount > legal.maxBetTo) {
      ui.betAmount = legal.minBetTo;
    }
  }
}

// ==================== SERVER HEALTH CHECK ====================
async function probeWorkerHealth() {
  ui.serverHealth = 'checking';
  render();
  try {
    const client = new PvpClient({ workerUrl: ui.workerUrl });
    await client.checkHealth();
    ui.serverHealth = 'online';
  } catch {
    ui.serverHealth = 'offline';
  }
  render();
}

// ==================== LOCAL AI MODE ====================
function startAIMatch({ keepSameChallenger = false } = {}) {
  clearTimeout(ui.aiTimer);
  ui.aiThinking = false;
  ui.showMatchModal = false;
  ui.lobbyError = '';

  // Randomly pick an AI avatar/opponent prior to every new match (unless explicitly rematching same rival)
  if (!keepSameChallenger) {
    ui.aiChallenger = pickRandomOpponent(ui.aiChallenger?.id || null);
  }

  const aiOpp = ui.aiChallenger;
  ui.mode = 'ai';
  ui.screen = 'game';
  ui.engineState = createMatch({
    player0: {
      name: ui.playerName.trim() || 'You',
      avatarId: ui.playerAvatar.id,
      avatarPath: ui.playerAvatar.avatarPath,
      title: 'Challenger',
      isAI: false,
    },
    player1: {
      id: aiOpp.id,
      name: aiOpp.name,
      avatarId: aiOpp.id,
      avatarPath: aiOpp.avatarPath,
      title: aiOpp.title,
      styleLabel: aiOpp.styleLabel,
      archetypeId: aiOpp.archetypeId,
      isAI: true,
    },
    config: {
      startingChips: 1000,
      maxHands: ui.maxHands,
      bettingStreets: ui.bettingStreets,
    },
    mode: 'ai',
  });

  sfx.card();
  refreshAIView();
  maybeScheduleAITurn();
}

function refreshAIView() {
  if (!ui.engineState) return;
  const prevPhase = ui.viewState?.phase;
  ui.viewState = sanitizeStateForSeat(ui.engineState, 0);
  syncBetBounds(ui.viewState);

  if (prevPhase !== 'showdown' && ui.viewState.phase === 'showdown') {
    playShowdownSound(ui.viewState, 0);
    // If AI won by fold with a busted hand, occasionally flex-reveal the bluff!
    const res = ui.engineState.showdownResult;
    if (res && res.wonByFold && res.winner === 1 && res.bluffDetected && Math.random() < 0.45) {
      setTimeout(() => {
        if (ui.engineState && ui.engineState.phase === 'showdown' && !ui.engineState.revealedSeats.includes(1)) {
          try {
            applyAction(ui.engineState, 1, { type: 'show_card' });
            ui.engineState.players[1].quip = pickQuip('bluffSuccess');
            ui.viewState = sanitizeStateForSeat(ui.engineState, 0);
            sfx.card();
            render();
          } catch {
            // Ignore
          }
        }
      }, 650);
    }
    if (ui.viewState.matchOver) {
      setTimeout(() => {
        if (ui.screen === 'game' && ui.viewState?.matchOver) {
          ui.showMatchModal = true;
          render();
        }
      }, 1100);
    }
  }
  render();
}

function playShowdownSound(view, mySeat) {
  const res = view.showdownResult;
  if (!res) return;
  if (res.winner === mySeat) sfx.win();
  else if (res.winner === 'split') sfx.chip();
  else sfx.lose();
}

function maybeScheduleAITurn() {
  if (ui.mode !== 'ai' || !ui.engineState) return;
  if (ui.engineState.phase === 'showdown' || ui.engineState.matchOver) {
    ui.aiThinking = false;
    return;
  }
  if (ui.engineState.toAct !== 1) {
    ui.aiThinking = false;
    return;
  }

  ui.aiThinking = true;
  render();
  clearTimeout(ui.aiTimer);

  const delay = 620 + Math.floor(Math.random() * 480);
  ui.aiTimer = setTimeout(() => {
    if (ui.mode !== 'ai' || !ui.engineState || ui.engineState.toAct !== 1) return;
    const { action, quip } = decideAIAction(ui.engineState, 1);
    if (quip) {
      ui.engineState.players[1].quip = quip;
    }
    try {
      applyAction(ui.engineState, 1, action);
      playActionSound(action.type);
    } catch (err) {
      console.error('AI action error:', err);
    }
    ui.aiThinking = false;
    refreshAIView();
    maybeScheduleAITurn();
  }, delay);
}

function playActionSound(type) {
  if (type === 'hit' || type === 'next_hand' || type === 'show_card') sfx.card();
  else if (type === 'bet' || type === 'raise' || type === 'call' || type === 'all_in') sfx.chip();
  else if (type === 'check' || type === 'stand') sfx.check();
  else if (type === 'fold') sfx.fold();
}

function dispatchPlayerAction(action) {
  if (ui.mode === 'ai') {
    if (!ui.engineState || ui.aiThinking) return;
    try {
      const beforeBust = ui.engineState.players[0].cards.length;
      if (action.type === 'next_hand') {
        startNextHand(ui.engineState);
      } else {
        applyAction(ui.engineState, 0, action);
      }
      playActionSound(action.type);
      // Distinct acoustic cue when the player hits and busts (still hidden from opponent!)
      if (action.type === 'hit' && ui.engineState.players[0].cards.length > beforeBust) {
        const myView = sanitizeStateForSeat(ui.engineState, 0);
        if (myView.players[0].handEval?.isBust) {
          sfx.bust();
        }
      }
      refreshAIView();
      maybeScheduleAITurn();
    } catch (err) {
      showToast(err.message);
    }
    return;
  }

  // Online PvP mode
  if (!ui.pvpClient) return;
  if (action.type === 'next_hand') {
    ui.pvpClient.sendNextHandReady();
    sfx.check();
    return;
  }
  playActionSound(action.type);
  ui.pvpClient.sendAction(action);
}

// ==================== ONLINE PVP MODE ====================
function initPvpClient() {
  if (ui.pvpClient) {
    ui.pvpClient.disconnect({ clearSavedSession: false });
  }
  ui.pvpClient = new PvpClient({
    workerUrl: ui.workerUrl,
    onStatus: (status) => {
      ui.pvpStatus = status;
      render();
    },
    onRoomMeta: (meta) => {
      ui.pvpMeta = {
        seatsConnected: meta.seatsConnected || [false, false],
        readyNextHand: meta.readyNextHand || [false, false],
        rematchRequested: meta.rematchRequested || [false, false],
      };
      render();
    },
    onState: (nextView) => {
      const prevPhase = ui.viewState?.phase;
      const prevSeq = ui.viewState?.seq;
      const prevMatchOver = ui.viewState?.matchOver;
      ui.viewState = nextView;
      ui.pvpSeat = nextView.viewerSeat;
      syncBetBounds(nextView);

      if (prevSeq && nextView.seq !== prevSeq) {
        if (prevPhase !== 'showdown' && nextView.phase === 'showdown') {
          playShowdownSound(nextView, nextView.viewerSeat);
        } else if (nextView.phase === 'draw' && prevPhase !== 'draw') {
          sfx.card();
        }
      }

      if (!prevMatchOver && nextView.matchOver) {
        setTimeout(() => {
          if (ui.screen === 'game' && ui.viewState?.matchOver) {
            ui.showMatchModal = true;
            render();
          }
        }, 1000);
      } else if (prevMatchOver && !nextView.matchOver) {
        ui.showMatchModal = false;
      }

      render();
    },
    onError: (msg) => {
      showToast(msg);
      ui.lobbyError = msg;
      ui.busy = false;
      render();
    },
  });
  return ui.pvpClient;
}

async function handleCreatePvpRoom() {
  ui.busy = true;
  ui.lobbyError = '';
  render();
  try {
    const client = initPvpClient();
    const res = await client.createRoom({
      playerName: ui.playerName.trim() || 'Host',
      avatarId: ui.playerAvatar.id,
      avatarPath: ui.playerAvatar.avatarPath,
      config: {
        startingChips: 1000,
        maxHands: ui.maxHands,
        bettingStreets: ui.bettingStreets,
      },
    });
    ui.mode = 'pvp';
    ui.pvpRoomCode = res.roomCode;
    ui.pvpSeat = res.seat;
    ui.screen = 'game';
    ui.showMatchModal = false;
    // Update URL cleanly without reloading
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('room', res.roomCode);
      window.history.replaceState({}, '', url.toString());
    } catch {
      // Ignore
    }
  } catch (err) {
    ui.lobbyError = err?.message || 'Could not reach Cloudflare PvP server.';
  } finally {
    ui.busy = false;
    render();
  }
}

async function handleJoinPvpRoom() {
  const code = ui.joinCode.trim().toUpperCase();
  if (code.length < 4) {
    ui.lobbyError = 'Enter a 6-character room code.';
    render();
    return;
  }
  ui.busy = true;
  ui.lobbyError = '';
  render();
  try {
    const client = initPvpClient();
    const res = await client.joinRoom({
      roomCode: code,
      playerName: ui.playerName.trim() || 'Challenger',
      avatarId: ui.playerAvatar.id,
      avatarPath: ui.playerAvatar.avatarPath,
    });
    ui.mode = 'pvp';
    ui.pvpRoomCode = res.roomCode;
    ui.pvpSeat = res.seat;
    ui.screen = 'game';
    ui.showMatchModal = false;
  } catch (err) {
    ui.lobbyError = err?.message || 'Unable to join room.';
  } finally {
    ui.busy = false;
    render();
  }
}

function leaveToLobby() {
  clearTimeout(ui.aiTimer);
  ui.aiThinking = false;
  if (ui.pvpClient) {
    ui.pvpClient.disconnect({ clearSavedSession: true });
    ui.pvpClient = null;
  }
  ui.engineState = null;
  ui.viewState = null;
  ui.pvpRoomCode = '';
  ui.showMatchModal = false;
  ui.showLog = false;
  ui.screen = 'lobby';
  // Roll a fresh random AI challenger upon returning to lobby!
  ui.aiChallenger = pickRandomOpponent(ui.aiChallenger?.id || null);
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete('room');
    window.history.replaceState({}, '', url.toString());
  } catch {
    // Ignore
  }
  render();
}

// ==================== RENDER HELPERS ====================
function renderPlayingCard(card, { isOwnHole = false } = {}) {
  if (!card || card.hidden) {
    return `
      <div class="playing-card card-back" aria-label="Hidden Hole Card">
        <div class="card-back-inner">21+</div>
      </div>
    `;
  }
  const isRed = card.suit === 'H' || card.suit === 'D';
  const glyph = suitGlyph(card.suit);
  return `
    <div class="playing-card ${isRed ? 'red' : ''} ${isOwnHole ? 'hole-own' : ''}" aria-label="${escapeHtml(card.rank)}${glyph}">
      <div class="card-corner">
        <span class="card-rank">${escapeHtml(card.rank)}</span>
        <span class="card-suit-sm">${glyph}</span>
      </div>
      <div class="card-center-suit">${glyph}</div>
      <div class="card-corner bottom">
        <span class="card-rank">${escapeHtml(card.rank)}</span>
        <span class="card-suit-sm">${glyph}</span>
      </div>
      ${isOwnHole ? '<span class="hole-ribbon">HOLE · HIDDEN</span>' : ''}
    </div>
  `;
}

function renderHandEval(player, isSelf, phase) {
  if (!player.cards || player.cards.length === 0) return '';

  // Fully revealed hand (your own, or showdown reveal)
  if (player.handEval) {
    const ev = player.handEval;
    let cls = 'total-badge';
    let text = ev.isSoft ? `Soft ${ev.total}` : `${ev.total}`;
    let hint = '';

    if (ev.isNatural) {
      cls += ' natural';
      text = 'NATURAL 21 ★';
      hint = isSelf && phase !== 'showdown' ? 'Beats multi-card 21!' : '';
    } else if (ev.total === 21) {
      cls += ' twentyone';
      text = '21';
    } else if (ev.isBust) {
      cls += ' bust';
      text = isSelf && phase !== 'showdown' ? `${ev.total} · BUST` : `BUST (${ev.total})`;
      if (isSelf && phase !== 'showdown') {
        const vis = player.visibleEval;
        hint = vis?.visibleBust
          ? 'Visible cards exceed 21!'
          : `Bluff live! Opponent sees ${vis?.visibleTotal || 0} + ?`;
      }
    } else if (isSelf && phase !== 'showdown') {
      const vis = player.visibleEval;
      hint = `Opponent sees ${vis?.visibleTotal || 0} + ?`;
    }

    return `
      <div class="hand-eval-stack">
        <div class="${cls}">${escapeHtml(text)}</div>
        ${hint ? `<div class="eval-hint ${ev.isBust ? 'bluff-tip' : ''}">${escapeHtml(hint)}</div>` : ''}
      </div>
    `;
  }

  // Opponent's masked hand
  const vis = player.visibleEval;
  if (!vis) return '';
  const visLabel = vis.visibleSoft ? `Soft ${vis.visibleTotal}` : `${vis.visibleTotal}`;
  const sub = player.cards.length > 2
    ? (vis.visibleBust ? 'Visible cards > 21 (Busted!)' : `${player.cards.length - 1} upcards + 1 hole`)
    : '1 upcard + 1 hidden hole';
  return `
    <div class="hand-eval-stack">
      <div class="total-badge">Showing ${escapeHtml(visLabel)} + ?</div>
      <div class="eval-hint">${escapeHtml(sub)}</div>
    </div>
  `;
}

function renderLobby() {
  const ai = ui.aiChallenger;
  const serverDotClass =
    ui.serverHealth === 'online'
      ? 'online'
      : ui.serverHealth === 'offline'
        ? 'error'
        : 'warn';
  const serverLabel =
    ui.serverHealth === 'online'
      ? 'Cloudflare Edge Online'
      : ui.serverHealth === 'offline'
        ? 'PvP Server Unreachable'
        : 'Checking PvP Server...';

  return `
    <div class="lobby-wrap">
      <header class="lobby-hero">
        <span class="brand-kicker">Heads-Up Poker-Style 21</span>
        <h1 class="brand-title">BLACKJACK+</h1>
        <p class="brand-sub">
          No house dealer. Both players ante into a shared pot, draw face-up, hide their busts, and duel in a high-stakes showdown betting round.
        </p>
      </header>

      <section class="lobby-grid">
        <!-- SOLO VS AI -->
        <article class="lobby-card featured">
          <div class="card-head">
            <h2>Solo Duel vs. AI</h2>
            <span class="mode-badge gold">50 Rivals</span>
          </div>

          <div class="challenger-box">
            <div class="avatar-circle">
              <img src="${escapeHtml(ai.avatarPath)}" alt="${escapeHtml(ai.name)}" />
            </div>
            <div class="challenger-info">
              <div class="challenger-kicker">Randomly Drawn Challenger</div>
              <div class="challenger-name">${escapeHtml(ai.name)}</div>
              <div class="challenger-style">${escapeHtml(ai.styleLabel)}</div>
              <div class="challenger-desc">${escapeHtml(ai.summary)}</div>
            </div>
            <button type="button" class="icon-btn" data-action="shuffle-ai" title="Draw another random AI opponent">
              ${ICON_SHUFFLE} Shuffle
            </button>
          </div>

          <div class="form-row">
            <span class="form-label">Match Length</span>
            <div class="pill-group">
              ${[
                [8, '8 Hands'],
                [10, '10 Hands'],
                [15, '15 Hands'],
                [0, 'Freezeout KO'],
              ]
                .map(
                  ([val, label]) => `
                    <button type="button" class="pill-btn ${ui.maxHands === val ? 'active' : ''}" data-set-hands="${val}">
                      ${label}
                    </button>
                  `
                )
                .join('')}
            </div>
          </div>

          <div class="form-row">
            <span class="form-label">Betting Structure</span>
            <div class="pill-group">
              <button type="button" class="pill-btn ${ui.bettingStreets === 1 ? 'active' : ''}" data-set-streets="1">
                1 Street · Showdown Bet
              </button>
              <button type="button" class="pill-btn ${ui.bettingStreets === 2 ? 'active' : ''}" data-set-streets="2">
                2 Streets · Upcard + Showdown
              </button>
            </div>
          </div>

          <button type="button" class="btn-primary" data-action="start-ai">
            Deal vs. ${escapeHtml(ai.name.split(' ')[0])} →
          </button>
        </article>

        <!-- ONLINE PVP -->
        <article class="lobby-card">
          <div class="card-head">
            <h2>Online Heads-Up PvP</h2>
            <span class="mode-badge">Cheat-Proof Edge</span>
          </div>

          <div class="pvp-identity-row">
            <div class="avatar-circle sm" title="Your table portrait">
              <img src="${escapeHtml(ui.playerAvatar.avatarPath)}" alt="Your portrait" />
            </div>
            <div class="form-row">
              <label class="form-label" for="player-name-input">Your Display Name</label>
              <input
                id="player-name-input"
                type="text"
                class="text-input"
                maxlength="20"
                placeholder="Your name"
                value="${escapeHtml(ui.playerName)}"
              />
            </div>
            <button type="button" class="icon-btn" data-action="cycle-player-avatar" title="Randomize your portrait">
              ${ICON_SHUFFLE} Portrait
            </button>
          </div>

          <button type="button" class="btn-emerald" data-action="create-pvp" ${ui.busy ? 'disabled' : ''}>
            ${ui.busy ? 'Connecting...' : 'Create Private PvP Room'}
          </button>

          <div class="divider-label">or join a friend’s code</div>

          <div class="join-row">
            <input
              id="join-code-input"
              type="text"
              class="text-input code-input"
              maxlength="8"
              placeholder="ROOM CODE"
              value="${escapeHtml(ui.joinCode)}"
            />
            <button type="button" class="btn-secondary" data-action="join-pvp" ${ui.busy ? 'disabled' : ''}>
              Join Table
            </button>
          </div>

          ${ui.lobbyError ? `<div class="error-banner">${escapeHtml(ui.lobbyError)}</div>` : ''}

          ${
            ui.showServerSettings
              ? `
                <div class="form-row">
                  <label class="form-label" for="worker-url-input">Cloudflare Worker URL</label>
                  <div class="join-row">
                    <input id="worker-url-input" type="url" class="text-input" value="${escapeHtml(ui.workerUrl)}" />
                    <button type="button" class="btn-secondary" data-action="save-worker-url">Save</button>
                  </div>
                </div>
              `
              : ''
          }

          <div class="server-bar">
            <span><span class="status-dot ${serverDotClass}"></span>${escapeHtml(serverLabel)}</span>
            <button type="button" class="icon-btn" data-action="toggle-server-settings">
              ${ICON_GEAR} Server
            </button>
          </div>
        </article>
      </section>

      <section class="rules-strip" aria-label="Core rules summary">
        <div class="rule-pill-card">
          <div class="rule-num">1</div>
          <div>
            <strong>1 Hole + 1 Upcard</strong>
            <p>Both ante into the shared pot. Your hole card stays secret until showdown.</p>
          </div>
        </div>
        <div class="rule-pill-card">
          <div class="rule-num">2</div>
          <div>
            <strong>Draw Face-Up · Busts Stay Hidden</strong>
            <p>Drawn cards land face-up. If you bust over 21, your turn quietly ends as “Stood.”</p>
          </div>
        </div>
        <div class="rule-pill-card">
          <div class="rule-num">3</div>
          <div>
            <strong>Bet, Raise, or Bluff the Pot</strong>
            <p>Closest to 21 wins. Fire a bold bet with a busted hand to make your rival fold!</p>
          </div>
        </div>
      </section>
    </div>
  `;
}

function renderPhaseStepper(view) {
  const steps =
    view.config.bettingStreets === 2
      ? [
          ['bet_upcard', 'Upcard Bet'],
          ['draw', 'Draw'],
          ['bet_showdown', 'Showdown Bet'],
          ['showdown', 'Showdown'],
        ]
      : [
          ['draw', 'Draw'],
          ['bet_showdown', 'Showdown Bet'],
          ['showdown', 'Showdown'],
        ];

  return `
    <div class="phase-track">
      ${steps
        .map(
          ([key, label]) => `
            <span class="phase-step ${view.phase === key ? 'active' : ''}">${label}</span>
          `
        )
        .join('')}
    </div>
  `;
}

function renderCenterHub(view, mySeat) {
  const res = view.showdownResult;
  if (view.phase === 'showdown' && res) {
    const iWon = res.winner === mySeat;
    const isSplit = res.winner === 'split';
    const cls = isSplit ? 'showdown-banner' : iWon ? 'showdown-banner win' : 'showdown-banner lose';
    let headline = '';
    if (isSplit) {
      headline = `SPLIT POT · $${res.potWon}`;
    } else if (iWon) {
      headline = res.bluffDetected
        ? `BLUFF SUCCEEDED! +$${res.potWon}`
        : `YOU WIN $${res.potWon}`;
    } else {
      const oppName = view.players[1 - mySeat].name;
      headline = res.bluffDetected
        ? `${oppName.toUpperCase()} BLUFFED YOU! ($${res.potWon})`
        : `${oppName.toUpperCase()} WINS $${res.potWon}`;
    }

    return `
      <div class="center-hub">
        ${renderPhaseStepper(view)}
        <div class="${cls}">
          <div>
            <div class="showdown-title">${escapeHtml(headline)}</div>
            <div class="showdown-reason">${escapeHtml(res.reason)}</div>
          </div>
        </div>
      </div>
    `;
  }

  const legal = view.legalActions;
  const showCallChip = legal.isTurn && legal.canCall && legal.callAmount > 0;
  return `
    <div class="center-hub">
      ${renderPhaseStepper(view)}
      <div class="pot-medallion">
        <span class="pot-label">Shared Pot</span>
        <span class="pot-value">$${view.pot.toLocaleString()}</span>
        ${showCallChip ? `<span class="call-chip">To Call $${legal.callAmount}</span>` : ''}
      </div>
    </div>
  `;
}

function renderSeat(player, { isSelf, isButton, isActiveTurn, phase }) {
  return `
    <div class="seat-zone ${isActiveTurn ? 'active-turn' : ''}">
      <div class="seat-identity">
        <div class="seat-avatar-wrap">
          <div class="seat-avatar">
            <img src="${escapeHtml(player.avatarPath || './assets/avatars/opp_01.jpg')}" alt="${escapeHtml(player.name)}" />
          </div>
          ${isButton ? '<div class="dealer-puck" title="Dealer Button (acts last)">D</div>' : ''}
        </div>
        <div class="seat-meta">
          <div class="seat-name-row">
            <span class="seat-name">${escapeHtml(player.name)}</span>
            ${player.lastAction ? `<span class="action-tag">${escapeHtml(player.lastAction)}</span>` : ''}
          </div>
          <div class="seat-sub">${escapeHtml(player.styleLabel || (isSelf ? 'Your Seat' : 'Online Rival'))}</div>
          <div class="chip-row">
            <span class="stack-pill">$${player.chips.toLocaleString()}</span>
            ${player.streetBet > 0 && phase !== 'showdown' ? `<span class="street-bet-pill">In Street $${player.streetBet}</span>` : ''}
          </div>
          ${player.quip ? `<div class="quip-bubble">“${escapeHtml(player.quip)}”</div>` : ''}
        </div>
      </div>

      <div class="cards-center">
        <div class="cards-row">
          ${player.cards
            .map((card, idx) =>
              renderPlayingCard(card, {
                isOwnHole: isSelf && idx === 0 && phase !== 'showdown',
              })
            )
            .join('')}
        </div>
      </div>

      ${renderHandEval(player, isSelf, phase)}
    </div>
  `;
}

function renderActionDock(view, mySeat) {
  const legal = view.legalActions;
  const opp = view.players[1 - mySeat];

  if (view.phase === 'waiting') {
    return `
      <footer class="action-dock">
        <div class="dock-status">
          <span class="dock-turn-label waiting">Waiting for opponent</span>
          <span class="dock-hint">Share room code ${escapeHtml(ui.pvpRoomCode)} to start the match.</span>
        </div>
        <div class="dock-controls">
          <button type="button" class="btn-secondary" data-action="copy-invite">Copy Invite Link</button>
          <button type="button" class="btn-danger" data-action="leave-game">Cancel Room</button>
        </div>
      </footer>
    `;
  }

  if (view.phase === 'showdown') {
    const pvpReadyMe = ui.mode === 'pvp' && ui.pvpMeta.readyNextHand[mySeat];
    const pvpReadyOpp = ui.mode === 'pvp' && ui.pvpMeta.readyNextHand[1 - mySeat];

    let nextLabel = 'Next Hand';
    if (view.matchOver) {
      nextLabel = 'View Match Summary';
    } else if (ui.mode === 'pvp') {
      if (pvpReadyMe) nextLabel = 'Waiting for Opponent...';
      else if (pvpReadyOpp) nextLabel = 'Opponent Ready — Deal Next Hand!';
    }

    return `
      <footer class="action-dock">
        <div class="dock-status">
          <span class="dock-turn-label">${view.matchOver ? 'Match Complete' : 'Hand Complete'}</span>
          <span class="dock-hint">${
            legal.canShowCard
              ? 'You won without showing! Reveal your hole card to flex a bluff, or deal on.'
              : 'Press Space or click to continue.'
          }</span>
        </div>
        <div class="dock-controls">
          ${
            legal.canShowCard
              ? `<button type="button" class="btn-secondary" data-action="show-card">Show Hole Card</button>`
              : ''
          }
          ${
            view.matchOver
              ? `<button type="button" class="btn-primary" data-action="open-match-modal">${nextLabel}</button>`
              : `<button type="button" class="btn-primary" data-action="next-hand" ${pvpReadyMe ? 'disabled' : ''}>${nextLabel}<span class="kbd">Space</span></button>`
          }
        </div>
      </footer>
    `;
  }

  // Waiting for opponent's turn
  if (!legal.isTurn) {
    const label =
      ui.mode === 'ai'
        ? `${opp.name} is thinking...`
        : `Waiting for ${opp.name}...`;
    const sub =
      view.phase === 'draw'
        ? 'Opponent is deciding whether to Hit or Stand.'
        : 'Opponent is weighing their bet.';
    return `
      <footer class="action-dock">
        <div class="dock-status">
          <span class="dock-turn-label waiting">${escapeHtml(label)}</span>
          <span class="dock-hint">${escapeHtml(sub)}</span>
        </div>
        <div class="dock-controls">
          <span class="hud-pill">Pot $${view.pot.toLocaleString()}</span>
        </div>
      </footer>
    `;
  }

  // Player's turn — DRAW PHASE
  if (view.phase === 'draw') {
    const myEval = view.players[mySeat].handEval;
    const hint = myEval?.isNatural
      ? 'You hold Natural 21! Stand pat and trap them in the betting round.'
      : 'Drawn cards land face-up. Busting (>21) stays hidden so you can bluff!';
    return `
      <footer class="action-dock">
        <div class="dock-status">
          <span class="dock-turn-label">Your Turn — Draw</span>
          <span class="dock-hint">${escapeHtml(hint)}</span>
        </div>
        <div class="dock-controls">
          <button type="button" class="btn-emerald" data-action="hit" ${legal.canHit ? '' : 'disabled'}>
            Hit <span class="kbd">H</span>
          </button>
          <button type="button" class="btn-primary" data-action="stand" ${legal.canStand ? '' : 'disabled'}>
            Stand <span class="kbd">S</span>
          </button>
        </div>
      </footer>
    `;
  }

  // Player's turn — BETTING PHASE
  const isRaise = legal.canRaise;
  const canWager = legal.canBet || legal.canRaise;
  const myEval = view.players[mySeat].handEval;
  const betHint = myEval?.isBust
    ? 'You busted — only a bold bluff can steal this pot!'
    : legal.canFold
      ? `Facing $${view.currentBet}. Call $${legal.callAmount}, raise, or fold.`
      : 'Check to see showdown free, or bet to pressure your rival.';

  const minTo = legal.minBetTo;
  const maxTo = legal.maxBetTo;
  const currentAmt = Math.max(minTo, Math.min(maxTo, ui.betAmount));
  const halfPot = Math.max(minTo, Math.min(maxTo, Math.round((view.pot * 0.5 + view.currentBet) / 25) * 25));
  const fullPot = Math.max(minTo, Math.min(maxTo, Math.round((view.pot + view.currentBet) / 25) * 25));

  return `
    <footer class="action-dock">
      <div class="dock-status">
        <span class="dock-turn-label">Your Turn — ${view.phase === 'bet_upcard' ? 'Upcard Bet' : 'Showdown Bet'}</span>
        <span class="dock-hint">${escapeHtml(betHint)}</span>
      </div>
      <div class="dock-controls">
        ${
          legal.canFold
            ? `<button type="button" class="btn-danger" data-action="fold">Fold <span class="kbd">F</span></button>`
            : ''
        }
        ${
          legal.canCheck
            ? `<button type="button" class="btn-secondary" data-action="check">Check <span class="kbd">C</span></button>`
            : ''
        }
        ${
          legal.canCall
            ? `<button type="button" class="btn-emerald" data-action="call">Call $${legal.callAmount} <span class="kbd">C</span></button>`
            : ''
        }
        ${
          canWager
            ? `
              <div class="bet-sizer">
                <button type="button" class="quick-size-btn" data-quick-bet="${minTo}">Min</button>
                <button type="button" class="quick-size-btn" data-quick-bet="${halfPot}">½ Pot</button>
                <button type="button" class="quick-size-btn" data-quick-bet="${fullPot}">Pot</button>
                <button type="button" class="quick-size-btn" data-quick-bet="${maxTo}">All-In</button>
                <input
                  id="bet-slider"
                  type="range"
                  class="bet-slider"
                  min="${minTo}"
                  max="${maxTo}"
                  step="${Math.max(5, Math.min(25, maxTo - minTo || 5))}"
                  value="${currentAmt}"
                />
                <span class="bet-amount-readout">$${currentAmt}</span>
              </div>
              <button type="button" class="btn-primary" data-action="wager">
                ${currentAmt >= maxTo ? `All-In $${maxTo}` : isRaise ? `Raise to $${currentAmt}` : `Bet $${currentAmt}`}
                <span class="kbd">R</span>
              </button>
            `
            : ''
        }
      </div>
    </footer>
  `;
}

function renderWaitingModal() {
  const inviteUrl = buildInviteLink(ui.pvpRoomCode);
  return `
    <div class="modal-backdrop">
      <div class="modal-card">
        <div class="modal-head">
          <h3>Private PvP Table Ready</h3>
          <span class="mode-badge">Room Open</span>
        </div>
        <div class="room-code-display">${escapeHtml(ui.pvpRoomCode)}</div>
        <div class="form-row">
          <span class="form-label">Direct Invite Link</span>
          <input type="text" class="text-input" readonly value="${escapeHtml(inviteUrl)}" />
        </div>
        <p style="margin:0;font-size:13px;color:var(--text-muted);line-height:1.45;">
          Send the link or 6-character code to a friend. The match begins automatically the moment they sit down — hole cards are encrypted &amp; dealt server-side on Cloudflare Edge.
        </p>
        <div class="modal-actions">
          <button type="button" class="btn-primary" data-action="copy-invite">Copy Invite Link</button>
          <button type="button" class="btn-secondary" data-action="leave-game">Cancel</button>
        </div>
      </div>
    </div>
  `;
}

function renderMatchOverModal(view, mySeat) {
  const winner = view.players[view.matchWinner];
  const iWon = view.matchWinner === mySeat;
  const myPlayer = view.players[mySeat];
  const oppPlayer = view.players[1 - mySeat];
  const reasonLabel =
    view.matchEndReason === 'knockout'
      ? 'Victory by Knockout'
      : view.matchEndReason === 'sudden_death'
        ? 'Sudden Death Tiebreaker Winner'
        : `Chip Leader after ${view.handNumber} Hands`;

  const rematchMine = ui.mode === 'pvp' && ui.pvpMeta.rematchRequested[mySeat];
  const rematchTheirs = ui.mode === 'pvp' && ui.pvpMeta.rematchRequested[1 - mySeat];

  return `
    <div class="modal-backdrop">
      <div class="modal-card">
        <div class="winner-hero">
          <div class="avatar-circle lg">
            <img src="${escapeHtml(winner.avatarPath || './assets/avatars/opp_01.jpg')}" alt="${escapeHtml(winner.name)}" />
          </div>
          <span class="brand-kicker">${escapeHtml(reasonLabel)}</span>
          <h3 class="winner-title">${iWon ? 'You Won the Duel!' : `${escapeHtml(winner.name)} Takes the Match`}</h3>
          <p class="winner-sub">
            Final Stacks: ${escapeHtml(myPlayer.name)} $${myPlayer.chips.toLocaleString()} — ${escapeHtml(oppPlayer.name)} $${oppPlayer.chips.toLocaleString()}
          </p>
        </div>

        <div class="stats-grid">
          <div class="stat-box">
            <span>Hands Played</span>
            <strong>${view.stats.handsPlayed}</strong>
          </div>
          <div class="stat-box">
            <span>Your Hand Wins</span>
            <strong>${view.stats.wins[mySeat]}</strong>
          </div>
          <div class="stat-box">
            <span>Busted Bluffs Won</span>
            <strong>${view.stats.bluffWins[mySeat]}</strong>
          </div>
          <div class="stat-box">
            <span>Biggest Pot</span>
            <strong>$${view.stats.biggestPot.toLocaleString()}</strong>
          </div>
        </div>

        <div class="modal-actions">
          ${
            ui.mode === 'ai'
              ? `
                <button type="button" class="btn-primary" data-action="rematch-next-ai">Next Random Rival →</button>
                <button type="button" class="btn-secondary" data-action="rematch-same-ai">Rematch ${escapeHtml(oppPlayer.name.split(' ')[0])}</button>
              `
              : `
                <button type="button" class="btn-primary" data-action="pvp-rematch" ${rematchMine ? 'disabled' : ''}>
                  ${rematchMine ? 'Waiting for Opponent...' : rematchTheirs ? 'Accept Rematch!' : 'Request Rematch'}
                </button>
              `
          }
          <button type="button" class="btn-secondary" data-action="leave-game">Lobby</button>
        </div>
      </div>
    </div>
  `;
}

function renderRulesModal() {
  return `
    <div class="modal-backdrop" data-close-modal="rules">
      <div class="modal-card" style="max-width:560px;">
        <div class="modal-head">
          <h3>Blackjack+ Rules</h3>
          <button type="button" class="icon-btn" data-action="close-modals">✕</button>
        </div>
        <ol class="rules-list">
          <li><strong>Shared Pot, No House Dealer:</strong> Both players post an escalating ante and compete head-to-head for the pot.</li>
          <li><strong>The Deal:</strong> Each player receives <strong>1 hidden Hole Card</strong> and <strong>1 face-up Upcard</strong>. The Dealer Button (<strong>D</strong>) rotates every hand and acts last.</li>
          <li><strong>Face-Up Draw &amp; Secret Busts:</strong> Hit as many times as you like while under 21; drawn cards land face-up. If you bust (&gt;21) or hit 21, your draw quietly ends as <em>Stood</em>—your opponent doesn’t know if you made 21 or busted!</li>
          <li><strong>Showdown Betting Round:</strong> No-limit Check, Bet, Call, Raise, Fold, or All-In. You can bluff with a busted hand to steal the pot without exposing your hole card.</li>
          <li><strong>Showdown Ranking:</strong> Closest non-busted hand to 21 wins. <strong>Natural 21</strong> (2-card 21) beats multi-card 21. Equal totals or double-busts split the pot.</li>
          <li><strong>Shortcuts:</strong> <code>H</code> Hit · <code>S</code> Stand · <code>F</code> Fold · <code>C</code> Check/Call · <code>R</code> Bet/Raise · <code>Space</code> Next Hand.</li>
        </ol>
        <div class="modal-actions">
          <button type="button" class="btn-primary" data-action="close-modals">Got It</button>
        </div>
      </div>
    </div>
  `;
}

function renderLogDrawer(view) {
  return `
    <div class="drawer-backdrop" data-close-modal="log">
      <aside class="drawer-panel">
        <div class="modal-head">
          <h3>Table Log</h3>
          <button type="button" class="icon-btn" data-action="close-modals">✕</button>
        </div>
        <div class="log-list">
          ${view.handLog
            .slice()
            .reverse()
            .map(
              (entry) => `
                <div class="log-item ${escapeHtml(entry.tone || 'info')}">
                  ${escapeHtml(entry.text)}
                </div>
              `
            )
            .join('')}
        </div>
      </aside>
    </div>
  `;
}

function renderGame() {
  const view = ui.viewState;
  if (!view) {
    return `
      <div class="lobby-wrap" style="text-align:center;">
        <h2 style="font-family:var(--font-display);color:var(--gold-bright);">Connecting to Table...</h2>
        <button type="button" class="btn-secondary" data-action="leave-game" style="max-width:200px;margin:0 auto;">Back to Lobby</button>
      </div>
    `;
  }

  const mySeat = view.viewerSeat;
  const oppSeat = 1 - mySeat;
  const me = view.players[mySeat];
  const opp = view.players[oppSeat];

  const handBadge = view.suddenDeath
    ? `SUDDEN DEATH · Hand ${view.handNumber}`
    : view.config.maxHands > 0
      ? `Hand ${view.handNumber} / ${view.config.maxHands}`
      : `Freezeout · Hand ${view.handNumber}`;

  const modePill =
    ui.mode === 'pvp'
      ? `<span class="hud-pill"><span class="status-dot ${ui.pvpStatus === 'connected' ? 'online' : 'warn'}"></span>Room <span class="mono">${escapeHtml(ui.pvpRoomCode)}</span></span>`
      : `<span class="hud-pill">Solo vs. AI</span>`;

  return `
    <div class="game-shell">
      <header class="topbar">
        <div class="topbar-left">
          <span class="topbar-brand">BLACKJACK+</span>
          ${modePill}
        </div>

        <div class="topbar-center">
          <span class="hud-pill ${view.suddenDeath ? 'danger' : 'gold'}">${escapeHtml(handBadge)}</span>
          <span class="hud-pill">Ante $${view.blindLevel.ante} · Min $${view.blindLevel.minBet}</span>
        </div>

        <div class="topbar-right">
          <button type="button" class="icon-btn" data-action="toggle-log">Log</button>
          <button type="button" class="icon-btn" data-action="toggle-rules">?</button>
          <button type="button" class="icon-btn" data-action="toggle-mute" title="Toggle Sound" aria-label="Toggle Sound">
            ${sfx.muted ? ICON_SOUND_OFF : ICON_SOUND_ON}
          </button>
          <button type="button" class="icon-btn" data-action="leave-game">Menu</button>
        </div>
      </header>

      <main class="stage">
        <section class="felt-table" aria-label="Blackjack+ Table">
          ${renderSeat(opp, {
            isSelf: false,
            isButton: view.button === oppSeat,
            isActiveTurn: view.toAct === oppSeat,
            phase: view.phase,
          })}

          ${renderCenterHub(view, mySeat)}

          ${renderSeat(me, {
            isSelf: true,
            isButton: view.button === mySeat,
            isActiveTurn: view.toAct === mySeat,
            phase: view.phase,
          })}
        </section>
      </main>

      ${renderActionDock(view, mySeat)}
    </div>

    ${view.phase === 'waiting' ? renderWaitingModal() : ''}
    ${ui.showMatchModal && view.matchOver ? renderMatchOverModal(view, mySeat) : ''}
    ${ui.showRules ? renderRulesModal() : ''}
    ${ui.showLog ? renderLogDrawer(view) : ''}
  `;
}

function render() {
  const html = ui.screen === 'lobby' ? renderLobby() : renderGame();
  appEl.innerHTML = `${html}${ui.toastText ? `<div class="toast">${escapeHtml(ui.toastText)}</div>` : ''}`;
  bindLiveInputs();
}

function bindLiveInputs() {
  const nameInput = document.getElementById('player-name-input');
  if (nameInput) {
    nameInput.addEventListener('input', (e) => {
      ui.playerName = e.target.value;
      saveLocal(PLAYER_NAME_KEY, ui.playerName);
    });
  }

  const joinInput = document.getElementById('join-code-input');
  if (joinInput) {
    joinInput.addEventListener('input', (e) => {
      ui.joinCode = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
      e.target.value = ui.joinCode;
    });
    joinInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') handleJoinPvpRoom();
    });
  }

  const slider = document.getElementById('bet-slider');
  if (slider) {
    slider.addEventListener('input', (e) => {
      ui.betAmount = Number(e.target.value);
      const readout = appEl.querySelector('.bet-amount-readout');
      const wagerBtn = appEl.querySelector('[data-action="wager"]');
      if (readout) readout.textContent = `$${ui.betAmount}`;
      if (wagerBtn && ui.viewState) {
        const legal = ui.viewState.legalActions;
        const label =
          ui.betAmount >= legal.maxBetTo
            ? `All-In $${legal.maxBetTo}`
            : legal.canRaise
              ? `Raise to $${ui.betAmount}`
              : `Bet $${ui.betAmount}`;
        wagerBtn.innerHTML = `${label} <span class="kbd">R</span>`;
      }
    });
  }
}

// ==================== GLOBAL CLICK & KEYBOARD HANDLERS ====================
appEl.addEventListener('click', (e) => {
  const target = e.target;

  // Backdrop dismiss for rules/log modals
  if (target.dataset?.closeModal) {
    ui.showRules = false;
    ui.showLog = false;
    render();
    return;
  }

  const handsBtn = target.closest('[data-set-hands]');
  if (handsBtn) {
    ui.maxHands = Number(handsBtn.dataset.setHands);
    render();
    return;
  }

  const streetsBtn = target.closest('[data-set-streets]');
  if (streetsBtn) {
    ui.bettingStreets = Number(streetsBtn.dataset.setStreets);
    render();
    return;
  }

  const quickBetBtn = target.closest('[data-quick-bet]');
  if (quickBetBtn) {
    ui.betAmount = Number(quickBetBtn.dataset.quickBet);
    render();
    return;
  }

  const btn = target.closest('[data-action]');
  if (!btn) return;
  const act = btn.dataset.action;

  switch (act) {
    case 'shuffle-ai':
      ui.aiChallenger = pickRandomOpponent(ui.aiChallenger.id);
      sfx.card();
      render();
      break;
    case 'cycle-player-avatar':
      ui.playerAvatar = pickRandomOpponent(ui.playerAvatar.id);
      saveLocal(PLAYER_AVATAR_KEY, ui.playerAvatar.id);
      sfx.card();
      render();
      break;
    case 'start-ai':
      startAIMatch({ keepSameChallenger: true });
      break;
    case 'create-pvp':
      handleCreatePvpRoom();
      break;
    case 'join-pvp':
      handleJoinPvpRoom();
      break;
    case 'toggle-server-settings':
      ui.showServerSettings = !ui.showServerSettings;
      render();
      break;
    case 'save-worker-url': {
      const inp = document.getElementById('worker-url-input');
      if (inp) {
        ui.workerUrl = inp.value.trim().replace(/\/+$/, '');
        setPvpWorkerUrl(ui.workerUrl);
        showToast('Saved PvP server URL');
        probeWorkerHealth();
      }
      break;
    }
    case 'copy-invite': {
      const link = buildInviteLink(ui.pvpRoomCode);
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(link).then(() => showToast('Invite link copied!'));
      } else {
        showToast(`Room code: ${ui.pvpRoomCode}`);
      }
      break;
    }
    case 'hit':
      dispatchPlayerAction({ type: 'hit' });
      break;
    case 'stand':
      dispatchPlayerAction({ type: 'stand' });
      break;
    case 'fold':
      dispatchPlayerAction({ type: 'fold' });
      break;
    case 'check':
      dispatchPlayerAction({ type: 'check' });
      break;
    case 'call':
      dispatchPlayerAction({ type: 'call' });
      break;
    case 'wager': {
      const legal = ui.viewState?.legalActions;
      if (!legal) break;
      const type = ui.betAmount >= legal.maxBetTo ? 'all_in' : legal.canRaise ? 'raise' : 'bet';
      dispatchPlayerAction({ type, amount: ui.betAmount });
      break;
    }
    case 'show-card':
      dispatchPlayerAction({ type: 'show_card' });
      break;
    case 'next-hand':
      dispatchPlayerAction({ type: 'next_hand' });
      break;
    case 'open-match-modal':
      ui.showMatchModal = true;
      render();
      break;
    case 'rematch-same-ai':
      startAIMatch({ keepSameChallenger: true });
      break;
    case 'rematch-next-ai':
      startAIMatch({ keepSameChallenger: false });
      break;
    case 'pvp-rematch':
      ui.pvpClient?.sendRematchRequest();
      showToast('Rematch requested!');
      break;
    case 'toggle-rules':
      ui.showRules = !ui.showRules;
      ui.showLog = false;
      render();
      break;
    case 'toggle-log':
      ui.showLog = !ui.showLog;
      ui.showRules = false;
      render();
      break;
    case 'close-modals':
      ui.showRules = false;
      ui.showLog = false;
      render();
      break;
    case 'toggle-mute':
      sfx.toggleMute();
      render();
      break;
    case 'leave-game':
      leaveToLobby();
      break;
  }
});

window.addEventListener('keydown', (e) => {
  if (ui.screen !== 'game' || !ui.viewState) return;
  if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;

  const key = e.key.toLowerCase();
  const legal = ui.viewState.legalActions;

  if (key === 'escape') {
    ui.showRules = false;
    ui.showLog = false;
    render();
    return;
  }
  if (ui.showRules || ui.showLog || ui.showMatchModal) return;

  if (ui.viewState.phase === 'showdown' && key === ' ') {
    e.preventDefault();
    if (ui.viewState.matchOver) {
      ui.showMatchModal = true;
      render();
    } else {
      dispatchPlayerAction({ type: 'next_hand' });
    }
    return;
  }

  if (!legal.isTurn) return;

  if (ui.viewState.phase === 'draw') {
    if (key === 'h' && legal.canHit) dispatchPlayerAction({ type: 'hit' });
    else if (key === 's' && legal.canStand) dispatchPlayerAction({ type: 'stand' });
  } else if (ui.viewState.phase === 'bet_upcard' || ui.viewState.phase === 'bet_showdown') {
    if (key === 'f' && legal.canFold) dispatchPlayerAction({ type: 'fold' });
    else if (key === 'c' && legal.canCheck) dispatchPlayerAction({ type: 'check' });
    else if (key === 'c' && legal.canCall) dispatchPlayerAction({ type: 'call' });
    else if (key === 'r' && (legal.canBet || legal.canRaise)) {
      const type = ui.betAmount >= legal.maxBetTo ? 'all_in' : legal.canRaise ? 'raise' : 'bet';
      dispatchPlayerAction({ type, amount: ui.betAmount });
    }
  }
});

// ==================== BOOTSTRAP ====================
function boot() {
  const params = new URLSearchParams(window.location.search);
  const urlRoom = params.get('room');
  const saved = loadPvpSession();

  if (saved && saved.roomCode && (!urlRoom || urlRoom.toUpperCase() === saved.roomCode)) {
    // Reconnect seamlessly on refresh
    ui.mode = 'pvp';
    ui.pvpRoomCode = saved.roomCode;
    ui.pvpSeat = saved.seat;
    ui.screen = 'game';
    const client = initPvpClient();
    client.resumeSession(saved);
  } else if (urlRoom) {
    ui.joinCode = urlRoom.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  }

  render();
  probeWorkerHealth();
}

boot();
