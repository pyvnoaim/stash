// npm test — the Agents page: a step in words, who comes first, and what the wheel and the timeline show
import assert from 'node:assert/strict'
import { allSteps, costOf, inOrder, lasted, needYou, minutes, nowOf, roleOf, spans, stepText, tokens, type Session, type Used } from './agents.ts'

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

// the wheel: who does what
const role = (tool: string, what = '') => roleOf({ tool, what })
assert.deepEqual([role('Read'), role('Write'), role('Bash', 'Run the tests'), role('Bash', 'Read the page rules'), role('Bash', 'Fix the lint finding'), role('Bash', 'Run checks, then commit and push'), role('Bash')],
  ['explorer', 'builder', 'tester', 'explorer', 'builder', 'shipper', 'tester'])
assert.deepEqual([role('mcp__claude-in-chrome__computer'), role('mcp__stash__stash_read'), role('Agent'), role('AskUserQuestion')], ['researcher', 'operator', 'helper', 'planner'])
const M = 60_000, run = { ...s('kova', 'busy'), steps: [{ t: 0, tool: 'Read', what: '' }, { t: 70 * M, tool: 'Read', what: 'a' }, { t: 71 * M, tool: 'Read', what: 'b' }, { t: 72 * M, tool: 'Edit', what: 'c' }, { t: 90 * M, tool: 'Bash', what: 'Run it' }] }
assert.equal(nowOf(run), 'tester'); assert.equal(nowOf({ ...run, state: 'idle' }), null); assert.equal(nowOf({ ...run, state: 'waiting' }), 'planner')
assert.deepEqual(spans(run, 60 * M, 100 * M), [{ role: 'explorer', from: 70 * M, to: 72 * M }, { role: 'builder', from: 72 * M, to: 75 * M }, { role: 'tester', from: 90 * M, to: 100 * M }])
assert.equal(spans({ ...run, state: 'idle', since: 92 * M }, 60 * M, 100 * M).at(-1)!.to, 92 * M)                 // until it stopped
assert.equal(spans({ ...run, state: 'busy', since: 99 * M }, 60 * M, 100 * M).at(-1)!.to, 93 * M)                 // a new turn: the rest before it is no work
const by = minutes({ ...run, since: 80 * M }, 100.5 * M)   // minutes 41 to 100
assert.deepEqual([by.length, by[29], by[31], by[33], by[34], by[59]], [60, ['explorer'], ['builder'], ['builder'], [], ['tester']])
assert.deepEqual(minutes({ ...run, steps: Array.from({ length: 9 }, (_, i) => ({ t: 100 * M + i, tool: i % 2 ? 'Edit' : 'Read', what: '' })) }, 100.5 * M)[59], ['explorer', 'explorer', 'explorer', 'builder', 'builder', 'builder'])
assert.deepEqual(minutes({ ...run, state: 'idle', since: 90 * M + 59_000, steps: [{ t: 90 * M + 58_000, tool: 'Read', what: '' }] }, 100.5 * M).slice(49, 51), [['explorer'], []])   // done before the minute was: the next is a rest
const twice = { t: 1, tool: 'mcp__a__b', what: '' }
assert.equal(new Set(allSteps([{ ...run, steps: [twice, twice] }]).map((x) => x.key)).size, 2)
assert.deepEqual(allSteps([run, { ...s('stash', 'idle'), steps: [{ t: 80 * M, tool: 'Read', what: '' }] }]).slice(0, 2).map((x) => x.s.project), ['kova', 'stash'])
assert.equal(tokens([{ ...run, used: [u({ read: 91_200_000 })] }]), '91.2M'); assert.equal(tokens([{ ...run, used: [u({ output: 940_000 })] }]), '940K')

assert.equal(lasted(59_000), '59 s'); assert.equal(lasted(61 * 60_000), '1h 1m'); assert.equal(lasted(25 * 36e5), '1d 1h')
