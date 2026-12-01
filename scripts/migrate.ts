// node --experimental-strip-types scripts/migrate.ts <stash-backup.json> [out.json]
// Converts a Stash 7 backup (Settings → Export backup) into a Stash 8 document, writes it beside
// the input, and prints where every item went. Reads and writes files only: nothing touches the server.
import { readFileSync, writeFileSync } from 'node:fs'
import { account, migrate, titleOf } from '../src/lib/notes.ts'

const [input, out = input?.replace(/\.json$/, '') + '.v2.json'] = process.argv.slice(2)
if (!input) {
  console.error('usage: scripts/migrate.ts <stash-backup.json> [out.json]')
  process.exit(1)
}
const v1 = JSON.parse(readFileSync(input, 'utf8'))
const doc = migrate(v1)
const a = account(v1, doc)
writeFileSync(out, JSON.stringify(doc, null, 2))

console.log(`Stash 7: ${a.items} items, ${a.trash} in the trash, ${a.projects} projects, ${a.subs} subscriptions`)
console.log(`Stash 8: ${a.notes} notes (${a.checklists} of them task checklists), ${a.trashed} in the trash, ${a.folders} folders`)
console.log(`${a.done} finished tasks left behind (still in the backup file)`)
console.log(a.lost.length ? `NOT FOUND (${a.lost.length}):\n  ${a.lost.join('\n  ')}` : 'Every item accounted for.')
const kept = doc.notes.filter((n) => n.was)
if (kept.length) console.log(`${kept.length} notes keep a time, repeat or flag the new app does not show yet, e.g. "${titleOf(kept[0])}"`)
console.log(`Written to ${out}`)
