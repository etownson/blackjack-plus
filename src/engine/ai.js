/**
 * Bluff-Aware Heads-Up Blackjack+ AI
 *
 * Uses each opponent's archetype profile (bluffFreq, drawAggression,
 * callLightness, raiseFreq, trapFreq) + live visible card reads +
 * pot odds + final-hand stack awareness.
 */

import {
  evaluateHand,
  evaluateVisibleCards,
  getLegalActions,
  secureRandomFloat,
} from './game.js';
import { ARCHETYPE_PROFILES, pickQuip } from '../data/opponents.js';

function estimateOpponentBustRisk(oppCards) {
  const vis = evaluateVisibleCards(oppCards);
  if (vis.visibleBust) return 0.99; // Impossible to be <= 21 even with an Ace!
  if (oppCards.length === 2) return 0.0; // Stood pat on 2 cards — cannot be busted
  // Drawn cards face-up: high visible sum strongly implies high bust probability
  if (vis.visibleTotal >= 19) return 0.82;
  if (vis.visibleTotal >= 17) return 0.68;
  if (vis.visibleTotal >= 15) return 0.54;
  if (vis.visibleTotal >= 13) return 0.36;
  return 0.18;
}

function estimateOwnStrength(handEval, oppCards, isUpcardStreet) {
  if (handEval.isBust) return 0.0;
  if (handEval.isNatural) return 0.99;

  const baseByTotal = {
    21: 0.95,
    20: 0.87,
    19: 0.77,
    18: 0.64,
    17: 0.5,
    16: 0.34,
    15: 0.28,
    14: 0.24,
    13: 0.2,
    12: 0.17,
  };
  let strength = baseByTotal[handEval.total] ?? 0.14;

  // On pre-draw upcard street, soft hands & strong starting draws (10/11) have upside
  if (isUpcardStreet) {
    if (handEval.total === 11) strength = 0.62;
    else if (handEval.total === 10) strength = 0.55;
    else if (handEval.isSoft && handEval.total <= 18) strength += 0.1;
  }

  // Adjust against opponent's visible cards
  const oppBustRisk = estimateOpponentBustRisk(oppCards);
  const vis = evaluateVisibleCards(oppCards);

  if (!isUpcardStreet) {
    // If opponent drew heavily and shows high visible sum, our medium non-bust hand rises in value!
    strength = Math.min(0.98, strength + oppBustRisk * (1 - strength) * 0.55);

    // If opponent stood pat showing Ace or 10, discount marginal 17-18 slightly
    if (oppCards.length === 2 && (vis.visibleTotal === 10 || vis.visibleTotal === 11)) {
      strength = Math.max(0.05, strength - 0.09);
    }
  } else {
    if (vis.visibleTotal === 11) strength -= 0.07;
    else if (vis.visibleTotal === 10) strength -= 0.04;
    else if (vis.visibleTotal >= 4 && vis.visibleTotal <= 6) strength += 0.05;
  }

  return Math.max(0, Math.min(1, strength));
}

function chooseBetSizing(legal, pot, factor, rng) {
  const jitter = 0.85 + rng() * 0.3;
  const raw = Math.round((pot * factor * jitter) / 25) * 25;
  const clamped = Math.max(legal.minBetTo, Math.min(legal.maxBetTo, raw));
  // Snap to all-in if within 15% of maxBetTo
  if (clamped >= legal.maxBetTo * 0.85) {
    return legal.maxBetTo;
  }
  return clamped;
}

/**
 * Computes the AI's next legal action and optional short table-talk quip.
 */
