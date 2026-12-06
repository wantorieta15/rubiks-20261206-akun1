# Rubik's Cube Solver — Make Fun bounty entry, 6 December 2026

A from-scratch two-phase (Kociemba) Rubik's Cube solver in a single `main.ts`
(Node built-ins only, no dependencies). It reads each cube's 54-letter
facelet string and writes the shortest solution it can find within fixed,
deterministic node budgets.

## How it works

- **Cubie model** — corners (permutation + orientation), edges (permutation +
  orientation), with all 18 moves built from the basic face turns.
- **Phase 1** — IDA* into the G1 subgroup (oriented corners/edges, UD-slice
  edges in place), guided by BFS pruning tables: twist, flip, UD-slice, and
  the combined tables (twist,flip), (twist,slice), (flip,slice). Phase-1
  depth is iterated from its lower bound up to 13, so short phase-1 prefixes
  (which leave room for phase 2) are tried first.
- **Phase 2** — dive-first IDA* inside G1 (10 moves: U/D quarters and halves,
  R/L/F/B halves), guided by the combined pruning tables
  (corner-permutation, slice-permutation) and (edge-permutation,
  slice-permutation). Each phase-2 attempt has its own small node budget, so
  a failing prefix is abandoned quickly and the next prefix is tried.
- **Three axes × inverse** — every cube is solved from 6 views: the phase-1
  axis rotated to U, R and F (whole-cube rotations implemented as a 3D
  facelet-position rotation plus a face-letter rename, a group automorphism),
  each also on the inverse cube. The shortest verified solution wins.
- **Probe ladder** — depth-20 probes across views, then improvement probes at
  depth 19 and 18 (measured: depth 18 pays off on some cubes, depth 17 never
  does). A rescue ladder (21/22/24) guarantees a valid answer for every cube.
- **Deterministic** — all search limits are fixed node counts; no wall clock
  is ever consulted. Two runs on the same set write byte-identical outputs.

## Measured results (practice set)

| instance | par | moves | points |
|----------|-----|-------|--------|
| i001 | 16 | 19 | 767 |
| i002 | 14 | 20 | 592 |
| i003 | 15 | 20 | 650 |
| i004 | 14 | 20 | 592 |
| i005 | 16 | 19 | 767 |
| i006 | 14 | 19 | 634 |
| i007 | 16 | 20 | 712 |
| i008 | 15 | 18 | 756 |
| i009 | 15 | 19 | 699 |
| i010 | 15 | 18 | 756 |

Practice score **692,470** (10/10 solved, gate passed), wall time ~27 s for
10 cubes on this machine (limit is 60 s). Two runs produce byte-identical
outputs (`diff -r` clean).

Note: the two-phase optimum for this practice set is about 19 moves on
average — depth-18 probes fail even with 30M nodes on cubes such as i001 and
i002 (verified on all six views) — so this entry sits just under the current
payline rather than at the top of the board. Reaching the ~17.5-move average
needed for 790k would require a near-optimal solver, not a two-phase one.

## Run locally

```sh
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=/tmp/out node main.ts
MAKEFUN_OUTPUT_DIR=/tmp/out MAKEFUN_REFERENCE_DIR=<kit>/practice/reference \
  MAKEFUN_SCORES_DIR=/tmp/scores node <kit>/program/scorer/score.ts
```
