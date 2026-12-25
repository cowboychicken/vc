import { heuristicBot } from "./heuristic";
import { randomBot } from "./random";
import { rlBot } from "./rl";
import type { Bot } from "./types";

export type BotLevel = "easy" | "normal" | "hard";

export const BOT_LEVELS: readonly BotLevel[] = ["easy", "normal", "hard"];

export const BOT_BY_LEVEL: Record<BotLevel, Bot> = {
  easy: randomBot,
  normal: heuristicBot,
  hard: rlBot,
};