export function decideAIAction(state, seat, rng = secureRandomFloat) {
  const legal = getLegalActions(state, seat);
  const ai = state.players[seat];
  const opp = state.players[1 - seat];
  const profile = ARCHETYPE_PROFILES[ai.archetypeId] || ARCHETYPE_PROFILES.abc_reg;
  const handEval = evaluateHand(ai.cards);
  const oppVis = evaluateVisibleCards(opp.cards);

  // ---------------- DRAW PHASE ----------------
  if (state.phase === 'draw') {
    if (!legal.canHit) {
      return { action: { type: 'stand' }, quip: '' };
    }

    const oppAlreadyStood = opp.stood;
    const oppBustRisk = oppAlreadyStood ? estimateOpponentBustRisk(opp.cards) : 0;

    // If opponent already drew into a very likely bust (e.g. showing 19+ across 3+ cards), stand tighter!
    if (oppAlreadyStood && oppBustRisk >= 0.65 && handEval.total >= 14) {
      return { action: { type: 'stand' }, quip: '' };
    }

    // Soft hands: hit freely up to 17, sometimes 18 depending on aggression & opp upcard
    if (handEval.isSoft) {
      if (handEval.total <= 17) {
        return { action: { type: 'hit' }, quip: '' };
      }
      if (handEval.total === 18) {
        const oppThreat = oppVis.visibleTotal >= 9 || oppVis.visibleTotal === 11;
        if (oppThreat && rng() < 0.35 + profile.drawAggression * 0.45) {
          return { action: { type: 'hit' }, quip: '' };
        }
      }
      return { action: { type: 'stand' }, quip: '' };
    }

    // Hard hands
    if (handEval.total <= 11) {
      return { action: { type: 'hit' }, quip: '' };
    }
    if (handEval.total <= 15) {
      // Sometimes stand on 15 if super passive and opp looks weak
      if (handEval.total === 15 && profile.drawAggression < 0.32 && oppBustRisk > 0.35 && rng() < 0.4) {
        return { action: { type: 'stand' }, quip: '' };
      }
      return { action: { type: 'hit' }, quip: '' };
    }
    if (handEval.total === 16) {
      const oppLooksStrong = opp.cards.length === 2 && (oppVis.visibleTotal >= 9 || oppVis.visibleTotal === 11);
      const hitChance = oppLooksStrong
        ? 0.55 + profile.drawAggression * 0.3
        : 0.25 + profile.drawAggression * 0.35;
      return { action: { type: rng() < hitChance ? 'hit' : 'stand' }, quip: '' };
    }
    if (handEval.total === 17) {
      // Rarely hit hard 17 unless trailing desperately on the final hand
      const isFinalHand = state.config.maxHands > 0 && state.handNumber >= state.config.maxHands;
      const desperate = isFinalHand && ai.chips + state.pot * 0.5 < opp.chips;
      if (desperate && oppVis.visibleTotal >= 10 && rng() < 0.35) {
        return { action: { type: 'hit' }, quip: '' };
      }
      return { action: { type: 'stand' }, quip: '' };
    }

    return { action: { type: 'stand' }, quip: '' };
  }

  // ---------------- BETTING PHASE ----------------
  const isUpcardStreet = state.phase === 'bet_upcard';
  const strength = estimateOwnStrength(handEval, opp.cards, isUpcardStreet);
  const myVis = evaluateVisibleCards(ai.cards);
  const isFinalHand = state.config.maxHands > 0 && state.handNumber >= state.config.maxHands;
  const trailingOnFinal = isFinalHand && ai.chips < opp.chips;

  // How credible is a bluff? (Impossible to bluff if your visible cards alone already exceed 21!)
  const bluffCredible = !myVis.visibleBust && myVis.visibleTotal <= 18;

  // Case 1: Facing no bet (Check or Bet)
  if (legal.canCheck) {
    if (!legal.canBet) {
      return { action: { type: 'check' }, quip: '' };
    }

    // Monster hand: sometimes slow-play / trap to induce a bluff
    if (strength >= 0.84) {
      if (rng() < profile.trapFreq && !trailingOnFinal) {
        return { action: { type: 'check' }, quip: rng() < 0.35 ? pickQuip('check', rng) : '' };
      }
      const sizing = chooseBetSizing(
        legal,
        Math.max(state.pot, state.blindLevel.minBet),
        trailingOnFinal ? 1.4 : 0.7 + profile.raiseFreq * 0.55,
        rng
      );
      return {
        action: { type: 'bet', amount: sizing },
        quip: rng() < 0.5 ? pickQuip('valueBet', rng) : '',
      };
    }

    // Solid value hand (18–19)
    if (strength >= 0.58) {
      if (rng() < 0.55 + profile.raiseFreq * 0.3) {
        const sizing = chooseBetSizing(
          legal,
          Math.max(state.pot, state.blindLevel.minBet),
          0.55 + rng() * 0.35,
          rng
        );
        return {
          action: { type: 'bet', amount: sizing },
          quip: rng() < 0.35 ? pickQuip('valueBet', rng) : '',
        };
      }
      return { action: { type: 'check' }, quip: '' };
    }

    // BUSTED HAND OR WEAK TOTAL — THE BLUFF OPPORTUNITY!
    if ((handEval.isBust || strength < 0.32) && bluffCredible) {
      // Bonus bluff eagerness if trailing on final hand (need chips to win!)
      const bluffChance = Math.min(
        0.85,
        profile.bluffFreq + (trailingOnFinal ? 0.28 : 0) + (myVis.visibleTotal >= 10 && myVis.visibleTotal <= 15 ? 0.1 : 0)
      );
      if (rng() < bluffChance) {
        // Tell a convincing story with a polar 0.75x–1.25x pot bluff!
        const sizing = chooseBetSizing(
          legal,
          Math.max(state.pot, state.blindLevel.minBet),
          0.75 + rng() * 0.55,
          rng
        );
        return {
          action: { type: 'bet', amount: sizing },
          quip: rng() < 0.65 ? pickQuip('bluffBet', rng) : '',
        };
      }
    }

    return { action: { type: 'check' }, quip: '' };
  }

  // Case 2: Facing a bet or raise (Fold, Call, or Raise)
  const callAmt = legal.callAmount;
  const potOdds = callAmt / Math.max(1, state.pot + callAmt);

  // Never fold on final hand if folding guarantees losing the match AND you're not dead-busted (or even if busted, consider bluff-jamming!)
  const foldingLosesMatch =
    isFinalHand && ai.chips < opp.chips + state.pot;

  // Busted hand facing a bet: either hero-bluff-raise or fold!
  if (handEval.isBust) {
    if (legal.canRaise && bluffCredible && rng() < profile.bluffFreq * 0.38) {
      const sizing = chooseBetSizing(legal, state.pot + callAmt, 1.0, rng);
      return {
        action: { type: 'raise', amount: sizing },
        quip: rng() < 0.6 ? pickQuip('bluffBet', rng) : '',
      };
    }
    return {
      action: { type: 'fold' },
      quip: rng() < 0.45 ? pickQuip('fold', rng) : '',
    };
  }

  // Monster hand facing a bet: Raise for value (or smooth-call)
  if (strength >= 0.85) {
    if (legal.canRaise && rng() < 0.62 + profile.raiseFreq * 0.3) {
      const sizing = chooseBetSizing(
        legal,
        state.pot + callAmt,
        trailingOnFinal ? 1.5 : 0.85 + profile.raiseFreq * 0.45,
        rng
      );
      return {
        action: { type: 'raise', amount: sizing },
        quip: rng() < 0.5 ? pickQuip('valueBet', rng) : '',
      };
    }
    return {
      action: { type: 'call' },
      quip: rng() < 0.4 ? pickQuip('call', rng) : '',
    };
  }

  // Medium-to-strong hand: compare strength + archetype callLightness against pot odds
  const adjustedEquity = strength + (profile.callLightness - 0.45) * 0.28;
  if (adjustedEquity >= potOdds || (foldingLosesMatch && strength >= 0.25)) {
    // Occasional semi-bluff / thin value raise
    if (legal.canRaise && strength >= 0.72 && rng() < profile.raiseFreq * 0.32) {
      const sizing = chooseBetSizing(legal, state.pot + callAmt, 0.75, rng);
      return {
        action: { type: 'raise', amount: sizing },
        quip: rng() < 0.35 ? pickQuip('valueBet', rng) : '',
      };
    }
    return {
      action: { type: 'call' },
      quip: rng() < 0.35 ? pickQuip('call', rng) : '',
    };
  }

  // Bluff-shove or bluff-raise occasionally with weak non-bust hand
  if (legal.canRaise && bluffCredible && rng() < profile.bluffFreq * 0.2) {
    const sizing = chooseBetSizing(legal, state.pot + callAmt, 0.9, rng);
    return {
      action: { type: 'raise', amount: sizing },
      quip: rng() < 0.5 ? pickQuip('bluffBet', rng) : '',
    };
  }

  return {
    action: { type: 'fold' },
    quip: rng() < 0.4 ? pickQuip('fold', rng) : '',
  };
}
