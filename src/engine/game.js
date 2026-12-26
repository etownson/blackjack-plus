/**
 * Blackjack+ — Isomorphic Heads-Up Poker-Style Blackjack Engine
 *
 * Shared by:
 *   1) Browser client (local vs AI matches)
 *   2) Cloudflare Durable Object (cheat-proof server-authoritative Online PvP)
 *   3) Node unit tests
 *
 * Rules Summary:
 *   - 1v1 Shared Pot, no house dealer.
 *   - Both players post escalating ante and receive 1 face-down Hole Card + 1 face-up Upcard.
 *   - Draw Phase: Non-button draws first, then Button. Drawn cards are face-up.
 *     Crucial twist: Busting (> 21) ends your draw silently as "Stood" without revealing the bust!
 *   - Betting Phase: No-Limit Heads-Up Check / Bet / Call / Raise / Fold / All-In.
 *     You can bluff a busted hand to steal the pot without ever exposing your hole card!
 *   - Showdown: Closest non-busted total to 21 wins (Natural 2-card 21 beats multi-card 21).
 *     If both bust or tie equally, pot splits (odd chip to the Button).
 */

export const SUITS = ['S', 'H', 'D', 'C'];
export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

export const DEFAULT_MATCH_CONFIG = {
  startingChips: 1000,
  maxHands: 10, // 0 = Freezeout (play until knockout)
  bettingStreets: 1, // 1 = Post-Draw Showdown Bet only; 2 = Upcard Bet + Showdown Bet
};

export function secureRandomFloat() {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return arr[0] / 0x100000000;
  }
  return Math.random();
}

export function createDeck() {
  const deck = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      deck.push({ rank, suit, id: `${rank}${suit}` });
    }
  }
  return deck;
}

export function createShuffledDeck(rng = secureRandomFloat) {
  const deck = createDeck();
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = deck[i];
    deck[i] = deck[j];
    deck[j] = tmp;
  }
  return deck;
}

export function cardBaseValue(rank) {
  if (rank === 'A') return 11;
  if (rank === 'K' || rank === 'Q' || rank === 'J') return 10;
  return Number(rank);
}

/**
 * Evaluates a complete hand of cards (2+ cards).
 */
export function evaluateHand(cards) {
  let total = 0;
  let acesAsEleven = 0;
  for (const card of cards) {
    if (!card || card.hidden) continue;
    if (card.rank === 'A') {
      total += 11;
      acesAsEleven += 1;
    } else {
      total += cardBaseValue(card.rank);
    }
  }
  while (total > 21 && acesAsEleven > 0) {
    total -= 10;
    acesAsEleven -= 1;
  }
  const isBust = total > 21;
  const isSoft = !isBust && acesAsEleven > 0;
  const isNatural = cards.length === 2 && total === 21;
  return {
    total,
    isSoft,
    isBust,
    isNatural,
    cardCount: cards.length,
  };
}

/**
 * Evaluates ONLY the face-up cards (index 1..end; index 0 is the secret hole card).
 */
export function evaluateVisibleCards(cards) {
  const visible = cards.slice(1).filter((c) => c && !c.hidden);
  let total = 0;
  let acesAsEleven = 0;
  for (const card of visible) {
    if (card.rank === 'A') {
      total += 11;
      acesAsEleven += 1;
    } else {
      total += cardBaseValue(card.rank);
    }
  }
  while (total > 21 && acesAsEleven > 0) {
    total -= 10;
    acesAsEleven -= 1;
  }
  return {
    visibleTotal: total,
    visibleSoft: total <= 21 && acesAsEleven > 0,
    visibleCount: visible.length,
    visibleBust: total > 21,
  };
}

/**
 * Compares two evaluated hands at showdown.
 * Returns { winner: 0 | 1 | 'split', reason: string, winningLabel: string }
 */
