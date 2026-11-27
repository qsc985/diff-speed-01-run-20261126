// solve.js — a fast drop-in for makefun-diff 1.0.0.
//
// run(input) returns make.fun's own patch of input { old, new } as one JSON
// string: exactly what makefun-diff 1.0.0 returns for the same input.
//
// The rule, in short: a text is cut after every "\n" (the only separator; a
// last line with no "\n" is a line too) and two lines are equal only when they
// are the same code units, newline or its absence included. The common prefix
// of lines is kept, then the common suffix of the lines left; between them,
// Myers's greedy search runs from the first lines, keeping on each diagonal
// the path reaching furthest into the old text and, when a deletion and an
// insertion reach the same point, the deletion's, never moving past either
// text's end, and following every run of lines equal in both as far as it
// goes; the first path to reach both ends is the script. The patch is a
// header line "makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I",
// then each hunk "@ os ol ns nl" and one line per line it covers ("=" kept,
// "-" deleted, "+" inserted); each run of changes lists its deletions before
// its insertions and shows up to 3 kept lines before and after it, and two
// runs at most 6 kept lines apart share a hunk. A line that ends its text
// with no newline is written with one and followed by a "%" line. Identical
// texts are the header line alone.
//
// How this module gets there fast:
//  1. Every distinct line gets a small integer id from one table shared by
//     both texts, so line equality in the hot path is an integer compare.
//  2. The search keeps its furthest-reached points in typed arrays, one
//     snapshot per edit distance, with no object allocated per diagonal.
//  3. The winning path is walked back from the snapshots into runs, and the
//     patch is rendered straight from those runs.
//
// Nothing is cached from one call to the next, and the output depends only
// on the input, so repeated runs agree byte for byte.

const KEEP = 0;
const DEL = 1;
const INS = 2;

/** Kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

/**
 * Cut a text into its lines (each keeping its "\n", the last one without it
 * when the text does not end in one) and give every line its integer id from
 * the shared table. Returns the line strings and their ids side by side.
 */
function internLines(text, table, outStrs, outIds) {
  let start = 0;
  const len = text.length;
  while (start < len) {
    const nl = text.indexOf('\n', start);
    const line = nl === -1 ? text.slice(start) : text.slice(start, nl + 1);
    let id = table.get(line);
    if (id === undefined) {
      id = table.size;
      table.set(line, id);
    }
    outStrs.push(line);
    outIds.push(id);
    if (nl === -1) break;
    start = nl + 1;
  }
}

/**
 * The edit script of the middle slices as runs of { kind, count }, in
 * order. The slices are given as integer-id arrays; the search is Myers's
 * greedy one with the deletion-preferred tie-break described above.
 *
 * All snapshots live in one flat table: row d starts at d*d and holds 2d+1
 * entries, entry k+d holding x+1 (0 when no path reached k), so the search
 * allocates once instead of once per edit distance and the walk back reads
 * the same table.
 */
