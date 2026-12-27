// npm test — Claude's Stash 8 tools against a real server: what they write has to come back through
// /api/sync the way every device sees it, and their refusals have to say what to do instead.
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { start, passwd } = await import('./index.ts')
const { createStash } = await import('./mcp.ts')

const root = mkdtempSync(join(tmpdir(), 'stash-mcp8-'))
writeFileSync(join(root, 'index.html'), '<!doctype html>hi')
const db = join(root, 'test.db')
const server = start({ port: 0, db, root })
await new Promise((ok) => server.on('listening', ok))
const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`
await passwd(db, 'leon', 'longenough')

const rpc = createStash({ url, user: 'leon', pass: 'longenough' })
const raw = async (name: string, args: unknown = {}) => ((await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })) as any).result
const call = async (name: string, args: unknown = {}) => { const r = await raw(name, args); assert.ok(!r.isError, r.content[0].text); return JSON.parse(r.content[0].text) }
const refuse = async (name: string, args: unknown) => { const r = await raw(name, args); assert.ok(r.isError, 'expected a refusal'); return r.content[0].text as string }

const hello: any = await rpc({ jsonrpc: '2.0', id: 0, method: 'initialize', params: {} })
assert.match(hello.result.instructions, /first line is the title/)
const list: any = await rpc({ jsonrpc: '2.0', id: 0, method: 'tools/list' })
assert.deepEqual(list.result.tools.map((t: { name: string }) => t.name), ['stash_read', 'stash_capture', 'stash_edit', 'stash_folders', 'stash_subs'])

// a folder, a note in it, and tasks added to it with dates written the way people say them
await call('stash_folders', { create: 'Work' })
const made = await call('stash_capture', { text: 'Plan\nthe first draft\nthe first draft', folder: 'Work' })
assert.equal(made.created.folder, 'Work')
await call('stash_capture', { into: 'Plan', text: 'call the bank @today\nold bill @2020-01-01' })
let note = await call('stash_read', { note: 'plan' }) // a part of the title is enough when only one note has it
assert.match(note.body, /\n\n- call the bank @\d{4}-\d{2}-\d{2}\n- old bill @2020-01-01\n$/)
assert.ok((await call('stash_read', { tasks: 'all' })).tasks.some((t: { text: string, due: string }) => t.text === 'old bill' && t.due === '2020-01-01'), 'a dated bullet is a task')
await call('stash_edit', { note: 'Plan', replace: { find: '- call', with: '- [ ] call' } })
await call('stash_edit', { note: 'Plan', replace: { find: '- old', with: '- [ ] old' } })

// search hands back the lines it matched
const found = await call('stash_read', { query: 'first draft' })
assert.equal(found.count, 1)
assert.deepEqual(found.notes[0].lines.map((l: { line: number }) => l.line), [3, 4])

// replace: exact, refuses to guess
assert.match(await refuse('stash_edit', { note: 'Plan', replace: { find: 'first draft', with: 'second' } }), /2 times/)
assert.match(await refuse('stash_edit', { note: 'Plan', replace: { find: 'zebra', with: 'x' } }), /not in/)
await call('stash_edit', { note: 'Plan', replace: { find: 'first draft', with: 'final draft', all: true } })
note = await call('stash_read', { note: 'Plan' })
assert.ok(!note.body.includes('first') && note.body.split('final draft').length === 3)

// Focus: late, now (due today or starred), and ticking takes a task off it
let focus = await call('stash_read', { focus: true })
assert.deepEqual(focus.late.map((t: { text: string }) => t.text), ['old bill'])
assert.deepEqual(focus.now.map((t: { text: string }) => t.text), ['call the bank'])
await call('stash_edit', { note: 'Plan', tick: 'bank', focus: true })
focus = await call('stash_read', { focus: true })
assert.deepEqual(focus.now.map((t: { text: string }) => t.text), ['Plan (the note itself)'])
assert.equal((await call('stash_read', { note: 'Plan' })).focus, true)
await call('stash_edit', { note: 'Plan', waiting: true })
assert.equal((await call('stash_read', { focus: true })).now.length, 0)
assert.equal((await call('stash_read', { waiting: true })).notes[0].title, 'Plan')
await call('stash_edit', { note: 'Plan', waiting: false })
await call('stash_edit', { note: 'Plan', done: true })
assert.equal((await call('stash_read', { focus: true })).now.length, 0)
assert.equal((await call('stash_read', { note: 'Plan' })).focus, true) // done keeps the star
await call('stash_edit', { note: 'Plan', done: false, focus: false })
assert.equal((await call('stash_read', { focus: true })).now.length, 0)

// the trash: listed with its days left, and a note comes back out of it
await call('stash_edit', { note: 'Plan', trash: true })
const trash = await call('stash_read', { trash: true })
assert.equal(trash.notes[0].title, 'Plan')
assert.equal(trash.notes[0].daysLeft, 14)
assert.equal((await call('stash_read', {})).count, 0)
await call('stash_edit', { note: trash.notes[0].id, trash: false })
assert.equal((await call('stash_read', {})).count, 1)

// subscriptions, and a refusal that names what exists
await call('stash_subs', { action: 'add', name: 'Fastmail', cost: 60, cycle: 'yearly' })
assert.equal((await call('stash_subs', {})).monthlyOut, 5)
assert.match(await refuse('stash_subs', { action: 'remove', name: 'Netflix' }), /Have: Fastmail/)
assert.match(await refuse('stash_capture', { text: 'x', folder: 'Nope' }), /Folders: Work/)

// everything Claude wrote is what a device pulls
const cookie = (await fetch(`${url}/api/login`, { method: 'POST', body: JSON.stringify({ user: 'leon', pass: 'longenough' }) })).headers.get('set-cookie')!.split(';')[0]
const pulled = await (await fetch(`${url}/api/sync?since=0`, { headers: { cookie } })).json() as { records: { kind: string }[] }
assert.deepEqual(pulled.records.map((r) => r.kind).sort(), ['folder', 'note', 'sub'])

// a waiting note without a folder is still in the Inbox, as the app's sidebar has it
await call('stash_capture', { text: 'Parked' })
await call('stash_edit', { note: 'Parked', waiting: true })
assert.ok((await call('stash_read', { inbox: true })).notes.some((n: { title: string }) => n.title === 'Parked'))
await call('stash_edit', { note: 'Parked', trash: true })

// a Claude key: made in Settings, works on /mcp with no password, and stops the moment it is revoked
const made8 = await (await fetch(`${url}/api/claude-key`, { method: 'POST', headers: { cookie, origin: url } })).json() as { token: string }
assert.match(made8.token, /^stk_[0-9a-f]{64}$/)
const viaKey = (tok: string) => fetch(`${url}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${tok}`, origin: url }, body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'stash_read', arguments: {} } }) })
const okKey = await viaKey(made8.token)
assert.equal(okKey.status, 200)
assert.equal(JSON.parse(((await okKey.json()) as any).result.content[0].text).count, 1)
assert.ok(((await (await fetch(`${url}/api/claude-key`, { headers: { cookie } })).json()) as any).key.used > 0)
const claudes = async () => ((await (await fetch(`${url}/api/sessions`, { headers: { cookie } })).json()) as any).sessions.filter((x: any) => x.device === 'Claude, over MCP').length
assert.ok(await claudes() > 0)
await fetch(`${url}/api/claude-key`, { method: 'DELETE', headers: { cookie, origin: url } })
assert.equal(await claudes(), 0)   // the key's sessions go with it, or Settings would say Claude came in by password
assert.equal((await viaKey(made8.token)).status, 401)
assert.equal((await viaKey('stk_' + '0'.repeat(64))).status, 401)

// once Stash 8 holds the account, an old Stash 7 client is told to reload instead of saving where nobody reads
const old = await fetch(`${url}/state`, { method: 'PUT', headers: { cookie, origin: url, 'if-match': '0' }, body: JSON.stringify({ state: { v: 1 } }) })
assert.equal(old.status, 410)

// two projects with an "ideas" each: the title alone is not enough, folder / title is
await call('stash_folders', { create: 'Kova', parent: 'Work' })
await call('stash_capture', { text: 'ideas', folder: 'Work' })
await call('stash_capture', { text: 'ideas', folder: 'Kova' })
assert.match(await refuse('stash_capture', { into: 'ideas', text: 'x' }), /matches 2 notes.*Work \/ Kova \/ ideas/)
assert.equal((await call('stash_capture', { into: 'kova/ideas', text: 'x' })).to, 'Work / Kova / ideas')
assert.equal((await call('stash_read', { query: 'ideas kova' })).notes[0].folder, 'Work / Kova')

// a link to one of them is its path, and follows when Claude renames the folder or moves the note
const linked = await call('stash_capture', { text: 'links\n[[Work / Kova / ideas]]' })
await call('stash_folders', { rename: 'Kova', to: 'Kova 2' })
assert.match((await call('stash_read', { note: linked.created.id })).body, /\[\[Work \/ Kova 2 \/ ideas\]\]/)
await call('stash_edit', { note: 'Kova 2/ideas', replace: { find: '# ideas', with: '# plans' } })
assert.match((await call('stash_read', { note: linked.created.id })).body, /\[\[plans\]\]/)

// signing out everywhere takes the Claude key with it
const k2 = (await (await fetch(`${url}/api/claude-key`, { method: 'POST', headers: { cookie, origin: url } })).json() as { token: string }).token
assert.equal((await viaKey(k2)).status, 200)
await fetch(`${url}/api/logout-all`, { method: 'POST', headers: { cookie, origin: url } })
assert.equal((await viaKey(k2)).status, 401)

// so does a password reset on the server's command line, while the server runs
const again = (await fetch(`${url}/api/login`, { method: 'POST', body: JSON.stringify({ user: 'leon', pass: 'longenough' }) })).headers.get('set-cookie')!.split(';')[0]
const k3 = (await (await fetch(`${url}/api/claude-key`, { method: 'POST', headers: { cookie: again, origin: url } })).json() as { token: string }).token
assert.equal((await viaKey(k3)).status, 200)
await passwd(db, 'leon', 'longenough2')
assert.equal((await viaKey(k3)).status, 401)

await server.stop?.()
server.close?.()