export function compareHands(eval0, eval1) {
  if (eval0.isBust && eval1.isBust) {
    return {
      winner: 'split',
      reason: `Both busted (${eval0.total} vs ${eval1.total}) — Split Pot`,
    };
  }
  if (!eval0.isBust && eval1.isBust) {
    const label = eval0.isNatural ? 'Natural 21' : String(eval0.total);
    return {
      winner: 0,
      reason: `${label} beats Bust (${eval1.total})`,
    };
  }
  if (eval0.isBust && !eval1.isBust) {
    const label = eval1.isNatural ? 'Natural 21' : String(eval1.total);
    return {
      winner: 1,
      reason: `${label} beats Bust (${eval0.total})`,
    };
  }

  if (eval0.total > eval1.total) {
    const label = eval0.isNatural ? 'Natural 21' : String(eval0.total);
    return {
      winner: 0,
      reason: `${label} beats ${eval1.total}`,
    };
  }
  if (eval1.total > eval0.total) {
    const label = eval1.isNatural ? 'Natural 21' : String(eval1.total);
    return {
      winner: 1,
      reason: `${label} beats ${eval0.total}`,
    };
  }

  // Exact same total (<= 21): Natural 21 beats multi-card 21
  if (eval0.total === 21 && eval0.isNatural !== eval1.isNatural) {
    const winner = eval0.isNatural ? 0 : 1;
    return {
      winner,
      reason: 'Natural 21 beats multi-card 21',
    };
  }

  return {
    winner: 'split',
    reason: eval0.isNatural
      ? 'Both Natural 21 — Split Pot'
      : `Push at ${eval0.total} — Split Pot`,
  };
}

/**
 * Escalating ante & min-bet structure based on hand number.
 */
export function getBlindLevel(handNumber, maxHands = 10) {
  const n = Math.max(1, Number(handNumber) || 1);
  if (maxHands > 0 && n > maxHands) {
    return { level: 4, ante: 150, minBet: 300, suddenDeath: true };
  }
  if (maxHands > 0) {
    const pct = n / maxHands;
    if (pct <= 0.4) return { level: 1, ante: 25, minBet: 50, suddenDeath: false };
    if (pct <= 0.7) return { level: 2, ante: 50, minBet: 100, suddenDeath: false };
    return { level: 3, ante: 100, minBet: 200, suddenDeath: false };
  }
  // Freezeout mode (maxHands === 0): escalate every 4 hands
  if (n <= 4) return { level: 1, ante: 25, minBet: 50, suddenDeath: false };
  if (n <= 8) return { level: 2, ante: 50, minBet: 100, suddenDeath: false };
  if (n <= 12) return { level: 3, ante: 100, minBet: 200, suddenDeath: false };
  if (n <= 16) return { level: 4, ante: 150, minBet: 300, suddenDeath: false };
  return { level: 5, ante: 200, minBet: 400, suddenDeath: false };
}

function makePlayer(seat, info, startingChips) {
  return {
    seat,
    name: info?.name || (seat === 0 ? 'You' : 'Opponent'),
    avatarPath: info?.avatarPath || '',
    avatarId: info?.avatarId || info?.id || '',
    title: info?.title || '',
    styleLabel: info?.styleLabel || '',
    archetypeId: info?.archetypeId || null,
    isAI: Boolean(info?.isAI),
    chips: startingChips,
    cards: [],
    streetBet: 0,
    totalCommitted: 0,
    stood: false,
    folded: false,
    hasActedThisStreet: false,
    lastAction: '',
    quip: '',
  };
}

/**
 * Creates a fresh match state (starts in 'waiting' if waitForGuest, otherwise deals Hand 1 immediately).
 */
export function createMatch({
  player0,
  player1,
  config = {},
  mode = 'ai',
  waitForGuest = false,
  rng = secureRandomFloat,
}) {
  const mergedConfig = {
    startingChips: Math.max(200, Number(config.startingChips) || DEFAULT_MATCH_CONFIG.startingChips),
    maxHands:
      config.maxHands === 0
        ? 0
        : Math.max(1, Number(config.maxHands) || DEFAULT_MATCH_CONFIG.maxHands),
    bettingStreets: Number(config.bettingStreets) === 2 ? 2 : 1,
  };

  const state = {
    version: 1,
    mode, // 'ai' | 'pvp'
    config: mergedConfig,
    totalChipsInPlay: mergedConfig.startingChips * 2,
    handNumber: 0,
    button: rng() < 0.5 ? 0 : 1, // Rotates every hand
    phase: waitForGuest ? 'waiting' : 'ready',
    suddenDeath: false,
    blindLevel: getBlindLevel(1, mergedConfig.maxHands),
    pot: 0,
    currentBet: 0,
    lastRaiseSize: 50,
    toAct: 0,
    deck: [],
    players: [
      makePlayer(0, player0, mergedConfig.startingChips),
      makePlayer(1, player1, mergedConfig.startingChips),
    ],
    revealedSeats: [],
    showdownResult: null,
    matchOver: false,
    matchWinner: null,
    matchEndReason: null,
    handLog: [],
    stats: {
      handsPlayed: 0,
      wins: [0, 0],
      splits: 0,
      bluffWins: [0, 0],
      biggestPot: 0,
    },
    seq: 1,
  };

  if (!waitForGuest) {
    startNextHand(state, rng);
  }
  return state;
}

