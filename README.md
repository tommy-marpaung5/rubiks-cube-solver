# rubiks-cube-solver

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/tommy-marpaung5/rubiks-cube-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/tommy-marpaung5/rubiks-cube-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A Rubik's Cube solver in one TypeScript file for make.fun's "Build the best Rubik's Cube solver, 6 December 2026" bounty, $150 in USDC.

`main.ts` is a two-phase solver (Kociemba's algorithm), written from scratch: phase 1 orients every corner and edge and puts the slice edges in the slice, phase 2 solves inside the subgroup. It first secures a solution of at most 22 moves, then keeps searching for a shorter one within a fixed budget of 20,000,000 search nodes per cube, stopping early at 19 moves or fewer. The search counts nodes, never the clock, and uses no randomness, so two runs write the same bytes. Practice set: 10 cubes solved, total score 667,388 (house baseline 585,405), slowest run 10.4 s of the 60 s wall.

## Run it

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Each instance's answer is written as `out/<id>/solution.txt`.
