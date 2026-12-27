/**
 * The Writing page's "Your patterns": fixes kept on the Mac (Stash.swift, Writing.keep) grouped by
 * what changed, so "until friday → by Friday" and "until monday → by Monday" count as one habit,
 * "until → by". Words both sides share drop out; a change only in capital letters is its own group.
 */
export interface Kept { id: string, date: number, app?: string | null, bundle?: string | null, from: string, to: string, reason: string,
  /** The whole sentence as typed, and as it should read: there on fixes kept since 8.8, and what Practice asks for. */
  sentence?: string | null, fixed?: string | null, typo?: boolean | null }

/** A slip of the finger, not a habit of the language. Before 8.14 nothing said so: one word, with no rule. */
export const isTypo = (k: Kept) => k.typo ?? (!k.reason && !/\s/.test(k.from))

const words = (s: string) => s.split(/\s+/).filter(Boolean)

export function patternOf(from: string, to: string): string {
  if (from !== to && from.toLowerCase() === to.toLowerCase()) return 'Capital letters'
  const a = words(from), b = words(to)
  const lower = (xs: string[]) => xs.map((w) => w.toLowerCase().replace(/[.,!?;:]+$/, ''))
  const la = lower(a), lb = lower(b)
  const gone = a.filter((_, i) => !lb.includes(la[i])), added = b.filter((_, i) => !la.includes(lb[i]))
  if (!gone.length && added.length) return `Missing "${added.join(' ')}"`
  if (!added.length && gone.length) return `"${gone.join(' ')}" too much`
  return `${gone.join(' ') || a.join(' ')} → ${added.join(' ') || b.join(' ')}`
}

/** The habits behind the most fixes, most first: each with how often and one reason to show. */
export function patterns(kept: Kept[], top = 3): { rule: string, count: number, reason: string }[] {
  const by = new Map<string, { rule: string, count: number, reason: string }>()
  for (const k of kept) {
    if (isTypo(k)) continue
    const rule = patternOf(k.from, k.to)
    const p = by.get(rule)
    if (p) p.count++
    else by.set(rule, { rule, count: 1, reason: k.reason })
  }
  return [...by.values()].filter((p) => p.count > 1).sort((x, y) => y.count - x.count).slice(0, top)
}

/** Letters and digits only: a sentence typed again is right whatever its capitals and punctuation. */
const loose = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
export const sameSentence = (a: string, b: string) => loose(a) === loose(b)

/**
 * Practice: the sentences that were wrong, each once, to be typed again right. Those of the habits
 * made most come first, then the newest. The rules are the reasons of the fixes made in it.
 */
export interface Drill { key: string, ids: string[], sentence: string, fixed: string, why: string[] }
export function drills(kept: Kept[]): Drill[] {
  const often = new Map<string, number>()
  for (const k of kept) often.set(patternOf(k.from, k.to), (often.get(patternOf(k.from, k.to)) ?? 0) + 1)
  const by = new Map<string, Drill & { weight: number, date: number }>()
  for (const k of kept) {
    if (!k.sentence || !k.fixed || sameSentence(k.sentence, k.fixed)) continue
    // a word finished after a pause ("stor", then "store") was typing, not a mistake
    if (k.to.toLowerCase().startsWith(k.from.toLowerCase()) && /^\p{L}/u.test(k.to.slice(k.from.length))) continue
    // by how it should read: fixed part by part, a sentence is kept once per part, each time a little less wrong
    const key = loose(k.fixed)
    const d = by.get(key) ?? { key, ids: [], sentence: k.sentence, fixed: k.fixed, why: [], weight: 0, date: k.date }
    d.ids.push(k.id)
    if (k.reason && !d.why.includes(k.reason)) d.why.push(k.reason)
    d.weight = Math.max(d.weight, often.get(patternOf(k.from, k.to)) ?? 0)
    // asked as it was first typed, with all its mistakes still in
    if (k.date < d.date) { d.sentence = k.sentence; d.date = k.date }
    by.set(key, d)
  }
  return [...by.values()].sort((x, y) => y.weight - x.weight || y.date - x.date).map(({ weight: _w, date: _d, ...d }) => d)
}

/**
 * A drill as a gap in its sentence: the words around the mistake, which stand in both, and in the middle
 * what was typed and what it should be. Where a word is only missing or only too much, the one beside it
 * is in the gap too, so there is always something to write.
 */
