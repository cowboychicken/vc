from __future__ import annotations

import argparse
import json
from pathlib import Path

import torch

from env import ROOT, TienLenBridgeEnv
from model import CandidateActorCritic


def load_weights(path: Path) -> dict:
    if path.suffix == ".json":
        return json.loads(path.read_text())
    ckpt = torch.load(path, map_location="cpu", weights_only=False)
    args = ckpt.get("args", {})
    model = CandidateActorCritic(
        hidden_dim=int(args.get("hidden_dim", 128)),
        critic_hidden_dim=int(args.get("critic_hidden_dim", 256)),
        activation=str(args.get("activation", "tanh")),
    )
    model.load_state_dict(ckpt["model"])
    model.eval()
    return model.export_weights_dict()


def main() -> None:
    p = argparse.ArgumentParser(description="Evaluate an RL policy JSON or .pt checkpoint.")
    p.add_argument(
        "policy",
        type=Path,
        nargs="?",
        default=ROOT / "rl" / "checkpoints" / "best_policy.json",
        help="Path to exported *_policy.json or .pt checkpoint",
    )
    p.add_argument("--seeds", type=int, default=100, help="Seeds per benchmark (x4 seats)")
    p.add_argument(
        "--rules",
        choices=["standard", "bombs", "both"],
        default="both",
        help="Rule set(s) to evaluate under",
    )
    args = p.parse_args()

    weights = load_weights(args.policy)
    rule_sets = ["standard", "bombs"] if args.rules == "both" else [args.rules]

    with TienLenBridgeEnv(num_envs=1) as env:
        for rule in rule_sets:
            res = env.evaluate(weights, seeds=args.seeds, rules=rule)
            rnd = res["vsRandom"]
            heur = res["vsHeuristic"]
            print(f"=== {rule} ({rnd['games']} games per matchup) ===")
            print(
                f"  vs randomBot:    {rnd['winRate']:.1%} ({rnd['wins']}/{rnd['games']}) "
                f"| avg cards on loss: {rnd['avgCardsOnLoss']:.2f}"
            )
            print(
                f"  vs heuristicBot: {heur['winRate']:.1%} ({heur['wins']}/{heur['games']}) "
                f"| avg cards on loss: {heur['avgCardsOnLoss']:.2f}"
            )


if __name__ == "__main__":
    main()
