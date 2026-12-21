import { defaultDataDir, fixtureDataDir, openDatabase } from './database.js'
import { digest, newToken, year } from './auth.js'

if (import.meta.main) {
  const args = process.argv.slice(2)
  const fixture = args[0] === '--fixtures'
  if (fixture) args.shift()
  const [action, viewer, origin] = args
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(viewer ?? '') ||
      !((action === 'issue' && args.length === 3) || (action === 'revoke' && args.length === 2))) {
    throw new Error('Usage: node invite.js [--fixtures] issue <viewer-id> <origin> | revoke <viewer-id>')
  }

  let url
  if (action === 'issue') {
    url = URL.parse(origin)
    const localHttp = url?.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    if (!url || (!localHttp && url.protocol !== 'https:') || ![url.origin, url.origin + '/'].includes(origin)) {
      throw new Error('Use an HTTPS origin or a loopback HTTP origin')
    }
  }

  const db = openDatabase(process.env.DATA_DIR ?? (fixture ? fixtureDataDir : defaultDataDir))
  try {
    if (action === 'revoke') {
      const { changes } = db.prepare(
        'DELETE FROM invitations WHERE year = ? AND viewer_id = ? AND ' +
        'EXISTS (SELECT 1 FROM editions WHERE year = ? AND fixture = ?)'
      ).run(year, viewer, year, Number(fixture))
      console.log(changes ? 'Invitation and its sessions revoked.' : 'No invitation to revoke.')
    } else {
      const token = newToken()
      const { changes } = db.prepare(
        'INSERT INTO invitations (year, viewer_id, digest) ' +
        'SELECT p.year, p.id, ? FROM people p JOIN editions e USING (year) ' +
        'WHERE p.year = ? AND p.id = ? AND e.fixture = ? ON CONFLICT (year, viewer_id) DO NOTHING'
      ).run(digest(token), year, viewer, Number(fixture))
      if (!changes) throw new Error('Viewer is missing from this edition or already has an invitation')
      process.stdout.write(url.origin + '/2026/#invite=' + token + '\n')
    }
  } finally {
    db.close()
  }
}
