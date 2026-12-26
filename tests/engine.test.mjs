import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyAction,
  compareHands,
  createMatch,
  evaluateHand,
  evaluateVisibleCards,
  getLegalActions,
  sanitizeStateForSeat,
  startNextHand,
} from '../src/engine/game.js';
import { decideAIAction } from '../src/engine/ai.js';
import { OPPONENTS, pickRandomOpponent } from '../src/data/opponents.js';

function makeSeededRng(seed = 42) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

test('evaluateHand handles soft aces, hard totals, natural 21, and busts', () => {
  const nat = evaluateHand([
    { rank: 'A', suit: 'S' },
    { rank: 'K', suit: 'H' },
  ]);
  assert.equal(nat.total, 21);
  assert.equal(nat.isNatural, true);
  assert.equal(nat.isSoft, true);
  assert.equal(nat.isBust, false);

  const multi21 = evaluateHand([
    { rank: '7', suit: 'S' },
    { rank: '7', suit: 'H' },
    { rank: '7', suit: 'D' },
  ]);
  assert.equal(multi21.total, 21);
  assert.equal(multi21.isNatural, false);
  assert.equal(multi21.isBust, false);

  const soft18 = evaluateHand([
    { rank: 'A', suit: 'S' },
    { rank: '7', suit: 'C' },
  ]);
  assert.equal(soft18.total, 18);
  assert.equal(soft18.isSoft, true);

  const reduced = evaluateHand([
    { rank: 'A', suit: 'S' },
    { rank: '7', suit: 'C' },
    { rank: '8', suit: 'D' },
  ]);
  assert.equal(reduced.total, 16);
  assert.equal(reduced.isSoft, false);
  assert.equal(reduced.isBust, false);

  const bust = evaluateHand([
    { rank: '10', suit: 'S' },
    { rank: '9', suit: 'C' },
    { rank: '5', suit: 'H' },
  ]);
  assert.equal(bust.total, 24);
  assert.equal(bust.isBust, true);
});

test('compareHands ranks Natural 21 over multi-card 21 and splits double busts', () => {
  const nat = evaluateHand([
    { rank: 'A', suit: 'S' },
    { rank: 'Q', suit: 'H' },
  ]);
  const threeCard21 = evaluateHand([
    { rank: '9', suit: 'S' },
    { rank: '6', suit: 'C' },
    { rank: '6', suit: 'D' },
  ]);
  assert.equal(compareHands(nat, threeCard21).winner, 0);
  assert.equal(compareHands(threeCard21, nat).winner, 1);

  const bustA = evaluateHand([
    { rank: '10', suit: 'S' },
    { rank: '8', suit: 'H' },
    { rank: '7', suit: 'C' },
  ]);
  const bustB = evaluateHand([
    { rank: 'K', suit: 'D' },
    { rank: '9', suit: 'S' },
    { rank: '5', suit: 'H' },
  ]);
  assert.equal(compareHands(bustA, bustB).winner, 'split');

  const safe14 = evaluateHand([
    { rank: '8', suit: 'S' },
    { rank: '6', suit: 'C' },
  ]);
  assert.equal(compareHands(safe14, bustA).winner, 0);
});

