import { Component, type ReactNode } from 'react'
import { leave, reload } from './store.ts'

/** A page that throws takes only itself down, and says so: without this React empties the whole window. It happens when this
    build is older than the server and is sent data it does not know, so Reload, which ends on the newest build, is the way out.
    Give it a `key` that changes with what it shows, so that going elsewhere starts afresh.
    `note`: it stands for the open note, which a phone shows in place of the list; `onBack` is the way back there. */
export class Broke extends Component<{ note?: boolean, onBack?: () => void, children: ReactNode }, { broke: boolean, unsaved: boolean }> {
  state = { broke: false, unsaved: false }
  static getDerivedStateFromError() { return { broke: true } }
  render() {
    const { note, onBack, children } = this.props, { broke, unsaved } = this.state
    if (!broke) return children
    // said here and not in a toast: App draws those, and it may be what broke
    return <section className={'sheet' + (note ? ' note' : '')} role="alert"><div className="plain"><div><h1>This page broke</h1>
      <p>{unsaved ? 'Something here is not saved yet, and reloading now would lose it. Try again in a moment.' : 'Reload gets the newest Stash.'}</p>
      <p>
        <button type="button" className="btn" onClick={() => { if (leave()) reload(); else this.setState({ unsaved: true }) }}>Reload</button>
        {unsaved && <> <button type="button" className="btn" onClick={reload}>Reload anyway</button></>}
        {onBack && <> <button type="button" className="btn" onClick={onBack}>Notes</button></>}
      </p></div></div></section>
  }
}
