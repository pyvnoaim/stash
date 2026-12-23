/**
 * Stash over MCP: Claude's way into the notes, through the same /api/sync every device uses (the
 * tools themselves are in mcp8.ts). Signs in with a Claude key (the hosted /mcp route mints the
 * session) or, run on its own over stdio, with a name and password:
 *
 *   STASH_URL=https://stash.example STASH_USER=leon STASH_PASS=… \
 *     node --experimental-strip-types server/mcp.ts
 */
import { realpathSync } from 'node:fs'
import { tools8 } from './mcp8.ts'

const UA = 'stash-mcp'   // names this client in the sessions list, so it can be revoked on sight

/** The stdio server's configuration, read when first needed rather than at import — index.ts
 *  imports this module for the factory alone, in a process where these variables are nobody's. */
const envCfg = () => ({
  url: (process.env.STASH_URL ?? 'http://localhost:8787').replace(/\/+$/, ''),
  user: (process.env.STASH_USER ?? '').trim().toLowerCase(),
  pass: process.env.STASH_PASS ?? '',
})

/* ---------- the session ---------- */

/**
 * Everything one signed-in caller needs, closed over their own credentials: the stdio server is
 * one of these built from the environment, and the hosted /mcp route builds one per user. The
 * session cookie lives here; the document is pulled fresh on every call.
 */
export function createStash({ url, user, pass, via, session }: { url: string, user: string, pass: string, via?: string, /** a Claude key's way in: the server mints the session, no password involved */ session?: () => string }) {

let cookie = ''

/* One sign-in at a time. A client sending six tools in one turn on a cold context, or after the
   session idled out, would otherwise post six logins at once: six session rows, and a burst that
   walks straight into the login limiter. Everyone waiting shares the one in flight. */
let signingIn: Promise<void> | undefined
const login = () => (signingIn ??= signIn().finally(() => { signingIn = undefined }))

async function signIn() {
  if (session) { cookie = `stash_s=${session()}`; return }
  if (!user || !pass) throw new Error('STASH_USER and STASH_PASS are not set')
  const r = await fetch(`${url}/api/login`, {
    // `via`: the address the hosted /mcp route was called from, for the server's login limiter
    method: 'POST', headers: { 'user-agent': UA, ...(via && { 'x-real-ip': via }) }, body: JSON.stringify({ user, pass }),
  })
  const j: any = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(`login to ${url} failed: ${j.error ?? r.status}`)
  // node's fetch keeps no cookie jar, so the session is a captured header we hand back each time
  cookie = (r.headers.getSetCookie?.() ?? [r.headers.get('set-cookie') ?? ''])
    .filter(Boolean).map((c) => c.split(';')[0]).join('; ')
  if (!cookie) throw new Error('login returned no session')
}

/** One retry on a 401 and no more: a session that ran out is worth a fresh login, a wrong
 *  password is not worth hammering the server's rate limiter with. */
async function api(path: string, init: RequestInit = {}) {
  if (!cookie) await login()
  const go = () => fetch(url + path, { ...init, headers: { 'user-agent': UA, cookie, ...init.headers } })
  const sent = cookie
  const r = await go()
  if (r.status !== 401) return r
  // another call may already have signed in again while this one was out
  if (cookie === sent) { cookie = ''; await login() }
  return go()
}

/* ---------- the tools ---------- */

/** The revision this server actually implements — the handshake one, which 2026-07-28 still keeps
 *  a documented fallback for. Moving up means `server/discover`, per-request `_meta` versions and
 *  `resultType` on every result, so it is a number that changes with the code, not ahead of it. */
const PROTOCOL = '2025-06-18'

const INSTRUCTIONS8 = [
  "Stash is the user's notes. Each note is markdown: its first line is the title (`# Title`), `#tag` anywhere tags it, and `- [ ] task` lines are tasks.",
  'A date after a task (or a note\'s own `due`) is written `@2026-12-04`; `@friday`, `@tomorrow` and `@today` are turned into dates for you. A note is the task: a star (`focus`) or a date puts it in Focus, which stash_read { focus: true } lists as late, now and upcoming; the app itself has no Focus page. stash_edit { done: true } finishes one, { waiting: true } parks it while it waits on someone. A note with no folder is in the Inbox.',
  'Find before you change: stash_read { query } shows the matching lines; stash_read { note } gives the full text.',
  'Change as little as possible: stash_edit { replace: { find, with } } for a phrase, { tick } for a task, { append } to add. Only send `body` to rewrite a whole note.',
  'Deleting moves a note to the trash for 14 days (stash_read { trash: true } lists it, stash_edit { trash: false } restores it).',
].join('\n')

/** Reads nothing of yours can be lost to — the shape a client needs to know it may call this one
 *  without asking. The default is the opposite, so only the tools that carry it are safe. */
const active: Record<string, { description: string, schema: any, annotations?: Record<string, boolean | string>, run: (a: any) => Promise<unknown> }> = tools8(api)

return async function rpc(m: any): Promise<any> {
  const id = m?.id
  const reply = (result: unknown) => ({ jsonrpc: '2.0', id, result })
  try {
    switch (m?.method) {
      case 'initialize':
        return reply({
          /* The one we actually speak, whatever was asked for. It used to echo the client's own
             version back under a comment saying every revision so far agreed on the calls below —
             which stopped being true at 2026-07-28: negotiation moved into a per-request `_meta`
             key, results grew a `resultType`, and `server/discover` became a call a server MUST
             answer. Echoing meant telling a client asking for that revision "yes" and then
             answering none of it. Naming this one is what lets a client fall back to the
             handshake the spec still keeps for exactly this. */
          protocolVersion: PROTOCOL,
          capabilities: { tools: {} },
          serverInfo: { name: 'stash', version: '8' },
          // read once per session, before any tool: what a note is, so the first call is the right one
          instructions: INSTRUCTIONS8,
        })
      case 'ping':
        return reply({})
      case 'tools/list':
        return reply({
          tools: Object.entries(active).map(([name, t]) => ({
            name, description: t.description, inputSchema: t.schema,
            ...(t.annotations && { annotations: t.annotations }),
          })),
        })
      case 'tools/call': {
        const t = active[m.params?.name]
        if (!t) throw new Error(`no such tool: ${m.params?.name}`)
        const out = await t.run(m.params?.arguments ?? {})
        return reply({ content: [{ type: 'text', text: JSON.stringify(out) }] })
      }
      default:
        // a notification (no id) is not answered at all, which is what the spec asks for
        return id === undefined ? null : { jsonrpc: '2.0', id, error: { code: -32601, message: `no such method: ${m?.method}` } }
    }
  } catch (e) {
    const text = String((e as Error)?.message ?? e)   // a thrown non-Error still has to say something
    // a tool that threw is a result the model should see and can act on, not a protocol error
    return m?.method === 'tools/call'
      ? reply({ content: [{ type: 'text', text }], isError: true })
      : { jsonrpc: '2.0', id, error: { code: -32603, message: text } }
  }
}
}

