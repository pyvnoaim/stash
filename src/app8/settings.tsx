/* Settings: what this is and how it stands, then the choices. The Mac app's own are only there inside it. */
import { useEffect, useRef, useState } from 'react'
import { askApp, atLogin, menuBar, flagAgain, mac, nevers, notifying, restartApp, setTool, writingMode, type Notify, type WritingMode } from './mac.ts'
import { useHasBots } from './bots.tsx'
import { Check } from 'lucide-react'
import { slides } from './motion.ts'
import { ago, flushDoc, getState, importDoc, live, readBackup, reload, setUi, titleOf, toast, type Doc, type State, type Tool } from './store.ts'
import { sending, unsent } from './sync.ts'

/** A button for what cannot be taken back: the first click asks, a second within four seconds does it. */
export function Sure({ label, ask, del, act }: { label: string, ask: string, del?: boolean, act: () => void }) {
  const [on, setOn] = useState(false)
  useEffect(() => { if (!on) return; const t = setTimeout(() => setOn(false), 4000); return () => clearTimeout(t) }, [on])
  return <button type="button" className={'btn' + (del || on ? ' del' : '')} onClick={() => { setOn(!on); if (on) act() }}>{on ? ask : label}</button>
}
const Switch = ({ label, on, set }: { label: string, on: boolean, set: (on: boolean) => void }) => <button type="button" role="switch" aria-label={label} aria-checked={on} className="switch" onClick={() => set(!on)} />
function Seg<T extends string | number | null>({ label, at, of, set }: { label: string, at: T, of: [T, string][], set: (v: T) => void }) {
  return (
    <div ref={slides} className="seg" role="group" aria-label={label}>
      {of.map(([v, text]) => <button key={text} type="button" aria-pressed={at === v} className={at === v ? 'on' : ''} onClick={() => set(v)}>{text}</button>)}
    </div>
  )
}
const Row = ({ name, small, children }: { name: React.ReactNode, small?: React.ReactNode, children?: React.ReactNode }) => <div className="srow"><div className="lbl">{name}{small && <small>{small}</small>}</div>{children}</div>

export function SettingsSheet({ s }: { s: State }) {
  // a new password ends the Claude key too, so its row asks again
  const [keys, setKeys] = useState(0)
  const has = (t: Tool) => !s.ui.off?.includes(t)
  return (
    <section className="sheet" aria-label="Settings"><div className="sheet-scroll scroll">
      <div className="set">
        <Me s={s} />
        <section>
          <h2>Appearance</h2>
          <div className="group">
            <div className="looks" role="group" aria-label="Theme">
              {(['system', 'light', 'dark'] as const).map((t) => (
                <button key={t} type="button" aria-pressed={s.ui.theme === t} onClick={() => setUi({ theme: t })}>
                  <span className="look" aria-hidden="true"><span>{(t === 'system' ? ['light', 'dark'] : [t]).map((x) => <i key={x} data-theme={x}><b><u /><u /><u /></b><b><u /><u /><u /></b></i>)}</span></span>
                  {t[0].toUpperCase() + t.slice(1)}
                </button>
              ))}
            </div>
            <Row name="Text size" small="In your notes."><Seg label="Text size" at={s.ui.text ?? 'normal'} of={[['small', 'Small'], ['normal', 'Normal'], ['large', 'Large']]} set={(text) => setUi({ text })} /></Row>
            <div className="sample" aria-hidden="true"><div>
              <h3>Weekend</h3>
              <p>Repot the big plant and call about the bike.</p>
              <p><span className="chk" />Buy soil</p>
            </div></div>
          </div>
        </section>
        <Tools s={s} has={has} />
        {mac ? <><ThisMac writing={has('writing')} />{has('agents') && <Agents cost={s.ui.cost !== false} />}</> : /Macintosh/.test(navigator.userAgent) && !navigator.maxTouchPoints && (
          <section>
            <h2>This Mac</h2>
            <div className="group"><Row name="Stash for Mac" small="Adds the Clipboard, Writing and Agents. It updates itself."><a className="btn" href="/Stash.zip" download>Download</a></Row></div>
          </section>
        )}
        <ClaudeKey key={keys} />
        <Account changed={() => setKeys((k) => k + 1)} />
        <Backup s={s} />
      </div>
    </div></section>
  )
}

