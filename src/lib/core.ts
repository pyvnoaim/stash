/**
 * The Stash 7 document: its shape and the door it comes in by (`load`), so that one from a backup or an old device can
 * still be turned into notes (notes.ts). Stash 8 uses the subscriptions as they are.
 */
import { isRepeat, today, type Repeat } from './parse.ts'

export type ItemType = 'task' | 'idea' | 'note'
export type Theme = 'auto' | 'light' | 'dark'

export interface Item {
  id: string
  type: ItemType
  text: string
  note: string
  pid: string | null
  due: string | null
  /**
   * The hour on that day, 'HH:MM' local, or null for a day with no hour in it. Only ever set
   * alongside a date — a time on nothing is not a time. It is what orders a day, what the push
   * knocks on, and what turns an all-day event in the feed into one at a quarter past.
   */
  at: string | null
  /** Finishing it opens the next one instead of ending the task. */
  repeat: Repeat | null
  flag: boolean
  tags: string[]
  done: boolean
  doneAt: number | null
  ts: number
  /** Last time an edit went through `patch`. Null until something is actually changed. */
  editedAt: number | null
}

/**
 * A deleted item, waiting out its fortnight. It keeps everything it was — restoring is putting the
 * same row back, not rebuilding one — plus the moment it was deleted, which is what the sweep reads.
 *
 * Deliberately its own list rather than a `deleted` flag on Item: every count, every view, the
 * calendar, the bell, the ICS feed, the push server and Claude all read `items`, and a flag would
 * have to be remembered in each of them. Out of that array is out of sight, everywhere, at once.
 */
export interface Trashed extends Item {
  delAt: number
}

export interface Project {
  id: string
  name: string
  /** '#rrggbb' or null for none. The only place a project gets to be anything but grey. */
  color: string | null
  /**
   * The project this one sits under, or null for a top-level one. One level only: a project with
   * a parent cannot be given children. Two levels is a sidebar; more is a file tree.
   */
  parent: string | null
}

/** How often a subscription bills. */
export const CYCLES = ['weekly', 'monthly', 'quarterly', 'yearly'] as const
export type Cycle = (typeof CYCLES)[number]
const PER_YEAR: Record<Cycle, number> = { weekly: 52, monthly: 12, quarterly: 4, yearly: 1 }

/** Money out is an expense, money in is income — the same row, the same cycle maths, one sign apart. */
export type Kind = 'expense' | 'income'

export interface Sub {
  id: string
  kind: Kind
  name: string
  /** Cost per billing cycle, in whatever currency you keep — the app never converts. */
  cost: number
  cycle: Cycle
  /** The next charge/payday, 'YYYY-MM-DD', or null if you haven't dated it. */
  due: string | null
  /** What it cost before the last time the price was changed — so a row can say it went up. */
  was?: number
}

/** What to set aside each month to cover it: a €120 yearly abo is €10 a month. The whole point. */
export const monthlyCost = (sub: Sub) => (sub.cost * PER_YEAR[sub.cycle]) / 12

// n periods after the anchor date. Stepping off the anchor each time, not off the last result, is
// what keeps a monthly charge on the 31st: Jan 31 → Feb 28 → Mar 31, never drifting to Feb's 28th.
function chargeAt(anchor: string, cycle: Cycle, n: number): string {
  const d = new Date(anchor + 'T00:00')
  if (cycle === 'weekly') d.setDate(d.getDate() + 7 * n)
  else {
    const day = d.getDate()
    d.setMonth(d.getMonth() + n * (cycle === 'monthly' ? 1 : cycle === 'quarterly' ? 3 : 12))
    if (d.getDate() !== day) d.setDate(0) // the 31st has no answer in a 30-day month — clamp to its end
  }
  // the day itself, weekends too: cards are charged on a Sunday, only direct debits wait for the Monday
  return d.toLocaleDateString('sv')
}

/**
 * Every charge date of a sub that falls in [from, to], stepping forward from `due`. A sub with no
 * date has none. ponytail: capped at 500 steps, so a `due` left years in the past can't hang the
 * loop — subs are meant to carry their *next* charge, which this walks forward from.
 */
