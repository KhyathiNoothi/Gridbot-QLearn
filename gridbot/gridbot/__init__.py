"""Gridbot: learn reinforcement learning by playing.

The environment and the Q-learning agent can be used without the game:

    from gridbot import GridWorldEnv, QLearningAgent, MAPS
    env = GridWorldEnv(MAPS["starter"], max_steps=100)
    agent = QLearningAgent(env)
    for _ in range(200):
        agent.run_episode(env)
"""
from .env import ACTIONS, ARROWS, GridWorldEnv
from .maps import MAPS
from .qlearning import QLearningAgent, greedy_path

__all__ = ["ACTIONS", "ARROWS", "GridWorldEnv", "MAPS", "QLearningAgent", "greedy_path"]
