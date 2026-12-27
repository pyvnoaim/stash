/* The Agents page's words and order (src/app8/agents.tsx). The sessions come from the Mac app (Stash.swift, Sessions). */

export type Step = { t: number, tool: string, what: string }
export type Helper = { id: string, type: string, what: string }
export type Session = { id: string, project: string, name: string, state: 'busy' | 'waiting' | 'idle', since: number, steps: Step[], helpers: Helper[], used: Used[] }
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

/** Each project keeps its creature; two open at once never share one while there are enough. */
export function looks(projects: string[], n: number): Map<string, number> {
  const out = new Map<string, number>(), taken = new Set<number>()
  for (const p of [...new Set(projects)].sort()) {
    let i = [...p].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % n
    while (taken.has(i) && taken.size < n) i = (i + 1) % n
    taken.add(i); out.set(p, i)
  }
  return out
}

export function lasted(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000)), m = Math.floor(s / 60), h = Math.floor(m / 60)
  return h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : h ? `${h}h ${m % 60}m` : m ? `${m} min` : `${s} s`
}
