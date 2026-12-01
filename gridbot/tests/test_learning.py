"""Checks that every lab experiment shows the effect its takeaway describes."""
import numpy as np

from gridbot import content
from gridbot.env import GridWorldEnv
from gridbot.maps import MAPS
from gridbot.qlearning import QLearningAgent, greedy_path
from gridbot.session import EXPERIMENT_BY_ID, LabSession, PlaySession, Progress, corridor_values


def train(mapname, n, seed, env_kw=None, **agent_kw):
    env = GridWorldEnv(MAPS[mapname], max_steps=100, **(env_kw or {}))
    agent = QLearningAgent(env, seed=seed, **agent_kw)
    for _ in range(n):
        agent.run_episode(env)
    return env, agent


def test_learns_starter_maze():
    env, agent = train("starter", 200, 0)
    g = greedy_path(env, agent.Q)
    assert g["outcome"] == "goal" and g["steps"] == 8


def test_exploration_eps0_takes_small_exit_eps1_finds_goal():
    kw = dict(step_reward=0, small_reward=2)
    small = [greedy_path(*train("two_exits", 100, s, kw, epsilon=0)[0:1],
                         train("two_exits", 100, s, kw, epsilon=0)[1].Q)["outcome"] for s in range(5)]
    assert small.count("small") == 5
    goal = [greedy_path(e, a.Q)["outcome"]
            for e, a in (train("two_exits", 100, s, kw, epsilon=1.0) for s in range(10))]
    assert goal.count("goal") >= 8


def test_first_success_makes_exactly_one_q_positive():
    for seed in range(5):
        env = GridWorldEnv(MAPS["starter"], step_reward=0, max_steps=100)
        agent = QLearningAgent(env, alpha=1.0, epsilon=0.3, seed=seed)
        while agent.run_episode(env)["end"] != "goal":
            pass
        assert (agent.Q > 0).sum() == 1


def test_backwards_replay_spreads_credit():
    def known(rev):
        out = []
        for s in range(10):
            env, a = train("starter", 20, s, dict(step_reward=0), alpha=1.0, epsilon=0.3,
                           reverse=rev)
            out.append((a.Q.max(1) > 0).sum())
        return np.mean(out)
    assert known(True) > known(False) + 2


def test_coin_causes_loop():
    env, a = train("coin_trap", 300, 0, dict(coin_reward=3))
    assert greedy_path(env, a.Q)["outcome"] == "loop"
    env, a = train("coin_trap", 300, 0, dict(coin_reward=0))
    assert greedy_path(env, a.Q)["outcome"] == "goal"


def test_slip_moves_path_away_from_cliff():
    top = []
    for s in range(6):
        env, a = train("cliff", 500, s, dict(slip=0.2), alpha=0.3, epsilon=0.1)
        top.append(min(p[0] for p in greedy_path(env, a.Q)["path"]))
    assert np.mean(top) <= 1.5               # rows 0-1, away from the pits in row 3
    env, a = train("cliff", 300, 0, dict(slip=0.0), alpha=0.3, epsilon=0.1)
    assert min(p[0] for p in greedy_path(env, a.Q)["path"]) == 2


def test_decaying_alpha_settles():
    def last_dq(**kw):
        env = GridWorldEnv(MAPS["starter"], slip=0.2, max_steps=100)
        a = QLearningAgent(env, seed=1, **kw)
        return np.mean([a.run_episode(env)["max_dq"] for _ in range(300)][-50:])
    assert last_dq(decay_alpha=True) < last_dq(alpha=1.0) / 5


def test_replay_solves_sooner():
    def solved(replay):
        out = []
        for s in range(10):
            env = GridWorldEnv(MAPS["starter"], max_steps=100)
            a = QLearningAgent(env, seed=s, replay=replay)
            for i in range(150):
                a.run_episode(env)
                if greedy_path(env, a.Q)["outcome"] == "goal":
                    out.append(i + 1)
                    break
            else:
                out.append(151)
        return np.mean(out)
    assert solved(10) < solved(0) / 2


def test_generalisation_fails_on_new_layout():
    env, a = train("starter", 300, 0)
    assert greedy_path(GridWorldEnv(MAPS["new_layout"]), a.Q)["outcome"] != "goal"


def test_gamma_switch_point_matches_text():
    (_, l7), (_, r7) = corridor_values(0.75)
    (_, l8), (_, r8) = corridor_values(0.8)
    assert l7 > r7 and r8 > l8
    assert "0.79" in next(m for m in content.MISSIONS if m["id"] == "c2-gamma")["quiz"]["explain"]


