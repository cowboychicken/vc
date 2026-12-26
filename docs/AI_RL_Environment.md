# RL Bot Design & Training Pipeline

> **Status: wired in as `"hard"` (`rlBot`) alongside `randomBot` (`easy`) and `heuristicBot` (`normal`).** This document describes the PPO training pipeline in [rl/](../rl/) and how exported weights run in [src/bots/](../src/bots/) without touching the game rules or server.

## 1. Architecture Overview

Instead of re-implementing Tiến Lên rules in Python, training runs against the **exact TypeScript engine** via a lightweight Node simulation bridge:

- **Feature encoder ([src/bots/features.ts](../src/bots/features.ts)):** Pure TypeScript functions `encodeState(view)` (`STATE_DIM = 196`) and `encodeMoves(view, legal)` (`ACTION_DIM = 77`) that read only a `PlayerView`.
- **Pure-TS inference ([src/bots/mlp.ts](../src/bots/mlp.ts)):** `createMlpBot(name, weights)` compiles exported JSON weights (`MlpPolicyWeights`) into `Float32Array` buffers with zero external runtime dependencies and implements the standard `Bot` interface (`src/bots/types.ts`).
- **Node bridge ([rl/bridge.ts](../rl/bridge.ts)):** Bundled with `npm run rl:build-bridge` into `rl/dist/bridge.mjs`. Runs `N` games in parallel (mixing Game 1 `3♠` openings and Game 2+ free-lead openings), auto-advances opponent seats and forced 1-move turns inside Node, and talks to Python over stdin/stdout NDJSON.
- **Python trainer ([rl/train_ppo.py](../rl/train_ppo.py)) & evaluator ([rl/eval.py](../rl/eval.py)):** PyTorch Actor-Critic (`CandidateActorCritic` in [rl/model.py](../rl/model.py)) with a `128`-wide `PlayerView` Actor paired with a `256`-wide **Asymmetric Critic** (`CRITIC_DIM = 364`, training-only hidden-card view) trained with PPO and variable-action candidate scoring. Automatically uses CUDA when available (`--device auto`) or CPU otherwise.

## 2. Observation & Action Encoding

### State vector (`STATE_DIM = 196`)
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
- `[180..183)`: opponent has `<= 2` cards left flags (`+1, +2, +3`)
- `[183]`: smallest opponent hand size `/ 13`
- `[184]`: active (non-passed) opponents `/ 3`
- `[185]`: unseen 2s `/ 4`
- `[186]`: unseen Aces `/ 4`
- `[187]`: highest unseen rank `/ 12`
- `[188]`: unseen quad threats (ranks with all 4 cards unseen) `/ 13`
- `[189]`: own 2s `/ 4`
- `[190]`: own hand contains a bomb flag
- `[191]`: table holder hand size `/ 13` (`0` when leading)
- `[192]`: next active (non-passed) opponent hand size `/ 13`
- `[193]`: unseen `3+` pair-run bomb threat flag
- `[194]`: unseen `4+` pair-run bomb threat flag
- `[195]`: fraction of opponents who passed in current trick

### Candidate-move vector (`ACTION_DIM = 77`)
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
- `[67]`: `isBossPlay` (unbeatable by same combo kind/size given unseen cards)
- `[68]`: remaining cards in hand after move `/ 13`
- `[69]`: remaining 2s in hand after move `/ 4`
- `[70]`: `leavesOneCombo` (remaining hand forms a single valid combo — 2-turn out)
- `[71]`: `leavesIsolatedSingles` fraction (stranded non-2 singletons left in hand)
- `[72]`: `beatsTableMargin` (normalized strength gap over table combo, `0` when leading)
- `[73]`: `remainingEstimatedTurns / 13` (greedy combo partition of remaining hand)
- `[74]`: `remainingLowestRank / 11` (weakest non-2 rank remaining; `1` if only 2s, `0` if empty)
- `[75]`: `remainingControlCount / 4` (`2`s + bombs + high Aces remaining after move)
- `[76]`: `twoAtBombRisk` (plays `2`s under `standard` rules while an unseen choppable bomb threat exists)

## 3. Reward Function

Implemented in [rl/bridge.ts](../rl/bridge.ts) (`terminalReward`), using a two-stage schedule:
- **Intermediate steps:** `0.0`.
- **Stage 0–1 (`rewardMode = "shaped"`):** `+1.0` win; `-0.2 - 0.03 * remainingCards - 0.08 * remainingTwos` loss (teaches fast card-shedding early).
- **Stage 2 (`rewardMode = "winloss"`):** `+1.0` win; `-1/3` loss (pure win/loss so the bot takes calculated risks and holds `2`s/bombs when winning requires it).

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

# 3. Resume with higher self-play (Stage 3 refinement) & head-to-head baseline tracking:
python -u rl/train_ppo.py --resume rl/checkpoints_v3/latest.pt --snapshot-prob 0.65 --heuristic-prob 0.30 --random-prob 0.05 --lr 1.5e-4 --lr-end 2e-5 --ent-coef 0.01 --ent-end 0.002 --baseline rl/checkpoints_v3/latest_policy.json --updates 120 --eval-every 20 --out-dir rl/checkpoints_v3_s3
```

Checkpoints and exported weights are written to `rl/checkpoints*/` (gitignored):
- `best.pt` / `latest.pt`: full PyTorch training state (model, optimizer, step count, `curriculum_stage`, `best_snapshot`, and `snapshots` for seamless `--resume`).
- `best_policy.json` / `latest_policy.json`: lightweight actor weights ready for `createMlpBot` in TypeScript.

### Benchmarking

Evaluate any exported `*_policy.json` or `.pt` checkpoint across all 4 seat positions under both `standard` (`bombsBeatAnything: false`) and `bombs` (`bombsBeatAnything: true`) rules (optionally add `--free-lead` for Game 2+ openings and `--baseline` for head-to-head against a prior policy):

```sh
source .venv/bin/activate
python rl/eval.py rl/checkpoints_v3_s3/latest_policy.json --seeds 500 --rules both
python rl/eval.py rl/checkpoints_v3_s3/latest_policy.json --baseline rl/checkpoints_v3/latest_policy.json --seeds 500 --rules both --free-lead
```

Target milestones:
1. **Sanity baseline:** >90% win rate vs `3 × randomBot` (25% = random baseline).
2. **Competitive milestone:** consistently >25% win rate vs `3 × heuristicBot` across both rule sets and all 4 seats.

Recorded experiment runs and benchmark tables live in [RL_Training_Log.md](./RL_Training_Log.md).

## 5. Updating the Wired `"hard"` Bot

`rlBot` ([src/bots/rl.ts](../src/bots/rl.ts)) loads [src/bots/rlPolicy.ts](../src/bots/rlPolicy.ts) and is registered as `"hard"` in [src/bots/levels.ts](../src/bots/levels.ts), [src/net/protocol.ts](../src/net/protocol.ts), and [src/ui/Menu.tsx](../src/ui/Menu.tsx). To swap in a newly trained `best_policy.json` or `latest_policy.json`, regenerate `src/bots/rlPolicy.ts` from the JSON weights and run `npm run typecheck && npm test && npm run build`.

