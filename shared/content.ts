import type { GridWorldOptions } from "./env.ts";

export interface Stats {
  moves: number;
  bumps: number;
  actionsUsed: Set<number>;
  episodesDone: number;
  goals: number;
  pits: number;
  epLens: number[];
  clickedAgent: boolean;
  clickedEnv: boolean;
  reachedTarget: boolean;
  slipMoves: number;
  slips: number;
  sameSa: Record<string, [number, number][]>; // "r,c,a,slippery" -> [[r,c], ...]
  posNoKey: Set<string>;
  posWithKey: Set<string>;
  keyViewEpisodes: number;
  gammasTried: Set<number>;
  decisionsSeen: Set<"left" | "right">;
  aliasSeen: number;
  tupleClicked: Set<string>;
  sortedOk: Set<number>;
  visited: Set<string>;
  rewardsSeen: Set<number>;
}

export function createStats(): Stats {
  return {
    moves: 0,
    bumps: 0,
    actionsUsed: new Set(),
    episodesDone: 0,
    goals: 0,
    pits: 0,
    epLens: [],
    clickedAgent: false,
    clickedEnv: false,
    reachedTarget: false,
    slipMoves: 0,
    slips: 0,
    sameSa: {},
    posNoKey: new Set(),
    posWithKey: new Set(),
    keyViewEpisodes: 0,
    gammasTried: new Set(),
    decisionsSeen: new Set(),
    aliasSeen: 0,
    tupleClicked: new Set(),
    sortedOk: new Set(),
    visited: new Set(),
    rewardsSeen: new Set(),
  };
}

export function repeatOk(st: Stats, slippery: boolean): boolean {
  const suffix = `,${slippery ? 1 : 0}`;
  return Object.entries(st.sameSa).some(([k, v]) => k.endsWith(suffix) && v.length >= 3);
}

export type QuizOption = [text: string, isCorrect: boolean, whyNot: string | null];

export interface MultipleChoiceQuiz {
  type?: "choice";
  prompt: string;
  options: QuizOption[];
  explain: string;
}

export interface MatchQuiz {
  type: "match";
  prompt: string;
  pairs: [string, string][];
  explain: string;
}

export type MissionQuiz = MultipleChoiceQuiz | MatchQuiz;

export interface MissionDef {
  id: string;
  chapter: 1 | 2;
  short: string;
  question: string;
  map: string;
  env?: GridWorldOptions;
  tools?: string[];
  task: string;
  done: (st: Stats, s: { stateView: string }) => boolean;
  progress: (st: Stats, s: { stateText: () => string; stateView: string }) => string;
  quiz: MissionQuiz | ((st: Stats) => MultipleChoiceQuiz);
}

export interface LabConfig {
  alpha: number;
  gamma: number;
  epsilon: number;
  slip: number;
  step_reward: number;
  coin_reward: number;
  replay: number;
  decay_alpha: boolean;
  reverse: boolean;
}

export type StudioGroup = "fundamentals" | "experiments";
export type StudioTool = "q_inspector" | "td_trace";

export interface ExperimentDef {
  id: string;
  group: StudioGroup;
  short: string;
  question: string;
  map: string;
  cfg: Partial<LabConfig>;
  chart: "dq" | "greedy" | "frontier";
  tools?: StudioTool[];
  actions?: ("move_goal" | "test_layout")[];
  steps: string[];
  predict: [string, [string, boolean][]];
  parts: [string, string, number][];
  take: string[];
}

export const SORT_SCENARIOS: [string, number, string][] = [
  [
    "A model learns from 10,000 photos, each labelled 'cat' or 'dog'.",
    0,
    "Every example comes with the right answer: supervised.",
  ],
  [
    "A shop groups its customers by buying habits. Nobody supplies any labels.",
    1,
    "No answers and no rewards, just structure in the data: unsupervised.",
  ],
  [
    "A robot tries moves and gets +10 only when it reaches the goal.",
    2,
    "It acts, and learns from a reward for its own actions: reinforcement learning.",
  ],
  [
    "A chess program plays against itself and only finds out at the end whether it won.",
    2,
    "A delayed reward for a long series of its own decisions: reinforcement learning.",
  ],
  [
    "A spam filter learns from emails people have marked 'spam' or 'not spam'.",
    0,
    "People gave the correct answer for each email: supervised.",
  ],
];

export const SORT_LABELS = ["Supervised", "Unsupervised", "Reinforcement"] as const;

export const SORT_HINTS = [
  "Is there a correct answer given for every example?",
  "Is there really no feedback of any kind?",
  "Does the learner take actions and get rewards for them?",
] as const;

function setIntersect(a: Set<string>, b: Set<string>): boolean {
  for (const item of a) {
    if (b.has(item)) return true;
  }
  return false;
}