export function chargesBetween(sub: Sub, from: string, to: string): string[] {
  if (!sub.due) return []
  const out: string[] = []
  for (let n = 0; n < 500; n++) {
    const d = chargeAt(sub.due, sub.cycle, n)
    if (d > to) break
    if (d >= from) out.push(d)
  }
  return out
}

/**
 * The upcoming charge, on or after `from`. `due` is only the anchor day — a monthly abo dated last
 * month bills again this month, so a past date rolls forward rather than reading as "overdue".
 */
export function nextCharge(sub: Sub, from: string = today()): string | null {
  if (!sub.due) return null
  for (let n = 0; n < 500; n++) {
    const d = chargeAt(sub.due, sub.cycle, n)
    if (d >= from) return d
  }
  return null
}

/** Six digits with a hash. Anything else — a name, a shorthand, junk out of a backup — is no colour. */
export const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)

/* Every way a colour is set runs through here, not just the one on load. A value that only load()
   cleans up is a value that looks fine all session and changes under you on the next reload. */
const cleanColor = (v: unknown) => (isHex(v) ? v.toLowerCase() : null)

// a regex only proves the shape — 2026-02-30 and 2026-13-45 pass it and then break localeCompare
// in the grouped views. Round-trip through a real Date so only a date that exists survives.
function cleanDate(v: unknown): string | null {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null
  const d = new Date(v + 'T00:00')
  return !isNaN(+d) && d.toLocaleDateString('sv') === v ? v : null
}

/** 'HH:MM' and a real hour of a real day — 25:00 sorts fine and then means nothing to anyone. */
const cleanTime = (v: unknown): string | null =>
  typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : null

/** Manual is the drag order the sidebar has always had; the other two are derived on the way past. */
export const PROJECT_SORTS = ['manual', 'name', 'name-desc', 'edited', 'edited-asc'] as const
export type ProjectSort = (typeof PROJECT_SORTS)[number]

/** Subscriptions view state, kept so it survives leaving the tab. */
export const SUB_SORTS = ['recent', 'name', 'cost', 'due'] as const
export type SubSort = (typeof SUB_SORTS)[number]

export interface State {
  v: 1
  projects: Project[]
  items: Item[]
  /** Deleted, and still recoverable — see Trashed and TRASH_DAYS. */
  trash: Trashed[]
  subs: Sub[]
  sel: string
  focus: string | null
  theme: Theme
  projectSort: ProjectSort
  /** Parent projects folded shut in the sidebar. */
  collapsed: string[]
  /** Tools switched off in Settings — see `TOOLS`. Off rather than on, so nothing has to be
   *  written into every existing document for them to keep showing. */
  hidden: string[]
  /** Only the bindings that were changed; anything missing is the default in `HOTKEYS`. Local,
   *  like the theme — a keyboard is a property of the machine, not of the stash. */
  hotkeys: Record<string, string>
  subSort: SubSort
  /** Which side of Subscriptions is open — expenses or income. */
  subView: 'expense' | 'income'
  /**
   * The last thing done to each deleted project, subscription or purged item: deleted, or brought
   * back (`undone`), and when. An item in the trash is not deleted yet — it is still in the document;
   * only emptying the trash, or deleting past it, records one here. A merge keeps a row only one side has, so without this the device that had not heard
   * of a delete brought the project straight back; and an undo is an act of its own, stamped later,
   * or the record other devices already hold would delete it again. Kept DELETES_DAYS — a device away
   * longer than that can still bring one back.
   */
  deletes: Delete[]
}

export type Delete = { id: string, at: number, undone?: true }
export const DELETES_DAYS = 90

/** Where the app opens and where it lands when the view it was in goes away: Tasks, which holds
 *  today and is lit in the sidebar, where Today itself is a ⌘K away and lights nothing. */
export const HOME = 'tasks'

/** Not filtered lists, so they stay out of VIEWS and App renders each on its own. */
export const PDF = 'pdf'
export const SUBS = 'subs'

