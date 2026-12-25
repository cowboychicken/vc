import { ACTION_DIM, STATE_DIM, encodeMoves, encodeState } from "./features";
import type { Bot } from "./types";

export interface LinearLayer {
  weight: readonly (readonly number[])[];
  bias?: readonly number[];
}

export interface MlpPolicyWeights {
  version: 1;
  stateDim: number;
  actionDim: number;
  hiddenDim: number;
  activation: "relu" | "tanh";
  stateProj: Required<LinearLayer>;
  actionProj: LinearLayer;
  layers: readonly Required<LinearLayer>[];
}

function activate(x: number, kind: "relu" | "tanh"): number {
  return kind === "tanh" ? Math.tanh(x) : x > 0 ? x : 0;
}

function linear(input: readonly number[], layer: LinearLayer): number[] {
  const out = new Array<number>(layer.weight.length);
  for (let i = 0; i < layer.weight.length; i++) {
    const row = layer.weight[i]!;
    let sum = layer.bias ? layer.bias[i]! : 0;
    for (let j = 0; j < input.length; j++) {
      sum += row[j]! * input[j]!;
    }
    out[i] = sum;
  }
  return out;
}

/** Scores every legal move with a factored state+action MLP and returns the highest-scoring move. */
export function scoreMoves(
  weights: MlpPolicyWeights,
  stateVec: readonly number[],
  actionVecs: readonly (readonly number[])[],
): number[] {
  const stateEmb = linear(stateVec, weights.stateProj);
  const scores = new Array<number>(actionVecs.length);

  for (let m = 0; m < actionVecs.length; m++) {
    const actEmb = linear(actionVecs[m]!, weights.actionProj);
    let h = new Array<number>(weights.hiddenDim);
    for (let i = 0; i < weights.hiddenDim; i++) {
      h[i] = activate(stateEmb[i]! + actEmb[i]!, weights.activation);
    }
    for (let l = 0; l < weights.layers.length; l++) {
      const next = linear(h, weights.layers[l]!);
      if (l < weights.layers.length - 1) {
        for (let i = 0; i < next.length; i++) {
          next[i] = activate(next[i]!, weights.activation);
        }
      }
      h = next;
    }
    scores[m] = h[0]!;
  }
  return scores;
}

export function createMlpBot(name: string, weights: MlpPolicyWeights): Bot {
  if (weights.stateDim !== STATE_DIM || weights.actionDim !== ACTION_DIM) {
    throw new Error(
      `MLP weight dimensions (${weights.stateDim}, ${weights.actionDim}) do not match (${STATE_DIM}, ${ACTION_DIM})`,
    );
  }
  if (weights.layers.length === 0) {
    throw new Error("MLP policy must have at least one output layer");
  }

  return {
    name,
    choose(view, legal) {
      if (legal.length === 1) return legal[0]!;
      const stateVec = encodeState(view);
      const actionVecs = encodeMoves(view, legal);
      const scores = scoreMoves(weights, stateVec, actionVecs);
      let bestIdx = 0;
      let bestScore = scores[0]!;
      for (let i = 1; i < scores.length; i++) {
        if (scores[i]! > bestScore) {
          bestScore = scores[i]!;
          bestIdx = i;
        }
      }
      return legal[bestIdx]!;
    },
  };
}
