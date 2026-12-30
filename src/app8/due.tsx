/* Due: every dated task and note that is late or due today, each to open or to move to another day. */
import { useEffect, useState } from 'react'
import { resolveDay } from '../lib/notes.ts'
import { dayLabel, dueNow, folderPath, moveDue, pathOf, TODAY, type Due, type State } from './store.ts'

/** Today's date, kept right in a window left open over midnight. */
export function useToday() {
  const [day, setDay] = useState(TODAY)
  useEffect(() => { const t = setInterval(() => setDay(TODAY()), 60_000); return () => clearInterval(t) }, [])
  return day
}

export function DueSheet({ s, go }: { s: State, go: (d: Due) => void }) {
  const today = useToday()
  const all = dueNow(s.doc, today), late = all.filter((d) => d.due < today)
  const to: [string, string][] = [['Today', today], ['Tomorrow', resolveDay('tomorrow', today)!], ['Next week', resolveDay('nextweek', today)!]]
  const group = (title: string, list: Due[]) => list.length > 0 && (
    <section>
      <h2>{title}</h2>
      <div className="group">{list.map((d) => (
        <div key={d.note.id + ':' + d.line} className="srow">
          <button type="button" className="tread" onClick={() => go(d)}>
            <span className="lbl"><span>{d.text || 'Untitled'}</span><small className="one">{d.due < today && <span className="late">{dayLabel(d.due, today)} · </span>}{d.line === null ? (s.doc.folders.some((f) => f.id === d.note.folder) ? folderPath(s.doc, d.note.folder) : 'Inbox') : pathOf(s.doc, d.note)}</small></span>
          </button>
          <div className="days">{to.filter(([, day], i) => day !== d.due && to.findIndex((t) => t[1] === day) === i /* on a Sunday next week is tomorrow */).map(([label, day]) => <button key={label} type="button" className="btn" onClick={() => moveDue(d, day)}>{label}</button>)}</div>
        </div>
      ))}</div>
    </section>
  )
  return (
    <section className="sheet" aria-label="Due"><div className="sheet-scroll scroll"><div className="tasks trash due">
      <header><div><h1>Due</h1><p className="muted">{all.length ? 'Late, or due today. Move one to another day, or open it to finish it.' : 'Nothing is late or due today.'}</p></div></header>
      {group('Late', late)}
      {group('Today', all.filter((d) => d.due === today))}
    </div></div></section>
  )
}
