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
  return `${gone.join(' ') || '(nothing)'} → ${added.join(' ') || '(nothing)'}`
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
 * ponytail: the same order every visit, no spacing by how well each went; add that if the list grows long.
 */
export function drills(kept: Kept[]): { sentence: string, fixed: string, why: string[] }[] {
  const often = new Map<string, number>()
  for (const k of kept) often.set(patternOf(k.from, k.to), (often.get(patternOf(k.from, k.to)) ?? 0) + 1)
  const by = new Map<string, { sentence: string, fixed: string, why: string[], weight: number, date: number }>()
  for (const k of kept) {
    if (!k.sentence || !k.fixed || sameSentence(k.sentence, k.fixed)) continue
    // a word finished after a pause ("stor", then "store") was typing, not a mistake
    if (k.to.toLowerCase().startsWith(k.from.toLowerCase()) && /^\p{L}/u.test(k.to.slice(k.from.length))) continue
    // by how it should read: fixed part by part, a sentence is kept once per part, each time a little less wrong
    const key = loose(k.fixed)
    const d = by.get(key) ?? { sentence: k.sentence, fixed: k.fixed, why: [], weight: 0, date: k.date }
    if (k.reason && !d.why.includes(k.reason)) d.why.push(k.reason)
    d.weight = Math.max(d.weight, often.get(patternOf(k.from, k.to)) ?? 0)
    // asked as it was first typed, with all its mistakes still in
    if (k.date < d.date) { d.sentence = k.sentence; d.date = k.date }
    by.set(key, d)
  }
  return [...by.values()].sort((x, y) => y.weight - x.weight || y.date - x.date).map(({ sentence, fixed, why }) => ({ sentence, fixed, why }))
}
