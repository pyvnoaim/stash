/* The Agents page's words and order (src/app8/agents.tsx). The sessions come from the Mac app (Stash.swift, Sessions). */

export type Step = { t: number, tool: string, what: string }
export type Helper = { id: string, type: string, what: string }
export type Session = { id: string, project: string, name: string, state: 'busy' | 'waiting' | 'idle', since: number, steps: Step[], helpers: Helper[], used: Used[], ask?: string }
/** Tokens at one price. `long`: a prompt over 100,000 tokens; `us`: US-only processing. */
export type Used = { model: string, fast: boolean, long: boolean, us: boolean, input: number, output: number, read: number, write5m: number, write1h: number }

/* Dollars per million tokens: in, out, and a cache read. Writing the cache is 1.25 (five minutes) or 2 (an hour) times
   the price in, fast mode twice everything, US-only 1.1 times. From platform.claude.com/docs/en/about-claude/pricing,
   27 December 2026. A model that is not here gets no cost rather than a wrong one. */
const PRICES: Record<string, [input: number, output: number, read: number]> = {
  'claude-fable-5-2': [8, 40, 0.2], 'claude-fable-5-1': [10, 50, 0.25], 'claude-fable-5': [10, 50, 1],
  'claude-opus-5-6': [4, 20, 0.2], 'claude-opus-5-5': [4, 20, 0.2], 'claude-opus-5': [5, 25, 0.5],
  'claude-opus-4-8': [5, 25, 0.5], 'claude-opus-4-7': [5, 25, 0.5], 'claude-opus-4-6': [5, 25, 0.5], 'claude-opus-4-5': [5, 25, 0.5],
  'claude-sonnet-5-6': [2, 10, 0.1], 'claude-sonnet-5-5': [2, 10, 0.1], 'claude-sonnet-5': [2, 10, 0.2], 'claude-sonnet-4-6': [3, 15, 0.3],
  'claude-haiku-5-5': [0.1, 0.5, 0.01], 'claude-haiku-5-5 long': [0.5, 2.5, 0.05], 'claude-haiku-4-5': [1, 5, 0.1],
}
const FAST = new Set(['claude-fable-5-2', 'claude-opus-5-6', 'claude-opus-5-5', 'claude-opus-5'])
/** What the tokens would cost at API prices, web searches aside; null when a price is not known. */
export function costOf(used: Used[]): number | null {
  let sum = 0
  for (const u of used) {
    const model = u.model.replace(/-\d{8}$/, ''), p = (u.long && PRICES[model + ' long']) || PRICES[model]
    if (!p || (u.fast && !FAST.has(model))) return null
    sum += (u.input * p[0] + u.output * p[1] + u.read * p[2] + u.write5m * p[0] * 1.25 + u.write1h * p[0] * 2) * (u.fast ? 2 : 1) * (u.us ? 1.1 : 1)
  }
  return sum / 1e6
}

const VERBS: Record<string, [alone: string, on: string]> = {
  Read: ['Read a file', 'Read'], Edit: ['Edited a file', 'Edited'], Write: ['Wrote a file', 'Wrote'], NotebookEdit: ['Edited a notebook', 'Edited'],
  Bash: ['Ran a command', ''], Agent: ['Sent a helper', 'Helper:'], Task: ['Sent a helper', 'Helper:'], Skill: ['Used a skill', 'Skill:'],
  Grep: ['Searched the code', ''], Glob: ['Looked for files', ''], WebSearch: ['Searched the web', ''], WebFetch: ['Read a web page', ''],
  AskUserQuestion: ['Asked you a question', ''], ExitPlanMode: ['Showed you a plan', ''], ToolSearch: ['Looked for a tool', ''],
}
/** A step in plain words: "Edited app.tsx", or the label Claude gave its command. */
export function stepText({ tool, what }: Pick<Step, 'tool' | 'what'>): string {
  const v = VERBS[tool]
  if (v) return what ? `${v[1]} ${what}`.trim() : v[0]
  // a connected tool: mcp__claude-in-chrome__read_page
  const [, server, name] = tool.match(/^mcp__(.+?)__(.+)$/) ?? []
  return server ? `${server.replace(/^plugin_|^claude_ai_/, '').replaceAll('_', ' ')}: ${name.replaceAll('_', ' ')}` : tool
}

const RANK = { waiting: 0, busy: 1, idle: 2 }
/** Who needs you first, then who works, then who is done; within each by project, so cards do not jump about. */
export const inOrder = (list: Session[]) => [...list].sort((a, b) => RANK[a.state] - RANK[b.state] || a.project.localeCompare(b.project) || a.id.localeCompare(b.id))
export const needYou = (list: Session[]) => list.filter((s) => s.state === 'waiting').length

