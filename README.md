[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/qsc985/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/qsc985/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

# Diff two texts faster — a fast drop-in for makefun-diff 1.0.0

An entry for the [make.fun bounty "Diff two texts faster"](https://make.fun/bounty/diff-speed-01-run-20261126): `solve.js` returns exactly the patch makefun-diff 1.0.0 returns for every `{ old, new }`, but several times faster.

## How it works

1. **Line interning.** Each text is cut into lines (split after every `\n`, a last line without one included) and every distinct line gets a small integer id from one table shared by both texts, so line equality in the hot path is an integer compare instead of a string compare.
2. **Trim.** The common prefix of line ids is kept, then the common suffix of the lines left.
3. **Myers, typed and flat.** The greedy search runs on the integer ids with the same rule as the reference — furthest point per diagonal, deletion preferred on ties, never past either text's end, every equal run followed as far as it goes. All furthest-point snapshots live in one flat `Uint16Array` (row `d` at offset `d*d`), so the search allocates once instead of once per edit distance, and the winning path is walked back from that table into runs of kept / deleted / inserted lines.
4. **Render.** The runs become the `makefun-diff/1` patch: header line, hunks with up to 3 kept lines of context, hunks merged across gaps of at most 6 kept lines, deletions before insertions, and a `%` line after any line that ends its text with no newline.

Nothing is cached from one case to the next and the output depends only on the input, so repeated runs agree byte for byte.

## Files

- `solve.js` — the entry: `run(input)` returns the patch as one JSON string.
- `main.ts` — the driver the harness runs (`node /bot/main.ts`): reads `/input/cases.json`, answers each case with `run()`, writes `/output/answers.json`.

## License

MIT — see `LICENSE`.