function pushLog(state, text, tone = 'info') {
  state.handLog.push({
    id: `${state.handNumber}-${state.handLog.length + 1}`,
    hand: state.handNumber,
    text,
    tone,
  });
  if (state.handLog.length > 60) {
    state.handLog.splice(0, state.handLog.length - 60);
  }
}

/**
 * Deals a new hand (rotates button on hands > 1, posts escalating antes, deals 1 hole + 1 upcard each).
 */
export function startNextHand(state, rng = secureRandomFloat) {
  if (state.matchOver) {
    throw new Error('Match is already over');
  }

  state.handNumber += 1;
  if (state.handNumber > 1) {
    state.button = 1 - state.button;
  }

  const blind = getBlindLevel(state.handNumber, state.config.maxHands);
  state.blindLevel = blind;
  state.suddenDeath = Boolean(blind.suddenDeath);
  state.deck = createShuffledDeck(rng);
  state.pot = 0;
  state.currentBet = 0;
  state.lastRaiseSize = blind.minBet;
  state.revealedSeats = [];
  state.showdownResult = null;

  for (const p of state.players) {
    p.cards = [];
    p.streetBet = 0;
    p.totalCommitted = 0;
    p.stood = false;
    p.folded = false;
    p.hasActedThisStreet = false;
    p.lastAction = '';
    p.quip = '';
  }

  // Equalized effective ante so short stacks never create dead side chips in 1v1
  const effectiveAnte = Math.min(blind.ante, state.players[0].chips, state.players[1].chips);
  for (const p of state.players) {
    p.chips -= effectiveAnte;
    p.totalCommitted += effectiveAnte;
    state.pot += effectiveAnte;
  }

  // Deal 1 face-down Hole Card (index 0) and 1 face-up Upcard (index 1) to each player
  // Starting with non-button, alternating
  const first = 1 - state.button;
  const second = state.button;
  state.players[first].cards.push(state.deck.pop());
  state.players[second].cards.push(state.deck.pop());
  state.players[first].cards.push(state.deck.pop());
  state.players[second].cards.push(state.deck.pop());

  const header = state.suddenDeath
    ? `Sudden Death Hand #${state.handNumber} — Ante $${effectiveAnte}`
    : `Hand #${state.handNumber}${state.config.maxHands > 0 ? `/${state.config.maxHands}` : ''} — Ante $${effectiveAnte}`;
  pushLog(state, header, 'phase');

  // Decide opening phase
  const anyoneAllIn = state.players[0].chips === 0 || state.players[1].chips === 0;
  if (state.config.bettingStreets === 2 && !anyoneAllIn) {
    enterBettingPhase(state, 'bet_upcard');
  } else {
    enterDrawPhase(state);
  }

  state.seq += 1;
  return state;
}

function enterDrawPhase(state) {
  state.phase = 'draw';
  state.currentBet = 0;
  for (const p of state.players) {
    p.streetBet = 0;
    p.stood = false;
    p.hasActedThisStreet = false;
    p.lastAction = '';
  }
  state.toAct = 1 - state.button; // Non-button draws first
}

function enterBettingPhase(state, phaseName) {
  const anyoneAllIn = state.players[0].chips === 0 || state.players[1].chips === 0;
  if (anyoneAllIn) {
    if (phaseName === 'bet_upcard') {
      enterDrawPhase(state);
    } else {
      resolveShowdown(state);
    }
    return;
  }

  state.phase = phaseName;
  state.currentBet = 0;
  state.lastRaiseSize = state.blindLevel.minBet;
  for (const p of state.players) {
    p.streetBet = 0;
    p.hasActedThisStreet = false;
    p.lastAction = '';
  }
  state.toAct = 1 - state.button; // Non-button acts first
}