/**
 * The tools, switched off as easily as on, in the order the sidebar lists them: a stash kept for
 * the shopping does not want a PDF editor in the corner of it.
 *
 * Names live here rather than beside each row, so the sidebar and Settings cannot drift apart on
 * what a thing is called.
 */
export const TOOLS = [
  { id: SUBS, name: 'Subscriptions' },
  { id: PDF, name: 'PDF editor' },
]

export const blank = (): State => ({
  v: 1, projects: [], items: [], trash: [], subs: [], sel: HOME, focus: null, theme: 'auto',
  projectSort: 'manual', collapsed: [], hidden: [], hotkeys: {}, deletes: [],
  subSort: 'recent', subView: 'expense',
})

/** How long a deleted item is kept before it goes for good. */
export const TRASH_DAYS = 14

/**
 * The one shape an item is allowed to have, whichever list it is in. `items` and `trash` both come
 * through it: the trash holds rows a hand-edited backup can have written anything into, and a
 * restore puts one straight back on the list — so it is validated as what it will be, not as an
 * archive nobody reads. Fields it does not name ride through on `...i`, which is how `delAt` keeps.
 */
function cleanItems(list: unknown, projects: Project[]): Item[] {
  const seen = new Set<string>()
  return (Array.isArray(list) ? list : [])
    .filter((i) => i && i.id)
    // who wrote it, who touched it, whose it was: names from when projects could be shared, left
    // in older documents. Taken off here so `...i` cannot carry them on
    .map(({ by: _by, editedBy: _editedBy, who: _who, ...i }) => {
      const type = (['task', 'idea', 'note'] as const).includes(i.type) ? i.type : 'task'
      return {
        ...i,
        id: String(i.id),
        type,
        text: String(i.text ?? ''),
        note: String(i.note ?? ''),
        tags: Array.isArray(i.tags) ? i.tags.map(String) : [],
        // only tasks repeat — finishing is what brings the next one round, so a note or idea can't
        // carry one; patch enforces this too, and load must not let a hand-edited backup slip past it
        repeat: type === 'task' && isRepeat(i.repeat) ? i.repeat : null,
        // a due date that isn't 'YYYY-MM-DD' has no localeCompare, and the grouped views sort on it —
        // a hand-edited backup would take the list down and then be written back to disk that way
        due: cleanDate(i.due),
        // an hour with no day is not a time, it is a number nothing can place — the same rule the
        // parser holds to, on the path a hand-edited backup comes in through
        at: cleanDate(i.due) ? cleanTime(i.at) : null,
        flag: !!i.flag,
        done: !!i.done,
        doneAt: typeof i.doneAt === 'number' ? i.doneAt : null,
        ts: typeof i.ts === 'number' ? i.ts : Date.now(),
        // a backup from before this existed has never been edited as far as anyone can tell
        editedAt: typeof i.editedAt === 'number' ? i.editedAt : null,
        // orphans land in Inbox rather than becoming invisible
        pid: projects.some((p) => p.id === i.pid) ? i.pid : null,
      }
    })
    // a duplicate id makes patch and removeItem act on two rows at once — keep the first, drop the rest
    .filter((i) => !seen.has(i.id) && seen.add(i.id))
}

/** Every way a document enters — localStorage, an imported backup, the server — comes through here.
 *  The device's own fields (`DEVICE`) are only defaulted here; store.ts holds them to their shapes. */
