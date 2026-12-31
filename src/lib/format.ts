/** What the editor does to lines of markdown, apart from the editor: list depth, bold, a line's kind. */

/** A line's indent, and the marker that makes it a heading, bullet, checkbox, number or quote. */
const MARK = /^(\s*)(#{1,6} |> |[-*+] \[[ xX]\] |[-*+] |\d+[.)] )?/
export type LineKind = 'heading' | 'bullet' | 'task'
export const markLen = (line: string) => line.match(MARK)![0].length
export const indentOf = (line: string) => line.match(/^\s*/)![0].replace(/\t/g, '  ').length
export const isItem = (line: string) => /^\s*([-*+]|\d+[.)]) /.test(line)
const kindOf = (line: string): LineKind | null => {
  const m = line.match(MARK)![2] ?? ''
  return m.startsWith('#') ? 'heading' : /^[-*+] \[/.test(m) ? 'task' : /^[-*+] /.test(m) ? 'bullet' : null
}

/** Every line made a heading, bullet or checkbox; when they all are one already, plain text again. */
export function setKind(lines: string[], kind: LineKind): string[] {
  const full = lines.filter((l) => l.trim())
  const off = full.length > 0 && full.every((l) => kindOf(l) === kind)
  return lines.map((l) => {
    if (!l.trim() && lines.length > 1) return l
    if (!off && kindOf(l) === kind) return l
    const pad = l.match(/^\s*/)![0], rest = l.slice(markLen(l))
    return off ? pad + rest : kind === 'heading' ? '## ' + rest : pad + (kind === 'task' ? '- [ ] ' : '- ') + rest
  })
}

/** The words between `a` and `b` of a line: not its marker, nor the spaces around them. */
export function wordsIn(line: string, a: number, b: number): [number, number] | null {
  a = Math.max(a, markLen(line))
  while (a < b && /\s/.test(line[a])) a++
  while (b > a && /\s/.test(line[b - 1])) b--
  return a < b ? [a, b] : null
}

const BOLD = /\*\*([^*]+)\*\*/g
/** The words `a`…`b` made bold, or plain when they are bold. Widened to every bold run or piece of code they
 *  touch, so a run is never cut in two; null where a `*` of the text itself would break it. */
export function boldSpan(line: string, a: number, b: number): { from: number, to: number, on: boolean, plain: string } | null {
  const runs = [...line.matchAll(/\*\*[^*]+\*\*|`[^`]+`/g)].map((m) => [m.index, m.index + m[0].length])
  for (const [s, e] of runs) if (s < b && e > a) { a = Math.min(a, s); b = Math.max(b, e) }
  const text = line.slice(a, b), plain = text.replace(BOLD, '$1')
  return plain.includes('*') ? null : { from: a, to: b, on: text === `**${plain}**`, plain }
}

/** The words `a`…`b` as a link to `url`. In a `[title](…)` the address changes; null in a [[note]] or a bare address. */
export function linkSpan(line: string, a: number, b: number, url: string): { from: number, to: number, insert: string } | null {
  for (const m of line.matchAll(/\[\[[^\]]*\]\]|\[([^\]]*)\]\([^)]*\)|https?:\/\/\S+/g)) {
    const s = m.index, e = s + m[0].length
    if (s >= b || e <= a) continue
    return m[1] !== undefined && s <= a && e >= b ? { from: s, to: e, insert: `[${m[1]}](${url})` } : null
  }
  const words = line.slice(a, b)
  return /[[\]]/.test(words) ? null : { from: a, to: b, insert: `[${words}](${url})` }
}

const FENCE = /^\s*```/
const openFence = (lines: string[]) => lines.filter((l) => FENCE.test(l)).length % 2 === 1
/** The depth of the shallowest list item among lines `a`…`b`, null when there is none. */
const depthOf = (lines: string[], a: number, b: number) => {
  const items = lines.slice(a, b + 1).filter(isItem).map(indentOf)
  return items.length ? Math.min(...items) : null
}
/** The last line that belongs to lines `a`…`b`: what hangs deeper under a list item goes where it goes,
 *  a code block under it whole, blank lines and all. */
export function withChildren(lines: string[], a: number, b: number): number {
  const depth = depthOf(lines, a, b)
  if (depth === null) return b
  for (;;) {
    while (b + 1 < lines.length && lines[b + 1].trim() && indentOf(lines[b + 1]) > depth) b++
    if (!openFence(lines.slice(a, b + 1))) return b
    const end = lines.findIndex((l, i) => i > b && FENCE.test(l))
    if (end < 0) return b
    b = end
  }
}

/** List items `a`…`b` one step in or out, their children with them. Null when `a` is no list item;
 *  the same lines when there is nowhere to go (deeper than one step under the line above, or out of the list). */
export function indent(lines: string[], a: number, b: number, dir: 1 | -1): { to: number, lines: string[] } | null {
  if (!isItem(lines[a])) return null
  const to = withChildren(lines, a, b), own = lines.slice(a, to + 1)
  if (dir === -1 && depthOf(lines, a, b) === 0) return { to, lines: own }
  if (dir === 1 && (a === 0 || !isItem(lines[a - 1]) || indentOf(lines[a - 1]) < indentOf(lines[a]))) return { to, lines: own }
  return { to, lines: own.map((l) => (!l.trim() ? l : dir === 1 ? '  ' + l : l.replace(/^(\t| {1,2})/, ''))) }
}

/** A web address as typed or pasted, ready to stand in `[words](…)`; null when it is not one. */
export function linkTo(text: string): string | null {
  const t = text.trim()
  const url = /^https?:\/\/\S+$/i.test(t) ? t : /^[^\s/:@]+\.[a-z]{2,}(\/\S*)?$/i.test(t) ? 'https://' + t : null
  return url && url.replace(/\)/g, '%29')
}

/** The one stretch where `b` differs from `a`: replacing only that leaves a cursor elsewhere alone. */
export function changed(a: string, b: string): { from: number, to: number, insert: string } {
  const max = Math.min(a.length, b.length)
  let from = 0, end = 0
  while (from < max && a[from] === b[from]) from++
  while (end < max - from && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  return { from, to: a.length - end, insert: b.slice(from, b.length - end) }
}

/** For comparing: lower case and without accents, so "muller" is Müller. Letter for letter, so places stay true. */
export const fold = (s: string) => s.toLowerCase().replace(/[\u00e0-\u024f]/g, (c) => c.normalize('NFD')[0])

/** A line of a note as plain words, for a list: no bullet, checkbox, heading or emphasis marks, a link by its title. */
export const plain = (line: string) => line.replace(/^\s*(- \[.\] |[-*+] |\d+[.)] |> |#{1,6} )/, '')
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*|\[\[|\]\]|@\d{4}-\d{2}-\d{2}/g, '').trim()

/** The line of a text a search is about, short enough that the word found is in sight; '' when the text has none. */
export function snippet(text: string, query: string): string {
  const { first } = found(text, query)
  if (first < 0) return ''
  const start = text.lastIndexOf('\n', first - 1) + 1, end = text.indexOf('\n', first), raw = text.slice(start, end < 0 ? undefined : end)
  // a word found only in what `plain` leaves out (an address) shows the line as it is written
  const line = found(plain(raw), query).first < 0 ? raw.trim() : plain(raw), at = found(line, query).first
  if (at <= 40) return line
  const word = line.indexOf(' ', at - 30) + 1
  return '…' + line.slice(word && word < at ? word : at)
}

/** Where a search's words stand in a text, and `first`: the place to open it at, on the line that has the most of them. */
export function found(text: string, query: string): { at: [number, number][], first: number } {
  const q = fold(query.trim())
  const words = q.startsWith('#') ? [q] : [...new Set(q.split(/\s+/).filter(Boolean))]
  const at: [number, number][] = []
  let first = -1, best = 0, start = 0
  for (const line of text.split('\n')) {
    const low = fold(line), hits: [number, number][] = []
    let kinds = 0
    // a letter that changes length in lower case would shift every place after it
    if (low.length === line.length) for (const w of words) {
      let i = low.indexOf(w)
      if (i >= 0) kinds++
      for (; i >= 0; i = low.indexOf(w, i + w.length)) hits.push([start + i, start + i + w.length])
    }
    hits.sort((a, b) => a[0] - b[0] || a[1] - b[1])
    if (kinds > best) { best = kinds; first = hits[0][0] }
    at.push(...hits)
    start += line.length + 1
  }
  return { at, first }
}

/** The text without its ticked checkboxes and what hangs under them. One with an open box under it stays. */
export function clearTicked(text: string): { text: string, n: number } {
  const lines = text.split('\n'), out: string[] = []
  let n = 0, code = false
  for (let i = 0; i < lines.length; i++) {
    if (FENCE.test(lines[i])) code = !code
    if (!code && /^\s*- \[[xX]\] /.test(lines[i])) {
      const end = withChildren(lines, i, i), own = lines.slice(i, end + 1)
      if (!openFence(own) && !own.some((l) => /^\s*- \[ \] /.test(l))) { n += own.filter((l) => /^\s*- \[[xX]\] /.test(l)).length; i = end; continue }
    }
    out.push(lines[i])
  }
  return { text: out.join('\n'), n }
}

/** An address written out in a text, without the punctuation after it; brackets only in pairs. */
export const BARE_URL = /https?:\/\/(?:\([^\s()<>]*\)|[^\s()<>])*(?:\([^\s()<>]*\)|[^\s()<>.,;:!?'"\]*`…–—“”„‘’‚«»‹›])/u

/** What of a long address is put out of sight: its https:// and www. (`lead`), and the middle of its path
 *  and the end of a very long last part (`cuts`), so the site and the page's own name are left. */
export function urlCuts(url: string): { lead: number, cuts: [number, number][] } {
  const lead = url.match(/^https?:\/\/(?:www\.(?=[^/?#]))?/)![0].length
  const path = lead + url.slice(lead).search(/[/?#]|$/) + 1
  if (url.length - path <= 28) return { lead, cuts: [] }
  const query = path + url.slice(path).search(/[?#]|$/)
  const last = Math.max(path, url.slice(0, query).replace(/\/$/, '').lastIndexOf('/') + 1)
  const cuts: [number, number][] = []
  if (last > path + 1) cuts.push([path, last - 1])
  if (url.length - last > 40) cuts.push([last + 36, url.length])
  return { lead, cuts }
}

/** A letter or two for each folder in the rail, no two alike: the first of each word (kova_companion: KC), and where one before
 *  it has that, the first with a later one of its last word, or of the whole name. Only folders of one name can end up the same. */
export function initials(names: string[]) {
  const used = new Set<string>()
  return names.map((name) => {
    const words = name.toUpperCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => [...w]), first = words[0]?.[0] ?? '?'
    const all = [words.slice(0, 2).map((w) => w[0]).join('') || '?', ...[...(words.at(-1) ?? []), ...words.flat()].slice(1).map((c) => first + c)]
    const own = all.find((x) => !used.has(x)) ?? all[0]
    used.add(own)
    return own
  })
}