/** The site's version and the Mac app's, and the one thing to do about them, if any. */
function Me({ s }: { s: State }) {
  const app = s.app
  const [old, setOld] = useState(false)   // an app from before 8.24 answers nothing
  useEffect(() => { if (mac) void askApp(true).then((a) => setOld(!a)) }, [])
  const how = app?.ready ? `Stash ${app.ready} is ready. Restart to use it.`
    : s.update === 'new' ? 'A newer version is ready.'
    : s.update === 'app' ? 'A newer version is being installed. This takes a moment.'
    : old && !app ? 'The Mac app is an old one. Restart to get the newest.'
    : app?.problem === 'place' ? 'An update could not be put in place. Move Stash to the Applications folder and open it there.'
    : app?.problem === 'bad' ? 'An update did not pass its check, so it was not installed. Stash tries again on its own.'
    : app?.problem === 'offline' ? 'The server did not answer. Stash tries again on its own.'
    : s.update === 'current' ? 'Up to date. It updates on its own.' : 'It updates on its own.'
  return (
    <header className="me">
      <img src="/icon-192.png" alt="" />
      <div className="lbl"><h1>Settings</h1><p>Stash {__BUILD__}{app?.version && `, Mac app ${app.version}`}</p><p role="status">{how}</p></div>
      {app?.ready || (old && !app && s.update !== 'new') ? <button type="button" className="btn" onClick={restartApp}>Restart</button> : s.update === 'new' && <button type="button" className="btn" onClick={reload}>Reload</button>}
    </header>
  )
}

/** Off takes a tool out of the sidebar on this device, and stops what it does on this Mac; nothing it kept is deleted. */
function Tools({ s, has }: { s: State, has: (t: Tool) => boolean }) {
  const bots = useHasBots(s.auth)
  const row = (t: Tool, name: string, small: string) => <Row name={name} small={small}><Switch label={name} on={has(t)} set={(on) => void setTool(t, on)} /></Row>
  return (
    <section>
      <h2>Tools</h2>
      <div className="group">
        {mac && row('writing', 'Writing', 'Off also stops checking English while you type. ⌥⌘E still checks.')}
        {mac && row('agents', 'Agents', 'Off also stops its notifications. The menu bar has its own switch.')}
        {bots && row('bots', 'Bot', 'Off only hides it here. Rider keeps trading; Pause is on its page.')}
        {row('subs', 'Subscriptions', 'Off only hides them here. The list is kept.')}
      </div>
    </section>
  )
}

