/**
 * The Writing page's "Your patterns": fixes kept on the Mac (Stash.swift, Writing.keep) grouped by
 * what changed, so "until friday → by Friday" and "until monday → by Monday" count as one habit,
 * "until → by". Words both sides share drop out; a change only in capital letters is its own group.
 */
export interface Kept { id: string, date: number, app?: string | null, bundle?: string | null, from: string, to: string, reason: string }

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
    const rule = patternOf(k.from, k.to)
    const p = by.get(rule)
    if (p) p.count++
    else by.set(rule, { rule, count: 1, reason: k.reason })
  }
  return [...by.values()].filter((p) => p.count > 1).sort((x, y) => y.count - x.count).slice(0, top)
}
