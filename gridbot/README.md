# Gridbot: learn reinforcement learning by playing

A Pygame game built on a Gymnasium environment. Students first **play the robot themselves**, then **change the MDP**, then **run Q-learning experiments**. Each of the 26 questions unlocks only after they have done something on the board that shows the idea.


## Run it

```bash
pip install -r requirements.txt      # pygame-ce, gymnasium, numpy
python main.py
```

Progress is saved to `gridbot_progress.json` in the folder you run from. **Save answers** writes `my_answers.md`, which students can hand in. **Reset progress** clears it for the next student.

Controls: arrow keys or WASD to move, **N** / Enter for the next episode, **B** to go back to the start, mouse wheel to scroll the question card.

## The three chapters

**Chapter 1: What is RL?** (5×5 maze; the student is the agent)

| # | Question | What the student does first |
|---|---|---|
| 1 | What is an agent, and what is an environment? | Clicks the robot, then the world |
| 2 | What constitutes a state in grid navigation? | Walks to (2, 2) watching the State readout |
| 3 | What are the possible actions an agent can take? | Uses all 4 moves and bumps a wall |
| 4 | How does the agent interact with the environment? | Watches the agent–environment loop light up for 6 moves |
| 5 | What is a reward, and why does the agent receive it? | Reaches the goal, watching the return add up |
| 6 | What is a terminal state? | Ends one episode at the goal and one in the pit |
| 7 | Episode vs time step? | Finishes 3 episodes; the quiz uses their own episode length |
| 8 | How does RL differ from supervised and unsupervised learning? | Sorts 5 real-world examples |

**Chapter 2: The MDP** (an MDP card with live S, A, P, R, γ values; click any part to see it on the board)

| # | Question | Mechanic |
|---|---|---|
| 1 | What is a Markov Decision Process? | The MDP card fills in as they play |
| 2 | Components S, A, P, R, γ | Clicks each part; a matching quiz |
| 3 | What does the Markov property mean? | Key-and-door maze: the same (row, col) with and without the key has different futures, and a warning appears |
| 4 | Why is the current state enough? | Switches the state to (row, col, has_key) |
| 5 | What is a transition probability? | Slippery floor; P(s'\|s,a) drawn as percentages, and their slip rate against 20% |
| 6 | Deterministic vs stochastic | Same move from the same square ×3 with slip off and on |
| 7 | How does the discount factor affect decisions? | Corridor: +5 close or +20 far; a γ slider shows each discounted reward. The choice switches at γ ≈ 0.79 |
| 8 | What happens when the environment is partially observable? | Fog: the robot sees 3×3; a counter shows how many squares look identical |

**Chapter 3: Research lab** (Q-learning takes over; sliders for α, γ, ε, slip, step reward, replay; Q-value triangles; learning curves; pin runs to compare)

Each experiment asks for a **prediction first**, then a pair of runs, then unlocks a takeaway with the relevant theory.

| Research question | The experiment |
|---|---|
| Learning without being told the action | Train from zero; watch the arrows form |
| Exploration | Two exits: ε = 0 settles on +2; ε = 1 finds +10 (off-policy learning) |
| Delayed rewards | Step reward 0: exactly one Q-value turns positive after the first success, then value spreads back |
| Credit assignment | Backwards replay vs one-step updates: how many squares "know the way" |
| Reward design | A coin that never runs out: the agent loops on it (reward hacking) |
| Uncertainty | Cliff walk: with slip 0.2 the learned path moves away from the pits |
| Convergence | α = 1 vs α = 1/N on a slippery floor: the biggest-Q-change chart settles only with 1/N |
| Efficiency | Experience replay: solved in about 5 episodes instead of about 19 |
| Adaptation | Move the goal mid-training; the reward curve dips and recovers |
| Generalisation | Test the trained Q-table on a different maze: it fails |

Plus **Build a grid**: a map editor for the "build a simple grid" experiment.

Every one of those effects is checked by an automated test (`tests/test_learning.py`), so the takeaways match what students will see.

## Using the environment in your own code

```python
from gridbot import GridWorldEnv, QLearningAgent, MAPS, greedy_path

env = GridWorldEnv(MAPS["cliff"], slip=0.2, max_steps=100)
obs, info = env.reset(seed=0)
obs, reward, terminated, truncated, info = env.step(1)      # 0 up, 1 right, 2 down, 3 left

agent = QLearningAgent(env, alpha=0.3, gamma=0.9, epsilon=0.1)
for _ in range(500):
    agent.run_episode(env)
print(greedy_path(env, agent.Q))
```

`GridWorldEnv` is a standard `gymnasium.Env` (it passes `gymnasium.utils.env_checker.check_env`). Besides the Gym API it exposes `transitions(state, action)` (the P table), `states()`, `local_view()` and `aliases()` for teaching.

## Changing the content

* **All text** (questions, tasks, quiz options with "why not" feedback, experiment steps and takeaways) is in `gridbot/content.py`.
* **Maps** are strings in `gridbot/maps.py`: `S` start, `G` goal, `g` small exit, `P` pit, `#` wall, `K` key, `D` door, `C` coin.
* **Q-learning** is about 30 lines in `gridbot/qlearning.py`, written to be read in class.

## Files

```
main.py               start the game (async loop, so pygbag can run it)
gridbot/env.py        GridWorldEnv (Gymnasium)
gridbot/qlearning.py  Q-learning agent + greedy path
gridbot/content.py    the 26 questions and all text
gridbot/session.py    game logic with no drawing (missions, lab, progress)
gridbot/game.py       the Pygame screens
gridbot/render.py     board, robot, Q-triangles, loop diagram, charts
gridbot/ui.py         small immediate-mode UI (buttons, sliders, toggles, scroll)
gridbot/maps.py       the worlds
gridbot/_minigym.py   tiny stand-in used only if gymnasium is not installed
tests/                pytest suite
```

## In the browser (optional)

`pip install pygbag`, then run `pygbag .` in this folder to get a web build students can open without installing Python. Gymnasium is not available there, so the bundled `_minigym.py` stand-in is used automatically. This path has not been tested yet.

## Tests

```bash
python -m pytest tests
```
