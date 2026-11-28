// solve.js — a fast, dependency-free drop-in replacement for makefun-diff 1.0.0.
//
// run(input) returns, for input { old, new } (two strings), exactly the patch
// string makefun-diff 1.0.0 returns, byte for byte:
//
//   * A text is split into lines after every "\n" (a "\r" belongs to its line);
//     a trailing line without "\n" is a line too, and the empty text has none.
//   * The longest common line prefix is kept, then the longest common suffix
//     of what remains. Between them, Myers's greedy search runs: for
//     d = 0, 1, 2, ... and each diagonal k = x - y, the furthest reachable
//     point wins; when a deletion and an insertion reach the same point the
//     deletion is taken; moves past either end are not candidates; no edge
//     diagonal is pruned; every run of equal lines is followed to its end.
//     The first path reaching both ends is the edit script.
//   * The patch is a header line
//       makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I
//     then per hunk a line "@ os ol ns nl" and one line per covered line,
//     prefixed "=" (kept), "-" (deleted) or "+" (inserted). Each change run
//     lists deletions before insertions; a hunk shows up to 3 kept lines
//     around its runs and merges runs at most 6 kept lines apart. A line
//     ending its text without a newline is written with one and followed by
//     a "%" line. Identical texts produce the header line alone.
//
// Implementation notes: lines are hashed to small integers once (a Map from
// the exact line string, so equality is exact, newline included), the search
// runs over Int32Array views of the trimmed middle, and the winning path is
// recovered by walking back through one furthest-point snapshot per d,
// re-applying the same candidate rules and tie-break the forward pass used —
// which yields the same path the reference's stored histories yield, without
// allocating an object per step. Snapshots carry two sentinel slots at each
// end so the inner loop needs no diagonal edge cases: the snapshot for
// distance t has length 2t + 5, diagonal k lives at index k + t + 2, and -1
// marks "no path" (a real furthest point is always >= 0).

const KEEP = 0;
const DEL = 1;
const INS = 2;
const CONTEXT = 3;

/** Split a text into lines, each keeping its "\n"; the last line may lack one. */
function splitLines(text) {
  const lines = [];
  let start = 0;
  let idx = text.indexOf('\n', start);
  while (idx !== -1) {
    lines.push(text.slice(start, idx + 1));
    start = idx + 1;
    idx = text.indexOf('\n', start);
  }
  if (start < text.length) lines.push(text.slice(start));
  return lines;
}

/**
 * The edit runs of the middle region A -> B (integer line ids, dense views),
 * as a flat Int32Array [kind, count, kind, count, ...] in order. Mirrors the
 * reference search exactly: furthest point per diagonal, deletion wins ties.
 */
function middleRuns(A, B) {
  const n = A.length;
  const m = B.length;
  if (n === 0 && m === 0) return new Int32Array(0);

  // snaps[t]: furthest x per diagonal after t edits and the following snake.
  const snaps = [];
  let v0 = new Int32Array(5).fill(-1);
  let x = 0;
  while (x < n && x < m && A[x] === B[x]) x++;
  v0[2] = x;
  snaps.push(v0);

  let D = -1;
  let kEnd = 0;
  if (x === n && x === m) D = 0;

  for (let d = 1; D < 0; d++) {
    const P = snaps[d - 1];
    const v = new Int32Array(2 * d + 5).fill(-1);
    snaps.push(v);
    // j indexes the diagonals, k = 2j - d stepping by 2, and idx = 2j steps
    // with it: the deletion predecessor sits at P[idx], the insertion
    // predecessor at P[idx + 2], this diagonal at v[idx + 2]; the sentinel
    // slots absorb the k = -d and k = +d edges.
    for (let j = 0, k = -d, idx = 0; j <= d; j++, k += 2, idx += 2) {
      const del = P[idx];
      const ins = P[idx + 2];
      const delOk = del !== -1 && del < n;
      const insOk = ins !== -1 && ins - k - 1 < m;
      if (!delOk && !insOk) continue;
      // The candidate further into the old text wins; the deletion on a tie
      // (del + 1 >= ins is exactly the reference's oldPos comparison).
      let xx = delOk && (!insOk || del + 1 >= ins) ? del + 1 : ins;
      let y = xx - k;
      while (xx < n && y < m && A[xx] === B[y]) {
        xx++;
        y++;
      }
      v[idx + 2] = xx;
      if (xx === n && y === m) {
        D = d;
        kEnd = k;
        break;
      }
    }
  }

  // Walk the winning path backwards, re-deriving each step's predecessor
  // from the snapshot of d - 1 with the same rules the forward pass used.
  // rev holds [kind, count] segments, last step first, in a growable stack.
  let rev = new Int32Array(1024);
  let rp = 0;
  const pushRev = (kind, count) => {
    if (rp + 2 > rev.length) {
      const bigger = new Int32Array(rev.length * 2);
      bigger.set(rev);
      rev = bigger;
    }
    rev[rp++] = kind;
    rev[rp++] = count;
  };
  let bx = snaps[D][kEnd + D + 2];
  let bk = kEnd;
  for (let d = D; d >= 1; d--) {
    const P = snaps[d - 1];
    const k = bk;
    // Predecessor slots in P (its distance is d - 1): deletion from k - 1 at
    // index k + d, insertion from k + 1 at index k + d + 2.
    const del = P[k + d];
    const ins = P[k + d + 2];
    const delOk = del !== -1 && del < n;
    const insOk = ins !== -1 && ins - (k + 1) < m;
    let prevK;
    let px;
    let kind;
    if (delOk && (!insOk || del + 1 >= ins)) {
      prevK = k - 1;
      px = del;
      kind = DEL;
    } else {
      prevK = k + 1;
      px = ins;
      kind = INS;
    }
    const snake = bx - (kind === DEL ? px + 1 : px);
    if (snake > 0) pushRev(KEEP, snake);
    pushRev(kind, 1);
    bx = px;
    bk = prevK;
  }
  if (bx > 0) pushRev(KEEP, bx);

  // Reverse the segments into forward order, merging neighbours of a kind
  // (consecutive single edits with no snake between them form one run).
  const runs = new Int32Array(rp);
  let wp = 0;
  for (let i = rp - 2; i >= 0; i -= 2) {
    const kind = rev[i];
    const count = rev[i + 1];
    if (wp >= 2 && runs[wp - 2] === kind) runs[wp - 1] += count;
    else {
      runs[wp++] = kind;
      runs[wp++] = count;
    }
  }
  return wp === runs.length ? runs : runs.subarray(0, wp);
}