function awardPotAndFinishHand(state, { winner, reason, wonByFold = false, winnerWasBusted = false }) {
  const potWon = state.pot;
  if (potWon > state.stats.biggestPot) {
    state.stats.biggestPot = potWon;
  }
  state.stats.handsPlayed += 1;

  if (winner === 'split') {
    const half = Math.floor(potWon / 2);
    const odd = potWon - half * 2;
    state.players[0].chips += half + (state.button === 0 ? odd : 0);
    state.players[1].chips += half + (state.button === 1 ? odd : 0);
    state.stats.splits += 1;
  } else {
    state.players[winner].chips += potWon;
    state.stats.wins[winner] += 1;
    if (wonByFold && winnerWasBusted) {
      state.stats.bluffWins[winner] += 1;
    }
  }

  state.pot = 0;
  state.phase = 'showdown';
  state.toAct = null;

  const eval0 = evaluateHand(state.players[0].cards);
  const eval1 = evaluateHand(state.players[1].cards);

  state.showdownResult = {
    winner, // 0 | 1 | 'split'
    potWon,
    reason,
    wonByFold,
    bluffDetected: wonByFold && winnerWasBusted, // Only exposed when revealed or to winner!
    totals: [eval0.total, eval1.total],
    naturals: [eval0.isNatural, eval1.isNatural],
    busts: [eval0.isBust, eval1.isBust],
  };

  if (winner === 'split') {
    pushLog(state, `${reason} ($${potWon} split)`, 'result');
  } else {
    const wName = state.players[winner].name;
    pushLog(state, `${wName} wins $${potWon} — ${reason}`, 'result');
  }

  // Check match end conditions
  const p0Chips = state.players[0].chips;
  const p1Chips = state.players[1].chips;

  if (p0Chips <= 0 || p1Chips <= 0) {
    state.matchOver = true;
    state.matchWinner = p0Chips > 0 ? 0 : 1;
    state.matchEndReason = 'knockout';
    pushLog(state, `${state.players[state.matchWinner].name} wins the match by Knockout!`, 'win');
  } else if (state.config.maxHands > 0 && state.handNumber >= state.config.maxHands) {
    if (p0Chips !== p1Chips) {
      state.matchOver = true;
      state.matchWinner = p0Chips > p1Chips ? 0 : 1;
      state.matchEndReason = state.suddenDeath ? 'sudden_death' : 'chips';
      pushLog(
        state,
        `${state.players[state.matchWinner].name} wins the match ($${Math.max(p0Chips, p1Chips)} to $${Math.min(p0Chips, p1Chips)})!`,
        'win'
      );
    } else {
      pushLog(state, `Dead even at $${p0Chips}! Sudden Death next hand!`, 'phase');
    }
  }
}

function resolveShowdown(state) {
  state.revealedSeats = [0, 1];
  const eval0 = evaluateHand(state.players[0].cards);
  const eval1 = evaluateHand(state.players[1].cards);
  const cmp = compareHands(eval0, eval1);
  awardPotAndFinishHand(state, {
    winner: cmp.winner,
    reason: cmp.reason,
    wonByFold: false,
    winnerWasBusted: false,
  });
}

/**
 * Computes all legal actions & exact betting bounds for a given seat.
 */