function ThisMac({ writing }: { writing: boolean }) {
  const [login, setLogin] = useState<Awaited<ReturnType<typeof atLogin>>>(null)
  const [english, setEnglish] = useState<WritingMode | null>(null)
  const [never, setNever] = useState<string[]>([])
  const [open, setOpen] = useState(false)
  const [bar, setBar] = useState<boolean | null>(null)
  useEffect(() => { void menuBar().then(setBar); void atLogin().then(setLogin) }, [])
  // again when Writing is switched back on, which puts its mode back
  useEffect(() => { if (writing) { void writingMode().then(setEnglish); void nevers().then(setNever) } }, [writing])
  return (
    <section>
      <h2>This Mac</h2>
      <div className="group">
        {login && <Row name="Open at login" small={login === 'ask' ? 'macOS wants you to allow it: System Settings, General, Login Items.' : 'In the background, without its window. The Clipboard, Writing and notifications work only while Stash is open.'}>
          <Switch label="Open at login" on={login !== 'off'} set={(on) => void atLogin(on).then((v) => { setLogin(v ?? login); if (on && v === 'off') toast('macOS did not allow it') })} /></Row>}
        {bar !== null && <Row name="Show in the menu bar" small="The S at the top of the screen: which Claude sessions work or need you, and a quick note from any app."><Switch label="Show in the menu bar" on={bar} set={(on) => void menuBar(on).then((v) => setBar(v ?? bar))} /></Row>}
        {writing && <Row name="Check English while typing" small="Quiet only keeps mistakes for the Writing page. On also underlines them, in any app and in your notes. ⌥⌘E checks either way.">
          <Seg label="Check English while typing" at={english} of={[['off', 'Off'], ['quiet', 'Quiet'], ['on', 'On']]} set={(v) => v && void writingMode(v).then(setEnglish)} /></Row>}
        {writing && never.length > 0 && <Row name="Not a mistake" small={`${never.length === 1 ? 'One thing' : `${never.length} things`} you told Stash not to flag.`}><button type="button" className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show'}</button></Row>}
        {writing && open && never.map((k) => <Row key={k} name={k.replace('→', ' → ')}><button type="button" className="btn" onClick={() => { setNever(never.filter((x) => x !== k)); void flagAgain(k) }}>Flag again</button></Row>)}
      </div>
    </section>
  )
}

/** An app from before the Agents page shows nothing here. */
function Agents({ cost }: { cost: boolean }) {
  const [n, setN] = useState<Notify | null>(null)
  useEffect(() => { void notifying().then(setN) }, [])
  if (!n) return null
  const set = (p: Parameters<typeof notifying>[0]) => void notifying(p).then((v) => v && setN(v))
  return (
    <section>
      <h2>Agents</h2>
      <div className="group">
        {n.denied && <Row name="Notifications are off for Stash" small="Allow them in System Settings, under Notifications, or none of these is shown." />}
        <Row name="Notify when a session needs you" small="A question or a permission, unless its window is in front."><Switch label="Notify when a session needs you" on={n.needs} set={(needs) => set({ needs })} /></Row>
        {n.needs && <Row name="With a sound"><Switch label="With a sound" on={n.sound} set={(sound) => set({ sound })} /></Row>}
        {n.needs && n.asks !== undefined && <Row name="Allow and Deny on the notification" small="Adds a hook to Claude Code's settings. File changes and long commands can only be denied there."><Switch label="Allow and Deny on the notification" on={n.asks} set={(asks) => void notifying({ asks }).then((v) => { if (!v) return; setN(v); if (v.asks !== asks) toast("Claude Code's settings could not be changed") })} /></Row>}
        <Row name="Notify when a session is done" small="Only after it worked this long, or always. No sound."><Seg label="Notify when a session is done" at={n.done} of={[[-1, 'Never'], [5, '5 min'], [1, '1 min'], [0, 'Always']]} set={(done) => set({ done })} /></Row>
        <Row name="Show cost" small="What the tokens would cost at API prices. On a plan you pay the plan."><Switch label="Show cost" on={cost} set={(v) => setUi({ cost: v })} /></Row>
      </div>
    </section>
  )
}

/** A key just for Claude: shown once when made, replaceable, revocable, never your password. */
function ClaudeKey() {
  const [key, setKey] = useState<{ created: number, used: number | null } | null | undefined>(undefined)
  const [token, setToken] = useState<string | null>(null)
  const api = (method: string) => fetch('/api/claude-key', { method, credentials: 'same-origin' }).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json() })
  const failed = () => toast('The server did not answer, so the key is as it was.')
  // Claude Code can also be set up with the password itself: then there is no key, but a session of its own
  const [byPassword, setByPassword] = useState(false)
  useEffect(() => {
    void api('GET').then((j) => setKey(j.key)).catch(() => {})
    void fetch('/api/sessions', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)).then((j) => setByPassword(!!j?.sessions?.some((o: { device: string | null }) => o.device === 'Claude, over MCP'))).catch(() => {})
  }, [])
  // the key stays covered, so a screenshot does not give it away; only where copying fails is it shown, to be copied by hand
  const [copied, setCopied] = useState<boolean | null>(null)
  useEffect(() => { if (!copied) return; const t = setTimeout(() => setCopied(null), 2500); return () => clearTimeout(t) }, [copied])
  if (key === undefined) return null
  const make = () => void api('POST').then((j) => { setToken(j.token); setKey(j.key) }).catch(failed)
  const cmd = token && `claude mcp remove -s local stash; claude mcp remove -s user stash; claude mcp add -s user --transport http stash ${location.origin}/mcp --header "Authorization: Bearer ${token}"`
  const copy = async () => { try { await navigator.clipboard.writeText(cmd!); setCopied(true) } catch { setCopied(false) } }
  const when = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
  return (
    <section>
      <h2>Claude</h2>
      <div className="group">
        {cmd ? (
          <div className="srow" style={{ flexWrap: 'wrap' }}>
            <div className="lbl">Your new Claude key<small>Run this once in a terminal, in the project where you added Stash before, if you did. Copy it before you leave this page; there is no second look at the key.</small></div>
            <code className={copied === false ? 'cmd' : 'cmd covered'} onClick={copied === false ? (e) => getSelection()?.selectAllChildren(e.currentTarget) : undefined}>{copied === false ? cmd : cmd.replace(token!, 'stk_' + '•'.repeat(12))}</code>
            <button type="button" className="btn primary" style={{ height: 32, marginTop: 0 }} onClick={() => void copy()}>{copied ? <span className="did"><Check size={15} strokeWidth={2.6} aria-hidden="true" />Copied</span> : 'Copy'}</button>
            <p role="status" className="cmd-say">{copied ? 'Now paste it into a terminal and press Enter.' : copied === false ? 'Copying did not work. Click the command to select it, then press ⌘C.' : ''}</p>
          </div>
        ) : (
          <div className="srow">
            <div className="lbl">{key ? 'Claude Code' : byPassword ? 'Give Claude Code a key' : 'Connect Claude Code'}
              <small>{key ? `Key made ${when(key.created)}, ${key.used ? 'last used ' + ago(key.used).toLowerCase() : 'not used yet'}.` : byPassword ? 'Claude Code has signed in with your password. With a key it does not need it, and you can cut it off on its own.' : 'So Claude can read and write your notes. A key lets it in without your password, and you can revoke it any time.'}</small>
            </div>
            {key && <Sure label="Revoke" ask="Cut Claude off?" del act={() => void api('DELETE').then(() => { setKey(null); toast('Claude key revoked') }).catch(failed)} />}
            {key ? <Sure label="Replace key" ask="Old one stops. Sure?" act={make} /> : <button type="button" className="btn" onClick={make}>Make a key</button>}
          </div>
        )}
      </div>
    </section>
  )
}

