import { useEffect, useMemo, useRef, useState } from 'react'
import { answered, dueOf, drills, gapOf, patterns, sameSentence, type Drill, type Kept, type Log } from '../lib/writing.ts'
import { AppIcon } from './app.tsx'
import { neverWriting, onWriting, readWriting, writingMode, type WritingMode } from './mac.ts'
import { closeToast, toast } from './store.ts'

const ROUND = 7
// on this Mac only, like the fixes themselves
const LOG = 'stash8.practice'
const readLog = (): Log => { try { return JSON.parse(localStorage.getItem(LOG) ?? '{}') as Log } catch { return {} } }

/** A few sentences that were wrong, the mistake as a gap to fill: fixing from memory is what ends a habit. */
function Practice({ list, never }: { list: Drill[], never: (d: Drill) => void }) {
  const [log, setLog] = useState(readLog)
  const pick = (l: Log) => dueOf(list, l, Date.now()).slice(0, ROUND).map((d) => d.key)
  // the round stands from when it began: a fix kept meanwhile waits for the next one
  const [round, setRound] = useState(() => pick(log))
  const [went, setWent] = useState<Record<string, 'ok' | 'no'>>({})
  const [at, setAt] = useState(0)
  const [text, setText] = useState('')
  const [shown, setShown] = useState(false)
  const next = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (shown) next.current?.focus({ preventScroll: true }) }, [shown])

  const now = round.map((k) => list.find((d) => d.key === k)).filter((d) => !!d)
  const d = now[at]
  if (!d) {
    const right = now.filter((x) => went[x.key] === 'ok').length, more = pick(log).length
    return (
      <section className="wr-card wr-done" aria-label="Practice">
        <strong>{more ? 'Round done' : 'Done for today'}</strong>
        <p>{!now.length ? 'What you got wrong comes back tomorrow, the rest in a few days.' : right === now.length ? 'All right. They come back in a few days.' : `${right} of ${now.length} right. The others come back tomorrow.`}</p>
        {more > 0 && <div className="wr-go"><button type="button" className="btn" onClick={() => { setRound(pick(log)); setWent({}); setAt(0) }}>{more} more</button></div>}
      </section>
    )
  }
  const g = gapOf(d.sentence, d.fixed)
  const ok = sameSentence(text, g.right)
  const done = (typed: string) => {
    const l = answered(readLog(), d.key, sameSentence(typed, g.right), Date.now())
    try { localStorage.setItem(LOG, JSON.stringify(l)) } catch { /* full: this round still counts */ }
    setLog(l); setText(typed); setWent({ ...went, [d.key]: sameSentence(typed, g.right) ? 'ok' : 'no' }); setShown(true)
  }
  const glue = /^[.!?…]/.test(g.after) ? '' : ' '
  return (
    <section className="wr-card" aria-label="Practice">
      <div className="wr-top"><h2>Practice</h2><span className="wr-dots" role="img" aria-label={`${at + 1} of ${now.length}`}>{now.map((x) => <i key={x.key} className={went[x.key]} />)}</span></div>
      <form onSubmit={(e) => { e.preventDefault(); if (shown) { setShown(false); setText(''); setAt(at + 1) } else if (text.trim()) done(text) }}>
        <div className="wr-say">
          {g.before}{g.before && ' '}
          {shown ? <>{!ok && <><s>{text.trim() || g.wrong}</s>{' '}</>}<b>{g.right}</b></>
            : <input key={d.key} autoFocus={at > 0} aria-label={`Instead of: ${g.wrong}`} placeholder={g.wrong} style={{ width: `${Math.max(g.right.length, g.wrong.length) * 0.56 + 2.2}em` }} autoComplete="off" autoCapitalize="off" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />}
          {glue}{g.after}
        </div>
        <div className="wr-why" role="status">{shown ? <><b>{ok ? 'Right.' : text.trim() ? 'Not quite.' : 'This is it.'}</b> {d.why.join(' ')}</> : 'What should it say instead?'}</div>
        <div className="wr-go">
          <button ref={next} type="submit" className="btn primary">{shown ? 'Next' : 'Check'}</button>
          {!shown && <button type="button" className="wr-quiet" onClick={() => done('')}>I don't know</button>}
          <button type="button" className="wr-quiet" onClick={() => { setShown(false); setText(''); never(d) }}>Not a mistake</button>
        </div>
      </form>
    </section>
  )
}

