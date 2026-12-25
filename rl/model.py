from __future__ import annotations

from typing import Any

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

from env import ACTION_DIM, CRITIC_DIM, STATE_DIM


def make_activation(name: str) -> nn.Module:
    return nn.Tanh() if name == "tanh" else nn.ReLU()


def ortho_init(layer: nn.Linear, gain: float = 1.0) -> nn.Linear:
    nn.init.orthogonal_(layer.weight, gain=gain)
    if layer.bias is not None:
        nn.init.zeros_(layer.bias)
    return layer


def pack_candidates(
    actions_list: list[np.ndarray], device: torch.device
) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
    """
    Flattens variable-length candidate-move arrays across N environments.

    Returns:
        flat_actions: [M, ACTION_DIM] float tensor of all candidate moves
        env_idx:      [M] long tensor mapping each move to its env index 0..N-1
        lengths:      [N] long tensor of legal-move counts per env
    """
    lengths = torch.tensor([len(a) for a in actions_list], dtype=torch.long, device=device)
    flat_np = np.concatenate(actions_list, axis=0)
    flat_actions = torch.as_tensor(flat_np, dtype=torch.float32, device=device)
    env_idx = torch.repeat_interleave(
        torch.arange(len(actions_list), device=device, dtype=torch.long), lengths
    )
    return flat_actions, env_idx, lengths


class CandidateActorCritic(nn.Module):
    """
    Factored state+action actor paired with a state-only critic.
    Matches the inference formula in src/bots/mlp.ts exactly.
    """

    def __init__(
        self,
        state_dim: int = STATE_DIM,
        action_dim: int = ACTION_DIM,
        critic_dim: int = CRITIC_DIM,
        hidden_dim: int = 128,
        critic_hidden_dim: int = 256,
        activation: str = "tanh",
    ) -> None:
        super().__init__()
        self.state_dim = state_dim
        self.action_dim = action_dim
        self.critic_dim = critic_dim
        self.hidden_dim = hidden_dim
        self.critic_hidden_dim = critic_hidden_dim
        self.activation_name = activation
        self.act = make_activation(activation)

        gain = np.sqrt(2.0) if activation == "relu" else 5.0 / 3.0
        self.state_proj = ortho_init(nn.Linear(state_dim, hidden_dim), gain=gain)
        self.action_proj = ortho_init(
            nn.Linear(action_dim, hidden_dim, bias=False), gain=gain
        )
        self.fc2 = ortho_init(nn.Linear(hidden_dim, hidden_dim), gain=gain)
        self.out = ortho_init(nn.Linear(hidden_dim, 1), gain=0.01)

        # Asymmetric Critic: sees full hidden state during training only (never exported).
        self.critic = nn.Sequential(
            ortho_init(nn.Linear(critic_dim, critic_hidden_dim), gain=gain),
            make_activation(activation),
            ortho_init(nn.Linear(critic_hidden_dim, critic_hidden_dim), gain=gain),
            make_activation(activation),
            ortho_init(nn.Linear(critic_hidden_dim, 1), gain=1.0),
        )

    def actor_padded_logits(
        self,
        states: torch.Tensor,
        flat_actions: torch.Tensor,
        env_idx: torch.Tensor,
        lengths: torch.Tensor,
    ) -> tuple[torch.Tensor, torch.Tensor]:
        n_envs = states.shape[0]
        k_max = int(lengths.max().item())

        state_emb = self.state_proj(states)  # [N, H]
        act_emb = self.action_proj(flat_actions)  # [M, H]
        h = self.act(state_emb[env_idx] + act_emb)
        h = self.act(self.fc2(h))
        flat_logits = self.out(h).squeeze(-1)  # [M]

        # Scatter flat_logits into [N, K_max] without Python loops over M.
        padded = torch.full(
            (n_envs, k_max), -1e9, dtype=flat_logits.dtype, device=flat_logits.device
        )
        mask = torch.arange(k_max, device=lengths.device).unsqueeze(0) < lengths.unsqueeze(1)
        padded[mask] = flat_logits
        return padded, mask

    def value(self, critic_states: torch.Tensor) -> torch.Tensor:
        return self.critic(critic_states).squeeze(-1)

    def step_policy(
        self,
        states: torch.Tensor,
        critic_states: torch.Tensor,
        actions_list: list[np.ndarray],
        deterministic: bool = False,
    ) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
        flat_actions, env_idx, lengths = pack_candidates(actions_list, states.device)
        padded_logits, mask = self.actor_padded_logits(
            states, flat_actions, env_idx, lengths
        )
        log_probs = F.log_softmax(padded_logits, dim=-1)
        probs = log_probs.exp() * mask

        if deterministic:
            chosen = probs.argmax(dim=-1)
        else:
            chosen = torch.multinomial(probs, num_samples=1).squeeze(-1)

        chosen_log_prob = log_probs.gather(1, chosen.unsqueeze(1)).squeeze(1)
        values = self.value(critic_states)
        return chosen, chosen_log_prob, values

    def evaluate_actions(
        self,
        states: torch.Tensor,
        critic_states: torch.Tensor,
        actions_list: list[np.ndarray],
        chosen: torch.Tensor,
    ) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
        flat_actions, env_idx, lengths = pack_candidates(actions_list, states.device)
        padded_logits, mask = self.actor_padded_logits(
            states, flat_actions, env_idx, lengths
        )
        log_probs = F.log_softmax(padded_logits, dim=-1)
        probs = log_probs.exp() * mask

        chosen_log_prob = log_probs.gather(1, chosen.unsqueeze(1)).squeeze(1)
        entropy = -(probs * log_probs.masked_fill(~mask, 0.0)).sum(dim=-1)
        values = self.value(critic_states)
        return chosen_log_prob, entropy, values

    def export_weights_dict(self) -> dict[str, Any]:
        """Exports actor weights in the exact JSON schema expected by src/bots/mlp.ts."""
        def mat(t: torch.Tensor) -> list[list[float]]:
            return [[round(float(v), 4) for v in row] for row in t.detach().cpu()]

        def vec(t: torch.Tensor) -> list[float]:
            return [round(float(v), 4) for v in t.detach().cpu()]

        return {
            "version": 1,
            "stateDim": self.state_dim,
            "actionDim": self.action_dim,
            "hiddenDim": self.hidden_dim,
            "activation": self.activation_name,
            "stateProj": {
                "weight": mat(self.state_proj.weight),
                "bias": vec(self.state_proj.bias),
            },
            "actionProj": {
                "weight": mat(self.action_proj.weight),
            },
            "layers": [
                {"weight": mat(self.fc2.weight), "bias": vec(self.fc2.bias)},
                {"weight": mat(self.out.weight), "bias": vec(self.out.bias)},
            ],
        }
