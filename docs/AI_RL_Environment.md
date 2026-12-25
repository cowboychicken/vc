# RL Bot Design Notes (Upcoming)

> **Status: upcoming, not yet implemented.** Today's bots are `randomBot` (`easy`) and `heuristicBot` (`normal`). This document outlines how an RL-trained policy will plug into the existing TypeScript `Bot` interface without touching the game rules or server.

## 1. Integration Boundary

Any trained policy must conform to the existing contract in `src/bots/`:

- **Interface (`src/bots/types.ts`):** `Bot` exposes `choose(view: PlayerView, legal: readonly Move[], rng: Rng): Move`. It must only read `view` (never full `GameState`) and must return one of the moves in `legal`.
- **Registration (`src/bots/levels.ts` & `src/net/protocol.ts`):** Add the bot to `BOT_LEVELS` and `BOT_BY_LEVEL`, and widen `BotLevel` / `parseBotLevel` (and `PROTOCOL_VERSION` if adding a level visible to clients). `Server` (`RoomManager`) and `BotLevelRow` pick it up automatically.
- **Self-play & simulation (`src/bots/simulate.ts`):** `playOut(start, bots, rng)` already runs full games across 4 `Bot` instances and validates every move via `botMove`.
- **Training vs. inference:** Training can run offline (e.g., against a fast self-play runner or a faithful port of `src/engine`), then export weights/policy (for example, ONNX or pure-TypeScript MLP weights) so inference runs in Node inside `RoomManager` with no external Python service.

## 2. Observation Space (from `PlayerView`)

A learned policy should observe the same information available to a human player in `PlayerView` (`src/engine/game.ts`), never other players' hidden hands:

- **Own hand:** 52-element binary vector (`1` = card in hand, `0` = not in hand).
- **Current table:** 52-element binary vector of `view.table.combo.cards` (all zeros when leading a clear table), plus who holds the table (`view.table.seat`, encoded relative to `view.seat`).
- **Opponent state (in relative turn order from `view.seat`):**
  - Cards remaining per opponent (3 integers or normalized counts from `view.handSizes`).
  - Pass status per opponent (3 binary flags from `view.passed`).
- **Round & rules flags:** `view.openingRequired` (3♠ lead constraint) and `view.rules.bombsBeatAnything` (house rule).
- **Played-card memory (`view.history`):** 52-element seen/played card vector (or recent-play summary) so the policy can count cards like a strong human player.

## 3. Action Space & Legal-Move Selection

In Tiến Lên Miền Nam, enumerating every theoretically valid combination across a 52-card deck (including runs up to 12 cards and pair runs up to 6 pairs) produces a large discrete action table if masked naively.

Two practical options:

1. **Candidate-move scoring (recommended):** Evaluate each move in `legal: readonly Move[]` (from `legalMovesForView(view)`) by encoding the candidate `Move` (e.g., a 52-element binary card vector + pass bit + combo kind) alongside the state features and picking via softmax/argmax. This guarantees 100% legal moves with no fixed combo dictionary.
2. **Factored / masked discrete head:** Pre-index common play shapes or factor into combo selection + pass, masked against `legalMovesForView(view)`.

## 4. Reward Shaping (Starting Hypothesis)

The game rules have no built-in scoring or 2nd/3rd/4th placement. These values are an unvalidated starting proposal for PPO / self-play experiments and should be tuned against win rate:

- **Win (first to 0 cards):** `+1.0` (or `+100`) terminal reward; `0` or negative terminal reward for losses.
- **Remaining cards on loss:** small penalty per card left in hand (e.g., `-0.02 * hand.length`) to discourage hoarding until an opponent goes out.
- **Unplayed 2s on loss:** extra penalty per remaining `2` (e.g., `-0.15` per 2) so the policy spends 2s before losing.
- **Chopping a 2:** small shaping bonus for bombing a 2 (note: over-rewarding chops can distort play when saving a bomb is better).
- **Passing:** zero or tiny negative shaping penalty only if needed to break overly passive local optima.

## 5. Evaluation

Benchmark candidate checkpoints with `playOut` over fixed seeds across both rule sets (`bombsBeatAnything: false` and `true`) against:
1. `randomBot` (sanity baseline — should achieve near-100% seat-balanced win rate).
2. `heuristicBot` (must beat the 25% four-player baseline consistently across all 4 seat positions).