export function getLegalActions(state, seat) {
  const base = {
    isTurn: false,
    canHit: false,
    canStand: false,
    canFold: false,
    canCheck: false,
    canCall: false,
    callAmount: 0,
    canBet: false,
    canRaise: false,
    minBetTo: 0,
    maxBetTo: 0,
    canShowCard: false,
    canNextHand: false,
  };

  if (state.phase === 'waiting') {
    return base;
  }

  if (state.phase === 'showdown') {
    const res = state.showdownResult;
    const isFoldWinner = res && res.wonByFold && res.winner === seat;
    base.canShowCard = Boolean(isFoldWinner && !state.revealedSeats.includes(seat));
    base.canNextHand = !state.matchOver;
    return base;
  }

  if (state.toAct !== seat) {
    return base;
  }

  base.isTurn = true;
  const actor = state.players[seat];
  const opp = state.players[1 - seat];

  if (state.phase === 'draw') {
    const handEval = evaluateHand(actor.cards);
    base.canHit = !handEval.isBust && handEval.total < 21 && state.deck.length > 0;
    base.canStand = true;
    return base;
  }

  if (state.phase === 'bet_upcard' || state.phase === 'bet_showdown') {
    const toCall = Math.max(0, state.currentBet - actor.streetBet);
    // Max effective street commitment opponent can possibly cover
    const selfCap = actor.streetBet + actor.chips;
    const oppCap = opp.streetBet + opp.chips;
    const effectiveCap = Math.min(selfCap, oppCap);
    const minBet = state.blindLevel.minBet;

    if (toCall === 0) {
      base.canCheck = true;
      if (effectiveCap > actor.streetBet) {
        base.canBet = true;
        base.minBetTo = Math.min(effectiveCap, actor.streetBet + minBet);
        base.maxBetTo = effectiveCap;
      }
    } else {
      base.canFold = true;
      base.canCall = true;
      base.callAmount = Math.min(toCall, actor.chips);

      const minRaiseTo = state.currentBet + Math.max(state.lastRaiseSize, minBet);
      if (effectiveCap > state.currentBet) {
        base.canRaise = true;
        base.minBetTo = Math.min(effectiveCap, minRaiseTo);
        base.maxBetTo = effectiveCap;
      }
    }
    return base;
  }

  return base;
}

/**
 * Applies a validated action to the match state (mutates state and returns it).
 * Throws an Error on illegal actions so server-authoritative DO can reject invalid messages.
 */