function editRuns(a, b) {
  const n = a.length;
  const m = b.length;
  if (n === 0 && m === 0) return [];
  // x is at most n, so a 16-bit entry holds x+1 whenever n fits in it.
  const Wide = n + 1 < 65536 ? Uint16Array : Int32Array;
  let cap = 4096; // rows 0..cap-1 fit in cap*cap entries
  let table = new Wide(cap * cap);

  // The snake from (x, y): follow the lines equal in both as far as they go.
  // Inlined in the loop below, where y is kept beside x.

  // d = 0: the snake from the first lines.
  let x = 0;
  let y = 0;
  while (x < n && y < m && a[x] === b[y]) {
    x++;
    y++;
  }
  table[0] = x + 1;
  if (x === n && y === m) return [];

  let wonD = -1;
  let wonK = 0;
  outer: for (let d = 1; ; d++) {
    if (d === cap) {
      const grown = new Wide(cap * cap * 4);
      grown.set(table);
      table = grown;
      cap *= 2;
    }
    const row = d * d;
    const prow = (d - 1) * (d - 1);
    const last = 2 * d;
    // The entry for diagonal k + 1 at d - 1 is the entry for diagonal k - 1
    // at d - 1 two diagonals on, so one read carries over to the next step.
    let carry = table[prow];
    // Left edge, k = -d: only an insertion from k + 1 can reach it.
    // (A stored value holds x + 1, so the deletion's reach is the raw value
    // itself and the insertion's reach is the raw value minus one.)
    let insX = carry !== 0 && carry + d - 2 < m ? carry - 1 : -1;
    if (insX >= 0) {
      x = insX;
      y = x + d;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      table[row] = x + 1;
      if (x === n && y === m) {
        wonD = d;
        wonK = -d;
        break outer;
      }
    }
    // Interior diagonals: a deletion from k - 1, an insertion from k + 1.
    for (let idx = 2, k = 2 - d; idx < last; idx += 2, k += 2) {
      const remRaw = carry;
      const insRaw = table[prow + idx];
      carry = insRaw;
      // A move past the end of either text is no candidate (-1); the
      // deletion wins when both reach the same point (delX >= insX).
      const delX = remRaw !== 0 && remRaw <= n ? remRaw : -1;
      const insX2 = insRaw !== 0 && insRaw - k - 2 < m ? insRaw - 1 : -1;
      if (delX < 0 && insX2 < 0) continue;
      x = delX >= insX2 ? delX : insX2;
      y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      table[row + idx] = x + 1;
      if (x === n && y === m) {
        wonD = d;
        wonK = k;
        break outer;
      }
    }
    // Right edge, k = d: only a deletion from k - 1 can reach it.
    const delX = carry !== 0 && carry <= n ? carry : -1;
    if (delX >= 0) {
      x = delX;
      y = x - d;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      table[row + last] = x + 1;
      if (x === n && y === m) {
        wonD = d;
        wonK = d;
        break outer;
      }
    }
  }
  if (wonD < 0) throw new Error('diff: the search ended without reaching both ends');

  // Walk the winning path back through the snapshots into its runs.
  return backtrackRuns(table, wonD, wonK, n, m);
}

/**
 * Walk the winning path back through the flat snapshot table and return its
 * runs in order. Kept runs come from the snakes, single edits from the steps.
 */
function backtrackRuns(table, wonD, wonK, n, m) {
  const rev = [];
  let d = wonD;
  let k = wonK;
  let x = table[d * d + (k + d)] - 1; // x after the final snake
  while (d > 0) {
    const prow = (d - 1) * (d - 1);
    const idx = k + d;
    const remRaw = k === -d ? 0 : table[prow + idx - 2];
    const insRaw = k === d ? 0 : table[prow + idx];
    const rem = remRaw - 1;
    const ins = insRaw - 1;
    const canDel = remRaw !== 0 && rem < n;
    const canIns = insRaw !== 0 && ins - k - 1 < m;
    let mid;
    let kind;
    if (canDel && (!canIns || rem + 1 >= ins)) {
      mid = rem + 1;
      kind = DEL;
    } else {
      mid = ins;
      kind = INS;
    }
    if (x > mid) rev.push({ kind: KEEP, count: x - mid });
    rev.push({ kind, count: 1 });
    x = kind === DEL ? rem : ins;
    k = kind === DEL ? k - 1 : k + 1;
    d--;
  }
  if (x > 0) rev.push({ kind: KEEP, count: x });
  rev.reverse();
  // Merge runs of one kind that the walk split apart (a zero-length snake
  // between two edits of the same kind is one run in the patch).
  const runs = [];
  for (const r of rev) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === r.kind) last.count += r.count;
    else runs.push({ kind: r.kind, count: r.count });
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/** make.fun's own patch of input.old into input.new. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('diff: the input is { old, new }, two strings');
  }
  const table = new Map();
  const aStrs = [];
  const bStrs = [];
  const aIds = [];
  const bIds = [];
  internLines(input.old, table, aStrs, aIds);
  internLines(input.new, table, bStrs, bIds);
  const n = aStrs.length;
  const m = bStrs.length;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && aIds[prefix] === bIds[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && aIds[n - 1 - suffix] === bIds[m - 1 - suffix]) suffix++;

  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(
    ...editRuns(
      Int32Array.from(aIds.slice(prefix, n - suffix)),
      Int32Array.from(bIds.slice(prefix, m - suffix)),
    ),
  );
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two
  // kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DEL) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', aStrs[at]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', aStrs[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', bStrs[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', aStrs[at]));
  }
  return out.join('');
}