/* ---------- MCP over stdio: newline-delimited JSON-RPC, no framing and no SDK ---------- */

/** The environment's own context — what the stdio loop runs and what the test imports. Built on
 *  the first call, not at import: the test sets the variables after this module is already loaded. */
let envRpc: ReturnType<typeof createStash> | null = null
export const rpc = (m: any) => (envRpc ??= createStash(envCfg()))(m)

const say = (msg: unknown) => process.stdout.write(JSON.stringify(msg) + '\n')

/* Only when run as the server — importing this file (the test does) must not eat stdin. Through
   realpath on the way past, because `import.meta.filename` already is one: on macOS a repo under
   /tmp is really /private/tmp, and comparing the two raw would leave the server reading nothing
   and the client waiting forever for a handshake. */
const isMain = (() => {
  try { return !!process.argv[1] && realpathSync(process.argv[1]) === import.meta.filename } catch { return false }
})()

if (isMain) {
  /* The password crosses this wire on the first call. Localhost is the dev server and its own
     business; anything else on plain http is a credential in the clear, which is worth saying out
     loud rather than refusing — a LAN behind a tunnel is a real setup and this cannot tell. */
  const { url } = envCfg()
  if (/^http:\/\//.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(url)) {
    process.stderr.write(`stash-mcp: STASH_URL is plain http — the password crosses ${url} in the clear\n`)
  }
  const inflight = new Set<Promise<unknown>>()
  let buf = ''
  process.stdin.setEncoding('utf8').on('data', (chunk: string) => {
    buf += chunk
    for (let nl = buf.indexOf('\n'); nl >= 0; nl = buf.indexOf('\n')) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (!line) continue
      let msg: any
      try { msg = JSON.parse(line) } catch {
        say({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } })
        continue
      }
      // deliberately not awaited: two calls in flight is the client's business, not ours — the
      // set is only so a shutdown can wait for the answers it already owes
      const answered = rpc(msg).then((out) => { if (out) say(out) }).finally(() => inflight.delete(answered))
      inflight.add(answered)
    }
  })
  // stdin closing is how a client says it is done, but a call already in the air still has an
  // answer owed to it — piping a line in to see what comes back is otherwise a race the pipe loses
  /* stdin closing is how a client says it is done, and an answer already owed is still owed.
     Waiting on the tool queue instead was the near miss: the queue settles a couple of microtasks
     before the reply is written, so a piped line — the way you'd smoke-test this by hand — got the
     exit and never the answer. */
  process.stdin.on('end', () => { Promise.allSettled([...inflight]).then(() => process.exit(0)) })
}