export function applyAction(state, seat, action, rng = secureRandomFloat) {
  if (seat !== 0 && seat !== 1) {
    throw new Error('Invalid seat');
  }
  const type = action?.type;
  if (!type) {
    throw new Error('Missing action type');
  }

  const legal = getLegalActions(state, seat);
  const actor = state.players[seat];
  const opp = state.players[1 - seat];

  // Optional flex: fold-winner reveals their secret hole card
  if (type === 'show_card') {
    if (!legal.canShowCard) {
      throw new Error('Cannot reveal hole card right now');
    }
    if (!state.revealedSeats.includes(seat)) {
      state.revealedSeats.push(seat);
      const handEval = evaluateHand(actor.cards);
      const label = handEval.isBust
        ? `BUST (${handEval.total}) — PURE BLUFF!`
        : handEval.isNatural
          ? 'Natural 21!'
          : `${handEval.total}`;
      pushLog(state, `${actor.name} flips hole card: ${label}`, 'bluff');
      state.seq += 1;
    }
    return state;
  }

  if (type === 'next_hand') {
    if (!legal.canNextHand) {
      throw new Error('Cannot deal next hand right now');
    }
    return startNextHand(state, rng);
  }

  if (!legal.isTurn) {
    throw new Error(`Not seat ${seat}'s turn`);
  }

  // ---------------- DRAW PHASE ----------------
  if (state.phase === 'draw') {
    if (type === 'hit') {
      if (!legal.canHit) {
        throw new Error('Cannot hit on 21 or busted hand');
      }
      const card = state.deck.pop();
      actor.cards.push(card);
      const after = evaluateHand(actor.cards);

      if (after.total >= 21) {
        // Auto-complete draw silently as "Stood" so opponent CANNOT tell 21 vs Bust!
        actor.stood = true;
        actor.hasActedThisStreet = true;
        actor.lastAction = 'Drew & Stood';
        pushLog(state, `${actor.name} draws ${card.rank}${suitGlyph(card.suit)} and stands.`);
        advanceAfterDraw(state);
      } else {
        actor.lastAction = `Hit (${card.rank}${suitGlyph(card.suit)})`;
        pushLog(state, `${actor.name} hits and draws ${card.rank}${suitGlyph(card.suit)}.`);
      }

      state.seq += 1;
      return state;
    }

    if (type === 'stand') {
      actor.stood = true;
      actor.hasActedThisStreet = true;
      actor.lastAction = actor.cards.length === 2 ? 'Stood Pat' : 'Stood';
      pushLog(state, `${actor.name} stands${actor.cards.length === 2 ? ' pat' : ''}.`);
      advanceAfterDraw(state);
      state.seq += 1;
      return state;
    }

    throw new Error(`Invalid draw action: ${type}`);
  }

  // ---------------- BETTING PHASE ----------------
  if (state.phase === 'bet_upcard' || state.phase === 'bet_showdown') {
    if (type === 'fold') {
      if (!legal.canFold) throw new Error('Cannot fold when checking is free');
      actor.folded = true;
      actor.lastAction = 'Folded';
      pushLog(state, `${actor.name} folds.`);
      const oppEval = evaluateHand(opp.cards);
      awardPotAndFinishHand(state, {
        winner: 1 - seat,
        reason: `${actor.name} folded`,
        wonByFold: true,
        winnerWasBusted: oppEval.isBust,
      });
      state.seq += 1;
      return state;
    }

    if (type === 'check') {
      if (!legal.canCheck) throw new Error('Cannot check facing a bet');
      actor.hasActedThisStreet = true;
      actor.lastAction = 'Checked';
      pushLog(state, `${actor.name} checks.`);
      advanceAfterBetting(state);
      state.seq += 1;
      return state;
    }

    if (type === 'call') {
      if (!legal.canCall) throw new Error('Nothing to call');
      const paid = legal.callAmount;
      actor.chips -= paid;
      actor.streetBet += paid;
      actor.totalCommitted += paid;
      actor.hasActedThisStreet = true;
      state.pot += paid;

      // Refund any uncalled excess if caller went all-in short
      if (opp.streetBet > actor.streetBet) {
        const refund = opp.streetBet - actor.streetBet;
        opp.streetBet -= refund;
        opp.totalCommitted -= refund;
        opp.chips += refund;
        state.pot -= refund;
      }

      actor.lastAction = actor.chips === 0 ? `All-In Call $${paid}` : `Called $${paid}`;
      pushLog(state, `${actor.name} calls $${paid}${actor.chips === 0 ? ' (All-In)' : ''}.`);
      advanceAfterBetting(state);
      state.seq += 1;
      return state;
    }

    if (type === 'bet' || type === 'raise' || type === 'all_in') {
      const canWager = legal.canBet || legal.canRaise;
      if (!canWager) throw new Error('Betting/raising is not available');

      let targetBetTo =
        type === 'all_in' ? legal.maxBetTo : Math.round(Number(action.amount) || 0);

      if (targetBetTo < legal.minBetTo) {
        targetBetTo = legal.minBetTo;
      }
      if (targetBetTo > legal.maxBetTo) {
        targetBetTo = legal.maxBetTo;
      }

      const delta = targetBetTo - actor.streetBet;
      if (delta <= 0 || delta > actor.chips) {
        throw new Error('Invalid wager amount');
      }

      const isRaise = state.currentBet > 0;
      const raiseDelta = targetBetTo - state.currentBet;
      if (raiseDelta > state.lastRaiseSize) {
        state.lastRaiseSize = raiseDelta;
      }

      actor.chips -= delta;
      actor.streetBet = targetBetTo;
      actor.totalCommitted += delta;
      actor.hasActedThisStreet = true;
      opp.hasActedThisStreet = false; // Opponent must respond to the wager
      state.currentBet = targetBetTo;
      state.pot += delta;

      const isEffectiveAllIn = actor.chips === 0 || targetBetTo === legal.maxBetTo && opp.chips + opp.streetBet <= targetBetTo;
      if (isEffectiveAllIn && actor.chips === 0) {
        actor.lastAction = `All-In $${targetBetTo}`;
        pushLog(state, `${actor.name} goes All-In to $${targetBetTo}!`, 'bet');
      } else if (isRaise) {
        actor.lastAction = `Raised to $${targetBetTo}`;
        pushLog(state, `${actor.name} raises to $${targetBetTo}.`, 'bet');
      } else {
        actor.lastAction = `Bet $${targetBetTo}`;
        pushLog(state, `${actor.name} bets $${targetBetTo}.`, 'bet');
      }

      state.toAct = 1 - seat;
      state.seq += 1;
      return state;
    }

    throw new Error(`Invalid betting action: ${type}`);
  }

  throw new Error(`Unhandled phase: ${state.phase}`);
}