function episodeQuiz(st: Stats): MultipleChoiceQuiz {
  const n = st.epLens.length > 0 ? st.epLens[0] : 7;
  return {
    prompt: `Your first episode took ${n} moves. How many time steps and episodes is that?`,
    options: [
      [
        `1 time step and ${n} episodes`,
        false,
        "An episode is the whole run from start to finish; each move is a time step.",
      ],
      [`${n} time steps in 1 episode`, true, null],
      [`${n} episodes`, false, "You only finished one run, so that is one episode."],
      [
        `${n + 1} time steps in ${n} episodes`,
        false,
        "Each move is exactly one time step, and one run is one episode.",
      ],
    ],
    explain:
      "A time step is one turn of the loop: one action, one reward, one new state. " +
      "An episode is one full run from the start state to a terminal state " +
      "(or until a step limit). Q-learning updates its table every time step; " +
      "learning curves usually show one point per episode.",
  };
}

export const MISSIONS: MissionDef[] = [
  // Chapter 1
  {
    id: "c1-agent",
    chapter: 1,
    short: "Agent & env",
    question: "What is an agent, and what is an environment?",
    map: "starter",
    task: "Click the robot on the board. Then click any square of the world around it.",
    done: (st) => st.clickedAgent && st.clickedEnv,
    progress: (st) =>
      `Robot clicked: ${st.clickedAgent ? "yes" : "not yet"}   ` +
      `World clicked: ${st.clickedEnv ? "yes" : "not yet"}`,
    quiz: {
      prompt: "On this board, which description is right?",
      options: [
        [
          "The grid is the agent and the robot is the environment.",
          false,
          "The agent is whatever makes decisions. The grid never decides anything.",
        ],
        [
          "The goal square is the agent, because it gives out the reward.",
          false,
          "The goal is part of the environment: it is where a reward comes from.",
        ],
        [
          "The robot is the agent. The grid, walls, pit, goal and the rules for moves and rewards are the environment.",
          true,
          null,
        ],
        [
          "You, the player, are the environment.",
          false,
          "Right now you are doing the agent's job: choosing moves.",
        ],
      ],
      explain:
        "The agent is the learner and decision-maker: it chooses actions. The " +
        "environment is everything the agent cannot directly control. It takes " +
        "the action, decides what happens, and hands back a new state and a " +
        "reward. Here you are playing the agent; in Chapter 3 Q-learning takes " +
        "over that job.",
    },
  },
  {
    id: "c1-state",
    chapter: 1,
    short: "State",
    question: "What constitutes a state in grid navigation?",
    map: "starter",
    task: "Move the robot to row 2, column 2. Watch the State readout change as you go.",
    done: (st) => st.reachedTarget,
    progress: (_st, s) => `Robot is at ${s.stateText()}. Target: (2, 2)`,
    quiz: {
      prompt: "In this grid, what is a state?",
      options: [
        [
          "The last action the robot took",
          false,
          "The action is the agent's choice; the state is the situation it chooses from.",
        ],
        ["The robot's position: (row, column)", true, null],
        [
          "The reward it just got",
          false,
          "A reward is feedback about a move, not a description of the situation.",
        ],
        [
          "A full photo of the screen, including the score",
          false,
          "That would work, but it is full of things that never change. The position already says everything that matters.",
        ],
      ],
      explain:
        "A state is the information the agent needs to decide what to do next. " +
        "The walls, pit and goal never move, so the robot's (row, col) is enough. " +
        "This board has 20 open squares, so 20 states (walls are not states). " +
        "Chapter 2 has a world where position alone is not enough.",
    },
  },
  {
    id: "c1-actions",
    chapter: 1,
    short: "Actions",
    question: "What are the possible actions an agent can take?",
    map: "starter",
    task: "Use all four moves (↑ → ↓ ←) at least once, and walk into a wall or the edge once.",
    done: (st) => st.actionsUsed.size === 4 && st.bumps >= 1,
    progress: (st) => `Moves used: ${st.actionsUsed.size} of 4   Bumps: ${st.bumps}`,
    quiz: {
      prompt: "You press ← while a wall is on your left. What happens?",
      options: [
        [
          "The episode ends.",
          false,
          "Only terminal states end an episode; a bump is an ordinary step.",
        ],
        [
          "The move is removed, so only 3 actions exist on that square.",
          false,
          "In this game every square has the same 4 actions. (Some worlds do limit actions per state; that set is written A(s).)",
        ],
        ["The robot moves through the wall.", false, "Walls block movement."],
        [
          "The action is allowed: the robot stays put and still pays the -1 step cost.",
          true,
          null,
        ],
      ],
      explain:
        "The action set here is A = {up, right, down, left}, the same in every " +
        "state. An action is what the agent chooses; what actually happens is " +
        "up to the environment, which is why you stayed put. Other problems " +
        "have continuous actions, such as a steering angle or a motor torque.",
    },
  },
  {
    id: "c1-loop",
    chapter: 1,
    short: "Interaction",
    question: "How does the agent interact with the environment?",
    map: "starter",
    task: "Make 6 moves and watch the loop diagram light up for each one.",
    done: (st) => st.moves >= 6,
    progress: (st) => `Moves: ${Math.min(st.moves, 6)} of 6`,
    quiz: {
      prompt: "Which order describes one time step?",
      options: [
        [
          "A teacher shows the correct action, then the agent copies it.",
          false,
          "There is no teacher in RL. The agent chooses, then learns from what happens.",
        ],
        [
          "The agent sees state s_t and picks action a_t. The environment returns reward r_t+1 and next state s_t+1.",
          true,
          null,
        ],
        [
          "The environment picks the action, then the agent hands out a reward.",
          false,
          "That swaps the roles: the agent acts, the environment rewards.",
        ],
        [
          "The agent plans the whole route first and only then sees any state.",
          false,
          "It sees a new state after every single move.",
        ],
      ],
      explain:
        "Observe, act, receive reward and next state, repeat. Each turn of the " +
        "loop produces one experience (s, a, r, s'), and that tuple is exactly " +
        "what Q-learning learns from in Chapter 3.",
    },
  },
  {
    id: "c1-reward",
    chapter: 1,
    short: "Reward",
    question: "What is a reward, and why does the agent receive it?",
    map: "starter",
    task: "Reach the goal. Watch 'Return' add up every reward along the way.",
    done: (st) => st.goals >= 1,
    progress: (st) => `Goals reached: ${st.goals}`,
    quiz: {
      prompt: "Why does every ordinary move give -1?",
      options: [
        [
          "It marks that move as a mistake.",
          false,
          "Even moves on the best path cost -1. It is a cost, not a grade.",
        ],
        ["It is random noise.", false, "It is fixed and deliberate."],
        [
          "The designer uses it to say 'faster is better'. The agent maximises the total reward, so it learns short paths.",
          true,
          null,
        ],
        [
          "It tells the agent which move was correct.",
          false,
          "A reward says how good an outcome was, never which action was right.",
        ],
      ],
      explain:
        "A reward is a single number the environment sends after each step. It " +
        "is the only way we tell the agent what we want. The agent's goal is to " +
        "maximise the sum of rewards over time (the return), not the next " +
        "reward. Rewards say what to achieve, not how. Here: +10 goal, " +
        "-10 pit, -1 per move.",
    },
  },
  {
    id: "c1-terminal",
    chapter: 1,
    short: "Terminal state",
    question: "What is a terminal state?",
    map: "starter",
    task: "End one episode at the GOAL and another in the PIT. Press 'Next episode' (or N) in between.",
    done: (st) => st.goals >= 1 && st.pits >= 1,
    progress: (st) => `Goal endings: ${st.goals}   Pit endings: ${st.pits}`,
    quiz: {
      prompt: "What makes the goal and the pit terminal states?",
      options: [
        [
          "They give the largest rewards.",
          false,
          "Terminal is about ending, not size: a terminal state could give 0.",
        ],
        [
          "Reaching one ends the episode: no more actions and no future rewards, so its future value is 0.",
          true,
          null,
        ],
        ["They are in the corners.", false, "Position has nothing to do with it."],
        ["The robot cannot see them.", false, "It can see them fine."],
      ],
      explain:
        "A terminal state ends the episode. Nothing comes after it, so its future " +
        "value is 0, which is why Q-learning's target is just r (no " +
        "gamma * max Q) when the next state is terminal. Some tasks never end " +
        "(continuing tasks); they need gamma < 1 to keep the total finite.",
    },
  },
  {
    id: "c1-episode",
    chapter: 1,
    short: "Episode vs step",
    question: "What is the difference between an episode and a time step?",
    map: "starter",
    task: "Finish 3 episodes in total (any ending counts).",
    done: (st) => st.episodesDone >= 3,
    progress: (st) =>
      `Episodes finished: ${st.episodesDone} of 3   Lengths: ${st.epLens.join(", ") || "-"}`,
    quiz: episodeQuiz,
  },
  {
    id: "c1-types",
    chapter: 1,
    short: "RL vs others",
    question: "How does RL differ from supervised and unsupervised learning?",
    map: "starter",
    tools: ["sort"],
    task: "Sort each example into the kind of learning it is.",
    done: (st) => st.sortedOk.size === SORT_SCENARIOS.length,
    progress: (st) => `Sorted correctly: ${st.sortedOk.size} of ${SORT_SCENARIOS.length}`,
    quiz: {
      prompt: "What does a reinforcement learning agent get that the other two do not?",
      options: [
        ["A correct label for every input.", false, "That is supervised learning."],
        ["No feedback at all.", false, "That is unsupervised learning."],
        ["More data.", false, "The amount of data is not the difference."],
        [
          "A reward for the actions it takes, often delayed. Its own choices also decide what data it sees next.",
          true,
          null,
        ],
      ],
      explain:
        "Supervised: learn from examples with the right answer attached. " +
        "Unsupervised: find structure with no answers at all. Reinforcement: " +
        "learn by acting. The feedback is a reward (how good, not what is " +
        "right), it is often delayed, and the agent's own actions decide which " +
        "situations it gets to learn from, so it has to explore.",
    },
  },

  // Chapter 2
  {
    id: "c2-mdp",
    chapter: 2,
    short: "What is an MDP",
    question: "What is a Markov Decision Process?",
    map: "starter",
    task: "Play one episode. Watch the MDP card below fill in with what you see.",
    done: (st) => st.episodesDone >= 1,
    progress: (st) => `Episodes finished: ${st.episodesDone} of 1`,
    quiz: {
      prompt: "Which best describes an MDP?",
      options: [
        [
          "A neural network that predicts rewards.",
          false,
          "An MDP is a description of a problem, not a learner.",
        ],
        [
          "A formal model of step-by-step decisions: states, actions, transition probabilities, rewards and a discount. The next state depends only on the current state and action.",
          true,
          null,
        ],
        [
          "A labelled dataset of states and correct actions.",
          false,
          "Nothing in an MDP tells you the correct action.",
        ],
        [
          "The list of moves you have made so far.",
          false,
          "That is a trajectory (one history), not the model of the problem.",
        ],
      ],
      explain:
        "An MDP is the maths behind this game, written (S, A, P, R, gamma). " +
        "Solving it means finding a policy pi(s) -> a that gets the highest " +
        "expected discounted return. Q-learning solves it without knowing P or " +
        "R in advance: it learns from samples.",
    },
  },
  {
    id: "c2-parts",
    chapter: 2,
    short: "S, A, P, R, γ",
    question: "What are the components of an MDP: S, A, P, R, γ?",
    map: "starter",
    task: "Click each of S, A, P, R and γ in the MDP card to see it on the board.",
    done: (st) => st.tupleClicked.size === 5,
    progress: (st) => `Components explored: ${st.tupleClicked.size} of 5`,
    quiz: {
      type: "match",
      prompt: "Match each symbol to what it means.",
      pairs: [
        ["S", "Every situation the agent can be in (here: the squares)"],
        ["A", "The moves the agent can choose (↑ → ↓ ←)"],
        ["P", "P(s'|s,a): the chance of landing in s' after doing a in s"],
        ["R", "The number the environment gives back after a move"],
        ["γ", "How much a reward one step later is worth (0 to 1)"],
      ],
      explain:
        "On this board: S = 20 squares, A = 4 moves, P = deterministic " +
        "(100% you go where you aim), R = -1 per move, +10 goal, -10 pit, and " +
        "gamma = 0.9. Change any one of them and you have a different MDP, " +
        "possibly with a different best policy.",
    },
  },
  {
    id: "c2-markov",
    chapter: 2,
    short: "Markov property",
    question: "What does the Markov property mean?",
    map: "key_door",
    tools: ["state_view"],
    task: "Walk left to pick up the key, walk back past squares you already visited, then open the door and reach the goal. Keep the state view on (row, col).",
    done: (st) => setIntersect(st.posNoKey, st.posWithKey) && st.goals >= 1,
    progress: (st) =>
      `Revisited a square with the key: ${setIntersect(st.posNoKey, st.posWithKey) ? "yes" : "not yet"}   ` +
      `Goal: ${st.goals ? "yes" : "not yet"}`,
    quiz: {
      prompt: "If the state is only (row, col), is this world Markov?",
      options: [
        [
          "Yes. Position is always enough.",
          false,
          "Square (0, 3) before and after taking the key has different futures: the door only opens with the key.",
        ],
        ["No, because rewards are negative.", false, "Rewards have nothing to do with it."],
        [
          "No. The same (row, col) can lead to different futures depending on the past (whether you picked up the key). Adding has_key to the state fixes it.",
          true,
          null,
        ],
        [
          "Yes, as long as gamma < 1.",
          false,
          "The discount does not change what the state tells you.",
        ],
      ],
      explain:
        "Markov property: the future depends only on the present state and " +
        "action, not on how you got there. " +
        "P(s_t+1 | s_t, a_t) = P(s_t+1 | s_0, a_0, ..., s_t, a_t). " +
        "Whether it holds depends on what you call the state: here " +
        "(row, col, has_key) is Markov and (row, col) is not.",
    },
  },
  {
    id: "c2-enough",
    chapter: 2,
    short: "State is enough",
    question: "Why is the current state assumed to contain sufficient information about the future?",
    map: "key_door",
    tools: ["state_view"],
    task: "Switch the state view to (row, col, has_key) and finish an episode with it on.",
    done: (st) => st.keyViewEpisodes >= 1,
    progress: (st, s) =>
      `View: ${s.stateView === "key" ? "(row, col, has_key)" : "(row, col)"}   ` +
      `Episodes with the full state: ${st.keyViewEpisodes} of 1`,
    quiz: {
      prompt: "Why do methods like Q-learning need this assumption?",
      options: [
        [
          "Because the agent has unlimited memory.",
          false,
          "It is the opposite: the agent keeps no history and relies on the state alone.",
        ],
        ["Because the future is random anyway.", false, "Randomness is not the reason."],
        ["It makes the rewards bigger.", false, "It does not change rewards."],
        [
          "They store one value per state, Q(s, a). That only works if the same state always has the same future, so the state must sum up everything in the past that matters.",
          true,
          null,
        ],
      ],
      explain:
        "The Bellman equation Q(s,a) = E[r + gamma * max Q(s',a')] mentions " +
        "only s and s'. If hidden history mattered, one table entry would average " +
        "two different situations and be wrong for both. So we design the state " +
        "until it is 'Markov enough': add has_key, stack recent video frames, " +
        "or give the agent memory.",
    },
  },
  {
    id: "c2-trans",
    chapter: 2,
    short: "Transition prob.",
    question: "What is a transition probability?",
    map: "starter",
    env: { slip: 0.2 },
    tools: ["tally"],
    task: "The floor is slippery. Make 15 moves. Hover over an arrow button to see where that move can take you.",
    done: (st) => st.slipMoves >= 15,
    progress: (st) => `Moves on the slippery floor: ${Math.min(st.slipMoves, 15)} of 15`,
    quiz: {
      prompt: "P(s' | s, →) = 0.1 for the square below you means:",
      options: [
        ["That square gives a reward of 0.1.", false, "That would be R, not P."],
        ["If you press → here, you land on that square 10% of the time.", true, null],
        ["You will get there after 10 moves.", false, "P is about one single step."],
        [
          "The agent chooses that square 10% of the time.",
          false,
          "The agent chose →. Where it ends up is decided by the environment.",
        ],
      ],
      explain:
        "P(s'|s,a) is the chance the environment takes you to s' when you do a " +
        "in s. For each (s, a) these chances add up to 1. Here: 80% where you " +
        "aimed, 10% to each side (and a bump keeps you in place). Q-learning " +
        "never needs these numbers. It simply experiences outcomes at these " +
        "rates.",
    },
  },
  {
    id: "c2-stoch",
    chapter: 2,
    short: "Deterministic?",
    question: "What is the difference between deterministic and stochastic environments?",
    map: "starter",
    tools: ["slip_toggle", "same_sa"],
    task: "From one square, press the same arrow 3 times with the slippery floor OFF, then 3 times with it ON. 'Back to start' (B) returns you to the start square.",
    done: (st) => repeatOk(st, false) && repeatOk(st, true),
    progress: (st) =>
      `Same move x3, floor OFF: ${repeatOk(st, false) ? "done" : "not yet"}   ` +
      `floor ON: ${repeatOk(st, true) ? "done" : "not yet"}`,
    quiz: {
      prompt: "Which statement is true?",
      options: [
        [
          "A stochastic environment chooses the agent's actions for it.",
          false,
          "The agent still chooses; only the outcome is random.",
        ],
        [
          "In a stochastic environment the same action in the same state can lead to different next states or rewards. In a deterministic one it always gives the same result.",
          true,
          null,
        ],
        [
          "Deterministic means all rewards are positive.",
          false,
          "It is about outcomes being certain, not about reward signs.",
        ],
        [
          "Stochastic environments cannot be learned.",
          false,
          "They can: the agent learns expected values. See the Uncertainty experiment.",
        ],
      ],
      explain:
        "Deterministic: P(s'|s,a) is 1 for one s' and 0 for the rest. " +
        "Stochastic: the probability is spread over several s' (wind, slippery " +
        "floors, dice, other players). The agent then maximises the expected " +
        "return, and the best path can change, for example keeping away from a " +
        "cliff edge.",
    },
  },
  {
    id: "c2-gamma",
    chapter: 2,
    short: "Discount γ",
    question: "How does the discount factor affect decision-making?",
    map: "corridor",
    env: { smallReward: 5, goalReward: 20 },
    tools: ["gamma"],
    task: "Try at least three values of γ. Find one where going LEFT is best and one where going RIGHT is best.",
    done: (st) => st.gammasTried.size >= 3 && st.decisionsSeen.has("left") && st.decisionsSeen.has("right"),
    progress: (st) =>
      `γ values tried: ${st.gammasTried.size}   ` +
      `Best choices seen: ${Array.from(st.decisionsSeen).sort().join(", ") || "-"}`,
    quiz: {
      prompt: "A small γ such as 0.5 makes the agent…",
      options: [
        ["far-sighted: it waits for the big reward.", false, "That is a γ close to 1."],
        [
          "ignore all rewards.",
          false,
          "Only γ = 0 ignores everything after the very next reward.",
        ],
        ["short-sighted: it prefers rewards that come soon, even smaller ones.", true, null],
        ["move randomly.", false, "γ changes values, not how much the agent explores."],
      ],
      explain:
        "Return G = r1 + γ·r2 + γ²·r3 + … A reward k moves away counts γ^(k-1) of " +
        "its face value. γ = 0 only cares about the next reward; γ near 1 plans " +
        "far ahead. γ < 1 also keeps the total finite in tasks that never end. " +
        "In this corridor the best choice switches from LEFT to RIGHT at about " +
        "γ = 0.79.",
    },
  },
  {
    id: "c2-pomdp",
    chapter: 2,
    short: "Partial view",
    question: "What happens when the environment is partially observable?",
    map: "open_room",
    env: { fog: true },
    tools: ["observation"],
    task: "Fog is on: the robot sees only the 3×3 squares around it. Reach the goal, and find a square whose view matches another square's (watch the counter).",
    done: (st) => st.goals >= 1 && st.aliasSeen >= 1,
    progress: (st) =>
      `Look-alike square found: ${st.aliasSeen ? "yes" : "not yet"}   Goal: ${st.goals ? "yes" : "not yet"}`,
    quiz: {
      prompt: "When the agent sees only an observation, not the true state…",
      options: [
        [
          "Nothing changes; it is the same MDP.",
          false,
          "The agent can no longer tell some states apart, so it is not.",
        ],
        ["All rewards become negative.", false, "Rewards are unchanged."],
        [
          "The environment becomes stochastic.",
          false,
          "It can look random to the agent, but the world itself has not changed.",
        ],
        [
          "Different states can look identical, so one observation may need different actions. It becomes a POMDP, and the agent needs memory or a belief about where it is.",
          true,
          null,
        ],
      ],
      explain:
        "In a POMDP the agent receives observations o, not states. Treating " +
        "observations as states breaks the Markov property (perceptual " +
        "aliasing). Fixes: remember recent observations (frame stacking), use " +
        "recurrent networks (as in DRQN), or keep a belief state, a probability " +
        "for each place you might be.",
    },
  },
];

