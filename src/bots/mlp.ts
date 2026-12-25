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

interface CompiledLayer {
  outDim: number;
  inDim: number;
  weights: Float32Array;
  bias: Float32Array | null;
}

interface CompiledPolicy {
  hiddenDim: number;
  useTanh: boolean;
  stateProj: CompiledLayer;
  actionProj: CompiledLayer;
  layers: CompiledLayer[];
  stateEmb: Float32Array;
  bufA: Float32Array;
  bufB: Float32Array;
}

function compileLayer(layer: LinearLayer): CompiledLayer {
  const outDim = layer.weight.length;
  const inDim = outDim > 0 ? layer.weight[0]!.length : 0;
  const weights = new Float32Array(outDim * inDim);
  for (let i = 0; i < outDim; i++) {
    const row = layer.weight[i]!;
    const base = i * inDim;
    for (let j = 0; j < inDim; j++) {
      weights[base + j] = row[j]!;
    }
  }
  const bias = layer.bias ? Float32Array.from(layer.bias) : null;
  return { outDim, inDim, weights, bias };
}

function compilePolicy(weights: MlpPolicyWeights): CompiledPolicy {
  return {
    hiddenDim: weights.hiddenDim,
    useTanh: weights.activation === "tanh",
    stateProj: compileLayer(weights.stateProj),
    actionProj: compileLayer(weights.actionProj),
    layers: weights.layers.map(compileLayer),
    stateEmb: new Float32Array(weights.hiddenDim),
    bufA: new Float32Array(weights.hiddenDim),
    bufB: new Float32Array(weights.hiddenDim),
  };
}

function matVecInto(input: ArrayLike<number>, layer: CompiledLayer, out: Float32Array): void {
  const { outDim, inDim, weights, bias } = layer;
  for (let i = 0; i < outDim; i++) {
    let sum = bias ? bias[i]! : 0;
    const base = i * inDim;
    for (let j = 0; j < inDim; j++) {
      sum += weights[base + j]! * input[j]!;
    }
    out[i] = sum;
  }
}

function scoreCompiled(
  policy: CompiledPolicy,
  stateVec: readonly number[],
  actionVecs: readonly (readonly number[])[],
): number[] {
  const { hiddenDim, useTanh, stateProj, actionProj, layers, stateEmb, bufA, bufB } = policy;
  matVecInto(stateVec, stateProj, stateEmb);
  const scores = new Array<number>(actionVecs.length);
  const numLayers = layers.length;

  for (let m = 0; m < actionVecs.length; m++) {
    matVecInto(actionVecs[m]!, actionProj, bufA);
    for (let i = 0; i < hiddenDim; i++) {
      const x = stateEmb[i]! + bufA[i]!;
      bufA[i] = useTanh ? Math.tanh(x) : x > 0 ? x : 0;
    }
    let cur = bufA;
    let next = bufB;
    for (let l = 0; l < numLayers; l++) {
      const layer = layers[l]!;
      matVecInto(cur, layer, next);
      if (l < numLayers - 1) {
        const outDim = layer.outDim;
        for (let i = 0; i < outDim; i++) {
          const x = next[i]!;
          next[i] = useTanh ? Math.tanh(x) : x > 0 ? x : 0;
        }
      }
      const tmp = cur;
      cur = next;
      next = tmp;
    }
    scores[m] = cur[0]!;
  }
  return scores;
}

/** Scores every legal move with a factored state+action MLP and returns one score per candidate. */
export function scoreMoves(
  weights: MlpPolicyWeights,
  stateVec: readonly number[],
  actionVecs: readonly (readonly number[])[],
): number[] {
  return scoreCompiled(compilePolicy(weights), stateVec, actionVecs);
}

const isSupportedDimensions = (stateDim: number, actionDim: number): boolean =>
  (stateDim === STATE_DIM && actionDim === ACTION_DIM) ||
  (stateDim === 191 && actionDim === 73) ||
  (stateDim === 180 && actionDim === 67);

export interface MlpBotOptions {
  /** Softmax sampling temperature (> 0). Omit for deterministic greedy play. */
  temperature?: number;
}

export function createMlpBot(name: string, weights: MlpPolicyWeights, options: MlpBotOptions = {}): Bot {
  if (!isSupportedDimensions(weights.stateDim, weights.actionDim)) {
    throw new Error(
      `MLP weight dimensions (${weights.stateDim}, ${weights.actionDim}) do not match (${STATE_DIM}, ${ACTION_DIM})`,
    );
  }
  if (weights.layers.length === 0) {
    throw new Error("MLP policy must have at least one output layer");
  }

  const compiled = compilePolicy(weights);
  const temperature = options.temperature;

  return {
    name,
    choose(view, legal, rng) {
      if (legal.length === 1) return legal[0]!;
      const stateVec = encodeState(view);
      const actionVecs = encodeMoves(view, legal);
      const scores = scoreCompiled(compiled, stateVec, actionVecs);
      let bestIdx = 0;
      let bestScore = scores[0]!;
      for (let i = 1; i < scores.length; i++) {
        if (scores[i]! > bestScore) {
          bestScore = scores[i]!;
          bestIdx = i;
        }
      }
      if (!temperature || temperature <= 0) return legal[bestIdx]!;
      let sum = 0;
      const weightsOut = new Array<number>(scores.length);
      for (let i = 0; i < scores.length; i++) {
        const w = Math.exp((scores[i]! - bestScore) / temperature);
        weightsOut[i] = w;
        sum += w;
      }
      let target = rng() * sum;
      for (let i = 0; i < weightsOut.length - 1; i++) {
        target -= weightsOut[i]!;
        if (target <= 0) return legal[i]!;
      }
      return legal[legal.length - 1]!;
    },
  };
}
