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

const LAST_RUN_RANK = TWO_RANK - 1;

/**
 * State vector layout (191 floats):
 * - [0..52)    own hand binary
 * - [52..104)  current table combo cards binary
 * - [104..110) current table combo kind one-hot
 * - [110]      current table combo length / 13
 * - [111..115) relative table holder [none, +1, +2, +3]
 * - [115..167) cards seen in public history binary
 * - [167..170) opponent hand sizes / 13 (relative seats +1, +2, +3)
 * - [170..173) opponent has 1 card left flags (relative seats +1, +2, +3)
 * - [173..176) opponent passed flags (relative seats +1, +2, +3)
 * - [176]      own hand size / 13
 * - [177]      openingRequired flag
 * - [178]      rules.bombsBeatAnything flag
 * - [179]      isLeading flag (table === null)
 * - [180..183) opponent has <= 2 cards left flags (relative seats +1, +2, +3)
 * - [183]      smallest opponent hand size / 13
 * - [184]      active (non-passed) opponents / 3
 * - [185]      unseen 2s / 4
 * - [186]      unseen Aces / 4
 * - [187]      highest unseen rank / 12
 * - [188]      unseen quad threats (ranks with all 4 cards unseen) / 13
 * - [189]      own 2s / 4
 * - [190]      own hand contains a bomb flag
 * - [191]      table holder hand size / 13 (0 when table is clear)
 * - [192]      next active (non-passed) opponent hand size / 13
 * - [193]      unseen 3+ pair-run bomb threat flag
 * - [194]      unseen 4+ pair-run bomb threat flag
 * - [195]      fraction of opponents who passed in current trick
 */
export const STATE_DIM = 196;

/**
 * Candidate-move vector layout (77 floats):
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
 * - [67]      isBossPlay flag (unbeatable by same combo kind/size given unseen cards)
 * - [68]      remaining cards in hand after move / 13
 * - [69]      remaining 2s in hand after move / 4
 * - [70]      leavesOneCombo flag (guaranteed 2-turn out if control holds)
 * - [71]      leavesIsolatedSingles fraction (stranded non-2 singletons in remaining hand)
 * - [72]      beatsTableMargin (normalized strength over table combo, 0 when leading)
 * - [73]      remaining estimated turns/combos to empty hand / 13
 * - [74]      lowest non-2 rank remaining in hand / 12 (1 if only 2s, 0 if empty)
 * - [75]      remaining control count (2s + bombs + Aces) / 4
 * - [76]      plays 2s while choppable unseen bomb threat exists under standard rules
 */
export const ACTION_DIM = 77;

export function handRankCounts(hand: readonly number[]): number[] {
  const counts = new Array<number>(TWO_RANK + 1).fill(0);
  for (const c of hand) counts[rankOf(c)]!++;
  return counts;
}

interface UnseenInfo {
  cards: Uint8Array;
  rankCounts: Uint8Array;
}

function buildUnseen(view: PlayerView): UnseenInfo {
  const cards = new Uint8Array(DECK_SIZE).fill(1);
  for (const c of view.hand) cards[c] = 0;
  for (const entry of view.history) {
    if (!entry.combo) continue;
    for (const c of entry.combo.cards) cards[c] = 0;
  }
  const rankCounts = new Uint8Array(TWO_RANK + 1);
  for (let c = 0; c < DECK_SIZE; c++) {
    if (cards[c]) rankCounts[rankOf(c)]!++;
  }
  return { cards, rankCounts };
}

export function hasBombInCounts(counts: ArrayLike<number>): boolean {
  let pairRun = 0;
  for (let r = 0; r <= TWO_RANK; r++) {
    const cnt = counts[r]!;
    if (cnt === 4) return true;
    if (r <= LAST_RUN_RANK && cnt >= 2) {
      pairRun++;
      if (pairRun >= 3) return true;
    } else {
      pairRun = 0;
    }
  }
  return false;
}

function maxConsecutivePairs(counts: ArrayLike<number>): number {
  let run = 0;
  let best = 0;
  for (let r = 0; r <= LAST_RUN_RANK; r++) {
    if (counts[r]! >= 2) {
      run++;
      if (run > best) best = run;
    } else {
      run = 0;
    }
  }
  return best;
}

