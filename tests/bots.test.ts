import { describe, expect, it } from "vitest";
import { type Bot, heuristicBot, playOut, randomBot, rlBot, wildcardBot } from "../src/bots";
import { type GameState, type RuleOptions, makeRng, newGame, viewFor } from "../src/engine";

/** Wraps a bot to assert that it never sees anything beyond its own seat during play. */
function spy(bot: Bot, state: { current: GameState }): Bot {
  return {
    name: bot.name,
    choose(view, legal, rng) {
      const truth = state.current;
      expect(view.revealed).toBeNull();
      expect(view.hand).toEqual(truth.hands[view.seat]);
      expect(view).toEqual(viewFor(truth, view.seat));
      return bot.choose(view, legal, rng);
    },
  };
}

function checkedGame(seed: number, bots: Bot[], leader?: number, rules?: RuleOptions) {
  const rng = makeRng(seed ^ 0x9e3779b9);
  const start = newGame({ seed, leader, rules });
  const current = { current: start };
  const spies = bots.map((b) => spy(b, current));
  const final = playOut(start, spies, rng, (state) => {
    current.current = state;
    const inHands = state.hands.flat();
    const played = state.history.flatMap((h) => h.combo?.cards ?? []);
    expect(inHands.length + played.length).toBe(52);
    expect(new Set([...inHands, ...played]).size).toBe(52);
  });
  return final;
}

describe("seeded bot games", () => {
  it("heuristic bots play legal, terminating, card-conserving games", () => {
    for (let seed = 1; seed <= 150; seed++) {
      const final = checkedGame(seed, Array(4).fill(heuristicBot), seed % 2 ? undefined : seed % 4);
      expect(final.winner).not.toBeNull();
      if (!final.instantWin) expect(final.hands[final.winner!]).toEqual([]);
    }
  });

  it("random and RL bots play legal, terminating, card-conserving games", () => {
    for (const bot of [randomBot, rlBot]) {
      for (let seed = 1; seed <= 80; seed++) {
        const final = checkedGame(seed, Array(4).fill(bot), seed % 2 ? undefined : seed % 4);
        expect(final.winner).not.toBeNull();
        if (!final.instantWin) expect(final.hands[final.winner!]).toEqual([]);
      }
    }
  });

  it("wildcard bot plays legal, terminating, card-conserving games", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const final = checkedGame(seed, Array(4).fill(wildcardBot), seed % 2 ? undefined : seed % 4);
      expect(final.winner).not.toBeNull();
      if (!final.instantWin) expect(final.hands[final.winner!]).toEqual([]);
    }
  });

  it("plays legal, terminating, card-conserving games when bombs beat anything", () => {
    const rules = { bombsBeatAnything: true };
    for (const bot of [heuristicBot, randomBot, rlBot]) {
      for (let seed = 1; seed <= 60; seed++) {
        const final = checkedGame(seed, Array(4).fill(bot), seed % 2 ? undefined : seed % 4, rules);
        expect(final.winner).not.toBeNull();
        expect(final.rules).toEqual(rules);
      }
    }
  });

  it("is reproducible from the seed", () => {
    const run = () => checkedGame(99, Array(4).fill(heuristicBot), 0).history;
    expect(run()).toEqual(run());
  });

  it("heuristic and RL bots clearly beat random bots", () => {
    for (const bot of [heuristicBot, rlBot]) {
      let wins = 0;
      const games = 160;
      for (let seed = 1; seed <= games; seed++) {
        const bots = [bot, randomBot, randomBot, randomBot];
        const final = playOut(newGame({ seed, leader: 0 }), bots, makeRng(seed));
        if (final.winner === 0) wins++;
      }
      expect(wins / games, bot.name).toBeGreaterThan(0.4);
    }
  });

  it("wildcard bot clearly beats random bots", () => {
    let wins = 0;
    const games = 120;
    for (let seed = 1; seed <= games; seed++) {
      const bots = [wildcardBot, randomBot, randomBot, randomBot];
      const final = playOut(newGame({ seed, leader: 0 }), bots, makeRng(seed));
      if (final.winner === 0) wins++;
    }
    expect(wins / games, wildcardBot.name).toBeGreaterThan(0.4);
  });

  it("RL bot outperforms heuristic bots across all 4 seats", () => {
    let wins = 0;
    const seeds = 100;
    for (let seed = 1; seed <= seeds; seed++) {
      for (let seat = 0; seat < 4; seat++) {
        const bots = Array.from({ length: 4 }, (_, i) => (i === seat ? rlBot : heuristicBot));
        const final = playOut(newGame({ seed: seed + 1000 }), bots, makeRng(seed * 13 + seat));
        if (final.winner === seat) wins++;
      }
    }
    expect(wins / (seeds * 4)).toBeGreaterThan(0.35);
  });
});
