import { type DailyGameSummary, dailyGame, dailySeed, makeRng, summarizeDailyGame } from "../engine";
import { heuristicBot } from "./heuristic";
import { rlBot } from "./rl";
import { playOut } from "./simulate";
import type { Bot } from "./types";
import { wildcardBot } from "./wildcard";

export interface DailyChallenger {
  id: string;
  name: string;
  style: "Tactician" | "Textbook" | "Wildcard";
  bot: Bot;
}

export interface DailyChallengerRun extends DailyGameSummary {
  botId: string;
  name: string;
}

export const DAILY_CHALLENGERS: readonly DailyChallenger[] = [
  { id: "deck-luthor", name: "Deck Luthor", style: "Tactician", bot: rlBot },
  { id: "foldtron", name: "Foldtron", style: "Textbook", bot: heuristicBot },
  { id: "low-key", name: "Low Key", style: "Wildcard", bot: wildcardBot },
];

export const DAILY_BOSS_BOTS: readonly [Bot, Bot, Bot] = [rlBot, rlBot, rlBot];

/** Simulates each Regular Bot taking Seat 0 against the three Daily Deal Bosses. */
export function simulateDailyChallengers(dateKey: string, seed: number = dailySeed(dateKey)): DailyChallengerRun[] {
  const start = dailyGame(dateKey, seed);
  return DAILY_CHALLENGERS.map((challenger, index) => {
    const rng = makeRng((seed ^ Math.imul(index + 1, 0x9e3779b9)) >>> 0);
    const final = playOut(start, [challenger.bot, ...DAILY_BOSS_BOTS], rng);
    return {
      botId: challenger.id,
      name: challenger.name,
      ...summarizeDailyGame(final),
    };
  });
}