export const CHAPTER_TITLES: Record<1 | 2 | 3, string> = {
  1: "What is RL?",
  2: "The MDP",
  3: "RL Learning Studio",
};

export const DEFAULT_CFG: LabConfig = {
  alpha: 0.5,
  gamma: 0.9,
  epsilon: 0.2,
  slip: 0.0,
  step_reward: -1.0,
  coin_reward: 2.0,
  replay: 0,
  decay_alpha: false,
  reverse: false,
};

export const EXPERIMENTS: ExperimentDef[] = [
  // ==========================================================================
  // Part 1: Q-Learning Fundamentals (1–4)
  // ==========================================================================
  {
    id: "q-table",
    group: "fundamentals",
    short: "Q-values & table",
    question: "Q-values & Q-table: What does Q(s, a) mean, and how is the Q-table structured?",
    map: "starter",
    cfg: { alpha: 0.5, gamma: 0.9, epsilon: 0.2 },
    chart: "frontier",
    tools: ["q_inspector"],
    steps: [
      "Before training, every square has four grey triangles all equal to 0: the Q-table starts blank.",
      "Press 'Train 10' (or 'Watch 1') so the robot updates some entries from rewards.",
      "Click any open square on the board to inspect its row in the Q-table: four Q(s, a) values, one per move (↑ → ↓ ←).",
    ],
    predict: [
      "In the Q-table, what does a value like Q(s, →) = +5.2 represent?",
      [
        ["The total discounted reward expected from square s if the robot goes → and then plays best", true],
        ["Only the immediate reward r for the single next move", false],
        ["How many times the robot has visited square s", false],
      ],
    ],
    parts: [
      ["Square inspected on board", "inspected", 1],
      ["Episodes trained", "all", 10],
    ],
    take: [
      "A Q-table is a lookup table with one row per state s and one column per action a. On this 20-square maze with 4 actions, there are 20 × 4 = 80 Q(s, a) numbers—shown as the 4 coloured triangles in each cell.",
      "Each Q(s, a) estimates the quality of taking action a in state s and following the best policy afterward. Nobody labels the moves: the agent learns these values purely from the rewards it receives.",
    ],
  },
  {
    id: "q-policy",
    group: "fundamentals",
    short: "Greedy policy",
    question: "Greedy policy: How does a trained agent choose actions from its Q-table?",
    map: "starter",
    cfg: { alpha: 0.5, gamma: 0.9, epsilon: 0.2 },
    chart: "greedy",
    tools: ["q_inspector"],
    steps: [
      "Press 'Train 100' so the Q-values settle and arrows appear on the board.",
      "Click a square along the path to check which action has the highest Q-value.",
      "Press 'Greedy run' to watch the robot follow the highest-Q action (argmax Q(s, a)) from start to goal.",
    ],
    predict: [
      "On a square where Q(s, →) = +5.2 and the other three actions are lower, what does a greedy move pick?",
      [
        ["→, because greedy selection always picks the action with the highest Q(s, a)", true],
        ["A random direction, ignoring the Q-table", false],
        ["Whichever action has the smallest Q(s, a)", false],
      ],
    ],
    parts: [
      ["Episodes trained", "all", 100],
      ["Greedy runs watched", "greedy_runs", 1],
    ],
    take: [
      "Once Q-values are learned, the arrow on each square shows the greedy policy: π(s) = argmax_a Q(s, a). When all actions are tied (like at episode 0 when every Q is 0), ties are broken randomly.",
      "During a 'Greedy run', the robot ignores ε exploration and trusts its Q-table completely. If the Q-table is accurate, following the highest-Q arrows traces the optimal path.",
    ],
  },
  {
    id: "q-update",
    group: "fundamentals",
    short: "Q-update rule",
    question: "Q-learning update: How does the agent update Q(s, a) after each move?",
    map: "starter",
    cfg: { alpha: 0.5, gamma: 0.9, epsilon: 0.3 },
    chart: "dq",
    tools: ["td_trace"],
    steps: [
      "Press 'Watch 1' at least twice and watch the Live Q-Learning Update panel below the board.",
      "Notice how each step computes a target: r + γ · max Q(s', a'), then nudges old Q(s, a) partway toward it.",
      "Press 'Train 10' twice (20 episodes) and watch the biggest Q-change shrink as values settle.",
    ],
    predict: [
      "Suppose Q(s, →) = 0, the robot steps → into the goal for r = +10 (terminal, so max Q(s', a') = 0), and α = 0.5. What is the updated Q(s, →)?",
      [
        ["+5.0, because 0 + 0.5 × (10 + 0 − 0) = 5.0", true],
        ["+10.0, because Q immediately equals the reward", false],
        ["0.0, because terminal transitions do not update Q", false],
      ],
    ],
    parts: [
      ["Step-by-step episodes watched (Watch 1)", "watched", 2],
      ["Episodes trained", "all", 20],
    ],
    take: [
      "Every real move triggers one temporal-difference (TD) update:",
      "Q(s,a) ← Q(s,a) + α [ r + γ·max Q(s',a') − Q(s,a) ]",
      "The term r + γ·max Q(s',a') is the TD target (using 0 for max Q when s' is terminal). Subtracting old Q(s,a) gives the TD error—how much better or worse things went than expected.",
    ],
  },
  {
    id: "q-alpha",
    group: "fundamentals",
    short: "α & bootstrapping",
    question: "Learning rate α & bootstrapping: How does α control updates as values spread?",
    map: "starter",
    cfg: { step_reward: 0.0, alpha: 0.1, epsilon: 0.3 },
    chart: "frontier",
    tools: ["td_trace"],
    steps: [
      "Ordinary moves pay 0, so values can only spread backward from the goal by bootstrapping off γ · max Q(s', a').",
      "With α = 0.1: press 'Train 10' twice (20 episodes) and 'Pin run'. Note how slowly Q-values grow.",
      "'Reset learning', raise α to 0.9, train 20 episodes again, and compare the curves and Q-triangles.",
    ],
    predict: [
      "With a small learning rate (α = 0.1) instead of a large one (α = 0.9), each move updates Q(s, a)…",
      [
        ["in smaller, gentler steps toward the new target", true],
        ["all the way to the target in one move", false],
        ["backward in time without needing γ", false],
      ],
    ],
    parts: [
      ["Episodes with small α (≤ 0.2)", "alpha_low", 20],
      ["Episodes with large α (≥ 0.8)", "alpha_high", 20],
    ],
    take: [
      "The learning rate α ∈ (0, 1] sets how aggressively each new experience overwrites the old Q-estimate: α = 0.1 blends slowly, while α = 0.9 jumps almost all the way to the target.",
      "Notice also bootstrapping: Q(s, a) learns from Q(s', a')—an estimate updating another estimate. That is why values ripple outward from the goal square by square across episodes.",
    ],
  },

  // ==========================================================================
  // Part 2: Guided RL Experiments (5–8, preserving existing IDs & data)
  // ==========================================================================
  {
    id: "r-explore",
    group: "experiments",
    short: "Exploration",
    question: "Exploration: How can an agent discover optimal behaviour when it initially has no knowledge of the environment?",
    map: "two_exits",
    cfg: { step_reward: 0.0, epsilon: 0.0 },
    chart: "greedy",
    steps: [
      "The +2 exit is 2 moves away; the +10 goal is 10 moves away. With γ = 0.9 the goal is worth more (0.9⁹·10 ≈ 3.9 against 0.9·2 = 1.8).",
      "With ε = 0: 'Train 100', then 'Greedy run'. 'Pin run' to keep its curve.",
      "'Reset learning', set ε = 0.2, 'Train 100' again. Then 'Reset learning', ε = 1.0, 'Train 100'.",
      "Compare where each greedy run goes, and how much reward each earned while training.",
    ],
    predict: [
      "With ε = 0 (never explore), where will the robot end up going?",
      [
        ["To the big +10 goal", false],
        ["To the small +2 exit next to it", true],
        ["Nowhere: it will not reach any exit", false],
      ],
    ],
    parts: [
      ["Episodes with ε = 0", "eps0", 100],
      ["Episodes with ε = 1", "eps1", 100],
    ],
    take: [
      "With ε = 0 the robot repeats the first thing that paid off, the +2 exit, and " +
        "never learns that +10 exists. ε = 0.2 usually is not enough either: reaching the " +
        "far goal needs a long chain of lucky random moves. That is the problem of deep " +
        "exploration.",
      "With ε = 1 it acts completely at random, earns little while training, yet the " +
        "greedy run goes to +10. Q-learning is off-policy: it learns the best behaviour " +
        "even while behaving differently.",
      "This is the exploration–exploitation trade-off. Tools: decaying ε, optimistic " +
        "starting values, bonuses for rarely tried actions (UCB), and curiosity or " +
        "novelty rewards. Q-learning's guarantee needs every action tried in every state " +
        "again and again, which only exploration provides.",
    ],
  },
  {
    id: "r-delay",
    group: "experiments",
    short: "Delayed reward",
    question: "Delayed rewards: How does an agent learn from rewards that occur many steps after an action?",
    map: "starter",
    cfg: { step_reward: 0.0, alpha: 1.0, epsilon: 0.3 },
    chart: "frontier",
    steps: [
      "Ordinary moves now give 0: only the goal (+10) and the pit (-10) say anything.",
      "Press 'Watch 1' repeatedly until the robot first reaches the goal. Count the teal triangles.",
      "Keep going with 'Watch 1' and 'Train 10'. The chart shows how many squares know the way (best Q above 0).",
    ],
    predict: [
      "The first time the robot reaches the goal, how many Q-values become positive?",
      [
        ["Every move on the path it walked", false],
        ["Just one: the last move into the goal", true],
        ["None until the episode ends", false],
      ],
    ],
    parts: [["Episodes trained", "all", 40]],
    take: [
      "At first only the last move into the goal gets a positive value. Each later " +
        "visit copies part of a square's value one square further back, through " +
        "γ·max Q(s'). Good news spreads back roughly one square per visit.",
      "Long delays need more experience, and γ decides how much of a distant reward " +
        "survives: γ^k after k steps. This is why sparse rewards (one reward at the end of " +
        "a long game) are hard, and why people use n-step returns, eligibility traces, " +
        "reward shaping and demonstrations.",
    ],
  },
  {
    id: "r-reward",
    group: "experiments",
    short: "Reward design",
    question: "Reward design: How does the reward function influence the behaviour that emerges?",
    map: "coin_trap",
    cfg: { coin_reward: 3.0 },
    chart: "greedy",
    steps: [
      "The coin next to the start pays +3 every time the robot steps on it. It never runs out.",
      "'Train 100' three times (300 episodes), then 'Greedy run'. 'Pin run'.",
      "Set the coin to 0, 'Reset learning', train 300 again and compare.",
    ],
    predict: [
      "What will the robot learn to do with a +3 coin that never runs out?",
      [
        ["Take the coin once, then go to the goal", false],
        ["Ignore the coin", false],
        ["Step on and off the coin forever", true],
      ],
    ],
    parts: [
      ["Episodes with coin ≥ 2", "coin_hi", 300],
      ["Episodes with coin = 0", "coin0", 300],
    ],
    take: [
      "Bouncing on and off the coin earns about (3 − γ)/(1 − γ²) ≈ 11 at γ = 0.9, more " +
        "than the goal is worth. The robot did exactly what the reward asked, not what " +
        "we meant. This is reward hacking (specification gaming).",
      "The agent optimises the reward you wrote, not the behaviour you meant. Safer " +
        "shaping rewards progress as a potential difference, F = γΦ(s') − Φ(s), which " +
        "provably leaves the best policy unchanged (Ng, Harada & Russell, 1999). Also: " +
        "make bonuses one-off, and check behaviour, not just the score.",
    ],
  },
  {
    id: "r-uncertain",
    group: "experiments",
    short: "Uncertainty",
    question: "Uncertainty: How does an agent learn when its actions do not always produce predictable outcomes?",
    map: "cliff",
    cfg: { alpha: 0.3, epsilon: 0.1 },
    chart: "greedy",
    steps: [
      "The short path runs right beside a row of pits (-10).",
      "Slip 0: 'Train 100' three times, then 'Greedy run'. 'Pin run'.",
      "Set slip to 0.2, 'Reset learning', train 500, then 'Greedy run'. Compare the paths.",
    ],
    predict: [
      "On a slippery floor, the learned path will be…",
      [
        ["The same shortest path along the pits", false],
        ["Further from the pits, even though it is longer", true],
        ["No path: it will not dare to move", false],
      ],
    ],
    parts: [
      ["Episodes with slip 0", "slip0", 300],
      ["Episodes with slip > 0", "slip1", 500],
    ],
    take: [
      "Without slipping, the best path hugs the pits because it is shortest. With a " +
        "20% slip, every step beside the pits has a 10% chance of a -10 fall, so the " +
        "robot learns a row further away. Q-learning averages over the outcomes it " +
        "experiences, so it learns the expected return without ever being told the slip " +
        "probability.",
      "Uncertainty costs data: noisy outcomes need a smaller α or more samples. Going " +
        "further: model-based RL (learn P), distributional RL (learn the whole spread of " +
        "returns, not just the average), and risk-sensitive goals when a bad outcome " +
        "matters more than its average.",
    ],
  },
];

export const BUILD_HELP =
  "Experiment: build your own grid. Pick a brush and click squares on the board. " +
  "Every map needs exactly one start (S) and something that ends an episode. " +
  "Changing the map resets learning. Then train and see what the robot learns.";
