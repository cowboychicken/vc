import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DailyStore } from "../server/daily";
import { playOut, rlBot, simulateDailyChallengers } from "../src/bots";
import {
  type Move,
  applyMove,
  dailyDateKey,
  dailyDealCode,
  dailyGame,
  dailySeed,
  isDailyDateKey,
  makeRng,
  newGame,
  previousDateKey,
  summarizeDailyGame,
} from "../src/engine";
import { cs } from "./helpers";

function playSeatZeroWin(dateKey: string): Move[] {
  const final = playOut(dailyGame(dateKey), [rlBot, rlBot, rlBot, rlBot], makeRng(1));
  return final.history.map((e): Move => (e.combo ? { type: "play", cards: [...e.combo.cards] } : { type: "pass" }));
}

function findDateWhereSeatZeroWins(): string {
  for (let day = 1; day <= 31; day++) {
    const key = `2026-01-${String(day).padStart(2, "0")}`;
    const final = playOut(dailyGame(key), [rlBot, rlBot, rlBot, rlBot], makeRng(1));
    if (final.winner === 0) return key;
  }
  throw new Error("Expected at least one date in Jan 2026 where Seat 0 wins");
}

function findDateWhereSeatZeroLoses(): string {
  for (let day = 1; day <= 31; day++) {
    const key = `2026-02-${String(day).padStart(2, "0")}`;
    const final = playOut(dailyGame(key), [rlBot, rlBot, rlBot, rlBot], makeRng(1));
    if (final.winner !== 0) return key;
  }
  throw new Error("Expected at least one date in Feb 2026 where Seat 0 loses");
}

describe("daily engine helpers", () => {
  it("validates UTC date keys and steps to the previous day", () => {
    expect(dailyDateKey(Date.UTC(2026, 11, 25, 23, 59))).toBe("2026-12-25");
    expect(isDailyDateKey("2026-12-25")).toBe(true);
    expect(isDailyDateKey("2026-02-30")).toBe(false);
    expect(isDailyDateKey("not-a-date")).toBe(false);
    expect(previousDateKey("2026-03-01")).toBe("2026-02-28");
  });

  it("produces deterministic non-instant-win seeds and deal codes", () => {
    const seed = dailySeed("2026-12-25");
    expect(seed).toBe(dailySeed("2026-12-25"));
    expect(seed).not.toBe(dailySeed("2026-12-26"));
    expect(dailyGame("2026-12-25").instantWin).toBeNull();
    expect(dailyDealCode("2026-12-25")).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
  });

  it("counts Seat 0 chops and caught-with-2 notoriety in game summaries", () => {
    let state = newGame({ seed: 1, leader: 1, rules: { bombsBeatAnything: true } });
    state = {
      ...state,
      hands: [cs("7♠ 7♥ 7♣ 7♦ 2♠"), cs("2♣"), cs("8♠"), cs("9♠")],
      turn: 1,
    };
    state = applyMove(state, { type: "play", cards: cs("2♣") });
    expect(state.winner).toBe(1);
    const lossSummary = summarizeDailyGame(state);
    expect(lossSummary).toMatchObject({ won: false, winnerSeat: 1, cardsLeft: 5, caughtWithTwo: true, chops: 0 });

    let chopState = newGame({ seed: 2, leader: 1, rules: { bombsBeatAnything: true } });
    chopState = {
      ...chopState,
      hands: [cs("7♠ 7♥ 7♣ 7♦"), cs("2♣ 3♠"), cs("8♠"), cs("9♠")],
      turn: 1,
    };
    chopState = applyMove(chopState, { type: "play", cards: cs("2♣") });
    chopState = applyMove(chopState, { type: "pass" });
    chopState = applyMove(chopState, { type: "pass" });
    chopState = applyMove(chopState, { type: "play", cards: cs("7♠ 7♥ 7♣ 7♦") });
    expect(chopState.winner).toBe(0);
    const winSummary = summarizeDailyGame(chopState);
    expect(winSummary).toMatchObject({ won: true, winnerSeat: 0, turns: 2, cardsLeft: 0, chops: 1, caughtWithTwo: false });
  });

  it("simulates all three Regular Bots deterministically for a date", () => {
    const first = simulateDailyChallengers("2026-12-25");
    const second = simulateDailyChallengers("2026-12-25");
    expect(first).toEqual(second);
    expect(first.map((r) => r.name)).toEqual(["Deck Luthor", "Foldtron", "Low Key"]);
  });

  it("avoids repeating a previously used Daily Deal seed", () => {
    const baseSeed = dailySeed("2026-12-25");
    const altSeed = dailySeed("2026-12-25", new Set([baseSeed]));
    expect(altSeed).not.toBe(baseSeed);
    expect(dailyGame("2026-12-25", altSeed).instantWin).toBeNull();
  });
});

describe("DailyStore JSON persistence and scoring", () => {
  it("records only the first try officially, tracks practice retries, and persists across reloads", () => {
    const dir = mkdtempSync(join(tmpdir(), "vc13-daily-"));
    const filePath = join(dir, "daily.json");
    try {
      const winDate = findDateWhereSeatZeroWins();
      const loseDate = findDateWhereSeatZeroLoses();
      const [y, m, d] = winDate.split("-").map(Number) as [number, number, number];
      let nowMs = Date.UTC(y, m - 1, d, 12, 0, 0);

      const store1 = new DailyStore({ filePath, now: () => nowMs });
      const tokA = "a".repeat(32);
      const tokB = "b".repeat(32);

      // Official 1st try wins for Player A
      const winMoves = playSeatZeroWin(winDate);
      const first = store1.submitResult(tokA, { name: "Aaron", color: "blue" }, winDate, winMoves);
      expect(first.isOfficial).toBe(true);
      expect(first.summary.won).toBe(true);

      // Retry counts as practice, not a second official win
      const retry = store1.submitResult(tokA, { name: "Aaron", color: "blue" }, winDate, winMoves);
      expect(retry.isOfficial).toBe(false);
      expect(retry.overview.today.practiceCount).toBe(1);
      expect(retry.overview.today.humanWinners).toHaveLength(1);

      // Reload from disk on a later zero-winner day and verify multi-day history + dry spell
      const [ly, lm, ld] = loseDate.split("-").map(Number) as [number, number, number];
      nowMs = Date.UTC(ly, lm - 1, ld, 12, 0, 0);
      const store2 = new DailyStore({ filePath, now: () => nowMs });
      const lossMoves = playSeatZeroWin(loseDate);
      const lossRes = store2.submitResult(tokB, { name: "Sam", color: "red" }, loseDate, lossMoves);
      expect(lossRes.isOfficial).toBe(true);
      expect(lossRes.summary.won).toBe(false);
      expect(lossRes.overview.today.humanWinners).toHaveLength(0);
      expect(lossRes.overview.daysSinceLastHumanWin).toBeGreaterThan(0);
      expect(lossRes.overview.recentWins.some((w) => w.kind === "human" && w.name === "Aaron" && w.date === winDate)).toBe(true);

      // Renaming updates past wins and never leaks secret playerTokens
      const updated = store2.updateProfile(tokA, { name: "Big Aaron", color: "green" });
      expect(updated.recentWins.some((w) => w.name === "Big Aaron")).toBe(true);
      expect(JSON.stringify(updated)).not.toContain(tokA);
      expect(JSON.stringify(updated)).not.toContain(tokB);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
