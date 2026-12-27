/* The trash: deleted notes by the day they went, each to read, to put back, or to delete for good. */
import { useEffect, useState } from 'react'
import { ChevronRight, CornerUpLeft } from 'lucide-react'
import { Sure } from './settings.tsx'
import { closeToast, factsOf, folderPath, purge, restore, titleOf, toast, type Note, type State } from './store.ts'

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`
const day = (t: number) => { const d = new Date(t); d.setHours(12, 0, 0, 0); return Math.round(d.getTime() / 864e5) }

export function TrashSheet({ s, go }: { s: State, go: (id: string) => void }) {
  const [open, setOpen] = useState<string | null>(null), [at, setAt] = useState(() => Date.now())
  // left open over midnight, the days move on
  useEffect(() => { const t = setInterval(() => setAt(Date.now()), 60_000); return () => clearInterval(t) }, [])
  const gone = s.doc.notes.filter((n) => n.deletedAt).sort((a, b) => b.deletedAt! - a.deletedAt!)
  const days = new Map<number, Note[]>()
  for (const n of gone) { const d = Math.max(0, day(at) - day(n.deletedAt!)); days.set(d, [...(days.get(d) ?? []), n]) }
  // its folder may be gone by now
  const place = (n: Note) => (s.doc.folders.some((f) => f.id === n.folder) ? folderPath(s.doc, n.folder) : 'Inbox')
  const back = (n: Note) => { restore(n.id); toast(`Back in ${place(n)}`, () => { closeToast(); go(n.id) }, { label: 'Open' }) }
  return (
    <section className="sheet" aria-label="Trash"><div className="sheet-scroll scroll"><div className="tasks trash">
      <header>
        <div><h1>Trash</h1><p className="muted">{gone.length ? `${count(gone.length, 'note')}. Each is deleted for good after 14 days.` : 'Nothing here. A deleted note waits 14 days before it is gone.'}</p></div>
        {gone.length > 0 && <Sure label="Empty trash" ask={`Delete ${gone.length === 1 ? 'it' : `all ${gone.length}`} for good?`} act={() => purge(...gone.map((n) => n.id))} />}
      </header>
      {[...days].map(([d, notes]) => {
        const left = Math.max(0, 14 - d)
        return (
          <section key={d}>
            <h2>{d === 0 ? 'Deleted today' : d === 1 ? 'Deleted yesterday' : `Deleted ${d} days ago`}<span className={left <= 2 ? 'soon' : undefined}>{left ? `${count(left, 'day')} left` : 'Goes today'}</span></h2>
            <div className="group">{notes.map((n) => {
              const text = n.body.slice(n.body.split('\n', 1)[0].length).trim(), on = open === n.id
              return (
                <div key={n.id} className="tnote">
                  <div className="srow">
                    <button type="button" className="tread" aria-expanded={on} onClick={() => setOpen(on ? null : n.id)}>
                      <ChevronRight size={15} aria-hidden="true" />
                      <span className="lbl"><span className="one">{titleOf(n) || 'Untitled'}</span><small className="one">{[place(n), factsOf(n).preview].filter(Boolean).join(' · ')}</small></span>
                    </button>
                    <button type="button" className="btn" onClick={() => back(n)}><CornerUpLeft size={14} aria-hidden="true" />Restore</button>
                  </div>
                  {on && <div className="tbody"><pre className="scroll" tabIndex={0} aria-label="The note's text">{text || 'Only a title, no text.'}</pre><Sure label="Delete for good" ask="Sure? No way back" del act={() => purge(n.id)} /></div>}
                </div>
              )
            })}</div>
          </section>
        )
      })}
    </div></div></section>
  )
}
