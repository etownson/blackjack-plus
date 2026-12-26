/**
 * 50 AI Opponent Roster for Blackjack+
 * Portraits imported from hold-em-conspiracy and paired with distinct
 * heads-up poker-blackjack behavioral profiles.
 */

export const ARCHETYPE_PROFILES = {
  vip_whale: {
    label: 'High-Roller Gambler',
    bluffFreq: 0.42,
    drawAggression: 0.65,
    callLightness: 0.72,
    raiseFreq: 0.52,
    trapFreq: 0.18,
    summary: 'Loves action, draws boldly, and hates folding a contested pot.',
  },
  maniac: {
    label: 'Fearless Bluffer',
    bluffFreq: 0.64,
    drawAggression: 0.7,
    callLightness: 0.56,
    raiseFreq: 0.74,
    trapFreq: 0.12,
    summary: 'Fires huge bluffs even when busted and applies relentless pressure.',
  },
  lag: {
    label: 'Loose-Aggressive Shark',
    bluffFreq: 0.46,
    drawAggression: 0.58,
    callLightness: 0.48,
    raiseFreq: 0.64,
    trapFreq: 0.28,
    summary: 'Balances value raises and busted bluffs to keep you guessing.',
  },
  icm_shark: {
    label: 'Calculated Tactician',
    bluffFreq: 0.34,
    drawAggression: 0.45,
    callLightness: 0.42,
    raiseFreq: 0.54,
    trapFreq: 0.36,
    summary: 'Disciplined stack-aware sizing; deadly on late hands.',
  },
  tag: {
    label: 'Tight-Aggressive Pro',
    bluffFreq: 0.26,
    drawAggression: 0.4,
    callLightness: 0.38,
    raiseFreq: 0.58,
    trapFreq: 0.3,
    summary: 'Stands selectively and hammers strong 19–21 totals.',
  },
  nit: {
    label: 'Cautious Rock',
    bluffFreq: 0.14,
    drawAggression: 0.28,
    callLightness: 0.26,
    raiseFreq: 0.36,
    trapFreq: 0.22,
    summary: 'Rarely bluffs; when they bet big, respect the 20 or 21.',
  },
  trappy_limper: {
    label: 'Sly Trapper',
    bluffFreq: 0.32,
    drawAggression: 0.46,
    callLightness: 0.54,
    raiseFreq: 0.42,
    trapFreq: 0.64,
    summary: 'Loves slow-playing Natural 21s and springing check-raises.',
  },
  calling_station: {
    label: 'Stubborn Sheriff',
    bluffFreq: 0.18,
    drawAggression: 0.52,
    callLightness: 0.82,
    raiseFreq: 0.28,
    trapFreq: 0.2,
    summary: 'Calls down almost everything — bluff at your own peril.',
  },
  abc_reg: {
    label: 'Balanced Regular',
    bluffFreq: 0.3,
    drawAggression: 0.48,
    callLightness: 0.48,
    raiseFreq: 0.48,
    trapFreq: 0.26,
    summary: 'Solid fundamentals across both drawing and showdown betting.',
  },
  short_stack_ninja: {
    label: 'All-In Opportunist',
    bluffFreq: 0.48,
    drawAggression: 0.55,
    callLightness: 0.5,
    raiseFreq: 0.68,
    trapFreq: 0.32,
    summary: 'Thrives under pressure and shoves decisively in big spots.',
  },
};