# ------------------------------------------------------------------ sessions
def test_every_mission_task_can_be_completed():
    by_id = {m["id"]: m for m in content.MISSIONS}

    def run(mid, moves=(), **after):
        s = PlaySession(by_id[mid])
        for a in moves:
            s.act(a)
        return s

    s = run("c1-agent"); s.click_cell(0, 0); s.click_cell(4, 4)
    assert by_id["c1-agent"]["done"](s.stats, s)
    s = run("c1-state", [2, 2, 1, 1])
    assert by_id["c1-state"]["done"](s.stats, s)
    s = run("c1-actions", [0, 1, 2, 3])
    assert by_id["c1-actions"]["done"](s.stats, s)
    win = [2, 2, 1, 2, 2, 1, 1, 1]
    s = run("c1-terminal", win); s.new_episode()
    for a in [2, 2, 1, 1, 2]:
        s.act(a)
    assert s.stats.goals == 1 and s.stats.pits == 1
    s = run("c1-episode", win + [0] + win + [0] + win)
    assert by_id["c1-episode"]["done"](s.stats, s)
    q = by_id["c1-episode"]["quiz"](s.stats)
    assert any(ok and "8 time steps" in t for t, ok, _ in q["options"])
    s = run("c1-types")
    for i, sc in enumerate(content.SORT_SCENARIOS):
        assert not s.sort_answer(i, (sc[1] + 1) % 3)
        assert s.sort_answer(i, sc[1])
    assert by_id["c1-types"]["done"](s.stats, s)
    # key and door: left to the key, back, down, through the door to the goal
    path = [3, 3, 3, 1, 1, 1, 1, 2, 2, 3, 3, 3, 3]
    s = run("c2-markov", path)
    assert by_id["c2-markov"]["done"](s.stats, s)
    s = run("c2-enough"); s.state_view = "key"
    for a in path:
        s.act(a)
    assert by_id["c2-enough"]["done"](s.stats, s)
    s = run("c2-parts")
    for sym in "SAPRγ":
        s.toggle_highlight(sym)
    assert by_id["c2-parts"]["done"](s.stats, s)
    s = run("c2-stoch")
    for _ in range(3):
        s.new_episode(); s.act(1)
    s.set_slippery(True)
    for _ in range(3):
        s.new_episode(); s.act(1)
    assert by_id["c2-stoch"]["done"](s.stats, s)
    s = run("c2-gamma")
    for g in (0.5, 0.9, 1.0):
        s.set_gamma(g)
    assert by_id["c2-gamma"]["done"](s.stats, s)
    s = run("c2-pomdp", [1] * 6 + [2] * 6)   # along the top, down the right side to G
    assert s.stats.alias_seen and s.stats.goals == 1


def test_every_quiz_has_exactly_one_right_answer():
    from gridbot.session import Stats
    for m in content.MISSIONS:
        q = m["quiz"](Stats()) if callable(m["quiz"]) else m["quiz"]
        if q.get("type") == "match":
            assert len(q["pairs"]) == 5
            continue
        assert sum(1 for o in q["options"] if o[1]) == 1, m["id"]
    for e in content.EXPERIMENTS:
        assert sum(1 for o in e["predict"][1] if o[1]) == 1, e["id"]


def test_every_experiment_can_be_completed(tmp_path):
    for e in content.EXPERIMENTS:
        lab = LabSession()
        lab.setup_experiment(e)
        cfg_runs = {
            "r-explore": [dict(epsilon=0.0), dict(epsilon=1.0)],
            "r-credit": [dict(reverse=False), dict(reverse=True)],
            "r-reward": [dict(coin_reward=3.0), dict(coin_reward=0.0)],
            "r-uncertain": [dict(slip=0.0), dict(slip=0.2)],
            "r-converge": [dict(alpha=1.0), dict(decay_alpha=True)],
            "r-efficient": [dict(replay=0), dict(replay=10)],
        }.get(e["id"], [{}])
        for cfg in cfg_runs:
            lab.cfg.update(cfg)
            lab.apply_cfg()
            lab.reset_learning()
            if e["id"] == "r-adapt":
                lab.train(150)
                lab.move_goal()
            if e["id"] == "r-general":
                lab.train(200)
                lab.test_layout()
            need = max(n for _, _, n in lab.part_progress(e))
            lab.train(need)
        assert lab.experiment_done(e), (e["id"], lab.part_progress(e))
    p = Progress(str(tmp_path / "p.json"))
    p.done["c1-agent"] = True
    p.save()
    assert Progress(str(tmp_path / "p.json")).done == {"c1-agent": True}
    assert p.export_markdown(str(tmp_path / "a.md"))


def test_lab_watch_and_greedy_run():
    lab = LabSession()
    lab.watch_episode()
    while lab.tick():
        pass
    assert lab.episodes == 1
    lab.train(200)
    lab.watch_greedy()
    while lab.tick():
        pass
    assert "goal" in lab.message


def test_map_editor():
    lab = LabSession()
    lab.paint(1, 0, "#")
    assert lab.env.cell(1, 0) == "#" and lab.map_name == "custom"
    lab.paint(4, 0, "S")
    assert lab.env.start_state == (4, 0, 0) and lab.env.cell(0, 0) == "."
    lab.resize(1, 1)
    assert (lab.env.rows, lab.env.cols) == (6, 6)
