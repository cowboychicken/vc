# RL Training Log

Experiment history and benchmark results for the Tiến Lên PPO bot trained via [rl/train_ppo.py](../rl/train_ppo.py) and evaluated with [rl/eval.py](../rl/eval.py).

For pipeline architecture, feature encoding (currently `STATE_DIM = 196`, `ACTION_DIM = 77`, plus `CRITIC_DIM = 364` training-only asymmetric critic; Run 1 used `180` / `67` and Run 2 used `191` / `73`), and CLI usage, see [AI_RL_Environment.md](./AI_RL_Environment.md).

---

## Run 1: Curriculum Baseline (Updates 1–160)

- **Model:** `CandidateActorCritic` (`hidden_dim = 128`, `activation = "tanh"`), exported policy size ~492 KB (`*_policy.json`).
- **Hardware:** 8-core CPU (~2,200 steps/s in Stage 0, ~1,030–1,200 steps/s in Stage 2 `mixed`).
- **Schedule:**
  - **Updates 1–60:** `python -u rl/train_ppo.py --opponent curriculum --rules both --updates 60 --eval-every 10 --eval-seeds 50`
    - Cleared Stage 0 (`randomBot`, ≥75% train win rate) at update 18 (`75.2%`).
    - Entered Stage 2 (`mixed`: self-play snapshots + `heuristicBot` + `randomBot`) at update 20.
    - Reached `33.0%` vs `heuristicBot` on `standard` (`200`-game training eval) by update 40–60.
  - **Updates 61–160 (resumed):** `python -u rl/train_ppo.py --resume rl/checkpoints/latest.pt --opponent curriculum --rules both --updates 100 --eval-every 20 --eval-seeds 100`
    - `best_policy.json` saved at update 100 (`37.5%` on 400-game `standard` eval).
    - `latest_policy.json` saved at update 160 (`37.0%` on 400-game `standard` eval).

### 2,000-Game Benchmark (`500` seeds × 4 seats per matchup)

*(In a 4-player game, 25.0% = even odds against `heuristicBot`.)*

| Rule set | Matchup | `best_policy.json` (upd 100) | `latest_policy.json` (upd 160) |
| --- | --- | --- | --- |
| **Standard** (`bombsBeatAnything: false`) | vs `3 × heuristicBot` | 34.8% (697/2,000), avg cards on loss 3.31 | **35.4%** (707/2,000), avg cards on loss 3.37 |
| **Standard** (`bombsBeatAnything: false`) | vs `3 × randomBot` | 77.8% (1,555/2,000), avg cards on loss 3.82 | **79.0%** (1,580/2,000), avg cards on loss 3.91 |
| **Bombs beat anything** (`true`) | vs `3 × heuristicBot` | 35.4% (708/2,000), avg cards on loss 3.23 | **35.6%** (712/2,000), avg cards on loss 3.28 |
| **Bombs beat anything** (`true`) | vs `3 × randomBot` | 76.9% (1,538/2,000), avg cards on loss 3.76 | **78.0%** (1,561/2,000), avg cards on loss 3.85 |

**Takeaway:** At ~35.5% overall win rate against `3 × heuristicBot`, the 3 heuristic opponents split the remaining ~64.5% (~21.5% each), so the RL policy wins ~1.65× as often as each `heuristicBot` under both rule variants. *(Superseded in `src/bots/rlPolicy.ts` by Run 3 v3.)*

---

## Run 2: v2 Features + `hidden_dim = 256` (Updates 1–100)

- **Model:** `CandidateActorCritic` (`STATE_DIM = 191`, `ACTION_DIM = 73`, `hidden_dim = 256`, `activation = "tanh"`), weights rounded to 4 decimals in `*_policy.json` (~1.2 MB).
- **Changes vs. Run 1:**
  - Added explicit tactical features (`<= 2` card danger, active opponents, unseen 2s/Aces/quad threats, `isBossPlay`, 2-turn-out `leavesOneCombo`, `leavesIsolatedSingles`, `beatsTableMargin`).
  - Linear LR decay (`3e-4` → `5e-5`), entropy decay (`0.02` → `0.004`), softer 2s loss penalty (`-0.08`), and Stage 2 mix shifted to `60%` snapshots / `35%` `heuristicBot` / `5%` `randomBot`.
  - Dual-rule (`standard` + `bombs`) checkpoint selection every 20 updates.
- **Command:** `python -u rl/train_ppo.py --hidden-dim 256 --opponent curriculum --rules both --updates 100 --eval-every 20 --eval-seeds 75 --out-dir rl/checkpoints_v2`
  - Cleared Stage 0 (`randomBot`) at update 16 (`77.0%`, 2 updates faster than Run 1).
  - Entered Stage 2 (`mixed`) at update 20 (`27.3%` standard / `28.3%` bombs vs `heuristicBot`).
  - `best_policy.json` saved at update 40 (`34.0%` standard / `34.0%` bombs on 300-game evals); `latest_policy.json` at update 100 (`33.7%` / `31.3%` on 300-game evals).

