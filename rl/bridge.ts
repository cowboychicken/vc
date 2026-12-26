import * as readline from "node:readline";
import {
  type Bot,
  type MlpPolicyWeights,
  createMlpBot,
  encodeMoves,
  encodeState,
  estimateHandTurns,
  handRankCounts,
  hasBombInCounts,
  heuristicBot,
  playOut,
  randomBot,
} from "../src/bots";
import {
  DECK_SIZE,
  type GameState,
  type Move,
  NUM_PLAYERS,
  type RuleOptions,
  TWO_RANK,
  applyMove,
  isTwo,
  legalMovesForView,
  makeRng,
  newGame,
  viewFor,
} from "../src/engine";

type OpponentMode = "random" | "heuristic" | "mixed" | "snapshot";
type RulesMode = "standard" | "bombs" | "both";
type RewardMode = "shaped" | "winloss";

interface EnvSlot {
  state: GameState;
  agentSeat: number;
  opponents: Bot[];
  pendingLegal: Move[];
  stepsInEp: number;
}

interface Config {
  numEnvs: number;
  opponent: OpponentMode;
  rules: RulesMode;
  rewardMode: RewardMode;
  freeLeadProb: number;
  snapshotProb: number;
  heuristicProb: number;
  randomProb: number;
  seed: number;
}

let config: Config = {
  numEnvs: 64,
  opponent: "random",
  rules: "standard",
  rewardMode: "shaped",
  freeLeadProb: 0.5,
  snapshotProb: 0.4,
  heuristicProb: 0.55,
  randomProb: 0.05,
  seed: 1,
};
let rng = makeRng(1);
let nextGameSeed = 1;
let snapshotBots: Bot[] = [];
let envs: EnvSlot[] = [];

function pickRules(): RuleOptions {
  if (config.rules === "standard") return { bombsBeatAnything: false };
  if (config.rules === "bombs") return { bombsBeatAnything: true };
  return { bombsBeatAnything: rng() < 0.5 };
}

function pickOpponentBot(mode: OpponentMode): Bot {
  if (mode === "random") return randomBot;
  if (mode === "heuristic") return heuristicBot;
  if (mode === "snapshot") {
    if (snapshotBots.length > 0) {
      return snapshotBots[Math.floor(rng() * snapshotBots.length)]!;
    }
    return heuristicBot;
  }
  const r = rng();
  if (snapshotBots.length > 0) {
    const total = config.snapshotProb + config.heuristicProb + config.randomProb;
    const p = total > 0 ? r * total : r;
    if (p < config.snapshotProb) return snapshotBots[Math.floor(rng() * snapshotBots.length)]!;
    if (p < config.snapshotProb + config.heuristicProb) return heuristicBot;
    return randomBot;
  }
  const heurTotal = config.heuristicProb + config.randomProb;
  return heurTotal > 0 && r * heurTotal < config.heuristicProb ? heuristicBot : randomBot;
}

function makeOpponents(): Bot[] {
  return Array.from({ length: NUM_PLAYERS }, () => pickOpponentBot(config.opponent));
}

function terminalReward(state: GameState, agentSeat: number): number {
  if (state.winner === agentSeat) return 1.0;
  if (config.rewardMode === "winloss") return -1 / 3;
  const hand = state.hands[agentSeat]!;
  const twos = hand.filter(isTwo).length;
  return -0.2 - 0.03 * hand.length - 0.08 * twos;
}

/**
 * Asymmetric Critic vector (STATE_DIM + 168 = 364 floats):
 * Appends the 3 opponents' true hidden cards and summary stats. Used only by Python's
 * training-time Critic and never seen by the Actor or exported into rlPolicy.
 */
function encodeCriticState(state: GameState, agentSeat: number, actorState: number[]): number[] {
  const extra = new Array<number>(168).fill(0);
  for (let k = 1; k < NUM_PLAYERS; k++) {
    const seat = (agentSeat + k) % NUM_PLAYERS;
    const hand = state.hands[seat]!;
    const cardOffset = (k - 1) * DECK_SIZE;
    for (const c of hand) extra[cardOffset + c] = 1;
    const counts = handRankCounts(hand);
    extra[156 + (k - 1)] = counts[TWO_RANK]! / 4;
    extra[159 + (k - 1)] = hasBombInCounts(counts) ? 1 : 0;
    extra[162 + (k - 1)] = estimateHandTurns(counts) / 13;
    extra[165 + (k - 1)] = counts[TWO_RANK - 1]! / 4;
  }
  return actorState.concat(extra);
}

