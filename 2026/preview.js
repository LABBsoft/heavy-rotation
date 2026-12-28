import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { databaseFilename } from './database.js'
import { digest, newToken, year } from './auth.js'

export function issuePreview(db) {
  const token = newToken()
  const result = db.prepare(`
    INSERT OR REPLACE INTO curator_preview (year, digest, redeemed, expires_at)
    SELECT year, ?, 0, unixepoch() + 120 FROM editions
    WHERE year = ? AND fixture = 0 AND published = 0
  `).run(digest(token), year)
  if (!result.changes) throw new Error('Preview unavailable')
  return token
}

export function revokePreview(db) {
  db.prepare('DELETE FROM curator_preview WHERE year = ?').run(year)
}

if (import.meta.main) {
  const db = new DatabaseSync(join('/data', databaseFilename), { timeout: 5000 })
  try {
    const action = process.argv[2]
    if (action === 'revoke') revokePreview(db)
    else if (action === 'issue' && !process.stdout.isTTY) {
      process.stdout.write(issuePreview(db) + '\n')
    } else throw new Error('Use the private Mac launcher or revoke')
  } finally {
    db.close()
  }
}