export function gapOf(sentence: string, fixed: string): { before: string, wrong: string, right: string, after: string } {
  const a = words(sentence), b = words(fixed), same = (x: string, y: string) => loose(x) === loose(y)
  let i = 0, j = 0
  while (i < Math.min(a.length, b.length) && same(a[i], b[i])) i++
  while (j < Math.min(a.length, b.length) - i && same(a[a.length - 1 - j], b[b.length - 1 - j])) j++
  while ((a.length - i - j < 1 || b.length - i - j < 1) && i + j > 0) { if (i > 0) i--; else j-- }
  const mid = (w: string[]) => w.slice(i, w.length - j).join(' ')
  // the mark that ends the sentence is not asked for
  const end = j ? '' : /[.!?…]*$/.exec(mid(b))![0]
  const bare = (s: string) => (j ? s : s.replace(/[.!?…]+$/, ''))
  return { before: a.slice(0, i).join(' '), wrong: bare(mid(a)), right: bare(mid(b)), after: j ? b.slice(b.length - j).join(' ') : end }
}

/** How each drill went, by its key: right how many times in a row, and the day it comes back. */
export type Log = Record<string, { right: number, due: number }>
const DAYS = [3, 10, 30]
const day = (now: number, add: number) => { const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + add); return d.getTime() }
/** Right: back in 3 days, then 10, then 30, then never. Wrong: back tomorrow, from the start. */
export function answered(log: Log, key: string, ok: boolean, now: number): Log {
  const right = ok ? (log[key]?.right ?? 0) + 1 : 0
  return { ...log, [key]: { right, due: right > DAYS.length ? 8.64e15 : day(now, ok ? DAYS[right - 1] : 1) } }
}
export const dueOf = (list: Drill[], log: Log, now: number) => list.filter((d) => (log[d.key]?.due ?? 0) <= now)

/** What names a password or key, as `ClipRules.unsent` in Stash.swift has it; a name that means other things too (pin, token) needs a value after it. */
const NAMES = /passw(?:o\u0308?|ö)rt|password|pass(?:code|phrase|wd)|kennw(?:o\u0308?|ö)rt|zugangsdaten|credential|(?<![a-z])(?:pwd|logins?(?![a-z]))|(?:api|access|private|secret)[ _-]?key|(?<![a-z])(?:pass|pin|secret|token)s?(?:_\w+)?(?![a-z])["']?(?:\s*(?:is\b|was\b|[=:])|.*\d)|^\s*#{1,6}\s.*(?<![a-z])(?:pin|secret|token|key)s?(?![a-z])/im

/** One long run of letters and digits: a key by its look, or a path. */
const raw = (l: string) => /(?=[\w+/=.~*#-]*\d)(?=[\w+/=.~*#-]*[A-Za-z])[\w+/=.~*#-]{16,}/.test(l)
const link = (l: string) => /https?:\/\//.test(l)
/** Surely a key: letters and digits mixed twelve long with nothing between, as in no path or file's name. */
const KEY = /(?<![A-Za-z0-9])(?=[A-Za-z]*\d)(?=\d*[A-Za-z])[A-Za-z0-9]{12,}/

/** Whether a note names a password or key anywhere, marks aside, or holds one. None of it is checked then: which line belongs to it cannot be told from the words. */
export const names = (text: string) => NAMES.test(text.replace(/[*`~]|(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, '')) || text.split('\n').some((l) => KEY.test(l) && !link(l))

/**
 * A note's text for the English check, the same length, so a place in one is the same place in the other: what is not
 * prose is spaces (list marks, bold, tags, dates, brackets), and so is the whole line of a heading, a link, code, a table or a picture,
 * where what is left would read as half a sentence. A note that names a password or key, or holds one, is all spaces.
 */
export function prose(text: string): string {
  const blank = (s: string) => ' '.repeat(s.length)
  if (names(text)) return text.replace(/[^\n]/g, ' ')
  let code = false, key = false
  return text.split('\n').map((l) => {
    const fence = /^\s*(```|~~~)/.test(l)
    if (fence) code = !code
    // a key too: with its marks blanked out it would no longer look like one, and go to Claude. So is the line after it
    const after = key
    if (/[\p{L}\p{N}]/u.test(l)) key = raw(l) && !link(l)
    if (fence || code || raw(l) || link(l) || (after && l.trim()) || /`|^\s*\||!\[|^#{1,6}\s/.test(l)) return blank(l)
    return l.replace(/^\s*(?:(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?|>\s?)/, blank)
      .replace(/\*\*|__|~~|\[\[|\]\]|(?<![\p{L}\p{N}])#[\p{L}\p{N}/_-]+|@\d{4}-\d{2}-\d{2}/gu, blank)
  }).join('\n')
}
