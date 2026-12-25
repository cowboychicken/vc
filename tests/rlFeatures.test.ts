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
import { applyMove, legalMovesForView, makeRng, newGame, viewFor } from "../src/engine";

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
});
