/* Code Atlas — small line-based unified diff (LCS), for rewrite previews and AI changes. */

export interface DiffHunk { oldStart: number; oldLines: number; newStart: number; newLines: number; lines: string[] }

/** Line diff via LCS (falls back to a whole-file replace for very large inputs). */
export function diffLines(a: string, b: string): { op: ' ' | '-' | '+'; text: string }[] {
  const A = a.split('\n'), B = b.split('\n');
  // trim common prefix / suffix
  let s = 0;
  while (s < A.length && s < B.length && A[s] === B[s]) s++;
  let ea = A.length, eb = B.length;
  while (ea > s && eb > s && A[ea - 1] === B[eb - 1]) { ea--; eb--; }
  const out: { op: ' ' | '-' | '+'; text: string }[] = [];
  for (let i = 0; i < s; i++) out.push({ op: ' ', text: A[i] });
  const a2 = A.slice(s, ea), b2 = B.slice(s, eb);
  if (a2.length * b2.length > 4_000_000) {
    for (const t of a2) out.push({ op: '-', text: t });
    for (const t of b2) out.push({ op: '+', text: t });
  } else {
    const n = a2.length, m = b2.length;
    const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a2[i] === b2[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (a2[i] === b2[j]) { out.push({ op: ' ', text: a2[i] }); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ op: '-', text: a2[i++] });
      else out.push({ op: '+', text: b2[j++] });
    }
    while (i < n) out.push({ op: '-', text: a2[i++] });
    while (j < m) out.push({ op: '+', text: b2[j++] });
  }
  for (let i = ea; i < A.length; i++) out.push({ op: ' ', text: A[i] });
  return out;
}

/** Unified diff text with `context` lines around changes. */
export function unifiedDiff(a: string, b: string, file: string, context = 3): string {
  if (a === b) return '';
  const lines = diffLines(a, b);
  const hunks: string[] = [];
  let i = 0;
  let oldNo = 1, newNo = 1;
  const pos: { o: number; n: number }[] = [];
  for (const l of lines) { pos.push({ o: oldNo, n: newNo }); if (l.op !== '+') oldNo++; if (l.op !== '-') newNo++; }
  while (i < lines.length) {
    if (lines[i].op === ' ') { i++; continue; }
    const start = Math.max(0, i - context);
    let end = i;
    while (end < lines.length) {
      if (lines[end].op !== ' ') { end++; continue; }
      let k = end;
      while (k < lines.length && lines[k].op === ' ' && k - end < context * 2) k++;
      if (k < lines.length && lines[k].op !== ' ' && k - end < context * 2) { end = k; continue; }
      break;
    }
    const stop = Math.min(lines.length, end + context);
    const chunk = lines.slice(start, stop);
    const oldLen = chunk.filter((l) => l.op !== '+').length, newLen = chunk.filter((l) => l.op !== '-').length;
    hunks.push(`@@ -${pos[start].o},${oldLen} +${pos[start].n},${newLen} @@\n` + chunk.map((l) => l.op + l.text).join('\n'));
    i = stop;
  }
  return `--- a/${file}\n+++ b/${file}\n${hunks.join('\n')}\n`;
}

/** Line ranges (1-based, in the NEW text) touched by a change, plus removed old ranges. */
export function changedRanges(a: string, b: string): { added: [number, number][]; removedOld: [number, number][] } {
  const lines = diffLines(a, b);
  const added: [number, number][] = [], removedOld: [number, number][] = [];
  let o = 1, n = 1;
  for (const l of lines) {
    if (l.op === '+') { const last = added[added.length - 1]; if (last && last[1] === n - 1) last[1] = n; else added.push([n, n]); n++; }
    else if (l.op === '-') { const last = removedOld[removedOld.length - 1]; if (last && last[1] === o - 1) last[1] = o; else removedOld.push([o, o]); o++; }
    else { o++; n++; }
  }
  return { added, removedOld };
}
