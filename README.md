# Blackjack+

A browser-based **Heads-Up Poker-Style Blackjack** game featuring a shared pot, face-up card draws, hidden busts for showdown bluffing, 50 randomly drawn AI opponents, and cheat-proof online PvP powered by a free-tier **Cloudflare Worker + SQLite Durable Object**.

## How It Works

- **Shared Pot, No House Dealer:** Both players post an escalating ante and duel directly for the pot.
- **1 Hole Card + 1 Upcard:** Each player receives 1 secret face-down hole card and 1 face-up card. The **Dealer Button (`D`)** rotates every hand and acts last.
- **Draw Face-Up — Busts Stay Hidden:** Hit as many times as you want under 21; drawn cards land face-up. If you hit 21 *or* bust over 21, your draw quietly ends as **Stood** so your opponent cannot tell whether you made 21 or busted.
- **Showdown Betting Round:** No-limit **Check, Bet, Call, Raise, Fold, or All-In**. You can bluff with a busted hand to steal the pot without exposing your hole card (and optionally click **Show Hole Card** after a fold win to reveal your bluff).
- **Showdown:** Closest non-busted total to 21 wins. **Natural 21** (2-card 21) beats multi-card 21. Equal totals or double-busts split the pot.

## Features

- **Solo Duel vs. AI:** 50 distinct portrait avatars and behavioral archetypes randomly drawn prior to each match, with bluff-aware betting, trap plays, and final-hand stack sizing.
- **Online Heads-Up PvP:** Create a 6-character private room and share an invite link (`?room=CODE`). Shuffling, dealing, and turn validation run server-side inside a Cloudflare SQLite Durable Object with per-seat state masking so opponent hole cards are never transmitted before showdown.
- **Configurable Match Formats:** 8, 10, or 15 hands (with Sudden Death tiebreaker), Freezeout KO, and 1-Street (Fast Showdown Bet) or 2-Street (Upcard + Showdown Bet) play.
- **Keyboard Shortcuts:** `H` Hit · `S` Stand · `F` Fold · `C` Check/Call · `R` Bet/Raise · `Space` Next Hand.

## Quick Start (Local)

```bash
npm start
```

Open [http://127.0.0.1:4175](http://127.0.0.1:4175).

## Run Tests

```bash
npm test
```

## Deploy Online PvP Worker (Cloudflare Free Plan)

```bash
cd worker
npm install
npm run deploy
```

Update `DEFAULT_PVP_WORKER_URL` in [src/net/pvpClient.js](./src/net/pvpClient.js) (or enter a custom Worker URL via the **Server** button in the lobby).
