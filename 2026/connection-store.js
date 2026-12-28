import { createHash, randomInt } from 'node:crypto'
import { statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

// Also executed as a standalone ES module over Fly SSH stdin.
function snapshot(db) {
  const edition = db.prepare('SELECT published FROM editions WHERE year=2026 AND fixture=0').get()
  if (!edition) throw new Error('Expected a real 2026 edition')
  const people = db.prepare(`
    SELECT p.id, p.name, s.position FROM people p
    LEFT JOIN submissions s ON p.year=s.year AND p.id=s.person_id
    WHERE p.year=2026 ORDER BY p.name, p.id`).all()
  const members = db.prepare('SELECT person_id FROM memberships WHERE year=2026 AND group_id=? ORDER BY person_id')
  const groups = db.prepare('SELECT id, name FROM groups WHERE year=2026 ORDER BY name, id').all()
    .map(g => ({ ...g, members: members.all(g.id).map(m => m.person_id) }))
  const grants = db.prepare('SELECT viewer_id, person_id FROM grants WHERE year=2026 ORDER BY viewer_id, person_id')
    .all().map(row => [row.viewer_id, row.person_id])
  const state = { published: Boolean(edition.published), people, groups, grants }
  const version = createHash('sha256').update(JSON.stringify(state)).digest('hex')
  return { ...state, version }
}

const statements = new Map([
  ['create', "INSERT INTO groups(year,id,name,seed,tint) VALUES(2026,?,?,?,'#ffcdf0')"],
  ['rename', 'UPDATE groups SET name=? WHERE year=2026 AND id=?'],
  ['join', 'INSERT INTO memberships(year,group_id,person_id) VALUES(2026,?,?)'],
  ['leave', 'DELETE FROM memberships WHERE year=2026 AND group_id=? AND person_id=?'],
  ['grant', 'INSERT INTO grants(year,viewer_id,person_id) VALUES(2026,?,?)'],
  ['revoke', 'DELETE FROM grants WHERE year=2026 AND viewer_id=? AND person_id=?'],
])

export function transact(db, plan) {
  db.exec(plan ? 'BEGIN IMMEDIATE' : 'BEGIN')
  try {
    const current = snapshot(db)
    if (!plan) return current
    if (current.version !== plan.version) return { stale: true }
    for (const [action, id, value] of plan.changes) {
      const args = action === 'rename' ? [value, id] : [id, value]
      if (action === 'create') args.push(randomInt(1, 2147483647))
      if (db.prepare(statements.get(action)).run(...args).changes !== 1) throw new Error('Unexpected change count')
    }
    const result = snapshot(db)
    db.exec('COMMIT')
    return result
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK')
  }
}

export function onFly(plan) {
  if (process.env.DATA_DIR !== '/data') throw new Error('Expected Fly volume')
  const file = new URL('file:///data/heavy-rotation.sqlite?mode=' + (plan ? 'rw' : 'ro'))
  if (!statSync(file).isFile()) throw new Error('Expected existing database')
  const db = new DatabaseSync(file, { readOnly: !plan, timeout: 5000 })
  try {
    console.log('HR:' + JSON.stringify(transact(db, plan)))
  } finally {
    db.close()
  }
}