function Account({ changed }: { changed: () => void }) {
  const [user, setUser] = useState<string | null>(null)
  const [others, setOthers] = useState<{ device: string | null, seen: number, current: boolean }[]>([])
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const get = (path: string) => fetch(path, { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
    void get('/api/me').then((j) => setUser(j?.user ?? null))
    void get('/api/sessions').then((j) => setOthers(j?.sessions ?? []))
  }, [])
  if (!user) return null
  const out = async (path: string) => {
    const left = unsent()
    if (left.length || getState().sync !== 'idle') {
      const n = getState().doc.notes.find((x) => left.includes('note:' + x.id))
      toast(`${n ? `“${titleOf(n) || 'Untitled'}” has` : 'Some changes here have'} not reached the server yet, and signing out would lose ${n ? 'it' : 'them'}.`)
      return
    }
    const r = await fetch(path, { method: 'POST', credentials: 'same-origin' }).catch(() => null)
    if (!r?.ok) { toast('The server did not answer, so you are still signed in.'); return }
    // this device's copy goes too: a signed-out Mac should not keep showing the notes
    flushDoc()   // nothing left to write on the way out, which would bring it back
    for (const k of ['stash8', 'stash8-sync']) localStorage.removeItem(k)
    location.reload()
  }
  // newest first from the server: each kind of device once, with when it was last here
  const seen = new Map<string, number>()
  for (const o of others) if (!o.current && !seen.has(o.device ?? 'Unknown device')) seen.set(o.device ?? 'Unknown device', o.seen)
  return (
    <section>
      <h2>Account</h2>
      <div className="group">
        <Row name={`Signed in as ${user}`} small="Signing out keeps your notes on the server and takes them off this device.">
          <button type="button" className="btn" onClick={() => void out('/api/logout')}>Sign out</button></Row>
        <Row name="Password" small="A new one also cuts Claude off until you connect it again. Your devices stay signed in.">
          <button type="button" className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Cancel' : 'Change…'}</button></Row>
        {open && <Password user={user} done={() => { setOpen(false); changed(); toast('Password changed') }} />}
        {seen.size > 0 && <Row name="Also signed in" small={`${[...seen].map(([d, t]) => `${d}, ${ago(t).toLowerCase()}`).join(' · ')}. Signing out everywhere takes this device and the Claude key too. A lost device gets nothing new, but keeps the notes it already has.`}>
          <Sure label="Sign out everywhere" ask="Every device. Sure?" act={() => void out('/api/logout-all')} /></Row>}
      </div>
    </section>
  )
}

