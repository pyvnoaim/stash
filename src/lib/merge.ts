/**
 * A three-way merge of lines, shared by the server (two devices pushing the same note) and the
 * client (a note typed into again while its last push was in flight).
 */

/** Longest common subsequence of two line arrays, as matched index pairs. */
function lcs(a: string[], b: string[], same = (x: string, y: string) => x === y): [number, number][] {
  // ponytail: O(n·m) table; fine for notes of a few thousand lines, Myers if one ever grows past that
  const n = a.length, m = b.length
  const t = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i][j] = same(a[i], b[j]) ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1])
  const out: [number, number][] = []
  for (let i = 0, j = 0; i < n && j < m;) {
    if (same(a[i], b[j])) { out.push([i, j]); i++; j++ } else if (t[i + 1][j] >= t[i][j + 1]) i++; else j++
  }
  return out
}

/** One line, or the same one typed on since: a save whose answer never came back is not a second line. */
const grown = (x: string, y: string) => x === y || (x.trim().length > 2 && y.startsWith(x))
/** Two blocks added at one place, in order: what they share stands once, with what each has under it. */
function weave(ours: string[], theirs: string[]) {
  const lines: string[] = []
  let i = 0, j = 0, clash = false
  for (const [x, y] of [...lcs(ours, theirs, grown), [ours.length, theirs.length]]) {
    lines.push(...ours.slice(i, x), ...theirs.slice(j, y + 1))
    if (x < ours.length && ours[x] !== theirs[y]) clash = true
    i = x + 1; j = y + 1
  }
  return { lines, clash }
}

/** Hunks that turn `base` into `next`: base lines [from, to) become `lines`. */
function hunks(base: string[], next: string[]) {
  const out: { from: number, to: number, lines: string[] }[] = []
  let i = 0, j = 0
  for (const [bi, nj] of [...lcs(base, next), [base.length, next.length] as [number, number]]) {
    if (bi > i || nj > j) out.push({ from: i, to: bi, lines: next.slice(j, nj) })
    i = bi + 1; j = nj + 1
  }
  return out
}

/**
 * Merge two edits of one text made from the same `base`. Changes to different lines both land;
 * lines both added at one place are all kept; where both changed the same lines, `theirs` (the newer write) wins. Returns the merged text and
 * whether anything had to be decided.
 */
export function merge3(base: string, ours: string, theirs: string): { text: string, clash: boolean } {
  if (ours === theirs || base === theirs) return { text: ours, clash: false }
  if (base === ours) return { text: theirs, clash: false }
  const b = base.split('\n')
  type H = { from: number, to: number, lines: string[], who: 'ours' | 'theirs' }
  const all: H[] = [
    ...hunks(b, ours.split('\n')).map((h) => ({ ...h, who: 'ours' as const })),
    ...hunks(b, theirs.split('\n')).map((h) => ({ ...h, who: 'theirs' as const })),
  ].sort((x, y) => x.from - y.from || x.to - y.to)
  // base[start, end) with these hunks applied
  const apply = (start: number, end: number, hs: H[]) => {
    const out: string[] = []
    let at = start
    for (const h of hs) { out.push(...b.slice(at, h.from), ...h.lines); at = h.to }
    return [...out, ...b.slice(at, end)]
  }
  const out: string[] = []
  let at = 0, clash = false
  for (let i = 0; i < all.length;) {
    // hunks whose stretches of base overlap are decided together; lines put in at one point by both are all kept
    const start = all[i].from
    let end = all[i].to
    let j = i + 1
    while (j < all.length && (all[j].from < end || (all[j].from === start && all[j].to === start && end === start))) { end = Math.max(end, all[j].to); j++ }
    const group = all.slice(i, j)
    const o = group.filter((h) => h.who === 'ours'), t = group.filter((h) => h.who === 'theirs')
    out.push(...b.slice(at, start))
    if (start === end && (!o.length || !t.length)) {
      // lines put in just before a stretch the other side changed: not again those it has there already
      const lines = group.flatMap((h) => h.lines), next = all[j]?.from === start ? all[j].lines : []
      let n = 0
      while (n < lines.length && n < next.length && grown(lines[n], next[n])) n++
      out.push(...lines.slice(n))
    } else if (!o.length || !t.length) out.push(...apply(start, end, group))
    else if (start === end) {
      const both = weave(o.flatMap((h) => h.lines), t.flatMap((h) => h.lines))
      clash ||= both.clash
      out.push(...both.lines)
    }
    else {
      const mine = apply(start, end, o), yours = apply(start, end, t)
      if (mine.join('\n') !== yours.join('\n')) clash = true
      out.push(...yours)
    }
    at = end
    i = j
  }
  out.push(...b.slice(at))
  return { text: out.join('\n'), clash }
}