/** Append one patch line: its op, the line itself, and "%" if it had no "\n". */
function pushLine(parts, op, line) {
  if (line.charCodeAt(line.length - 1) === 10) parts.push(op + line);
  else parts.push(op + line + '\n%\n');
}

/** makefun-diff 1.0.0's patch of input.old into input.new. */
export function run(input) {
  if (
    input === null ||
    typeof input !== 'object' ||
    typeof input.old !== 'string' ||
    typeof input.new !== 'string'
  ) {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }

  const aStr = splitLines(input.old);
  const bStr = splitLines(input.new);
  const n = aStr.length;
  const m = bStr.length;

  // Hash lines to integers with one shared table so equal lines share an id.
  const ids = new Map();
  let nextId = 0;
  const a = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const line = aStr[i];
    let id = ids.get(line);
    if (id === undefined) {
      id = nextId++;
      ids.set(line, id);
    }
    a[i] = id;
  }
  const b = new Int32Array(m);
  for (let i = 0; i < m; i++) {
    const line = bStr[i];
    let id = ids.get(line);
    if (id === undefined) {
      id = nextId++;
      ids.set(line, id);
    }
    b[i] = id;
  }

  // Longest common prefix, then longest common suffix of the rest.
  let prefix = 0;
  const lim = n < m ? n : m;
  while (prefix < lim && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < n - prefix &&
    suffix < m - prefix &&
    a[n - 1 - suffix] === b[m - 1 - suffix]
  ) {
    suffix++;
  }

  const mid = middleRuns(
    a.subarray(prefix, n - suffix),
    b.subarray(prefix, m - suffix),
  );

  // Fold prefix + middle + suffix into change runs: stretches of deletions
  // and insertions between kept lines, at old line o and new line p.
  const changes = []; // flat [o, p, dels, ins] per change run
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  const feed = (kind, count) => {
    if (kind === KEEP) {
      o += count;
      p += count;
      return;
    }
    const last = changes.length - 4;
    if (
      last < 0 ||
      changes[last] + changes[last + 2] !== o ||
      changes[last + 1] + changes[last + 3] !== p
    ) {
      changes.push(o, p, 0, 0);
    }
    const at = changes.length - 4;
    if (kind === DEL) {
      changes[at + 2] += count;
      o += count;
      deleted += count;
    } else {
      changes[at + 3] += count;
      p += count;
      inserted += count;
    }
  };
  if (prefix > 0) feed(KEEP, prefix);
  for (let i = 0; i < mid.length; i += 2) feed(mid[i], mid[i + 1]);
  if (suffix > 0) feed(KEEP, suffix);

  // Group change runs into hunks: runs at most 2 * CONTEXT kept lines apart
  // share a hunk.
  const hunkStarts = []; // indices into changes (in change-run units)
  const hunkEnds = [];
  for (let ci = 0; ci * 4 < changes.length; ci++) {
    const co = changes[ci * 4];
    if (hunkStarts.length > 0) {
      const pi = hunkEnds[hunkEnds.length - 1] - 1;
      const po = changes[pi * 4];
      const pd = changes[pi * 4 + 2];
      if (co - (po + pd) <= 2 * CONTEXT) {
        hunkEnds[hunkEnds.length - 1] = ci + 1;
        continue;
      }
    }
    hunkStarts.push(ci);
    hunkEnds.push(ci + 1);
  }

  const parts = [
    `makefun-diff/1 old=${n} new=${m} hunks=${hunkStarts.length} deleted=${deleted} inserted=${inserted}\n`,
  ];
  for (let h = 0; h < hunkStarts.length; h++) {
    const s = hunkStarts[h];
    const e = hunkEnds[h];
    const fo = changes[s * 4];
    const fp = changes[s * 4 + 1];
    const lo = changes[(e - 1) * 4];
    const lp = changes[(e - 1) * 4 + 1];
    const ld = changes[(e - 1) * 4 + 2];
    const li = changes[(e - 1) * 4 + 3];
    const oldStart = fo - CONTEXT > 0 ? fo - CONTEXT : 0;
    const newStart = fp - (fo - oldStart);
    let after = n - (lo + ld);
    if (after > CONTEXT) after = CONTEXT;
    const oldEnd = lo + ld + after;
    const newEnd = lp + li + after;
    parts.push(
      `@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`,
    );
    let at = oldStart;
    for (let ci = s; ci < e; ci++) {
      const co = changes[ci * 4];
      const cp = changes[ci * 4 + 1];
      const cd = changes[ci * 4 + 2];
      const cn = changes[ci * 4 + 3];
      for (; at < co; at++) pushLine(parts, '=', aStr[at]);
      for (let i = 0; i < cd; i++) pushLine(parts, '-', aStr[co + i]);
      for (let i = 0; i < cn; i++) pushLine(parts, '+', bStr[cp + i]);
      at = co + cd;
    }
    for (; at < oldEnd; at++) pushLine(parts, '=', aStr[at]);
  }
  return parts.join('');
}