const RAW_OPPONENTS = [
  ['opp_01', 'Cressida Ashworth', 'Private Equity Principal', 'vip_whale'],
  ['opp_02', 'Sasha Volkov-Kerr', 'Art Speculator', 'maniac'],
  ['opp_03', 'Nadia Orlova', 'Apex LBO Partner', 'lag'],
  ['opp_04', 'Henri Delacroix', 'Monaco Buyout Director', 'icm_shark'],
  ['opp_05', 'Rupert Pendelton IV', 'Private Island Heir', 'tag'],
  ['opp_06', 'Mika Petrov', 'Venture General Partner', 'nit'],
  ['opp_07', 'Camille Beaumont', 'Quant Fund Strategist', 'trappy_limper'],
  ['opp_08', 'Viktor Dragojev', 'Pharma Chairman', 'calling_station'],
  ['opp_09', 'Graham Thornton', 'Patent Aggregator', 'abc_reg'],
  ['opp_10', 'Valeria Mendoza-Cruz', 'Macro Quant Founder', 'short_stack_ninja'],
  ['opp_11', 'Genevieve Moreau', 'Roll-Up Matriarch', 'vip_whale'],
  ['opp_12', 'Preston Sterling III', 'Greenwich Legacy Heir', 'maniac'],
  ['opp_13', 'Celeste Tan', 'Derivatives Exchange CEO', 'lag'],
  ['opp_14', 'Skylar Vance', 'Wellness Mogul', 'icm_shark'],
  ['opp_15', 'Lorenzo Bellini', 'Milanese Industrialist', 'tag'],
  ['opp_16', 'Isabela Vargas-Rojas', 'Distribution Magnate', 'nit'],
  ['opp_17', 'Dr. Meera Subramanian', 'Longevity Visionary', 'trappy_limper'],
  ['opp_18', 'Chloe Park-Harrington', 'Concierge Clinic Founder', 'calling_station'],
  ['opp_19', 'Amira Al-Mansoor', 'Commodities Heiress', 'abc_reg'],
  ['opp_20', 'Matteo Conti', 'Private Salon Baron', 'short_stack_ninja'],
  ['opp_21', 'Brynlee Sterling-Cole', 'Retreat Mogul', 'vip_whale'],
  ['opp_22', 'Henrik Lindholm', 'Nordic Fine-Art Broker', 'maniac'],
  ['opp_23', 'Eleanor Vance-Mercer', 'Compute Cloud Matriarch', 'lag'],
  ['opp_24', 'Beatrice Kensington', 'Old-Guard Venture Dame', 'icm_shark'],
  ['opp_25', 'Contessa Sofia Visconti', 'Venetian Auction Queen', 'tag'],
  ['opp_26', 'Mei-Ling Chew', 'Art Foundation Patron', 'nit'],
  ['opp_27', 'Meredith Hale-Whitmore', 'Quant Hedge Founder', 'trappy_limper'],
  ['opp_28', 'Darius Lim', 'Algorithmic Media Mogul', 'calling_station'],
  ['opp_29', 'Gael Santoro', 'Biennale Collector', 'abc_reg'],
  ['opp_30', 'Victoria Cabot-Reyes', 'Beacon Hill Partner', 'short_stack_ninja'],
  ['opp_31', 'Rafael Castillo-Montes', 'VIP Lounge Magnate', 'vip_whale'],
  ['opp_32', 'Chiara Ferraro', 'Volatility Fund Shark', 'maniac'],
  ['opp_33', 'Toby Bancroft Jr.', 'Hamptons Resort Scion', 'lag'],
  ['opp_34', 'Sergei Morozov', 'Sovereign Debt Raider', 'icm_shark'],
  ['opp_35', 'Kenneth Wu', 'Wall Street Principal', 'tag'],
  ['opp_36', 'Lady Arabella Finch', 'Highland Castle Heiress', 'nit'],
  ['opp_37', 'Lukas Von Berg', 'Zurich Licensing Chief', 'trappy_limper'],
  ['opp_38', 'Delphine Laurent', 'Private Aviation Empress', 'calling_station'],
  ['opp_39', 'Julian Chen-Mercer', 'Cryo-Clinic Founder', 'abc_reg'],
  ['opp_40', 'Marchesa Elena Corsini', 'Aerospace Dynasty Dame', 'short_stack_ninja'],
  ['opp_41', 'Tariq Al-Khoury', 'Skyline Sovereign', 'vip_whale'],
  ['opp_42', 'Freya Keller', 'Alpine Tech Founder', 'maniac'],
  ['opp_43', 'Mateo Navarro-Silva', 'Maritime Fleet Scion', 'lag'],
  ['opp_44', 'Georgina Vance-Langley', 'Sydney Mining Heiress', 'icm_shark'],
  ['opp_45', 'Anders Lindqvist', 'Nordic Defense Baron', 'tag'],
  ['opp_46', 'Adrian Koh', 'Sky-Lounge Landlord', 'nit'],
  ['opp_47', 'Evelyn Ashcroft-Vane', 'Pacific Venture Dame', 'trappy_limper'],
  ['opp_48', 'Dmitri Voloshin', 'Arbitrage Desk Baron', 'calling_station'],
  ['opp_49', 'Sloane Whitaker', 'Atherton Club Founder', 'abc_reg'],
  ['opp_50', 'Alistair Mountbatten-Hayes', 'Mayfair Club Lord', 'short_stack_ninja'],
];

export const OPPONENTS = RAW_OPPONENTS.map(([id, name, title, archetypeId]) => {
  const profile = ARCHETYPE_PROFILES[archetypeId];
  return {
    id,
    name,
    title,
    archetypeId,
    styleLabel: profile.label,
    summary: profile.summary,
    profile,
    avatarPath: `./assets/avatars/${id}.jpg`,
  };
});

export function getOpponentById(id) {
  return OPPONENTS.find((opp) => opp.id === id) || OPPONENTS[0];
}

export function pickRandomOpponent(excludeId = null, rng = Math.random) {
  const pool = excludeId ? OPPONENTS.filter((o) => o.id !== excludeId) : OPPONENTS;
  const idx = Math.floor(rng() * pool.length);
  return pool[Math.max(0, Math.min(pool.length - 1, idx))];
}

export const AI_QUIPS = {
  bluffBet: [
    'Care to test your nerve?',
    'Twenty-one looks good from over here.',
    'Let’s make this pot interesting.',
    'Price of admission just went up.',
    'Are you really calling with that showing?',
  ],
  valueBet: [
    'I like my chances.',
    'Pay to see the hole card.',
    'Let’s see what you’re hiding.',
    'Bold table. Let’s raise the stakes.',
    'You’ll need something special to beat this.',
  ],
  fold: [
    'Take the pot. I’ll wait for a better spot.',
    'Not worth the chips.',
    'Smart bet. It’s yours.',
    'I’ll live to fight the next hand.',
  ],
  call: [
    'I don’t buy it. Call.',
    'Show me what you’ve got.',
    'Let’s flip ’em.',
    'You’re not pushing me off this pot.',
  ],
  check: [
    'Check. Your move.',
    'I’ll tap the felt.',
    'Over to you.',
  ],
  bluffSuccess: [
    'Never needed the cards anyway.',
    'Sometimes the story beats the hand.',
    'Too rich for you?',
  ],
  showdownWin: [
    'Read you like an open shoe.',
    'Right to the rail.',
    'That’s how you play 21.',
  ],
};

export function pickQuip(category, rng = Math.random) {
  const list = AI_QUIPS[category] || [];
  if (!list.length) return '';
  return list[Math.floor(rng() * list.length)];
}
