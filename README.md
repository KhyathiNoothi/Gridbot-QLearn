  # Gridbot

    **Learn Reinforcement Learning by Playing — Not by Memorizing Equations**

    An interactive RL game and experiment lab where **you control the robot first**, discover why core concepts exist by
    breaking the rules on the board, and then hand the controls to a real AI agent to watch it learn, fail, and adapt in real
    time.

    ---

    ## Why Gridbot?

    Most Reinforcement Learning tutorials start backwards—throwing Bellman equations, Greek notation, and dense boilerplate at
    you before you ever *feel* what an agent is dealing with.

    **Gridbot flips the order:**

    - **Experience first, theory second.** Every concept stays locked until you trigger it on the grid yourself. You don't
    passively read definitions—you *run into the problem*, see it happen live, and unlock the insight right when it clicks.
    - **See what's normally invisible.** Watch transition probabilities appear directly on tiles, drag a slider to see how
    patience changes an agent's path, explore foggy mazes where squares look identical, and watch Q-values grow inside every
    cell as the AI trains.
    - **Think like a researcher, not a spectator.** Before running an experiment, you make a prediction, test competing setups
    side by side, compare learning curves, and see why AI agents take shortcuts, exploit loopholes, or fail when the world
    changes.
    - **Play anywhere.** Run it in the browser with saved accounts and cloud persistence, or launch it offline as a standalone
    Python desktop app.

    ---

    ## Who Is It For?

    - **Beginners** who want a clear, visual intuition of Reinforcement Learning before diving into heavy math.
    - **Students** bridging the gap between textbook RL terminology and how learning agents actually behave.
    - **Educators & Workshops** looking for a hands-on lab with guided reflection, instant explanations for wrong answers, and
    exportable student work (`my_answers.md`).
    - **Tinkerers** who want to build custom grids and test Q-learning behavior in seconds.

    ---

    ## How It Works

    1. **Stage 1 — You Are the Agent**
       Take the controls of the robot yourself. Navigate mazes, collect rewards, avoid pits, and watch the live feedback loop
       react to every move you make.

    2. **Stage 2 — Break & Tune the World**
       Explore the live rules of the environment (`S, A, P, R, γ`), toggle slippery floors, solve key-and-door puzzles, adjust
       how much future rewards matter, and experience partial observability through fog.

    3. **Stage 3 — The AI Research Lab (+ Custom Map Builder)**
       Hand the controls over to a Q-learning agent. Make predictions, tune hyperparameters with live sliders, pin up to 4 runs
       on the same chart to compare them, save named snapshots, or switch to **Build a grid** to design your own worlds from
       scratch.

    ---

    ## Key Features

    - **26 Unlockable Milestones** — Progress is earned through gameplay, with explanations for both right and wrong answers.
    - **Live Visual Overlays** — Real-time action loop diagram, transition probability tiles, Q-value directional triangles,
    and learning curve charts.
    - **Compare & Save Runs** — Pin multiple training runs on one graph and save named experiment snapshots (Web).
    - **Custom Grid Editor** — Paint walls, starts, goals, traps, and coins on resizable grids and train the AI immediately.
    - **One-Click Answer Export** — Export completed work, predictions, and takeaways to `my_answers.md` anytime.

    ---

    ## Choose Your Version

    | Feature | Web App (`gridbot-web/`) | Desktop App (`gridbot/`) |
    |---|---|---|
    | **Best for** | Classrooms, online hosting, multi-device play | Offline solo study, Python/Gymnasium tinkering |
    | **Interface** | Browser (React + Canvas) | Native window (Pygame) |
    | **Accounts & Saving** | User sign-in with SQLite (local) or PostgreSQL (cloud) | Local JSON (`gridbot_progress.json`) |
    | **Snapshots & Export** | Saved cloud snapshots + `my_answers.md` download | Session run pinning + `my_answers.md` export
    |

    ---
