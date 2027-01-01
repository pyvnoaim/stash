/* Tools in Settings against a pretend Mac app: what is switched off there, and put back. */
import { test } from 'node:test'
import assert from 'node:assert/strict'

const store = new Map<string, string>()
const app = { mode: 'quiet', n: { needs: true, done: 5, sound: true, denied: false, asks: true }, old: false, asking: false }
const postMessage = async (m: Record<string, unknown>) => {
  if (app.old) throw new Error('unknown op')
  if (m.op === 'writingMode') return (app.mode = (m.mode as string) ?? app.mode)
  if (m.op !== 'notify') return null
  for (const k of ['needs', 'done', 'asks'] as const) if (m[k] !== undefined) Object.assign(app.n, { [k]: m[k] })
  if (m.needs && app.asking) await new Promise(() => {})   // macOS asks, and nobody answers
  return JSON.stringify(app.n)
}
Object.assign(globalThis, {
  window: globalThis, webkit: { messageHandlers: { stash: { postMessage } } }, addEventListener: () => {}, document: { addEventListener: () => {}, visibilityState: 'visible' },
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) },
})
// the page's own timers (looking for an update) must not keep the test running
const { setTimeout: later, setInterval: every } = globalThis
Object.assign(globalThis, { setTimeout: (f: () => void, ms: number) => later(f, ms).unref(), setInterval: (f: () => void, ms: number) => every(f, ms).unref() })
const { setTool } = await import('./mac.ts')
const { getState } = await import('./store.ts')
const off = () => getState().ui.off ?? []

test('Writing and Agents stop in the Mac app and come back as they were', async () => {
  void setTool('writing', false); void setTool('writing', false)
  await setTool('agents', false)
  assert.deepEqual([off(), app.mode, app.n.needs, app.n.done, app.n.asks], [['writing', 'agents'], 'off', false, -1, false])
  await setTool('writing', true); await setTool('agents', true)
  assert.deepEqual([off(), app.mode, app.n.needs, app.n.done, app.n.asks], [[], 'quiet', true, 5, true])
})
test('how it stood is on disk before the app is changed', async () => {
  const before = { ...app.n, done: 7 }
  app.n = new Proxy(before, { set(t, k, v) { if (k === 'needs' && !v) assert.equal(JSON.parse(store.get('stash8-ui')!).was.agents.done, 7); return Reflect.set(t, k, v) } })
  await setTool('agents', false)
  assert.equal(app.n.needs, false)
})
test('a question from macOS holds up neither this switch nor the others', { timeout: 2000 }, async () => {
  app.asking = true
  await setTool('agents', true); await setTool('subs', false)
  assert.deepEqual(off(), ['subs'])
  app.asking = false
  await setTool('subs', true)
})
test('an app that cannot switch it off leaves the tool on', async () => {
  app.old = true
  await setTool('writing', false); await setTool('agents', false)
  assert.deepEqual(off(), [])
})
