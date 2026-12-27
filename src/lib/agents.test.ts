// npm test — the Agents page: a step in words, who comes first, and which creature a project gets
import assert from 'node:assert/strict'
import { costOf, inOrder, lasted, looks, needYou, stepText, type Session, type Used } from './agents.ts'

assert.equal(stepText({ tool: 'Edit', what: 'app.tsx' }), 'Edited app.tsx')
assert.equal(stepText({ tool: 'Bash', what: 'Run the tests' }), 'Run the tests')
assert.equal(stepText({ tool: 'Bash', what: '' }), 'Ran a command')
assert.equal(stepText({ tool: 'mcp__claude-in-chrome__read_page', what: '' }), 'claude-in-chrome: read page')
assert.equal(stepText({ tool: 'mcp__claude_ai_Claude_Docs__batch', what: '' }), 'Claude Docs: batch')
assert.equal(stepText({ tool: 'SomethingNew', what: '' }), 'SomethingNew')

const s = (project: string, state: Session['state']): Session => ({ id: project + state, project, name: '', state, since: 0, steps: [], helpers: [], used: [] })
const all = [s('stash', 'idle'), s('stash', 'busy'), s('kova', 'busy'), s('zed', 'waiting')]
assert.deepEqual(inOrder(all).map((x) => x.id), ['zedwaiting', 'kovabusy', 'stashbusy', 'stashidle'])
assert.equal(needYou(all), 1)

// cost: a whole session of 27 December 2026, worked out by hand
const u = (p: Partial<Used>): Used => ({ model: 'claude-opus-5-6', fast: false, long: false, us: false, input: 0, output: 0, read: 0, write5m: 0, write1h: 0, ...p })
assert.equal(costOf([u({ input: 804, output: 622_936, read: 84_840_451, write5m: 1_502_039, write1h: 2_710_526 })])!.toFixed(2), '58.62')
assert.equal(costOf([u({ output: 1e6 }), u({ output: 1e6, fast: true })]), 60)
assert.equal(costOf([u({ model: 'claude-haiku-5-5-20261001', output: 1e6 }), u({ model: 'claude-haiku-5-5', output: 1e6, long: true })]), 3)
assert.equal(costOf([u({ output: 1e6 }), u({ model: 'claude-next', output: 1 })]), null)
assert.equal(costOf([]), 0)

const names = Array.from({ length: 8 }, (_, i) => `p${i}`)
assert.equal(new Set(looks(names, 8).values()).size, 8)
assert.equal(looks([...names, 'more'], 8).size, 9)                 // more projects than creatures still ends
assert.equal(lasted(59_000), '59 s'); assert.equal(lasted(61 * 60_000), '1h 1m'); assert.equal(lasted(25 * 36e5), '1d 1h')
