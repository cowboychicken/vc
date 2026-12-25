import {
  type Combo,
  type ComboKind,
  DECK_SIZE,
  type Move,
  NUM_PLAYERS,
  type PlayerView,
  TWO_RANK,
  classify,
  isBomb,
  isTwo,
  rankOf,
  suitOf,
} from "../engine";

export const COMBO_KINDS: readonly ComboKind[] = [
  "single",
  "pair",
  "triple",
  "quad",
  "run",
  "pairRun",
];

const KIND_INDEX: Record<ComboKind, number> = {
  single: 0,
  pair: 1,
  triple: 2,
  quad: 3,
  run: 4,
  pairRun: 5,
};

/**
 * State vector layout (180 floats):
 * - [0..52)   own hand binary
 * - [52..104) current table combo cards binary
 * - [104..110) current table combo kind one-hot
 * - [110]     current table combo length / 13
 * - [111..115) relative table holder [none, +1, +2, +3]
 * - [115..167) cards seen in public history binary
 * - [167..170) opponent hand sizes / 13 (relative seats +1, +2, +3)
 * - [170..173) opponent has 1 card left flags (relative seats +1, +2, +3)
 * - [173..176) opponent passed flags (relative seats +1, +2, +3)
 * - [176]     own hand size / 13
 * - [177]     openingRequired flag
 * - [178]     rules.bombsBeatAnything flag
 * - [179]     isLeading flag (table === null)
 */
export const STATE_DIM = 180;

/**
 * Candidate-move vector layout (67 floats):
 * - [0..52)   cards in move binary
 * - [52]      isPass flag
 * - [53..59)  combo kind one-hot
 * - [59]      card count / 13
 * - [60]      (top rank + 1) / 13
 * - [61]      (top suit + 1) / 4
 * - [62]      isGoOut flag (empties hand)
 * - [63]      isBomb flag
 * - [64]      chopsTwo flag (bombing a single/pair/triple of 2s)
 * - [65]      usesTwo flag
 * - [66]      breaksRankGroup fraction
 */
export const ACTION_DIM = 67;

export function handRankCounts(hand: readonly number[]): number[] {
  const counts = new Array<number>(TWO_RANK + 1).fill(0);
  for (const c of hand) counts[rankOf(c)]!++;
  return counts;
}

export function encodeState(view: PlayerView): number[] {
  const out = new Array<number>(STATE_DIM).fill(0);
  let off = 0;

  for (const c of view.hand) out[off + c] = 1;
  off += DECK_SIZE;

  if (view.table) {
    const combo = view.table.combo;
    for (const c of combo.cards) out[off + c] = 1;
    out[off + DECK_SIZE + KIND_INDEX[combo.kind]] = 1;
    out[off + DECK_SIZE + COMBO_KINDS.length] = combo.cards.length / 13;
    const rel = (view.table.seat - view.seat + NUM_PLAYERS) % NUM_PLAYERS;
    if (rel >= 1 && rel < NUM_PLAYERS) {
      out[off + DECK_SIZE + COMBO_KINDS.length + 1 + rel] = 1;
    }
  } else {
    out[off + DECK_SIZE + COMBO_KINDS.length + 1] = 1;
  }
  off += DECK_SIZE + COMBO_KINDS.length + 1 + NUM_PLAYERS;

  for (const entry of view.history) {
    if (!entry.combo) continue;
    for (const c of entry.combo.cards) out[off + c] = 1;
  }
  off += DECK_SIZE;

  for (let k = 1; k < NUM_PLAYERS; k++) {
    const seat = (view.seat + k) % NUM_PLAYERS;
    const size = view.handSizes[seat] ?? 0;
    out[off + (k - 1)] = size / 13;
    out[off + 3 + (k - 1)] = size === 1 ? 1 : 0;
    out[off + 6 + (k - 1)] = view.passed[seat] ? 1 : 0;
  }
  off += 9;

  out[off++] = view.hand.length / 13;
  out[off++] = view.openingRequired ? 1 : 0;
  out[off++] = view.rules.bombsBeatAnything ? 1 : 0;
  out[off++] = view.table === null ? 1 : 0;

  return out;
}

function breaksGroupFraction(combo: Combo, counts: readonly number[]): number {
  let broken = 0;
  for (const c of combo.cards) {
    const held = counts[rankOf(c)] ?? 0;
    if (held > 1 && (combo.kind === "run" || held > combo.cards.length)) {
      broken++;
    }
  }
  return broken / combo.cards.length;
}

export function encodeMove(
  view: PlayerView,
  move: Move,
  counts: readonly number[] = handRankCounts(view.hand),
): number[] {
  const out = new Array<number>(ACTION_DIM).fill(0);
  if (move.type === "pass") {
    out[DECK_SIZE] = 1;
    return out;
  }

  for (const c of move.cards) out[c] = 1;
  const combo = classify(move.cards);
  if (!combo) return out;

  const off = DECK_SIZE + 1;
  out[off + KIND_INDEX[combo.kind]] = 1;
  const meta = off + COMBO_KINDS.length;
  const table = view.table?.combo ?? null;
  const bomb = isBomb(combo);

  out[meta] = combo.cards.length / 13;
  out[meta + 1] = (rankOf(combo.top) + 1) / 13;
  out[meta + 2] = (suitOf(combo.top) + 1) / 4;
  out[meta + 3] = combo.cards.length === view.hand.length ? 1 : 0;
  out[meta + 4] = bomb ? 1 : 0;
  out[meta + 5] =
    bomb && table !== null && !isBomb(table) && rankOf(table.top) === TWO_RANK ? 1 : 0;
  out[meta + 6] = combo.cards.some(isTwo) ? 1 : 0;
  out[meta + 7] = breaksGroupFraction(combo, counts);

  return out;
}

export function encodeMoves(view: PlayerView, moves: readonly Move[]): number[][] {
  const counts = handRankCounts(view.hand);
  return moves.map((m) => encodeMove(view, m, counts));
}