const dayOf = (t: number) => {
  const d = new Date(t), y = new Date(); y.setDate(y.getDate() - 1)
  if (d.toDateString() === new Date().toDateString()) return 'Today'
  if (d.toDateString() === y.toDateString()) return 'Yesterday'
  return d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
}

/** Writing: the fixes made and the mistakes sent, as practice, as habits, and by day. */
export function WritingSheet() {
  const [all, setAll] = useState<Kept[] | null>(null)
  const [mode, setMode] = useState<WritingMode | null>(null)
  const [gone, setGone] = useState<Set<string>>(new Set())
  const [many, setMany] = useState(30)
  useEffect(() => {
    const load = () => void readWriting().then(setAll)
    load()
    void writingMode().then(setMode)
    return onWriting(load)
  }, [])
  const list = useMemo(() => (all ?? []).filter((k) => !gone.has(k.id)), [all, gone])
  const practice = useMemo(() => drills(list), [list])
  const habits = patterns(list)
  const week = list.filter((k) => Date.now() - k.date < 7 * 864e5).length
  // away at once, but told to the app only once Undo is gone: from then on it is never offered again
  const never = (ids: string[]) => {
    const back = () => setGone((g) => new Set([...g].filter((id) => !ids.includes(id))))
    setGone((g) => new Set([...g, ...ids]))
    const t = setTimeout(() => void neverWriting(ids).then((ok) => { if (!ok) { back(); toast('This needs the new Mac app. It installs itself, then asks for a restart.') } }), 5000)
    toast('Stash will not flag that again', () => { clearTimeout(t); back(); closeToast() }, { strict: true })
  }
  const days: { label: string, rows: Kept[] }[] = []
  for (const k of list.slice(0, many)) { const l = dayOf(k.date); if (days.at(-1)?.label !== l) days.push({ label: l, rows: [] }); days.at(-1)!.rows.push(k) }
  return (
    <section className="sheet" aria-label="Writing"><div className="sheet-scroll scroll"><div className="tasks">
      <div className="wr-head">
        <h1>Writing</h1>
        {week > 0 && <span className="muted" style={{ fontSize: 13 }}>{week} this week</span>}
        {mode === 'off' ? <><p>Stash does not check your English while you type, only when you press <kbd className="cap">⌥⌘E</kbd>.</p><button type="button" className="btn" onClick={() => void writingMode('quiet').then(setMode)}>Check quietly</button></>
          : all && !list.length && <p>Nothing here yet. Write something in English in any app: what you fix, and mistakes you sent, show up here and come back as practice.</p>}
      </div>
      {practice.length > 0 && <Practice list={practice} never={(d) => never(d.ids)} />}
      {habits.length > 0 && (
        <section className="wr-sec">
          <h2>What you mix up most</h2>
          {habits.map((h) => <div key={h.rule} className="wr-habit"><b>{h.rule}</b><small>{h.reason}</small><span>{h.count} times</span></div>)}
        </section>
      )}
      {days.length > 0 && <div className="wr-days">
        {days.map((g) => (
          <section key={g.label} className="wr-sec">
            <h2>{g.label}</h2>
            {g.rows.map((k) => (
              <details key={k.id} className="wr-row">
                <summary><span><s>{k.from}</s> → <b>{k.to}</b></span>
                  <span className="wr-meta"><AppIcon bundle={k.bundle} size={14} />{k.app ?? 'Unknown app'} · {new Date(k.date).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</span></summary>
                <p>{k.reason || 'A spelling mistake.'}</p>
                <button type="button" className="wr-quiet" onClick={() => never([k.id])}>Not a mistake</button>
              </details>
            ))}
          </section>
        ))}
        {list.length > many && <button type="button" className="btn" style={{ alignSelf: 'flex-start' }} onClick={() => setMany(many + 100)}>Show more</button>}
      </div>}
    </div></div></section>
  )
}
