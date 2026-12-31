import { statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

// Standalone ES module sent over Fly SSH stdin. Preview opens read-only.
export function renamePerson(db, { person, expected, name }) {
  const writing = expected !== undefined
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(person) || typeof person !== 'string' ||
      (writing && (typeof expected !== 'string' || typeof name !== 'string' ||
        !name || name !== name.trim() || /[\p{Cc}\p{Cs}]/u.test(name)))) {
    throw new Error('Invalid rename')
  }
  db.exec(writing ? 'BEGIN IMMEDIATE' : 'BEGIN')
  try {
    const row = db.prepare(`SELECT name FROM people JOIN editions USING(year)
      WHERE year=2026 AND fixture=0 AND id=?`).get(person)
    if (!row) return { error: 'No existing person with this ID in a real 2026 edition' }
    if (!writing) return { name: row.name }
    if (row.name !== expected) return { error: 'Roster name changed. Run rename again to review.' }
    if (name === expected) return { name }
    const result = db.prepare('UPDATE people SET name=? WHERE year=2026 AND id=? AND name=?')
      .run(name, person, expected)
    if (result.changes !== 1) throw new Error('Unexpected change count')
    db.exec('COMMIT')
    return { name }
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK')
  }
}

function onFly(plan) {
  if (process.env.DATA_DIR !== '/data') throw new Error('Expected Fly volume')
  const readOnly = plan.expected === undefined
  const file = new URL('file:///data/heavy-rotation.sqlite?mode=' + (readOnly ? 'ro' : 'rw'))
  if (!statSync(file).isFile()) throw new Error('Expected existing database')
  const db = new DatabaseSync(file, { readOnly, timeout: 5000 })
  try {
    console.log('HR:' + JSON.stringify(renamePerson(db, plan)))
  } finally {
    db.close()
  }
}