/**
 * Advances a game through opponent turns and forced 1-move agent turns until either
 * the game ends or it is the agent's turn with at least 2 legal moves.
 */
function advanceToAgentDecision(slot: EnvSlot): void {
  while (slot.state.winner === null) {
    const view = viewFor(slot.state, slot.state.turn);
    const legal = legalMovesForView(view);
    if (slot.state.turn === slot.agentSeat) {
      if (legal.length === 1) {
        slot.state = applyMove(slot.state, legal[0]!);
        continue;
      }
      slot.pendingLegal = legal;
      return;
    }
    const bot = slot.opponents[slot.state.turn]!;
    const move = bot.choose(view, legal, rng);
    slot.state = applyMove(slot.state, move);
  }
  slot.pendingLegal = [];
}

function startEpisode(slotIndex: number, prevSeat?: number): EnvSlot {
  const agentSeat = prevSeat === undefined ? slotIndex % NUM_PLAYERS : (prevSeat + 1) % NUM_PLAYERS;
  for (let tries = 0; tries < 1000; tries++) {
    const seed = nextGameSeed++;
    const leader = rng() < config.freeLeadProb ? Math.floor(rng() * NUM_PLAYERS) : undefined;
    const state = newGame({ seed, leader, rules: pickRules() });
    if (state.winner !== null) continue;
    const slot: EnvSlot = {
      state,
      agentSeat,
      opponents: makeOpponents(),
      pendingLegal: [],
      stepsInEp: 0,
    };
    advanceToAgentDecision(slot);
    if (slot.state.winner !== null) continue;
    return slot;
  }
  throw new Error("Could not deal a playable episode");
}

function encodeSlot(slot: EnvSlot): { state: number[]; criticState: number[]; actions: number[][] } {
  const view = viewFor(slot.state, slot.agentSeat);
  const state = encodeState(view);
  return {
    state,
    criticState: encodeCriticState(slot.state, slot.agentSeat, state),
    actions: encodeMoves(view, slot.pendingLegal),
  };
}

function handleInit(msg: {
  numEnvs?: number;
  opponent?: OpponentMode;
  rules?: RulesMode;
  rewardMode?: RewardMode;
  freeLeadProb?: number;
  snapshotProb?: number;
  heuristicProb?: number;
  randomProb?: number;
  seed?: number;
}) {
  config = {
    numEnvs: msg.numEnvs ?? 64,
    opponent: msg.opponent ?? "random",
    rules: msg.rules ?? "standard",
    rewardMode: msg.rewardMode ?? "shaped",
    freeLeadProb: msg.freeLeadProb ?? 0.5,
    snapshotProb: msg.snapshotProb ?? 0.4,
    heuristicProb: msg.heuristicProb ?? 0.55,
    randomProb: msg.randomProb ?? 0.05,
    seed: msg.seed ?? 1,
  };
  rng = makeRng(config.seed ^ 0x9e3779b9);
  nextGameSeed = config.seed * 100000 + 1;
  envs = Array.from({ length: config.numEnvs }, (_, i) => startEpisode(i));

  const states: number[][] = [];
  const criticStates: number[][] = [];
  const actions: number[][][] = [];
  for (const slot of envs) {
    const enc = encodeSlot(slot);
    states.push(enc.state);
    criticStates.push(enc.criticState);
    actions.push(enc.actions);
  }
  return { states, criticStates, actions };
}

function handleStep(msg: { actions: number[] }) {
  const states: number[][] = [];
  const criticStates: number[][] = [];
  const actions: number[][][] = [];
  const rewards: number[] = [];
  const dones: boolean[] = [];
  const wins: number[] = [];
  const cardsLeft: number[] = [];

  for (let i = 0; i < envs.length; i++) {
    const slot = envs[i]!;
    const actIdx = msg.actions[i]!;
    const move = slot.pendingLegal[actIdx];
    if (!move) {
      throw new Error(`Invalid action index ${actIdx} for env ${i} (legal=${slot.pendingLegal.length})`);
    }
    slot.state = applyMove(slot.state, move);
    slot.stepsInEp++;
    advanceToAgentDecision(slot);

    if (slot.state.winner !== null) {
      const won = slot.state.winner === slot.agentSeat ? 1 : 0;
      rewards.push(terminalReward(slot.state, slot.agentSeat));
      dones.push(true);
      wins.push(won);
      cardsLeft.push(slot.state.hands[slot.agentSeat]!.length);
      const nextSlot = startEpisode(i, slot.agentSeat);
      envs[i] = nextSlot;
      const enc = encodeSlot(nextSlot);
      states.push(enc.state);
      criticStates.push(enc.criticState);
      actions.push(enc.actions);
    } else {
      rewards.push(0);
      dones.push(false);
      wins.push(0);
      cardsLeft.push(0);
      const enc = encodeSlot(slot);
      states.push(enc.state);
      criticStates.push(enc.criticState);
      actions.push(enc.actions);
    }
  }

  return { states, criticStates, actions, rewards, dones, wins, cardsLeft };
}