### 2,000-Game Benchmark (`500` seeds × 4 seats per matchup)

| Rule set | Matchup | `v2 best_policy.json` (upd 40) | `v2 latest_policy.json` (upd 100) |
| --- | --- | --- | --- |
| **Standard** (`bombsBeatAnything: false`) | vs `3 × heuristicBot` | 33.3% (666/2,000), avg cards on loss 3.37 | **34.3%** (686/2,000), avg cards on loss 3.43 |
| **Standard** (`bombsBeatAnything: false`) | vs `3 × randomBot` | 77.7% (1,554/2,000), avg cards on loss 3.74 | **78.2%** (1,565/2,000), avg cards on loss 3.90 |
| **Bombs beat anything** (`true`) | vs `3 × heuristicBot` | 34.4% (687/2,000), avg cards on loss 3.30 | **34.9%** (698/2,000), avg cards on loss 3.34 |
| **Bombs beat anything** (`true`) | vs `3 × randomBot` | 78.1% (1,562/2,000), avg cards on loss 3.80 | **78.2%** (1,565/2,000), avg cards on loss 3.95 |

**Takeaway:** At update 100, v2 (`34.3%` / `34.9%`) is right alongside Run 1's update 100 (`34.8%` / `35.4%`), but hasn't yet passed Run 1's update-160 peak (`35.4%` / `35.6%`). Because `hidden_dim = 256` has ~2.7× more parameters and LR had already decayed to `5e-5` by update 100, resuming `rl/checkpoints_v2/latest.pt` was superseded by v3 below.

---

## Run 3: v3 Features + Asymmetric Critic + Stage 2 Win/Loss (Updates 1–160)

- **Model:** `CandidateActorCritic` (`STATE_DIM = 196`, `ACTION_DIM = 77`, `hidden_dim = 128` Actor + `CRITIC_DIM = 364`, `critic_hidden_dim = 256` Asymmetric Critic, `activation = "tanh"`), exported policy size ~425 KB (`*_policy.json`).
- **Changes vs. Run 2:**
  - Added trick/control features (`tableHolderHandSize`, `nextActiveOpponentHandSize`, `unseenPairRun3Threat`, `unseenPairRun4Threat`, `currentTrickPasses`, `remainingEstimatedTurns`, `remainingLowestRank`, `remainingControlCount`, `twoAtBombRisk`).
  - Added training-only **Asymmetric Critic** seeing opponents' hidden hands/2s/bombs/estimated turns (Actor stays strictly `PlayerView`-only).
  - Switched Stage 2 reward to pure Win/Loss (`+1.0` win, `-1/3` loss).
  - Lowered Stage 2 snapshots to `40%` (`40%` quality-gated snapshots + `55%` `heuristicBot` + `5%` `randomBot`), with `50%` Game 2+ free-lead openings during training.
- **Command:** `python -u rl/train_ppo.py --hidden-dim 128 --critic-hidden-dim 256 --opponent curriculum --rules both --stage2-reward winloss --free-lead-prob 0.5 --updates 160 --eval-every 20 --eval-seeds 75 --out-dir rl/checkpoints_v3`
  - Cleared Stage 0 (`randomBot`) at update 15 (`75.2%`), and reached `34.3%` / `34.3%` vs `heuristicBot` by update 20.
  - Climbed to `39.0%` / `37.7%` (upd 40) → `46.3%` / `43.3%` (upd 60) → `49.7%` / `48.0%` (upd 80) → `51.0%` / `50.0%` (upd 100, `best_policy.json`) → `49.0%` / `47.3%` (upd 160, `latest_policy.json`) on 300-game evals.

### 2,000-Game Benchmark (`500` seeds × 4 seats per matchup)

| Rule set | Matchup | `v3 best_policy.json` (upd 100) | `v3 latest_policy.json` (upd 160) |
| --- | --- | --- | --- |
| **Standard** (`bombsBeatAnything: false`) | vs `3 × heuristicBot` | 45.5% (910/2,000), avg cards on loss 3.82 | **47.5%** (951/2,000), avg cards on loss 4.09 |
| **Standard** (`bombsBeatAnything: false`) | vs `3 × randomBot` | 81.0% (1,620/2,000), avg cards on loss 3.94 | **82.6%** (1,652/2,000), avg cards on loss 4.35 |
| **Bombs beat anything** (`true`) | vs `3 × heuristicBot` | 45.6% (913/2,000), avg cards on loss 3.59 | **47.4%** (948/2,000), avg cards on loss 3.79 |
| **Bombs beat anything** (`true`) | vs `3 × randomBot` | 78.8% (1,577/2,000), avg cards on loss 3.85 | **81.0%** (1,619/2,000), avg cards on loss 4.09 |

