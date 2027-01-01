/* The trash: deleted notes in a list by the day they went, beside it the one picked, to read, to put back, or to delete for good. */
import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, CornerUpLeft, Folder, Inbox } from 'lucide-react'
import { useGlide } from './motion.ts'
import { Sure } from './settings.tsx'
import { closeToast, folderColor, folderPath, purge, restore, titleOf, toast, type Note, type State } from './store.ts'

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`
const day = (t: number) => { const d = new Date(t); d.setHours(12, 0, 0, 0); return Math.round(d.getTime() / 864e5) }

export function TrashSheet({ s, go }: { s: State, go: (id: string) => void }) {
  // `reading`: on a phone, where the list and the note take turns
  const [sel, setSel] = useState<string | null>(null), [reading, setReading] = useState(false), [at, setAt] = useState(() => Date.now())
  // left open over midnight, the days move on
  useEffect(() => { const t = setInterval(() => setAt(Date.now()), 60_000); return () => clearInterval(t) }, [])
  const gone = s.doc.notes.filter((n) => n.deletedAt).sort((a, b) => b.deletedAt! - a.deletedAt!)
  const days = new Map<number, Note[]>()
  for (const n of gone) { const d = Math.max(0, day(at) - day(n.deletedAt!)); days.set(d, [...(days.get(d) ?? []), n]) }
  const order = [...days.values()].flat(), cur = order.find((n) => n.id === sel) ?? order[0]
  // its folder may be gone by now
  const home = (n: Note) => s.doc.folders.some((f) => f.id === n.folder)
  const place = (n: Note) => (home(n) ? folderPath(s.doc, n.folder) : 'Inbox')
  const where = (n: Note) => <span className="nf">{home(n) ? <Folder size={13} strokeWidth={1.5} style={{ color: folderColor(s.doc, n.folder) }} aria-hidden="true" /> : <Inbox size={13} strokeWidth={1.5} aria-hidden="true" />}{place(n)}</span>
  const left = (d: number) => { const n = Math.max(0, 14 - d); return <span className={n <= 2 ? 'soon' : undefined}>{n ? `${count(n, 'day')} left` : 'Goes today'}</span> }
  const went = (d: number) => (d === 0 ? 'Deleted today' : d === 1 ? 'Deleted yesterday' : `Deleted ${d} days ago`)
  // the next one takes its place, so several can go one after the other
  const on = (n: Note) => { const i = order.indexOf(n); setSel((order[i + 1] ?? order[i - 1])?.id ?? null); setReading(false) }
  const back = (n: Note) => { on(n); restore(n.id); toast(`Back in ${place(n)}`, () => { closeToast(); go(n.id) }, { label: 'Open' }) }
  const box = useRef<HTMLDivElement>(null)
  useGlide(box, [...days].map(([d, l]) => d + ':' + l.map((n) => n.id)).join(), true)
  // on the window: a click gives a row no focus in Safari and the Mac app
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0, to = step && cur && order[order.indexOf(cur) + step]
      if (!to || e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest('input, textarea, .menu')) return
      e.preventDefault(); setSel(to.id)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  })
  useEffect(() => { document.querySelector('.tr-list .item.on')?.scrollIntoView({ block: 'nearest' }) }, [cur?.id])
  if (!cur) return <section className="sheet" aria-label="Trash"><div className="plain"><div><h1>Trash</h1><p>Nothing here. A deleted note waits 14 days before it is gone.</p></div></div></section>
  const text = cur.body.slice(cur.body.split('\n', 1)[0].length).trim(), d = Math.max(0, day(at) - day(cur.deletedAt!))
  return (
    <>
      <section className={'list tr-list' + (reading ? ' behind' : '')} aria-label="Trash">
        <div className="list-head"><b>Trash</b><span className="muted" style={{ fontSize: 13 }}>{gone.length}</span>
          <Sure label="Empty trash" ask={`Delete ${gone.length === 1 ? 'it' : `all ${gone.length}`} for good?`} act={() => purge(...gone.map((n) => n.id))} /></div>
        <div ref={box} className="list-body scroll">{[...days].map(([d, notes]) => (
          <div key={d}>
            <h2 className="clip-day" data-k={'day' + d}>{went(d)}{left(d)}</h2>
            {notes.map((n) => (
              <button key={n.id} data-k={n.id} type="button" className={'item' + (n === cur ? ' on' : '')} aria-current={n === cur || undefined} onClick={() => { setSel(n.id); setReading(true) }}>
                <b className="nt">{titleOf(n) || 'Untitled'}</b><span className="nm">{where(n)}</span>
              </button>
            ))}
          </div>
        ))}</div>
      </section>
      <section className={'sheet tr-note' + (reading ? '' : ' behind')} aria-label="Deleted note">
        <div className="clip-bar">
          <button type="button" className="back" onClick={() => setReading(false)}><ChevronLeft size={16} aria-hidden="true" />Trash</button>
          <span key={cur.id} className="tr-acts">
            <Sure label="Delete for good" ask="Sure? No way back" del act={() => { on(cur); purge(cur.id) }} />
            <button type="button" className="btn primary" onClick={() => back(cur)}><CornerUpLeft size={14} aria-hidden="true" />Restore</button>
          </span>
        </div>
        <div key={cur.id} className="sheet-scroll scroll"><div className="measure">
          <h1 className="title">{titleOf(cur) || 'Untitled'}</h1>
          <p className="tr-meta">{where(cur)}<span>{went(d)}</span>{left(d)}</p>
          {text ? <pre className="clip-pre">{text}</pre> : <p className="muted" style={{ margin: 0 }}>Only a title, no text.</p>}
        </div></div>
      </section>
    </>
  )
}
