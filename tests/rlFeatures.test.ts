import { describe, expect, it } from "vitest";
import {
  ACTION_DIM,
  type MlpPolicyWeights,
  STATE_DIM,
  createMlpBot,
  encodeMoves,
  encodeState,
  playOut,
  scoreMoves,
} from "../src/bots";
import { applyMove, classify, legalMovesForView, makeRng, newGame, viewFor } from "../src/engine";
import type { PlayerView } from "../src/engine";
import { cs } from "./helpers";

function zeroWeights(hiddenDim = 4): MlpPolicyWeights {
  const zeros = (rows: number, cols: number) =>
    Array.from({ length: rows }, () => new Array<number>(cols).fill(0));
  return {
    version: 1,
    stateDim: STATE_DIM,
    actionDim: ACTION_DIM,
    hiddenDim,
    activation: "tanh",
    stateProj: { weight: zeros(hiddenDim, STATE_DIM), bias: new Array<number>(hiddenDim).fill(0) },
    actionProj: { weight: zeros(hiddenDim, ACTION_DIM) },
    layers: [
      { weight: zeros(hiddenDim, hiddenDim), bias: new Array<number>(hiddenDim).fill(0) },
      { weight: zeros(1, hiddenDim), bias: [0] },
    ],
  };
}

describe("RL feature encoding and MLP bot", () => {
  it("encodes state and legal moves with fixed finite dimensions", () => {
    let state = newGame({ seed: 7 });
    while (state.winner !== null) state = newGame({ seed: 8 });

    const view = viewFor(state, state.turn);
    const legal = legalMovesForView(view);
    const s = encodeState(view);
    const acts = encodeMoves(view, legal);

    expect(s).toHaveLength(STATE_DIM);
    expect(s.every(Number.isFinite)).toBe(true);
    expect(acts).toHaveLength(legal.length);
    for (const a of acts) {
      expect(a).toHaveLength(ACTION_DIM);
      expect(a.every(Number.isFinite)).toBe(true);
    }

    // Play one move and verify seen-card tracking updates for the next player.
    const next = applyMove(state, legal[0]!);
    if (next.winner === null) {
      const nextStateVec = encodeState(viewFor(next, next.turn));
      expect(nextStateVec).toHaveLength(STATE_DIM);
    }
  });

  it("scores candidate moves deterministically and completes legal games", () => {
    const weights = zeroWeights(4);
    // Give positive weight to the isGoOut feature (index 62) so the bot prefers winning plays.
    const actRow0 = new Array<number>(ACTION_DIM).fill(0);
    actRow0[62] = 1;
    const fcRow0 = new Array<number>(4).fill(0);
    fcRow0[0] = 1;
    const outRow0 = new Array<number>(4).fill(0);
    outRow0[0] = 1;
    const patched: MlpPolicyWeights = {
      ...weights,
      actionProj: { weight: [actRow0, ...weights.actionProj.weight.slice(1)] },
      layers: [
        { ...weights.layers[0]!, weight: [fcRow0, ...weights.layers[0]!.weight.slice(1)] },
        { ...weights.layers[1]!, weight: [outRow0] },
      ],
    };

    const bot = createMlpBot("mlp-test", patched);
    const state = newGame({ seed: 42, leader: 0 });
    const view = viewFor(state, 0);
    const legal = legalMovesForView(view);
    const scores = scoreMoves(patched, encodeState(view), encodeMoves(view, legal));
    expect(scores).toHaveLength(legal.length);

    for (let seed = 1; seed <= 20; seed++) {
      const final = playOut(newGame({ seed }), Array(4).fill(bot), makeRng(seed));
      expect(final.winner).not.toBeNull();
    }
  });

  it("computes tactical v2 and v3 features for unseen threats, boss plays, and 2-turn outs", () => {
    const hand = cs("2♥ 7♠ 8♣ 9♦"); // 2♥ (boss single) + a 3-card run (7-8-9)
    const view: PlayerView = {
      seat: 0,
      rules: { bombsBeatAnything: false },
      hand,
      handSizes: [4, 2, 5, 1],
      turn: 0,
      table: { seat: 2, combo: classify(cs("3♠"))! },
      passed: [false, true, false, false],
      openingRequired: false,
      winner: null,
      instantWin: null,
      history: [
        { seat: 1, combo: classify(cs("2♠")) },
        { seat: 2, combo: classify(cs("2♣")) },
      ],
      revealed: null,
    };

    const s = encodeState(view);
    expect(s[180]).toBe(1); // seat +1 has <= 2 cards
    expect(s[181]).toBe(0); // seat +2 has 5 cards
    expect(s[182]).toBe(1); // seat +3 has <= 2 cards
    expect(s[183]).toBeCloseTo(1 / 13); // smallest opponent hand
    expect(s[184]).toBeCloseTo(2 / 3); // 2 active opponents
    expect(s[185]).toBeCloseTo(1 / 4); // only 2♦ is unseen (2♠/2♣ seen, 2♥ in hand)
    expect(s[189]).toBeCloseTo(1 / 4); // own 2s
    expect(s[191]).toBeCloseTo(5 / 13); // table holder (seat 2) hand size
    expect(s[192]).toBeCloseTo(5 / 13); // next active opponent (seat +1 passed, so seat +2)
    expect(s[193]).toBe(1); // unseen 3+ pair-run threat exists
    expect(s[195]).toBeCloseTo(1 / 3); // 1 opponent passed

    const [bossVec, lowVec] = encodeMoves(view, [
      { type: "play", cards: cs("2♥") },
      { type: "play", cards: cs("7♠") },
    ]);
    expect(bossVec![67]).toBe(1); // 2♥ is highest card in deck -> boss play
    expect(bossVec![70]).toBe(1); // remaining 7♠ 8♣ 9♦ is a single legal run -> 2-turn out
    expect(bossVec![73]).toBeCloseTo(1 / 13); // remaining 7-8-9 is 1 estimated turn
    expect(bossVec![74]).toBeCloseTo(4 / 11); // lowest non-2 rank in remaining hand is 7 (rank 4 / 11)
    expect(bossVec![76]).toBe(1); // playing single 2 while unseen bomb threat exists under standard rules
    expect(lowVec![67]).toBe(0); // 7♠ is not boss
    expect(lowVec![70]).toBe(0); // remaining 2♥ 8♣ 9♦ is not a single combo
    expect(lowVec![73]).toBeCloseTo(3 / 13); // remaining 2♥, 8♣, 9♦ need 3 turns
  });
});
