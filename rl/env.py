from __future__ import annotations

import json
import subprocess
from pathlib import Path
from typing import Any

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
BRIDGE_PATH = ROOT / "rl" / "dist" / "bridge.mjs"

STATE_DIM = 196
ACTION_DIM = 77
CRITIC_DIM = STATE_DIM + 168


def ensure_bridge_built() -> Path:
    if not BRIDGE_PATH.exists():
        subprocess.run(["npm", "run", "rl:build-bridge"], cwd=ROOT, check=True)
    return BRIDGE_PATH


class TienLenBridgeEnv:
    """Vectorized Tiến Lên environment backed by the TypeScript engine via Node."""

    def __init__(
        self,
        num_envs: int = 64,
        opponent: str = "random",
        rules: str = "standard",
        reward_mode: str = "shaped",
        free_lead_prob: float = 0.5,
        snapshot_prob: float = 0.4,
        heuristic_prob: float = 0.55,
        random_prob: float = 0.05,
        seed: int = 1,
    ) -> None:
        bridge = ensure_bridge_built()
        self.num_envs = num_envs
        self.proc = subprocess.Popen(
            ["node", str(bridge)],
            cwd=ROOT,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
            bufsize=1,
        )
        self._init_args = {
            "cmd": "init",
            "numEnvs": num_envs,
            "opponent": opponent,
            "rules": rules,
            "rewardMode": reward_mode,
            "freeLeadProb": free_lead_prob,
            "snapshotProb": snapshot_prob,
            "heuristicProb": heuristic_prob,
            "randomProb": random_prob,
            "seed": seed,
        }

    def _rpc(self, payload: dict[str, Any]) -> dict[str, Any]:
        assert self.proc.stdin is not None and self.proc.stdout is not None
        self.proc.stdin.write(json.dumps(payload) + "\n")
        self.proc.stdin.flush()
        line = self.proc.stdout.readline()
        if not line:
            raise RuntimeError("Node bridge exited unexpectedly")
        res = json.loads(line)
        if "error" in res:
            raise RuntimeError(f"Bridge error: {res['error']}")
        return res

    def reset(self) -> tuple[np.ndarray, np.ndarray, list[np.ndarray]]:
        res = self._rpc(self._init_args)
        states = np.asarray(res["states"], dtype=np.float32)
        critic_states = np.asarray(res["criticStates"], dtype=np.float32)
        actions = [np.asarray(a, dtype=np.float32) for a in res["actions"]]
        return states, critic_states, actions

    def step(
        self, action_indices: list[int] | np.ndarray
    ) -> tuple[
        np.ndarray,
        np.ndarray,
        list[np.ndarray],
        np.ndarray,
        np.ndarray,
        np.ndarray,
        np.ndarray,
    ]:
        idx_list = [int(x) for x in action_indices]
        res = self._rpc({"cmd": "step", "actions": idx_list})
        states = np.asarray(res["states"], dtype=np.float32)
        critic_states = np.asarray(res["criticStates"], dtype=np.float32)
        actions = [np.asarray(a, dtype=np.float32) for a in res["actions"]]
        rewards = np.asarray(res["rewards"], dtype=np.float32)
        dones = np.asarray(res["dones"], dtype=bool)
        wins = np.asarray(res["wins"], dtype=np.float32)
        cards_left = np.asarray(res["cardsLeft"], dtype=np.float32)
        return states, critic_states, actions, rewards, dones, wins, cards_left

    def set_opponents(
        self,
        opponent: str,
        snapshots: list[dict[str, Any]] | None = None,
        reward_mode: str | None = None,
        snapshot_prob: float | None = None,
        heuristic_prob: float | None = None,
        random_prob: float | None = None,
    ) -> None:
        payload: dict[str, Any] = {"cmd": "set_opponents", "opponent": opponent}
        if snapshots is not None:
            payload["snapshots"] = snapshots
        if reward_mode is not None:
            payload["rewardMode"] = reward_mode
        if snapshot_prob is not None:
            payload["snapshotProb"] = snapshot_prob
        if heuristic_prob is not None:
            payload["heuristicProb"] = heuristic_prob
        if random_prob is not None:
            payload["randomProb"] = random_prob
        self._rpc(payload)

    def evaluate(
        self,
        weights: dict[str, Any],
        seeds: int = 100,
        rules: str = "standard",
        baseline: dict[str, Any] | None = None,
        free_lead: bool = False,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "cmd": "eval",
            "weights": weights,
            "seeds": seeds,
            "rules": rules,
            "freeLead": free_lead,
        }
        if baseline is not None:
            payload["baseline"] = baseline
        return self._rpc(payload)

    def close(self) -> None:
        if self.proc.poll() is None:
            if self.proc.stdin:
                self.proc.stdin.close()
            self.proc.terminate()
            try:
                self.proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                self.proc.kill()

    def __enter__(self) -> TienLenBridgeEnv:
        return self

    def __exit__(self, *_: Any) -> None:
        self.close()