function handleSetOpponents(msg: {
  opponent?: OpponentMode;
  rewardMode?: RewardMode;
  snapshotProb?: number;
  heuristicProb?: number;
  randomProb?: number;
  snapshots?: MlpPolicyWeights[];
}) {
  if (msg.opponent) config.opponent = msg.opponent;
  if (msg.rewardMode) config.rewardMode = msg.rewardMode;
  if (msg.snapshotProb !== undefined) config.snapshotProb = msg.snapshotProb;
  if (msg.heuristicProb !== undefined) config.heuristicProb = msg.heuristicProb;
  if (msg.randomProb !== undefined) config.randomProb = msg.randomProb;
  if (msg.snapshots) {
    snapshotBots = msg.snapshots.map((w, i) => createMlpBot(`snapshot-${i}`, w));
  }
  return {
    ok: true,
    numSnapshots: snapshotBots.length,
    opponent: config.opponent,
    rewardMode: config.rewardMode,
  };
}

function evalAgainst(
  agent: Bot,
  opponent: Bot,
  seeds: number,
  rules: RuleOptions,
  freeLead = false,
) {
  let wins = 0;
  let totalCardsLeft = 0;
  const totalGames = seeds * NUM_PLAYERS;
  for (let s = 1; s <= seeds; s++) {
    for (let seat = 0; seat < NUM_PLAYERS; seat++) {
      const bots = Array.from({ length: NUM_PLAYERS }, (_, i) => (i === seat ? agent : opponent));
      const leader = freeLead ? (s + seat) % NUM_PLAYERS : undefined;
      const final = playOut(
        newGame({ seed: s + 5_000_000, leader, rules }),
        bots,
        makeRng(s * 17 + seat),
      );
      if (final.winner === seat) wins++;
      else totalCardsLeft += final.hands[seat]!.length;
    }
  }
  const losses = totalGames - wins;
  return {
    games: totalGames,
    wins,
    winRate: wins / totalGames,
    avgCardsOnLoss: losses > 0 ? totalCardsLeft / losses : 0,
  };
}

function handleEval(msg: {
  weights: MlpPolicyWeights;
  baseline?: MlpPolicyWeights;
  seeds?: number;
  rules?: "standard" | "bombs";
  freeLead?: boolean;
}) {
  const agent = createMlpBot("rl-eval", msg.weights);
  const seeds = msg.seeds ?? 100;
  const rules: RuleOptions = { bombsBeatAnything: msg.rules === "bombs" };
  const freeLead = msg.freeLead ?? false;
  const out: Record<string, unknown> = {
    vsRandom: evalAgainst(agent, randomBot, seeds, rules, freeLead),
    vsHeuristic: evalAgainst(agent, heuristicBot, seeds, rules, freeLead),
  };
  if (msg.baseline) {
    const baseline = createMlpBot("rl-baseline", msg.baseline);
    out.vsBaseline = evalAgainst(agent, baseline, seeds, rules, freeLead);
  }
  return out;
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on("line", (line) => {
  if (!line.trim()) return;
  try {
    const msg = JSON.parse(line) as { cmd: string } & Record<string, unknown>;
    let res: unknown;
    if (msg.cmd === "init") res = handleInit(msg as Parameters<typeof handleInit>[0]);
    else if (msg.cmd === "step") res = handleStep(msg as Parameters<typeof handleStep>[0]);
    else if (msg.cmd === "set_opponents")
      res = handleSetOpponents(msg as Parameters<typeof handleSetOpponents>[0]);
    else if (msg.cmd === "eval") res = handleEval(msg as Parameters<typeof handleEval>[0]);
    else if (msg.cmd === "ping") res = { ok: true };
    else throw new Error(`Unknown command: ${msg.cmd}`);
    process.stdout.write(JSON.stringify(res) + "\n");
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stdout.write(JSON.stringify({ error: message }) + "\n");
  }
});