/** The eight of the wheel: who does a step, by its tool, and for a command by the words of its label. */
export const ROLES = ['explorer', 'planner', 'builder', 'tester', 'researcher', 'operator', 'helper', 'shipper'] as const
export type Role = (typeof ROLES)[number]
const DOES: Record<string, Role> = {
  Read: 'explorer', Grep: 'explorer', Glob: 'explorer', ToolSearch: 'explorer', LSP: 'explorer', Edit: 'builder', Write: 'builder', NotebookEdit: 'builder',
  AskUserQuestion: 'planner', ExitPlanMode: 'planner', EnterPlanMode: 'planner', TodoWrite: 'planner', TaskCreate: 'planner', TaskUpdate: 'planner',
  WebSearch: 'researcher', WebFetch: 'researcher', Agent: 'helper', Task: 'helper', Workflow: 'helper',
}
export function roleOf({ tool, what }: Pick<Step, 'tool' | 'what'>): Role {
  if (tool !== 'Bash') return DOES[tool] ?? (/chrome|browser/i.test(tool) ? 'researcher' : 'operator')
  const w = what.toLowerCase()
  return /\b(push|commit|deploy|release|publish|pull request)/.test(w) ? 'shipper'
    : /^(read|look|find|see|list|search|show|inspect|locate|get|view|print)\b/.test(w) ? 'explorer'
    : /^(add|fix|build|write|change|replace|remove|update|move|make|create|rename|apply|install|set|draw)\b/.test(w) ? 'builder' : 'tester'
}

/** What a session is doing now: its newest step's role while it works, the planner while it asks. */
export const nowOf = (s: Session): Role | null => (s.state === 'waiting' ? 'planner' : s.state === 'busy' && s.steps.length ? roleOf(s.steps[s.steps.length - 1]) : null)

export type Did = Step & { s: Session, role: Role, key: string }
/** Every step of these sessions, newest first. Two calls in one message are alike to the letter, so a key counts them. */
export const allSteps = (list: Session[]): Did[] => list.flatMap((s) => {
  const seen = new Map<string, number>()
  return s.steps.map((x) => {
    const k = `${s.id} ${x.t} ${x.tool} ${x.what}`, n = seen.get(k) ?? 0
    seen.set(k, n + 1)
    return { ...x, s, role: roleOf(x), key: `${k} ${n}` }
  })
}).sort((a, b) => b.t - a.t)

export type Span = { role: Role, from: number, to: number }
/** A session's steps as bars on a line, each until the next one: at most three minutes, since what comes after may be a
 *  rest. The newest runs up to now while its turn goes on, else until the session stopped. */
export function spans(s: Session, start: number, now: number): Span[] {
  const out: Span[] = []
  s.steps.forEach((x, i) => {
    if (!x.t) return
    const next = s.steps[i + 1]?.t, on = s.state === 'busy' && x.t >= s.since   // not a step of the turn before
    const end = next === undefined && on ? now : Math.min(next ?? (s.since > x.t ? s.since : x.t), x.t + 180_000)
    const to = Math.min(now, end)
    if (to <= start) return
    const role = roleOf(x), from = Math.max(start, x.t), last = out.at(-1)
    if (last && last.role === role && from - last.to < 2000) last.to = Math.max(last.to, to)
    else out.push({ role, from, to })
  })
  return out
}
/** The last hour by the minute, oldest first: a role for each step begun in it, at most `most`, alike ones together. A minute
 *  inside a longer step has that step's one; a rest has none. */
export function minutes(s: Session, now: number, most = 6): Role[][] {
  const first = Math.floor(now / 60_000) - 59, out: Role[][] = Array.from({ length: 60 }, () => [])
  for (const x of s.steps) out[Math.floor(x.t / 60_000) - first]?.push(roleOf(x))
  for (const x of spans(s, first * 60_000, now)) for (let m = Math.floor(x.from / 60_000) - first; m <= Math.floor((x.to - 1) / 60_000) - first; m++) if (out[m] && !out[m].length) out[m].push(x.role)
  return out.map((r) => r.slice(-most).sort((a, b) => ROLES.indexOf(a) - ROLES.indexOf(b)))
}

/** Tokens in short: 940K, 91.2M. */
export function tokens(list: Session[]): string {
  const n = list.reduce((a, s) => a + s.used.reduce((b, u) => b + u.input + u.output + u.read + u.write5m + u.write1h, 0), 0)
  return n >= 1e6 ? `${(n / 1e6).toFixed(n < 1e8 ? 1 : 0)}M` : `${Math.round(n / 1000)}K`
}

export function lasted(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000)), m = Math.floor(s / 60), h = Math.floor(m / 60)
  return h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : h ? `${h}h ${m % 60}m` : m ? `${m} min` : `${s} s`
}