test('busted hand stays hidden from opponent and can bluff to win the pot on fold', () => {
  const rng = makeSeededRng(101);
  const state = createMatch({
    player0: { name: 'Alice' },
    player1: { name: 'Bob', isAI: true },
    config: { startingChips: 1000, maxHands: 10, bettingStreets: 1 },
    rng,
  });

  // Deterministic cards: Seat 0 (non-button or button) busts on hit; opponent stands on 18
  state.button = 1; // Seat 0 acts first
  state.toAct = 0;
  state.phase = 'draw';
  state.players[0].cards = [
    { rank: '10', suit: 'S', id: '10S' }, // hidden hole
    { rank: '7', suit: 'H', id: '7H' },   // upcard
  ];
  state.players[1].cards = [
    { rank: '9', suit: 'C', id: '9C' },
    { rank: '9', suit: 'D', id: '9D' },
  ];
  state.deck.push({ rank: '8', suit: 'C', id: '8C' }); // Seat 0 draws 8 -> 25 (BUST)

  applyAction(state, 0, { type: 'hit' }, rng);
  // Seat 0's draw auto-ends without revealing bust!
  assert.equal(state.players[0].stood, true);
  assert.equal(state.toAct, 1);
  assert.equal(state.phase, 'draw');

  // Verify cheat-proof sanitization for Seat 1: Seat 0's hole card is HIDDEN & eval is null
  const viewForSeat1 = sanitizeStateForSeat(state, 1);
  assert.equal(viewForSeat1.players[0].cards[0].hidden, true);
  assert.equal(viewForSeat1.players[0].handEval, null);
  assert.equal(viewForSeat1.players[0].visibleEval.visibleTotal, 15); // 7H + 8C
  assert.equal(viewForSeat1.deckCount > 0, true);

  // Seat 1 stands pat on 18 -> moves to bet_showdown
  applyAction(state, 1, { type: 'stand' }, rng);
  assert.equal(state.phase, 'bet_showdown');
  assert.equal(state.toAct, 0);

  // Seat 0 fires a $200 bluff with a busted 25!
  applyAction(state, 0, { type: 'bet', amount: 200 }, rng);
  assert.equal(state.toAct, 1);
  assert.equal(state.currentBet, 200);

  // Seat 1 folds -> Seat 0 wins pot WITHOUT revealing busted hole card!
  applyAction(state, 1, { type: 'fold' }, rng);
  assert.equal(state.phase, 'showdown');
  assert.equal(state.showdownResult.winner, 0);
  assert.equal(state.showdownResult.wonByFold, true);
  assert.equal(state.showdownResult.bluffDetected, true);
  assert.equal(state.revealedSeats.length, 0);
  assert.equal(state.stats.bluffWins[0], 1);

  // Opponent STILL cannot see Seat 0's bluff unless Seat 0 chooses show_card
  const postFoldView1 = sanitizeStateForSeat(state, 1);
  assert.equal(postFoldView1.players[0].cards[0].hidden, true);
  assert.equal(postFoldView1.showdownResult.bluffDetected, false);

  // Seat 0 flexes and shows the busted bluff!
  applyAction(state, 0, { type: 'show_card' }, rng);
  const afterShowView1 = sanitizeStateForSeat(state, 1);
  assert.equal(afterShowView1.players[0].cards[0].hidden, false);
  assert.equal(afterShowView1.showdownResult.bluffDetected, true);

  // Total chip conservation
  assert.equal(state.players[0].chips + state.players[1].chips + state.pot, 2000);
});

test('chip conservation holds across 100 full AI-vs-AI matches (1-street and 2-street)', () => {
  for (let m = 0; m < 100; m++) {
    const rng = makeSeededRng(1000 + m * 17);
    const opp0 = pickRandomOpponent(null, rng);
    const opp1 = pickRandomOpponent(opp0.id, rng);
    const streets = m % 2 === 0 ? 1 : 2;
    const maxHands = m % 3 === 0 ? 0 : 10;

    const state = createMatch({
      player0: { ...opp0, isAI: true },
      player1: { ...opp1, isAI: true },
      config: { startingChips: 1000, maxHands, bettingStreets: streets },
      rng,
    });

    let safety = 0;
    while (!state.matchOver && safety < 1200) {
      safety += 1;
      assert.equal(
        state.players[0].chips + state.players[1].chips + state.pot,
        state.totalChipsInPlay,
        `Chip mismatch on match ${m}, hand ${state.handNumber}, phase ${state.phase}`
      );
      assert.ok(state.players[0].chips >= 0);
      assert.ok(state.players[1].chips >= 0);

      if (state.phase === 'showdown') {
        startNextHand(state, rng);
      } else {
        const seat = state.toAct;
        const { action } = decideAIAction(state, seat, rng);
        applyAction(state, seat, action, rng);
      }
    }

    assert.equal(state.matchOver, true, `Match ${m} did not finish within step limit`);
    assert.equal(state.players[0].chips + state.players[1].chips + state.pot, 2000);
    assert.ok(state.matchWinner === 0 || state.matchWinner === 1);
  }
});

test('50 avatars are registered and random opponent selection avoids immediate repeat', () => {
  assert.equal(OPPONENTS.length, 50);
  const first = OPPONENTS[0];
  for (let i = 0; i < 40; i++) {
    const picked = pickRandomOpponent(first.id);
    assert.notEqual(picked.id, first.id);
    assert.ok(picked.avatarPath.startsWith('./assets/avatars/opp_'));
  }
});

test('evaluateVisibleCards ignores hole card at index 0', () => {
  const vis = evaluateVisibleCards([
    { rank: 'K', suit: 'S' },
    { rank: 'A', suit: 'H' },
    { rank: '5', suit: 'D' },
  ]);
  assert.equal(vis.visibleTotal, 16);
  assert.equal(vis.visibleSoft, true);
  assert.equal(vis.visibleCount, 2);
});

test('illegal out-of-turn and invalid actions throw cleanly', () => {
  const rng = makeSeededRng(77);
  const state = createMatch({
    player0: { name: 'P0' },
    player1: { name: 'P1' },
    rng,
  });
  const wrongSeat = 1 - state.toAct;
  assert.throws(() => applyAction(state, wrongSeat, { type: 'stand' }, rng));
  assert.throws(() => applyAction(state, state.toAct, { type: 'fold' }, rng)); // Can't fold in draw phase
});