function Password({ user, done }: { user: string, done: () => void }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <form className="pwform" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setErr('')
      const r = await fetch('/api/password', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ current, next }) }).catch(() => null)
      const why = r && !r.ok ? String((await r.json().catch(() => null))?.error ?? '') : ''
      setBusy(false)
      if (r?.ok) done()
      else setErr(why === 'wrong password' ? 'That is not your current password.' : 'The server did not take it, so your password is as it was.')
    }}>
      <input type="text" autoComplete="username" value={user} readOnly hidden />
      <label>Current password<input type="password" autoFocus autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></label>
      <label>New password<input type="password" autoComplete="new-password" minLength={8} value={next} onChange={(e) => setNext(e.target.value)} /></label>
      <button type="submit" className="btn primary" disabled={busy || !current || next.length < 8}>{busy ? 'Changing…' : 'Change'}</button>
      {err ? <p className="err" role="alert">{err}</p> : <p>8 characters at least.</p>}
    </form>
  )
}

function Backup({ s }: { s: State }) {
  const file = useRef<HTMLInputElement>(null)
  // a backup that was picked, until it is put in place or not
  const [backup, setBackup] = useState<Doc | null>(null)
  // the way back from an import, for as long as this page is open: a toast is gone too soon for it
  const [undo, setUndo] = useState<(() => void) | null>(null)
  const settled = () => { if (s.sync === 'idle' && !sending()) return true; toast('Still syncing with the server. Try again in a moment.'); return false }
  const exportDoc = () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([JSON.stringify(s.doc, null, 2)], { type: 'application/json' }))
    a.download = `stash-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(a.href)
  }
  const n = live(s.doc).length
  const pics = s.doc.notes.some((x) => x.body.includes('](/api/blob/'))
  const count = (k: number, one: string) => `${k} ${one}${k === 1 ? '' : 's'}`
  return (
    <section>
      <h2>Backup</h2>
      <div className="group">
        <Row name="Export" small={`${count(n, 'note')}, ${count(s.doc.folders.length, 'folder')} and your subscriptions, as one file.${pics ? ' Pictures stay on the server.' : ''}`}>
          <button type="button" className="btn" onClick={exportDoc}>Export</button></Row>
        {backup ? <Row name="Replace everything here?" small={`${count(n, 'note')} here and on your other devices make way for the ${live(backup).length} in this file.`}>
          <button type="button" className="btn" onClick={() => setBackup(null)}>Cancel</button>
          <button type="button" className="btn del" onClick={() => { if (!settled()) return; const back = importDoc(backup); setUndo(() => back); setBackup(null) }}>Replace</button>
        </Row> : <Row name="Import" small="Replaces everything here. It asks first.">
          {undo && <button type="button" className="btn" onClick={() => { if (settled()) { undo(); setUndo(null) } }}>Undo import</button>}
          <button type="button" className="btn" onClick={() => file.current?.click()}>Import…</button>
        </Row>}
          <input ref={file} type="file" accept="application/json" hidden onChange={async (e) => {
            const f = e.target.files?.[0]
            if (f) { const d = readBackup(await f.text()); if (d) setBackup(d); else toast('That is not a Stash backup, or it has no notes. Nothing was changed.') }
            e.target.value = ''
          }} />
      </div>
    </section>
  )
}
