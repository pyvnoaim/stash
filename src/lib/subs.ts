/** What the Subscriptions page works out: which picture a name gets, and what each month costs. */
import { chargesBetween, type Sub } from './core.ts'

/** The first that fits wins, so the narrower ones stand first ("Internet (Telekom)" is not a phone). */
const KINDS = [
  ['income', /gehalt|salary|\blohn|payday|wage/],
  ['car', /\bauto(?!mat)|\bcar\b|\bkfz|parking|parkplatz|\badac\b|tesla/],
  ['health', /kranken|health|zahn|dental|doctor|arzt/],
  ['cover', /versicher|insur|haftpflicht/],
  ['saving', /spar(?!kasse)|\betf|saving|invest|depot|\bfund/],
  ['address', /adress?e|address|\bmail\b|postfach/],
  ['home', /miete|\brent\b|wohnung|mortgage/],
  ['power', /strom|\bgas\b|energie|energy|electric/],
  ['net', /internet|wifi|wlan|\bdsl\b|glasfaser/],
  ['phone', /handy|phone|mobil|telefon|telekom|vodafone|\bo2\b|\bsim\b/],
  ['ai', /claude|chatgpt|openai|\bai\b|\bki\b|gemini|midjourney|cursor/],
  ['music', /spotify|musi[ck]|tidal|deezer|soundcloud/],
  ['video', /netflix|crunchyroll|disney|youtube|video|stream|\bhbo|\bwow\b|dazn|\btv\b|rundfunk/],
  ['cloud', /cloud|dropbox|drive|storage|backup/],
  ['server', /\bvps\b|server|hosting|hetzner/],
  ['domain', /domain|website/],
  ['chat', /discord|slack|telegram/],
  ['gym', /\bgym|fitness|mcfit|sport/],
  ['shop', /amazon|prime|shopping|costco/],
  ['game', /xbox|playstation|nintendo|steam|\bgam(e|ing)/],
  ['read', /zeitung|\bnews|magazin|audible|kindle|\bbooks?\b/],
  ['travel', /\bbahn|ticket|\bbvg\b|train|\bbus\b/],
  ['code', /github|jetbrains|vercel|figma|adobe/],
  ['family', /\bmom\b|\bmum\b|\bmama\b|\bpapa\b|\bdad\b|famil|eltern/],
] as const
export type SubKind = (typeof KINDS)[number][0] | 'other'
export const kindOf = (name: string): SubKind => KINDS.find(([, re]) => re.test(name.toLowerCase()))?.[0] ?? 'other'

export interface Charge { sub: Sub, day: string }
const pad = (n: number) => String(n).padStart(2, '0')
/** 'YYYY-MM' moved by n months. */
export function addMonths(month: string, n: number): string {
  const at = +month.slice(0, 4) * 12 + +month.slice(5, 7) - 1 + n
  return `${Math.floor(at / 12)}-${pad(at % 12 + 1)}`
}
export const daysIn = (month: string) => new Date(+month.slice(0, 4), +month.slice(5, 7), 0).getDate()
/** Every charge and payday of one month, in the order they come. */
export const chargesIn = (subs: Sub[], month: string): Charge[] =>
  subs.flatMap((sub) => chargesBetween(sub, month + '-01', `${month}-${pad(daysIn(month))}`).map((day) => ({ sub, day })))
    .sort((a, b) => a.day.localeCompare(b.day) || a.sub.name.localeCompare(b.sub.name))
export const sumOf = (list: Charge[]) => list.reduce((n, c) => n + c.sub.cost, 0)

/**
 * The `due` that puts a subscription on `day`. Charges are only counted forward from `due`, so a day picked on a later
 * page steps back by whole cycles to where it already ran (its old `due`): moving it in March must not take away December.
 * One that had no day starts with its next charge from today, so no past one is made up. A step that would be cut short (the 31st in June) is passed over.
 */
export function anchorOn(sub: Sub, day: string, today: string): string {
  const from = sub.due ?? today, [y, m, d] = day.split('-').map(Number)
  if (day <= from) return day
  let first = day
  for (let n = 1; n < 500; n++) {
    const at = sub.cycle === 'weekly' ? new Date(y, m - 1, d - 7 * n) : new Date(y, m - 1 - n * { monthly: 1, quarterly: 3, yearly: 12 }[sub.cycle], d)
    if (sub.cycle !== 'weekly' && at.getDate() !== d) continue
    const iso = at.toLocaleDateString('sv')
    if (!sub.due && iso < today) return first
    if (iso <= from) return iso
    first = iso
  }
  return first
}
