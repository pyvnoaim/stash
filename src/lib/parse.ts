/** How a Stash 7 task came back, for turning those into notes (notes.ts). */

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const

export const today = () => new Date().toLocaleDateString('sv')

/** How a task comes back: a fixed span, or the same weekday every week. */
export const REPEATS = ['day', 'week', 'month', 'year', ...DAYS] as const
export type Repeat = (typeof REPEATS)[number]
export const isRepeat = (v: unknown): v is Repeat => REPEATS.includes(v as Repeat)

/** Which weekday a repeat names, or -1 for the spans. */
const weekday = (r: Repeat) => (DAYS as readonly string[]).indexOf(r)

/** `every day` → “every day”, `every monday` → “every Monday”. */
export const repeatLabel = (r: Repeat) =>
  `every ${weekday(r) >= 0 ? r[0].toUpperCase() + r.slice(1) : r}`