function advanceAfterDraw(state) {
  if (state.players[0].stood && state.players[1].stood) {
    enterBettingPhase(state, 'bet_showdown');
  } else {
    state.toAct = 1 - state.toAct;
  }
}

function advanceAfterBetting(state) {
  const bothActed = state.players[0].hasActedThisStreet && state.players[1].hasActedThisStreet;
  const betsEqual = state.players[0].streetBet === state.players[1].streetBet;

  if (bothActed && betsEqual) {
    if (state.phase === 'bet_upcard') {
      enterDrawPhase(state);
    } else {
      resolveShowdown(state);
    }
  } else {
    state.toAct = 1 - state.toAct;
  }
}

export function suitGlyph(suit) {
  switch (suit) {
    case 'S':
      return '♠';
    case 'H':
      return '♥';
    case 'D':
      return '♦';
    case 'C':
      return '♣';
    default:
      return suit;
  }
}

/**
 * Produces a cheat-proof, viewer-specific state view.
 * Strips deck contents and hides the opponent's hole card (index 0) until revealed!
 */
export function sanitizeStateForSeat(state, viewerSeat) {
  const players = state.players.map((p) => {
    const canSeeHole = p.seat === viewerSeat || state.revealedSeats.includes(p.seat);
    const cards = p.cards.map((c, idx) => {
      if (idx === 0 && !canSeeHole) {
        return { hidden: true, id: 'HIDDEN' };
      }
      return { ...c, hidden: false };
    });

    return {
      seat: p.seat,
      name: p.name,
      avatarPath: p.avatarPath,
      avatarId: p.avatarId,
      title: p.title,
      styleLabel: p.styleLabel,
      archetypeId: p.archetypeId,
      isAI: p.isAI,
      chips: p.chips,
      cards,
      streetBet: p.streetBet,
      totalCommitted: p.totalCommitted,
      stood: p.stood,
      folded: p.folded,
      lastAction: p.lastAction,
      quip: p.quip,
      holeRevealed: canSeeHole,
      handEval: canSeeHole && p.cards.length > 0 ? evaluateHand(p.cards) : null,
      visibleEval: p.cards.length > 0 ? evaluateVisibleCards(p.cards) : null,
    };
  });

  // Never leak unrevealed bust/totals in showdownResult after a fold
  let showdownResult = null;
  if (state.showdownResult) {
    const res = state.showdownResult;
    const canSeeSeat0 = viewerSeat === 0 || state.revealedSeats.includes(0);
    const canSeeSeat1 = viewerSeat === 1 || state.revealedSeats.includes(1);
    showdownResult = {
      winner: res.winner,
      potWon: res.potWon,
      reason: res.reason,
      wonByFold: res.wonByFold,
      bluffDetected:
        res.bluffDetected &&
        (res.winner === viewerSeat || state.revealedSeats.includes(res.winner)),
      totals: [canSeeSeat0 ? res.totals[0] : null, canSeeSeat1 ? res.totals[1] : null],
      naturals: [canSeeSeat0 ? res.naturals[0] : null, canSeeSeat1 ? res.naturals[1] : null],
      busts: [canSeeSeat0 ? res.busts[0] : null, canSeeSeat1 ? res.busts[1] : null],
    };
  }

  return {
    version: state.version,
    mode: state.mode,
    viewerSeat,
    config: { ...state.config },
    totalChipsInPlay: state.totalChipsInPlay,
    handNumber: state.handNumber,
    button: state.button,
    phase: state.phase,
    suddenDeath: state.suddenDeath,
    blindLevel: { ...state.blindLevel },
    pot: state.pot,
    currentBet: state.currentBet,
    lastRaiseSize: state.lastRaiseSize,
    toAct: state.toAct,
    deckCount: state.deck.length,
    players,
    revealedSeats: [...state.revealedSeats],
    showdownResult,
    matchOver: state.matchOver,
    matchWinner: state.matchWinner,
    matchEndReason: state.matchEndReason,
    handLog: state.handLog.slice(-24),
    stats: {
      handsPlayed: state.stats.handsPlayed,
      wins: [...state.stats.wins],
      splits: state.stats.splits,
      bluffWins: [...state.stats.bluffWins],
      biggestPot: state.stats.biggestPot,
    },
    legalActions: getLegalActions(state, viewerSeat),
    seq: state.seq,
  };
}
