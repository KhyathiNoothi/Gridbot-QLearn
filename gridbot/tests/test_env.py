"""Run with:  python -m pytest tests"""
import numpy as np
import pytest

from gridbot.env import USING_GYMNASIUM, GridWorldEnv
from gridbot.maps import MAPS


def test_gymnasium_api_checker():
    if not USING_GYMNASIUM:
        pytest.skip("gymnasium not installed")
    from gymnasium.utils.env_checker import check_env
    check_env(GridWorldEnv(MAPS["starter"], max_steps=50), skip_render_check=True)
    check_env(GridWorldEnv(MAPS["key_door"], max_steps=50), skip_render_check=True)
    check_env(GridWorldEnv(MAPS["open_room"], fog=True, max_steps=50), skip_render_check=True)


def test_reset_and_step():
    env = GridWorldEnv(MAPS["starter"])
    obs, info = env.reset(seed=0)
    assert obs.tolist() == [0, 0]
    obs, r, term, trunc, info = env.step(1)
    assert obs.tolist() == [0, 1] and r == -1 and not term and not trunc


def test_bump_stays_put_and_costs_a_step():
    env = GridWorldEnv(MAPS["starter"])
    env.reset(seed=0)
    obs, r, term, _, info = env.step(0)   # up, off the edge
    assert obs.tolist() == [0, 0] and r == -1 and info["bumped"] and not term


def test_goal_and_pit_are_terminal():
    env = GridWorldEnv(MAPS["starter"])
    env.reset(seed=0)
    for a in [2, 2, 1, 2, 2, 1, 1, 1]:          # down the left side, then along the bottom
        obs, r, term, _, _ = env.step(a)
    assert term and r == 10
    env.reset()
    for a in [2, 2, 1, 1]:                       # (2,2) then down into the pit at (3,2)
        obs, r, term, _, _ = env.step(a)
    obs, r, term, _, _ = env.step(2) if not term else (obs, r, term, None, None)
    assert term and r == -10


def test_twenty_states_on_starter():
    assert GridWorldEnv(MAPS["starter"]).n_states == 20


def test_key_door():
    env = GridWorldEnv(MAPS["key_door"])
    env.reset(seed=0)
    assert env.observation_space.shape == (3,)
    for a in [3, 3, 3]:
        env.step(a)
    assert env.state == (0, 0, 1)                # picked up the key
    for a in [1, 1, 1, 1, 2, 2, 3]:               # back, down, through the door
        _, _, term, _, info = env.step(a)
        assert not info["bumped"]
    assert env.state[:2] == (2, 3)
    env.reset()
    for a in [1, 2, 2, 3]:
        env.step(a)
    assert env.state[:2] == (2, 4)               # door blocks without the key


def test_slip_probabilities_sum_to_one_and_match_samples():
    env = GridWorldEnv(MAPS["starter"], slip=0.2)
    s = (2, 1, 0)
    probs = env.transitions(s, 1)
    assert abs(sum(p for p, *_ in probs) - 1) < 1e-9
    expected = {n[:2]: p for p, n, *_ in probs}
    env.reset(seed=1)
    counts = {}
    for _ in range(20000):
        env.state = s
        env.step(1)
        counts[env.state[:2]] = counts.get(env.state[:2], 0) + 1
    for cell, p in expected.items():
        assert abs(counts.get(cell, 0) / 20000 - p) < 0.015


def test_fog_observation_and_aliasing():
    env = GridWorldEnv(MAPS["open_room"], fog=True)
    obs, _ = env.reset(seed=0)
    assert obs.shape == (9,)
    assert env.aliases((2, 2, 0))                # the middle of the room has look-alikes


def test_truncation():
    env = GridWorldEnv(MAPS["starter"], max_steps=3)
    env.reset(seed=0)
    out = [env.step(0) for _ in range(3)]
    assert out[-1][3] is True and out[-1][2] is False


def test_coin_pays_every_visit_but_not_when_bumping():
    env = GridWorldEnv(MAPS["coin_trap"], coin_reward=3)
    env.reset(seed=0)
    assert env.step(1)[1] == 3
    assert env.step(0)[1] == -1                  # bump while standing on the coin
    assert env.step(3)[1] == -1
    assert env.step(1)[1] == 3
