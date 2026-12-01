"""The worlds used in the game.

Legend
------
S  start            .  empty floor        #  wall
G  goal (big, ends the episode)           g  small exit (ends the episode)
P  pit (ends the episode, negative)       C  coin (pays every time you step on it)
K  key (picks up a key)                   D  door (only passable with the key)
"""

MAPS = {
    # Chapter 1 + most of the lab
    "starter": ["S...#",
                ".##..",
                "...#.",
                "#.P..",
                "....G"],
    # Adaptation experiment: same maze, the goal has moved
    "moved_goal": ["S..G#",
                   ".##..",
                   "...#.",
                   "#.P..",
                   "....."],
    # Generalisation experiment: same size, different walls
    "new_layout": ["S.#..",
                   "...#.",
                   ".##..",
                   "..P#.",
                   "....G"],
    # Markov property: the door only opens with the key
    "key_door": ["K..S..",
                 "####.#",
                 "G..D.."],
    # Discount factor: small reward close, big reward far
    "corridor": ["g.S.....G"],
    # Partial observability: many squares look alike in the fog
    "open_room": ["S......",
                  ".#.#.#.",
                  ".......",
                  ".#.#.#.",
                  ".......",
                  ".#.#.#.",
                  "..P...G"],
    # Exploration: +2 exit two moves away, +10 goal ten moves away
    "two_exits": ["g.S....",
                  "#####..",
                  "G......"],
    # Uncertainty: the short path runs along a row of pits
    "cliff": ["......",
              "......",
              "......",
              "SPPPPG"],
    # Reward design: a coin that never runs out
    "coin_trap": ["SC..#",
                  ".##..",
                  "...#.",
                  "#.P..",
                  "....G"],
}

LAB_MAPS = ["starter", "two_exits", "cliff", "coin_trap", "open_room"]

MAP_TITLES = {
    "starter": "Starter maze",
    "moved_goal": "Starter maze (goal moved)",
    "new_layout": "New layout",
    "key_door": "Key and door",
    "corridor": "Corridor",
    "open_room": "Pillar hall",
    "two_exits": "Two exits",
    "cliff": "Cliff walk",
    "coin_trap": "Coin trap",
    "custom": "Your map",
}
