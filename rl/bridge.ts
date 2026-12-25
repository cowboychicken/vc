import * as readline from "node:readline";
import {
  type Bot,
  type MlpPolicyWeights,
  createMlpBot,
  encodeMoves,
  encodeState,
  heuristicBot,
  playOut,
  randomBot,
} from "../src/bots";
import {
  type GameState,
  type Move,
  NUM_PLAYERS,
  type RuleOptions,
  applyMove,
  isTwo,
  legalMovesForView,
  makeRng,
  newGame,
  viewFor,
} from "../src/engine";

type OpponentMode = "random" | "heuristic" | "mixed" | "snapshot";
type RulesMode = "standard" | "bombs" | "both";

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
  seed: number;
}

let config: Config = { numEnvs: 64, opponent: "random", rules: "standard", seed: 1 };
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
    if (r < 0.55) return snapshotBots[Math.floor(rng() * snapshotBots.length)]!;
    if (r < 0.85) return heuristicBot;
    return randomBot;
  }
  return r < 0.7 ? heuristicBot : randomBot;
}

function makeOpponents(): Bot[] {
  return Array.from({ length: NUM_PLAYERS }, () => pickOpponentBot(config.opponent));
}

function terminalReward(state: GameState, agentSeat: number): number {
  if (state.winner === agentSeat) return 1.0;
  const hand = state.hands[agentSeat]!;
  const twos = hand.filter(isTwo).length;
  return -0.2 - 0.03 * hand.length - 0.15 * twos;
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
    const state = newGame({ seed, rules: pickRules() });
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

function encodeSlot(slot: EnvSlot): { state: number[]; actions: number[][] } {
  const view = viewFor(slot.state, slot.agentSeat);
  return {
    state: encodeState(view),
    actions: encodeMoves(view, slot.pendingLegal),
  };
}

function handleInit(msg: {
  numEnvs?: number;
  opponent?: OpponentMode;
  rules?: RulesMode;
  seed?: number;
}) {
  config = {
    numEnvs: msg.numEnvs ?? 64,
    opponent: msg.opponent ?? "random",
    rules: msg.rules ?? "standard",
    seed: msg.seed ?? 1,
  };
  rng = makeRng(config.seed ^ 0x9e3779b9);
  nextGameSeed = config.seed * 100000 + 1;
  envs = Array.from({ length: config.numEnvs }, (_, i) => startEpisode(i));

  const states: number[][] = [];
  const actions: number[][][] = [];
  for (const slot of envs) {
    const enc = encodeSlot(slot);
    states.push(enc.state);
    actions.push(enc.actions);
  }
  return { states, actions };
}

function handleStep(msg: { actions: number[] }) {
  const states: number[][] = [];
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
      actions.push(enc.actions);
    } else {
      rewards.push(0);
      dones.push(false);
      wins.push(0);
      cardsLeft.push(0);
      const enc = encodeSlot(slot);
      states.push(enc.state);
      actions.push(enc.actions);
    }
  }

  return { states, actions, rewards, dones, wins, cardsLeft };
}

function handleSetOpponents(msg: {
  opponent?: OpponentMode;
  snapshots?: MlpPolicyWeights[];
}) {
  if (msg.opponent) config.opponent = msg.opponent;
  if (msg.snapshots) {
    snapshotBots = msg.snapshots.map((w, i) => createMlpBot(`snapshot-${i}`, w));
  }
  return { ok: true, numSnapshots: snapshotBots.length, opponent: config.opponent };
}

function evalAgainst(agent: Bot, opponent: Bot, seeds: number, rules: RuleOptions) {
  let wins = 0;
  let totalCardsLeft = 0;
  const totalGames = seeds * NUM_PLAYERS;
  for (let s = 1; s <= seeds; s++) {
    for (let seat = 0; seat < NUM_PLAYERS; seat++) {
      const bots = Array.from({ length: NUM_PLAYERS }, (_, i) => (i === seat ? agent : opponent));
      const final = playOut(newGame({ seed: s + 5_000_000, rules }), bots, makeRng(s * 17 + seat));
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
  seeds?: number;
  rules?: "standard" | "bombs";
}) {
  const agent = createMlpBot("rl-eval", msg.weights);
  const seeds = msg.seeds ?? 100;
  const rules: RuleOptions = { bombsBeatAnything: msg.rules === "bombs" };
  return {
    vsRandom: evalAgainst(agent, randomBot, seeds, rules),
    vsHeuristic: evalAgainst(agent, heuristicBot, seeds, rules),
  };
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