export function load(data: unknown): State {
  const raw = (data && typeof data === 'object' ? data : {}) as Partial<State>
  const st = { ...blank(), ...raw }

  // a duplicate id makes patch/remove/move act on two rows at once — the same guard items get below
  const pseen = new Set<string>()
  st.projects = (Array.isArray(st.projects) ? st.projects : [])
    .filter((p) => p && p.id && !pseen.has(String(p.id)) && pseen.add(String(p.id)))
    .map((p) => ({
      id: String(p.id),
      name: String(p.name || 'Project'),
      color: cleanColor(p.color),
      parent: typeof p.parent === 'string' ? p.parent : null,
    }))

  /* A parent has to exist, cannot be the project itself, and cannot have a parent of its own.
     That last rule is what keeps the depth at two without walking a chain looking for cycles —
     a backup naming a grandparent, or two projects naming each other, simply comes back flat. */
  const tops = new Set(st.projects.filter((p) => !p.parent || p.parent === p.id).map((p) => p.id))
  st.projects = st.projects.map((p) => (
    p.parent && p.parent !== p.id && tops.has(p.parent) ? p : { ...p, parent: null }
  ))

  st.items = cleanItems(st.items, st.projects)

  /* The trash comes in by the same door — it is items, and a hand-edited backup can put anything in
     it — and then loses whatever has run out its fortnight. Swept here rather than on a timer: this
     runs on every load, on every adopted document and on every imported backup, which is every
     moment the list is looked at afresh. A session left open past midnight sweeps on its next pull.

     An id that is somehow in both lists is dropped from the trash: `items` is what the app shows,
     and restoring the other copy would put a second row with the same id beside the first. */
  const live = new Set(st.items.map((i) => i.id))
  const cutoff = Date.now() - TRASH_DAYS * 86400_000
  st.trash = cleanItems(st.trash, st.projects)
    .filter((i) => !live.has(i.id))
    .map((i) => ({ ...i, delAt: typeof (i as Trashed).delAt === 'number' ? (i as Trashed).delAt : Date.now() }))
    .filter((i) => i.delAt > cutoff)

  // same duplicate-id and shape guards the items get: a hand-edited backup shouldn't take the
  // Subscriptions tool down or write NaN totals back to disk
  const sseen = new Set<string>()
  st.subs = (Array.isArray(st.subs) ? st.subs : [])
    .filter((x) => x && x.id && !sseen.has(String(x.id)) && sseen.add(String(x.id)))
    .map((x) => ({
      id: String(x.id),
      kind: x.kind === 'income' ? 'income' as const : 'expense' as const,
      name: String(x.name || 'Subscription'),
      cost: typeof x.cost === 'number' && isFinite(x.cost) && x.cost >= 0 ? x.cost : 0,
      cycle: (CYCLES as readonly string[]).includes(x.cycle) ? x.cycle : 'monthly',
      due: cleanDate(x.due),
      ...(typeof x.was === 'number' && isFinite(x.was) && x.was > 0 ? { was: x.was } : {}),
    }))

  /* Before the route check below, which reads it: a document carrying anything but an array here
     would throw on the first `includes` and take the whole load with it. Only real tool ids are
     kept, so a name that stopped being one cannot switch off a page nobody can find again. */
  st.hidden = Array.isArray(st.hidden)
    ? st.hidden.map(String).filter((h) => TOOLS.some((t) => t.id === h))
    : []
  const since = Date.now() - DELETES_DAYS * 864e5
  st.deletes = (Array.isArray(st.deletes) ? st.deletes : [])
    .filter((d) => d && typeof d.id === 'string' && typeof d.at === 'number' && d.at > since)
    .map((d) => ({ id: d.id, at: d.at, ...(d.undone === true && { undone: true as const }) }))
  if (!PROJECT_SORTS.includes(st.projectSort)) st.projectSort = 'manual'
  /* The one field that has to be actively removed rather than merely stopped being read. `st` is
     `{ ...blank(), ...raw }`, so anything a stored document carries rides through untouched and is
     saved and synced again — which for a retired *credential* means the Twelve Data key would sit
     in every document that ever held one, forever, for a feed that no longer exists. Deleted here,
     so the first load after this build is the last one that ever sees it. */
  delete (st as Partial<State> & { apiKey?: unknown }).apiKey
  /* And the retired stake, for the same reason minus the urgency: no credential in it, but a
     number nothing reads is a number the next reader has to work out is dead. */
  delete (st as Partial<State> & { stake?: unknown }).stake
  st.subSort = (SUB_SORTS as readonly string[]).includes(st.subSort) ? st.subSort : 'recent'
  // the bell's silenced alerts, from before there was no bell: an old document sheds them here
  delete (st as Partial<State> & { dismissed?: unknown }).dismissed
  return st
}
