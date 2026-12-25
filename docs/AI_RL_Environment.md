# RL Bot Design & Training Pipeline

> **Status: wired in as `"hard"` (`rlBot`) alongside `randomBot` (`easy`) and `heuristicBot` (`normal`).** This document describes the PPO training pipeline in [rl/](../rl/) and how exported weights run in [src/bots/](../src/bots/) without touching the game rules or server.

## 1. Architecture Overview

Instead of re-implementing Tiến Lên rules in Python, training runs against the **exact TypeScript engine** via a lightweight Node simulation bridge:

- **Feature encoder ([src/bots/features.ts](../src/bots/features.ts)):** Pure TypeScript functions `encodeState(view)` (`STATE_DIM = 180`) and `encodeMoves(view, legal)` (`ACTION_DIM = 67`) that read only a `PlayerView`.
- **Pure-TS inference ([src/bots/mlp.ts](../src/bots/mlp.ts)):** `createMlpBot(name, weights)` runs exported JSON weights (`MlpPolicyWeights`) with zero external runtime dependencies and implements the standard `Bot` interface (`src/bots/types.ts`).
- **Node bridge ([rl/bridge.ts](../rl/bridge.ts)):** Bundled with `npm run rl:build-bridge` into `rl/dist/bridge.mjs`. Runs `N` games in parallel, auto-advances opponent seats and forced 1-move turns inside Node, and talks to Python over stdin/stdout NDJSON.
- **Python trainer ([rl/train_ppo.py](../rl/train_ppo.py)) & evaluator ([rl/eval.py](../rl/eval.py)):** PyTorch Actor-Critic (`CandidateActorCritic` in [rl/model.py](../rl/model.py)) trained with PPO and variable-action candidate scoring. Automatically uses CUDA when available (`--device auto`) or CPU otherwise.

## 2. Observation & Action Encoding

### State vector (`STATE_DIM = 180`)
Built strictly from `PlayerView` (`src/engine/game.ts`), never reading other players' hidden hands:

- `[0..52)`: own hand (52-card binary vector)
- `[52..104)`: current table combo cards (52-card binary vector; zeros when leading)
- `[104..110)`: current table combo kind one-hot (`single`, `pair`, `triple`, `quad`, `run`, `pairRun`)
- `[110]`: current table combo card count `/ 13`
- `[111..115)`: relative table holder one-hot (`[none, +1, +2, +3]`)
- `[115..167)`: cards seen in `view.history` (52-card binary vector for card counting)
- `[167..170)`: opponent hand sizes `/ 13` in relative seat order (`+1, +2, +3`)
- `[170..173)`: opponent has 1 card remaining flags (`+1, +2, +3`)
- `[173..176)`: opponent `passed` flags (`+1, +2, +3`)
- `[176]`: own hand size `/ 13`
- `[177]`: `view.openingRequired` (3♠ lead constraint)
- `[178]`: `view.rules.bombsBeatAnything`
- `[179]`: leading flag (`view.table === null`)

### Candidate-move vector (`ACTION_DIM = 67`)
In Tiến Lên Miền Nam, enumerating every possible combination across 52 cards produces a huge discrete table. Instead, the policy uses **candidate-move scoring**: each legal move returned by `legalMovesForView(view)` is encoded alongside the state, scored by a factored actor network (`stateProj(s) + actionProj(a)` -> hidden layers -> 1 logit), and sampled via softmax during training (argmax at inference). This guarantees 100% legal moves.

Each candidate move vector has:
- `[0..52)`: cards in the move (zeros for `pass`)
- `[52]`: `isPass` flag
- `[53..59)`: combo kind one-hot
- `[59]`: card count `/ 13`
- `[60]`: `(top rank + 1) / 13`
- `[61]`: `(top suit + 1) / 4`
- `[62]`: `isGoOut` (empties hand immediately)
- `[63]`: `isBomb`
- `[64]`: `chopsTwo` (bombing a 2 / pair of 2s / triple of 2s)
- `[65]`: `usesTwo`
- `[66]`: `breaksRankGroup` (fraction of cards that split a held pair/triple/quad)

## 3. Reward Function

Implemented in [rl/bridge.ts](../rl/bridge.ts) (`terminalReward`):
- **Intermediate steps:** `0.0` (episodes typically take ~10–15 agent decisions, so credit assignment is short).
- **Win (`winner === agentSeat`):** `+1.0`.
- **Loss:** `-0.2 - 0.03 * remainingCards - 0.15 * remainingTwos` (discourages hoarding cards or getting stuck holding 2s).

## 4. Setup & Running Training

### Python environment
Create/activate `.venv` and install PyTorch + NumPy:

```sh
python3 -m venv .venv
source .venv/bin/activate
# CPU-only (fast download, ~220 MB — runs ~2,000 steps/sec on an 8-core CPU):
pip install --index-url https://download.pytorch.org/whl/cpu torch numpy
# Or on a machine with an NVIDIA GPU (CUDA):
# pip install torch numpy
```

Build the Node simulation bridge (re-run after editing `src/engine/`, `src/bots/`, or `rl/bridge.ts`):

```sh
npm run rl:build-bridge
```

### Training commands

```sh
source .venv/bin/activate

# 1. Quick sanity check (~1-2 min): beat randomBot
python -u rl/train_ppo.py --opponent random --updates 20 --eval-every 10 --eval-seeds 25

# 2. Full curriculum run (starts vs randomBot, switches to heuristicBot at 75% train WR,
#    then mixes in self-play snapshots + heuristicBot + randomBot):
python -u rl/train_ppo.py --opponent curriculum --rules both --updates 400 --eval-every 20

# 3. Resume a previous run (e.g. moving checkpoints from laptop to a GPU desktop):
python -u rl/train_ppo.py --resume rl/checkpoints/latest.pt --updates 400 --device auto
```

Checkpoints and exported weights are written to `rl/checkpoints/` (gitignored):
- `best.pt` / `latest.pt`: full PyTorch training state (model, optimizer, step count, `curriculum_stage`, and `snapshots` for seamless `--resume`).
- `best_policy.json` / `latest_policy.json`: lightweight actor weights ready for `createMlpBot` in TypeScript.

### Benchmarking

Evaluate any exported `*_policy.json` or `.pt` checkpoint across all 4 seat positions under both `standard` (`bombsBeatAnything: false`) and `bombs` (`bombsBeatAnything: true`) rules:

```sh
source .venv/bin/activate
python rl/eval.py rl/checkpoints/best_policy.json --seeds 100 --rules both
```

Target milestones:
1. **Sanity baseline:** >90% win rate vs `3 × randomBot` (25% = random baseline).
2. **Competitive milestone:** consistently >25% win rate vs `3 × heuristicBot` across both rule sets and all 4 seats.

Recorded experiment runs and benchmark tables live in [RL_Training_Log.md](./RL_Training_Log.md).

## 5. Updating the Wired `"hard"` Bot

`rlBot` ([src/bots/rl.ts](../src/bots/rl.ts)) loads [src/bots/rlPolicy.ts](../src/bots/rlPolicy.ts) and is registered as `"hard"` in [src/bots/levels.ts](../src/bots/levels.ts), [src/net/protocol.ts](../src/net/protocol.ts), and [src/ui/Menu.tsx](../src/ui/Menu.tsx). To swap in a newly trained `best_policy.json` or `latest_policy.json`, regenerate `src/bots/rlPolicy.ts` from the JSON weights and run `npm run typecheck && npm test && npm run build`.

