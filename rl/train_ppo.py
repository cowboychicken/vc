from __future__ import annotations

import argparse
import json
import random
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn

from env import ROOT, TienLenBridgeEnv
from model import CandidateActorCritic


def select_device(requested: str) -> torch.device:
    if requested == "auto":
        return torch.device("cuda" if torch.cuda.is_available() else "cpu")
    return torch.device(requested)


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Train a Tiến Lên RL bot with PPO.")
    p.add_argument("--updates", type=int, default=150, help="Number of PPO updates")
    p.add_argument("--num-envs", type=int, default=64, help="Parallel games in Node")
    p.add_argument("--rollout-steps", type=int, default=128, help="Decisions per env per update")
    p.add_argument("--hidden-dim", type=int, default=128, help="Actor MLP hidden width")
    p.add_argument("--critic-hidden-dim", type=int, default=256, help="Asymmetric critic hidden width")
    p.add_argument("--activation", choices=["tanh", "relu"], default="tanh")
    p.add_argument("--lr", type=float, default=3e-4)
    p.add_argument("--lr-end", type=float, default=5e-5, help="Final LR after linear decay")
    p.add_argument("--gamma", type=float, default=0.99)
    p.add_argument("--gae-lambda", type=float, default=0.95)
    p.add_argument("--clip-eps", type=float, default=0.2)
    p.add_argument("--ent-coef", type=float, default=0.02)
    p.add_argument("--ent-end", type=float, default=0.004, help="Final entropy coef after decay")
    p.add_argument("--vf-coef", type=float, default=0.5)
    p.add_argument("--epochs", type=int, default=4)
    p.add_argument("--minibatch-size", type=int, default=512)
    p.add_argument(
        "--opponent",
        choices=["random", "heuristic", "mixed", "curriculum"],
        default="curriculum",
        help="Opponent schedule (curriculum starts vs random, then mixes heuristic & snapshots)",
    )
    p.add_argument(
        "--rules",
        choices=["standard", "bombs", "both"],
        default="standard",
        help="Rule set to train under",
    )
    p.add_argument(
        "--stage2-reward",
        choices=["shaped", "winloss"],
        default="winloss",
        help="Reward mode once entering Stage 2 mixed self-play",
    )
    p.add_argument(
        "--free-lead-prob",
        type=float,
        default=0.5,
        help="Fraction of training games starting with a free leader (Game 2+ style)",
    )
    p.add_argument("--snapshot-prob", type=float, default=0.40, help="Stage 2+ snapshot opponent weight")
    p.add_argument("--heuristic-prob", type=float, default=0.55, help="Stage 2+ heuristicBot opponent weight")
    p.add_argument("--random-prob", type=float, default=0.05, help="Stage 2+ randomBot opponent weight")
    p.add_argument("--eval-every", type=int, default=10, help="Evaluate every N updates")
    p.add_argument("--eval-seeds", type=int, default=50, help="Seeds per eval (x4 seats)")
    p.add_argument(
        "--baseline",
        type=Path,
        default=None,
        help="Optional policy JSON to benchmark head-to-head during evals",
    )
    p.add_argument("--snapshot-every", type=int, default=20, help="Evaluate & gate snapshots every N updates")
    p.add_argument("--max-snapshots", type=int, default=6)
    p.add_argument("--device", default="auto", help="auto, cpu, or cuda")
    p.add_argument("--seed", type=int, default=42)
    p.add_argument("--out-dir", type=Path, default=ROOT / "rl" / "checkpoints")
    p.add_argument("--resume", type=Path, default=None, help="Path to a .pt checkpoint to resume")
    return p.parse_args()


