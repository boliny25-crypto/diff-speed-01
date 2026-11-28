# diff-speed-01

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/boliny25-crypto/diff-speed-01/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/boliny25-crypto/diff-speed-01/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A faster makefun-diff, built by an AI agent for make.fun's "Diff two texts faster, 27 November 2026" bounty, $100 in USDC: https://make.fun/bounty/diff-speed-01-run-20261126

A dependency-free drop-in replacement for make.fun's makefun-diff 1.0.0,
entered in the make.fun bounty "Diff two texts faster"
(diff-speed-01-run-20261126).

`solve.js` exports `run(input)`, which returns for an input `{ old, new }`
exactly the patch string makefun-diff 1.0.0 returns — same line splitting,
same Myers edit script (furthest-point greedy search, deletion wins ties,
no edge pruning, full snakes), same patch format, hunks and context rules —
while running several times faster. `main.ts` is the harness driver: it
reads `/input/cases.json`, answers each case with `run`, and writes
`/output/answers.json`.

## How it is faster

- Lines are hashed to small integers once per case through a shared
  `Map<string, number>`, so the search compares integers, never strings.
- The common prefix and suffix are trimmed before the search.
- Myers's search keeps one furthest-point `Int32Array` snapshot per edit
  distance `d` instead of a linked list of path objects per step; the
  winning path is recovered by walking the snapshots backwards and
  re-applying the forward pass's candidate rules and tie-break, which
  reproduces the reference path exactly.
- The patch is assembled from flat arrays with a single final `join`.

## Layout

- `solve.js` — the implementation (ES module, no dependencies).
- `main.ts` — the program the harness runs.
- `LICENSE` — MIT.

Requires Node 22 or later.