**Takeaway:** Winning **~47.5%** of 4-player games against `3 × heuristicBot` means each `heuristicBot` averages only **~17.5%** (~2.7× win-rate advantage over `heuristicBot`) across both rule sets, while also improving against `randomBot` (`82.6%` / `81.0%`). *(Superseded in `src/bots/rlPolicy.ts` by Run 4 Stage 3.)*

---

## Run 4: Stage 3 High Self-Play Refinement (Updates 161–280)

- **Model:** Resumed Run 3 `rl/checkpoints_v3/latest.pt` (`STATE_DIM = 196`, `ACTION_DIM = 77`, `hidden_dim = 128` Actor + `256` Asymmetric Critic).
- **Changes vs. Run 3:**
  - Increased self-play snapshots from `40%` → `65%` (`65%` quality-gated snapshots + `30%` `heuristicBot` + `5%` `randomBot`).
  - Added `--snapshot-prob`, `--heuristic-prob`, `--random-prob`, `--baseline` head-to-head tracking, and `--free-lead` Game 2+ evaluation.
  - Lowered LR (`1.5e-4` → `2e-5`) and entropy (`0.01` → `0.002`) for fine-tuning.
- **Command:** `python -u rl/train_ppo.py --resume rl/checkpoints_v3/latest.pt --hidden-dim 128 --critic-hidden-dim 256 --opponent curriculum --rules both --stage2-reward winloss --free-lead-prob 0.5 --snapshot-prob 0.65 --heuristic-prob 0.30 --random-prob 0.05 --lr 1.5e-4 --lr-end 2e-5 --ent-coef 0.01 --ent-end 0.002 --updates 120 --eval-every 20 --eval-seeds 75 --baseline rl/checkpoints_v3/latest_policy.json --out-dir rl/checkpoints_v3_s3`
  - `best_policy.json` saved at update 200 (`52.0%` standard / `52.0%` bombs vs `heuristicBot` on 300-game evals).
  - `latest_policy.json` saved at update 280 (`50.3%` / `49.0%` vs `heuristicBot`, `27.7%` / `27.3%` vs `3 × v3_upd160` on 300-game evals).

### 2,000-Game Benchmark (`500` seeds × 4 seats per matchup)

| Opening / Rule set | Matchup | `best_policy.json` (upd 200) | `latest_policy.json` (upd 280) |
| --- | --- | --- | --- |
| **Game 1 (`3♠`) · Standard** | vs `3 × heuristicBot` | **50.0%** (999/2,000) | 49.0% (981/2,000) |
| **Game 1 (`3♠`) · Standard** | vs `3 × randomBot` | **82.0%** (1,641/2,000) | 81.2% (1,623/2,000) |
| **Game 1 (`3♠`) · Standard** | vs `3 × v3_upd160` | 26.0% (520/2,000) | **26.6%** (532/2,000) |
| **Game 1 (`3♠`) · Bombs** | vs `3 × heuristicBot` | **49.5%** (990/2,000) | 49.2% (985/2,000) |
| **Game 1 (`3♠`) · Bombs** | vs `3 × randomBot` | **81.5%** (1,631/2,000) | 81.4% (1,628/2,000) |
| **Game 1 (`3♠`) · Bombs** | vs `3 × v3_upd160` | **26.8%** (535/2,000) | 26.6% (531/2,000) |
| **Game 2+ (free-lead) · Standard** | vs `3 × heuristicBot` | 46.5% (929/2,000) | **46.9%** (938/2,000) |
| **Game 2+ (free-lead) · Standard** | vs `3 × randomBot` | 84.0% (1,680/2,000) | **84.5%** (1,690/2,000) |
| **Game 2+ (free-lead) · Standard** | vs `3 × v3_upd160` | 25.1% (501/2,000) | **25.7%** (514/2,000) |
| **Game 2+ (free-lead) · Bombs** | vs `3 × heuristicBot` | **46.9%** (937/2,000) | 46.8% (936/2,000) |
| **Game 2+ (free-lead) · Bombs** | vs `3 × randomBot` | 83.9% (1,678/2,000) | **85.0%** (1,701/2,000) |
| **Game 2+ (free-lead) · Bombs** | vs `3 × v3_upd160` | 26.8% (535/2,000) | **26.9%** (537/2,000) |

**Takeaway:** Update 280 beats `3 × v3_upd160` across every tested condition (`26.6%` / `26.6%` on Game 1, `25.7%` / `26.9%` on Game 2+ free-lead vs `25.0%` baseline) while holding **49.0%–49.2%** on Game 1 and **46.8%–46.9%** on Game 2+ against `3 × heuristicBot` (~84.5–85.0% vs `randomBot` on free-lead). *(Promoted `upd 280` into `src/bots/rlPolicy.ts` as `"hard"`.)*