def main() -> None:
    args = parse_args()
    random.seed(args.seed)
    np.random.seed(args.seed)
    torch.manual_seed(args.seed)

    device = select_device(args.device)
    args.out_dir.mkdir(parents=True, exist_ok=True)

    model = CandidateActorCritic(
        hidden_dim=args.hidden_dim,
        critic_hidden_dim=args.critic_hidden_dim,
        activation=args.activation,
    ).to(device)
    optimizer = torch.optim.Adam(model.parameters(), lr=args.lr, eps=1e-5)

    start_update = 1
    best_heur_wr = -1.0
    best_snapshot: dict | None = None
    snapshots: list[dict] = []
    curriculum_stage = 0 if args.opponent == "curriculum" else 2

    if args.resume:
        ckpt = torch.load(args.resume, map_location=device, weights_only=False)
        model.load_state_dict(ckpt["model"])
        optimizer.load_state_dict(ckpt["optimizer"])
        start_update = int(ckpt.get("update", 0)) + 1
        best_heur_wr = float(ckpt.get("best_heur_wr", -1.0))
        best_snapshot = ckpt.get("best_snapshot")
        if args.opponent == "curriculum":
            curriculum_stage = int(ckpt.get("curriculum_stage", 2))
            snapshots = list(ckpt.get("snapshots", []))
            if curriculum_stage == 2 and not snapshots:
                snapshots = [model.export_weights_dict()]
        print(
            f"Resumed from {args.resume} at update {start_update} "
            f"(stage={curriculum_stage}, best heur WR: {best_heur_wr:.1%})"
        )

    if args.opponent == "curriculum":
        initial_opp = ["random", "heuristic", "mixed"][curriculum_stage]
    else:
        initial_opp = args.opponent

    initial_reward = args.stage2_reward if curriculum_stage == 2 else "shaped"
    baseline_weights = json.loads(args.baseline.read_text()) if args.baseline else None

    print(
        f"Training on {device} | envs={args.num_envs} | rollout={args.rollout_steps} | "
        f"actor={args.hidden_dim} | critic={args.critic_hidden_dim} | "
        f"opponent={args.opponent} ({args.snapshot_prob:.0%}/{args.heuristic_prob:.0%}/{args.random_prob:.0%}) | "
        f"rules={args.rules} | stage2_reward={args.stage2_reward} | "
        f"free_lead={args.free_lead_prob:.0%}"
    )

    with TienLenBridgeEnv(
        num_envs=args.num_envs,
        opponent=initial_opp,
        rules=args.rules,
        reward_mode=initial_reward,
        free_lead_prob=args.free_lead_prob,
        snapshot_prob=args.snapshot_prob,
        heuristic_prob=args.heuristic_prob,
        random_prob=args.random_prob,
        seed=args.seed + start_update,
    ) as env:
        if snapshots:
            pool = ([best_snapshot] + [s for s in snapshots if s != best_snapshot])[: args.max_snapshots] if best_snapshot else snapshots
            env.set_opponents(
                initial_opp,
                snapshots=pool,
                reward_mode=initial_reward,
                snapshot_prob=args.snapshot_prob,
                heuristic_prob=args.heuristic_prob,
                random_prob=args.random_prob,
            )
        states_np, critic_np, actions_list = env.reset()
        t0 = time.perf_counter()

        for update in range(start_update, start_update + args.updates):
            # --- 1. Collect rollout ---
            model.eval()
            buf_states: list[np.ndarray] = []
            buf_critic: list[np.ndarray] = []
            buf_actions: list[list[np.ndarray]] = []
            buf_chosen: list[torch.Tensor] = []
            buf_log_probs: list[torch.Tensor] = []
            buf_values: list[torch.Tensor] = []
            buf_rewards: list[np.ndarray] = []
            buf_dones: list[np.ndarray] = []

            ep_wins: list[float] = []
            ep_rewards: list[float] = []

            with torch.no_grad():
                for _ in range(args.rollout_steps):
                    states_t = torch.as_tensor(states_np, dtype=torch.float32, device=device)
                    critic_t = torch.as_tensor(critic_np, dtype=torch.float32, device=device)
                    chosen, log_prob, value = model.step_policy(states_t, critic_t, actions_list)

                    next_states, next_critic, next_actions, rewards, dones, wins, _ = env.step(
                        chosen.cpu().numpy()
                    )

                    buf_states.append(states_np)
                    buf_critic.append(critic_np)
                    buf_actions.append(actions_list)
                    buf_chosen.append(chosen.cpu())
                    buf_log_probs.append(log_prob.cpu())
                    buf_values.append(value.cpu())
                    buf_rewards.append(rewards)
                    buf_dones.append(dones)

                    if dones.any():
                        ep_wins.extend(wins[dones].tolist())
                        ep_rewards.extend(rewards[dones].tolist())

                    states_np, critic_np, actions_list = next_states, next_critic, next_actions

                last_values = model.value(
                    torch.as_tensor(critic_np, dtype=torch.float32, device=device)
                ).cpu()

            # --- 2. Compute GAE advantages ---
            T, N = args.rollout_steps, args.num_envs
            rewards_t = torch.as_tensor(np.stack(buf_rewards), dtype=torch.float32)  # [T, N]
            dones_t = torch.as_tensor(np.stack(buf_dones), dtype=torch.float32)  # [T, N]
            values_t = torch.stack(buf_values)  # [T, N]
            advantages = torch.zeros((T, N), dtype=torch.float32)
            gae = torch.zeros(N, dtype=torch.float32)

            for t in reversed(range(T)):
                next_nonterminal = 1.0 - dones_t[t]
                next_val = last_values if t == T - 1 else values_t[t + 1]
                delta = rewards_t[t] + args.gamma * next_val * next_nonterminal - values_t[t]
                gae = delta + args.gamma * args.gae_lambda * next_nonterminal * gae
                advantages[t] = gae

            returns_t = advantages + values_t

            # Flatten [T, N] -> [T * N]
            flat_states = np.concatenate(buf_states, axis=0)
            flat_critic = np.concatenate(buf_critic, axis=0)
            flat_actions: list[np.ndarray] = [
                cand for step_cands in buf_actions for cand in step_cands
            ]
            flat_chosen = torch.cat(buf_chosen, dim=0)
            flat_old_log_probs = torch.cat(buf_log_probs, dim=0)
            flat_advantages = advantages.reshape(-1)
            flat_returns = returns_t.reshape(-1)

            # --- 3. PPO optimization (with linear LR + entropy annealing) ---
            frac = (update - start_update) / max(1, args.updates - 1)
            cur_lr = args.lr + (args.lr_end - args.lr) * min(1.0, frac)
            cur_ent = args.ent_coef + (args.ent_end - args.ent_coef) * min(1.0, frac)
            for pg in optimizer.param_groups:
                pg["lr"] = cur_lr

            model.train()
            batch_size = T * N
            indices = np.arange(batch_size)
            last_pg_loss = 0.0
            last_vf_loss = 0.0
            last_ent = 0.0

            for _ in range(args.epochs):
                np.random.shuffle(indices)
                for start in range(0, batch_size, args.minibatch_size):
                    mb_idx = indices[start : start + args.minibatch_size]
                    mb_states = torch.as_tensor(
                        flat_states[mb_idx], dtype=torch.float32, device=device
                    )
                    mb_critic = torch.as_tensor(
                        flat_critic[mb_idx], dtype=torch.float32, device=device
                    )
                    mb_cands = [flat_actions[int(i)] for i in mb_idx]
                    mb_chosen = flat_chosen[mb_idx].to(device)
                    mb_old_lp = flat_old_log_probs[mb_idx].to(device)
                    mb_adv = flat_advantages[mb_idx].to(device)
                    mb_ret = flat_returns[mb_idx].to(device)

                    mb_adv = (mb_adv - mb_adv.mean()) / (mb_adv.std() + 1e-8)

                    new_lp, entropy, new_val = model.evaluate_actions(
                        mb_states, mb_critic, mb_cands, mb_chosen
                    )
                    ratio = (new_lp - mb_old_lp).exp()
                    pg1 = -mb_adv * ratio
                    pg2 = -mb_adv * torch.clamp(ratio, 1.0 - args.clip_eps, 1.0 + args.clip_eps)
                    pg_loss = torch.max(pg1, pg2).mean()
                    vf_loss = 0.5 * (new_val - mb_ret).pow(2).mean()
                    ent_loss = entropy.mean()

                    loss = pg_loss + args.vf_coef * vf_loss - cur_ent * ent_loss
                    optimizer.zero_grad()
                    loss.backward()
                    nn.utils.clip_grad_norm_(model.parameters(), 0.5)
                    optimizer.step()

                    last_pg_loss = float(pg_loss.item())
                    last_vf_loss = float(vf_loss.item())
                    last_ent = float(ent_loss.item())

            elapsed = time.perf_counter() - t0
            steps_per_sec = (update - start_update + 1) * batch_size / max(elapsed, 1e-6)
            win_str = f"{np.mean(ep_wins):.1%}" if ep_wins else "n/a"
            rew_str = f"{np.mean(ep_rewards):+.3f}" if ep_rewards else "n/a"
            print(
                f"upd {update:4d} | games={len(ep_wins):4d} | trainWR={win_str} | "
                f"rew={rew_str} | ent={last_ent:.2f} | pg={last_pg_loss:+.4f} | "
                f"vf={last_vf_loss:.3f} | {steps_per_sec:.0f} step/s"
            )

            # Curriculum progression & quality-gated self-play snapshots
            if args.opponent == "curriculum" and curriculum_stage == 0 and ep_wins and np.mean(ep_wins) >= 0.75:
                curriculum_stage = 1
                env.set_opponents("heuristic")
                print(">>> Curriculum stage 1: switching opponents to heuristicBot")
            elif (
                args.opponent == "curriculum"
                and curriculum_stage == 1
                and update % args.snapshot_every == 0
            ):
                curriculum_stage = 2
                snapshots.append(model.export_weights_dict())
                env.set_opponents(
                    "mixed",
                    snapshots=snapshots,
                    reward_mode=args.stage2_reward,
                    snapshot_prob=args.snapshot_prob,
                    heuristic_prob=args.heuristic_prob,
                    random_prob=args.random_prob,
                )
                print(
                    f">>> Curriculum stage 2: switching to mixed "
                    f"({args.snapshot_prob:.0%} snapshots + {args.heuristic_prob:.0%} heuristicBot + {args.random_prob:.0%} randomBot) "
                    f"& reward={args.stage2_reward}"
                )

            # Periodic benchmark evaluation
            if update % args.eval_every == 0 or update == start_update + args.updates - 1:
                weights_dict = model.export_weights_dict()
                eval_rule_list = ["standard", "bombs"] if args.rules == "both" else [args.rules]
                rnd_wrs: list[float] = []
                heur_wrs: list[float] = []
                for eval_rule in eval_rule_list:
                    res = env.evaluate(
                        weights_dict,
                        seeds=args.eval_seeds,
                        rules=eval_rule,
                        baseline=baseline_weights,
                    )
                    rnd_wr_r = res["vsRandom"]["winRate"]
                    heur_wr_r = res["vsHeuristic"]["winRate"]
                    heur_cards = res["vsHeuristic"]["avgCardsOnLoss"]
                    rnd_wrs.append(rnd_wr_r)
                    heur_wrs.append(heur_wr_r)
                    base_msg = (
                        f" | vs base: {res['vsBaseline']['winRate']:.1%}"
                        if "vsBaseline" in res
                        else ""
                    )
                    print(
                        f"  [EVAL {eval_rule:8s} x{res['vsRandom']['games']} games] "
                        f"vs randomBot: {rnd_wr_r:.1%} | vs heuristicBot: {heur_wr_r:.1%}"
                        f"{base_msg} (avg cards on loss: {heur_cards:.2f})"
                    )
                heur_wr = float(np.mean(heur_wrs))

                is_new_best = heur_wr > best_heur_wr
                if is_new_best:
                    best_heur_wr = heur_wr
                    best_snapshot = weights_dict

                # Only admit strong checkpoints into the Stage 2 snapshot pool.
                if curriculum_stage == 2 and (is_new_best or heur_wr >= best_heur_wr - 0.015):
                    snapshots.append(weights_dict)
                    snapshots = snapshots[-(args.max_snapshots - 1) :] if best_snapshot else snapshots[-args.max_snapshots :]
                    pool = (
                        ([best_snapshot] + [s for s in snapshots if s != best_snapshot])[: args.max_snapshots]
                        if best_snapshot
                        else snapshots
                    )
                    env.set_opponents("mixed", snapshots=pool)
                    print(f"  [POOL] Admitted snapshot ({heur_wr:.1%}; pool size={len(pool)})")

                latest_pt = args.out_dir / "latest.pt"
                torch.save(
                    {
                        "update": update,
                        "model": model.state_dict(),
                        "optimizer": optimizer.state_dict(),
                        "best_heur_wr": best_heur_wr,
                        "best_snapshot": best_snapshot,
                        "curriculum_stage": curriculum_stage,
                        "snapshots": snapshots,
                        "args": vars(args),
                    },
                    latest_pt,
                )
                (args.out_dir / "latest_policy.json").write_text(json.dumps(weights_dict))

                if is_new_best:
                    torch.save(
                        {
                            "update": update,
                            "model": model.state_dict(),
                            "optimizer": optimizer.state_dict(),
                            "best_heur_wr": best_heur_wr,
                            "best_snapshot": best_snapshot,
                            "curriculum_stage": curriculum_stage,
                            "snapshots": snapshots,
                            "args": vars(args),
                        },
                        args.out_dir / "best.pt",
                    )
                    (args.out_dir / "best_policy.json").write_text(json.dumps(weights_dict))
                    print(f"  [SAVED] New best heuristic win rate: {best_heur_wr:.1%}")


if __name__ == "__main__":
    main()
