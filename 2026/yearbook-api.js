import { registerAuth, year } from './auth.js'

const otherStars = { id: 'other-stars', name: 'Other Stars', seed: 173, tint: '#ffcdf0' }
const cookie = 'hr_test_viewer'
const loopback = host => host === '127.0.0.1' || host === '::1' || host === '::ffff:127.0.0.1'

export function registerYearbook(app, db, { testViewers, production }) {
  const people = db.prepare(`
    SELECT p.id, p.name FROM people p JOIN editions e USING (year)
    WHERE p.year = ? AND e.fixture = 1 ORDER BY p.name, p.id
  `)
  const testPerson = db.prepare(`
    SELECT p.id FROM people p JOIN editions e USING (year)
    WHERE p.year = ? AND p.id = ? AND e.fixture = 1
  `)
  const groupList = db.prepare(`
    SELECT g.id, g.name, g.seed, g.tint, count(*) AS count
    FROM access_paths a JOIN groups g ON g.year = a.year AND g.id = a.group_id
    WHERE a.year = ? AND a.viewer_id = ?
    GROUP BY g.id ORDER BY g.name, g.id
  `)
  const otherPaths = `
    a.group_id IS NULL AND NOT EXISTS (
      SELECT 1 FROM access_paths grouped
      WHERE grouped.year = a.year AND grouped.viewer_id = a.viewer_id
        AND grouped.person_id = a.person_id AND grouped.group_id IS NOT NULL
    )
  `
  const otherCount = db.prepare(`
    SELECT count(*) AS count FROM access_paths a
    WHERE a.year = ? AND a.viewer_id = ? AND ${otherPaths}
  `)
  function prepareRoster(condition) {
    return db.prepare(`
      SELECT p.id, p.name, s.blurb
      FROM access_paths a
      JOIN submissions s USING (year, person_id)
      JOIN people p ON p.year = a.year AND p.id = a.person_id
      WHERE a.year = ? AND a.viewer_id = ? AND ${condition}
      ORDER BY s.position
    `)
  }
  const groupRoster = prepareRoster('a.group_id = ?')
  const otherRoster = prepareRoster(otherPaths)
  const favourites = db.prepare(`
    SELECT title, kind FROM favourites WHERE year = ? AND person_id = ? ORDER BY position
  `)
  const photos = db.prepare(`
    SELECT id FROM photos WHERE year = ? AND person_id = ? ORDER BY position
  `)
  const photo = db.prepare(`
    SELECT p.mime, p.bytes FROM photos p
    WHERE p.id = ? AND p.year = ? AND EXISTS (
      SELECT 1 FROM access_paths a
      WHERE a.year = p.year AND a.person_id = p.person_id AND a.viewer_id = ?
    )
  `)

  app.register(async api => {
    api.addHook('onRequest', async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store')
      reply.header('X-Content-Type-Options', 'nosniff')
      reply.header('Referrer-Policy', 'no-referrer')
      if (testViewers && (!loopback(request.raw.socket.remoteAddress) ||
          !/^127\.0\.0\.1(?::\d+)?$/.test(request.headers.host ?? ''))) {
        return reply.code(404).send()
      }
    })
    if (testViewers) {
      api.get('/local/viewers', () => people.all(year))
      api.post('/local/viewer', (request, reply) => {
        const origin = request.headers.origin
        if (origin && origin !== 'http://' + request.headers.host) return reply.code(403).send()
        const viewer = request.body?.viewer
        if (viewer !== null && (typeof viewer !== 'string' || !testPerson.get(year, viewer))) {
          return reply.code(404).send()
        }
        const expiry = viewer === null ? '; Max-Age=0' : ''
        return reply.header('Set-Cookie', `${cookie}=${viewer ?? ''}; Path=/api; HttpOnly; SameSite=Strict${expiry}`)
          .code(204).send()
      })
    }

    const identity = registerAuth(api, db, {
      production,
      testCookie: testViewers && cookie + '=; Path=/api; HttpOnly; SameSite=Strict; Max-Age=0',
      testIdentity(request) {
        const match = testViewers && request.headers.cookie?.match(/(?:^|;\s*)hr_test_viewer=([a-z0-9-]+)(?:;|$)/)
        return match && testPerson.get(year, match[1])?.id
      },
    })

    // Resolve the session and read its authorized data from the same SQLite snapshot.
    const authorized = read => (request, reply) => {
      db.exec('BEGIN')
      try {
        const session = identity(request)
        if (!session) return reply.code(401).send()
        return read(request, reply, session.viewer)
      } finally {
        db.exec('ROLLBACK')
      }
    }

    api.get('/2026/groups', authorized((_request, _reply, viewer) => {
      const groups = groupList.all(year, viewer)
      const { count } = otherCount.get(year, viewer)
      if (count) groups.push({ ...otherStars, count })
      return groups
    }))
    api.get('/2026/groups/:id', authorized((request, reply, viewer) => {
      const { id } = request.params
      const rows = id === otherStars.id ? otherRoster.all(year, viewer) :
        groupRoster.all(year, viewer, id)
      if (!rows.length) return reply.code(404).send()
      return rows.map(({ id, name, blurb }) => ({
        name, blurb,
        favourites: favourites.all(year, id).map(({ title, kind }) => [title, kind]),
        photos: photos.all(year, id).map(({ id }) => '/api/photos/' + id),
      }))
    }))
    api.get('/photos/:id', authorized((request, reply, viewer) => {
      const image = photo.get(request.params.id, year, viewer)
      if (!image) return reply.code(404).send()
      return reply.type(image.mime).send(Buffer.from(image.bytes))
    }))
  }, { prefix: '/api' })
}
