import { isTwo } from "./cards";
import type { Combo } from "./combos";
import { encodeDeal } from "./dealCode";
import { type GameState, newGame } from "./game";
import { type RuleOptions, canChop } from "./rules";

export const DAILY_RULES: RuleOptions = { bombsBeatAnything: true };

export interface DailyGameSummary {
  won: boolean;
  winnerSeat: number;
  turns: number;
  cardsLeft: number;
  chops: number;
  caughtWithTwo: boolean;
}

/** UTC calendar date key (`YYYY-MM-DD`) for the Daily Deal. */
export function dailyDateKey(nowMs: number = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

/** Validates a `YYYY-MM-DD` UTC calendar date string. */
export function isDailyDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number) as [number, number, number];
  const ms = Date.UTC(y, m - 1, d);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

/** The UTC day immediately before `dateKey`. */
export function previousDateKey(dateKey: string): string {
  const [y, m, d] = dateKey.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

function hashDateKey(dateKey: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < dateKey.length; i++) {
    hash ^= dateKey.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Deterministic 32-bit seed for `dateKey`, skipping instant-win deals (and any already-used seeds) so every Daily Deal is fresh and playable. */
export function dailySeed(dateKey: string, usedSeeds?: ReadonlySet<number>): number {
  let seed = hashDateKey(dateKey);
  while (usedSeeds?.has(seed) || newGame({ seed, rules: DAILY_RULES }).instantWin !== null) {
    seed = (seed + 1) >>> 0;
  }
  return seed;
}

export function dailyGame(dateKey: string, seed: number = dailySeed(dateKey)): GameState {
  return newGame({ seed, rules: DAILY_RULES });
}

export function dailyDealCode(dateKey: string, seed: number = dailySeed(dateKey)): string {
  return encodeDeal({ seed });
}

/** Summarizes a finished Daily Deal game from Seat 0's perspective. */
export function summarizeDailyGame(state: GameState): DailyGameSummary {
  if (state.winner === null) throw new Error("Cannot summarize an unfinished game");
  let lastCombo: Combo | null = null;
  let passes = 0;
  let turns = 0;
  let chops = 0;
  for (const entry of state.history) {
    if (entry.combo) {
      turns++;
      if (entry.seat === 0 && lastCombo !== null && canChop(lastCombo, entry.combo, state.rules)) chops++;
      lastCombo = entry.combo;
      passes = 0;
    } else if (++passes === 3) {
      lastCombo = null;
      passes = 0;
    }
  }
  return {
    won: state.winner === 0,
    winnerSeat: state.winner,
    turns,
    cardsLeft: state.hands[0]!.length,
    chops,
    caughtWithTwo: state.winner !== 0 && state.hands[0]!.some(isTwo),
  };
}