/** Every line of two texts, in order, the ones they share once. */
function union(ours: string, theirs: string) {
  const a = ours.split('\n'), b = theirs.split('\n'), out: string[] = []
  let i = 0, j = 0
  for (const [x, y] of [...lcs(a, b), [a.length, b.length]]) {
    out.push(...a.slice(i, x), ...b.slice(j, y), ...a.slice(x, x + 1))
    i = x + 1; j = y + 1
  }
  return out.join('\n')
}

/**
 * Three-way merge of a record's fields: a field the newer write left as it was in `base` keeps the
 * stored value (another device changed it); otherwise the newer write's value wins. `body` is merged
 * line by line. Without a base to compare against, the newer write's fields are taken, and a note's
 * text keeps every line of both: a line too many can be deleted, one lost cannot be had back.
 */
export function mergeFields(base: Record<string, unknown> | null, ours: Record<string, unknown>, theirs: Record<string, unknown>) {
  if (!base) {
    if (typeof ours.body !== 'string' || typeof theirs.body !== 'string') return { data: theirs, clash: false }
    return { data: { ...theirs, body: union(ours.body, theirs.body) }, clash: ours.body !== theirs.body }
  }
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  const out: Record<string, unknown> = {}
  let clash = false
  for (const k of new Set([...Object.keys(ours), ...Object.keys(theirs), ...Object.keys(base)])) {
    if (k === 'body' && typeof base.body === 'string' && typeof ours.body === 'string' && typeof theirs.body === 'string') {
      const m = merge3(base.body, ours.body, theirs.body)
      out.body = m.text
      clash ||= m.clash
      continue
    }
    // where cards lie on a folder's canvas: one device's moves do not take back another's
    if (k === 'board' && ours.board && theirs.board) {
      out.board = mergeFields((base.board ?? {}) as Record<string, unknown>, ours.board as Record<string, unknown>, theirs.board as Record<string, unknown>).data
      continue
    }
    const v = same(theirs[k], base[k]) ? ours[k] : theirs[k]
    // every write moves `edited`: two of them are no disagreement
    if (k !== 'edited' && !same(theirs[k], base[k]) && !same(ours[k], base[k]) && !same(ours[k], theirs[k])) clash = true
    if (v !== undefined) out[k] = v
  }
  return { data: out, clash }
}

type Lists = { notes: { id: string }[], folders: { id: string }[], subs: { id: string }[] }
/** A document `now` with an import taken back: each record that is still as `imported` left it is again as it `was`. */
export function unimport<D extends Lists>(was: D, imported: D, now: D): D {
  const back = (k: keyof Lists) => {
    const at = (d: D) => new Map(d[k].map((x) => [x.id, x]))
    const w = at(was), i = at(imported), n = at(now)
    return [...new Set([...w.keys(), ...n.keys()])].flatMap((id) => {
      const x = JSON.stringify(n.get(id)) === JSON.stringify(i.get(id)) ? w.get(id) : n.get(id)
      return x ? [x] : []
    })
  }
  return { ...now, notes: back('notes'), folders: back('folders'), subs: back('subs') }
}