export function estimateHandTurns(countsInput: ArrayLike<number>): number {
  const counts = Array.from(countsInput);
  let turns = 0;

  // Greedily extract pair runs (>= 3 consecutive pairs) first, then regular runs (>= 3).
  for (const [width] of [[2], [1]] as const) {
    let changed = true;
    while (changed) {
      changed = false;
      let start = -1;
      for (let r = 0; r <= LAST_RUN_RANK + 1; r++) {
        if (r <= LAST_RUN_RANK && counts[r]! >= width) {
          if (start === -1) start = r;
        } else {
          if (start !== -1 && r - start >= 3) {
            for (let k = start; k < r; k++) counts[k] = counts[k]! - width;
            turns++;
            changed = true;
            break;
          }
          start = -1;
        }
      }
    }
  }

  for (let r = 0; r <= TWO_RANK; r++) {
    if (counts[r]! > 0) turns++;
  }
  return turns;
}

function hasHigherCardInSameRank(top: number, unseenCards: Uint8Array): boolean {
  const rankEnd = (rankOf(top) + 1) * 4;
  for (let c = top + 1; c < rankEnd; c++) {
    if (unseenCards[c]) return true;
  }
  return false;
}

function isBossCombo(combo: Combo, unseen: UnseenInfo): boolean {
  const topRank = rankOf(combo.top);
  const { cards: unseenCards, rankCounts } = unseen;

  if (combo.kind === "single") {
    for (let c = combo.top + 1; c < DECK_SIZE; c++) {
      if (unseenCards[c]) return false;
    }
    return true;
  }

  if (combo.kind === "pair" || combo.kind === "triple" || combo.kind === "quad") {
    const width = combo.cards.length;
    for (let r = topRank + 1; r <= TWO_RANK; r++) {
      if (rankCounts[r]! >= width) return false;
    }
    if (width < 4 && rankCounts[topRank]! >= width && hasHigherCardInSameRank(combo.top, unseenCards)) {
      return false;
    }
    return true;
  }

  // Run or pairRun: check if unseen cards can form a run of the same width & span ending at >= topRank.
  const width = combo.kind === "pairRun" ? 2 : 1;
  const span = combo.cards.length / width;
  for (let end = topRank; end <= LAST_RUN_RANK; end++) {
    const start = end - span + 1;
    if (start < 0) continue;
    let possible = true;
    for (let r = start; r <= end; r++) {
      if (rankCounts[r]! < width) {
        possible = false;
        break;
      }
    }
    if (!possible) continue;
    if (end > topRank || hasHigherCardInSameRank(combo.top, unseenCards)) {
      return false;
    }
  }
  return true;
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

  let smallestOpp = 13;
  let activeOpps = 0;
  let nextActiveOppSize = 0;
  let passedOpps = 0;
  for (let k = 1; k < NUM_PLAYERS; k++) {
    const seat = (view.seat + k) % NUM_PLAYERS;
    const size = view.handSizes[seat] ?? 0;
    const passed = view.passed[seat] ? 1 : 0;
    out[off + (k - 1)] = size / 13;
    out[off + 3 + (k - 1)] = size === 1 ? 1 : 0;
    out[off + 6 + (k - 1)] = passed;
    out[180 + (k - 1)] = size > 0 && size <= 2 ? 1 : 0;
    if (size < smallestOpp) smallestOpp = size;
    if (!passed) {
      activeOpps++;
      if (nextActiveOppSize === 0) nextActiveOppSize = size;
    } else {
      passedOpps++;
    }
  }
  off += 9;

  out[off++] = view.hand.length / 13;
  out[off++] = view.openingRequired ? 1 : 0;
  out[off++] = view.rules.bombsBeatAnything ? 1 : 0;
  out[off++] = view.table === null ? 1 : 0;

  const unseen = buildUnseen(view);
  const ownCounts = handRankCounts(view.hand);
  let highestUnseenRank = -1;
  let quadThreats = 0;
  for (let r = TWO_RANK; r >= 0; r--) {
    if (unseen.rankCounts[r]! > 0 && highestUnseenRank === -1) {
      highestUnseenRank = r;
    }
    if (unseen.rankCounts[r] === 4) quadThreats++;
  }
  const unseenMaxPairRun = maxConsecutivePairs(unseen.rankCounts);

  out[183] = smallestOpp / 13;
  out[184] = activeOpps / 3;
  out[185] = unseen.rankCounts[TWO_RANK]! / 4;
  out[186] = unseen.rankCounts[TWO_RANK - 1]! / 4;
  out[187] = highestUnseenRank >= 0 ? highestUnseenRank / TWO_RANK : 0;
  out[188] = quadThreats / 13;
  out[189] = ownCounts[TWO_RANK]! / 4;
  out[190] = hasBombInCounts(ownCounts) ? 1 : 0;
  out[191] = view.table ? (view.handSizes[view.table.seat] ?? 0) / 13 : 0;
  out[192] = nextActiveOppSize / 13;
  out[193] = unseenMaxPairRun >= 3 ? 1 : 0;
  out[194] = unseenMaxPairRun >= 4 ? 1 : 0;
  out[195] = passedOpps / 3;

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

function fillRemainingStats(
  out: number[],
  remaining: readonly number[],
  counts: readonly number[],
): void {
  if (remaining.length === 0) return;
  let lowestNonTwo = -1;
  for (let r = 0; r <= LAST_RUN_RANK; r++) {
    if (counts[r]! > 0) {
      lowestNonTwo = r;
      break;
    }
  }
  const hasBomb = hasBombInCounts(counts) ? 1 : 0;
  const control = Math.min(4, counts[TWO_RANK]! + hasBomb + (counts[LAST_RUN_RANK]! >= 2 ? 1 : 0));

  out[73] = estimateHandTurns(counts) / 13;
  out[74] = lowestNonTwo >= 0 ? lowestNonTwo / LAST_RUN_RANK : 1;
  out[75] = control / 4;
}

function isolatedSinglesFraction(counts: readonly number[], totalCards: number): number {
  if (totalCards === 0) return 0;
  let isolated = 0;
  for (let r = 0; r <= LAST_RUN_RANK; r++) {
    if (counts[r] !== 1) continue;
    const hasPrev = r > 0 && counts[r - 1]! > 0;
    const hasNext = r < LAST_RUN_RANK && counts[r + 1]! > 0;
    if (!hasPrev && !hasNext) isolated++;
  }
  return isolated / totalCards;
}

export function encodeMove(
  view: PlayerView,
  move: Move,
  counts: readonly number[] = handRankCounts(view.hand),
  unseen: UnseenInfo = buildUnseen(view),
): number[] {
  const out = new Array<number>(ACTION_DIM).fill(0);
  if (move.type === "pass") {
    out[DECK_SIZE] = 1;
    out[68] = view.hand.length / 13;
    out[69] = counts[TWO_RANK]! / 4;
    out[70] = view.hand.length > 0 && classify(view.hand) !== null ? 1 : 0;
    out[71] = isolatedSinglesFraction(counts, view.hand.length);
    fillRemainingStats(out, view.hand, counts);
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

  const played = new Set(combo.cards);
  const remaining = view.hand.filter((c) => !played.has(c));
  const remCounts = handRankCounts(remaining);
  const remTwos = remCounts[TWO_RANK]!;

  out[67] = isBossCombo(combo, unseen) ? 1 : 0;
  out[68] = remaining.length / 13;
  out[69] = remTwos / 4;
  out[70] = remaining.length > 0 && classify(remaining) !== null ? 1 : 0;
  out[71] = isolatedSinglesFraction(remCounts, remaining.length);
  out[72] = table
    ? bomb && !isBomb(table)
      ? 1
      : Math.max(0, (combo.top - table.top) / (DECK_SIZE - 1))
    : 0;
  fillRemainingStats(out, remaining, remCounts);

  if (!view.rules.bombsBeatAnything && rankOf(combo.top) === TWO_RANK && combo.cards.length <= 3) {
    const unseenQuads = unseen.rankCounts.some((c) => c === 4);
    const unseenPairRun = maxConsecutivePairs(unseen.rankCounts);
    const choppable =
      (combo.cards.length === 1 && (unseenQuads || unseenPairRun >= 3)) ||
      (combo.cards.length === 2 && (unseenQuads || unseenPairRun >= 4)) ||
      (combo.cards.length === 3 && unseenPairRun >= 4);
    out[76] = choppable ? 1 : 0;
  }

  return out;
}

export function encodeMoves(view: PlayerView, moves: readonly Move[]): number[][] {
  const counts = handRankCounts(view.hand);
  const unseen = buildUnseen(view);
  return moves.map((m) => encodeMove(view, m, counts, unseen));
}
