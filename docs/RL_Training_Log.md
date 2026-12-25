# RL Training Log

Experiment history and benchmark results for the Tiến Lên PPO bot trained via [rl/train_ppo.py](../rl/train_ppo.py) and evaluated with [rl/eval.py](../rl/eval.py).

For pipeline architecture, feature encoding (`STATE_DIM = 180`, `ACTION_DIM = 67`), and CLI usage, see [AI_RL_Environment.md](./AI_RL_Environment.md).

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

**Takeaway:** At ~35.5% overall win rate against `3 × heuristicBot`, the 3 heuristic opponents split the remaining ~64.5% (~21.5% each), so the RL policy wins ~1.65× as often as each `heuristicBot` under both rule variants.
