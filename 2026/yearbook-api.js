import { registerAuth, year } from './auth.js'
import { createReadStream, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { hasHiRes, photoFormats, resolvedVariant, revisionPath } from './photo-storage.js'

const otherStars = { id: 'other-stars', name: 'Other Stars', seed: 173, tint: '#ffcdf0' }
const cookie = 'hr_test_viewer'
const loopback = host => host === '127.0.0.1' || host === '::1' || host === '::ffff:127.0.0.1'

export function prepareAudience(db, { includeUnpublished = false } = {}) {
  const publication = includeUnpublished ? '' : 'WHERE e.published = 1'
  const prepare = sql => db.prepare(`
    WITH access_paths AS (
      SELECT s.year, v.person_id AS viewer_id, s.person_id, m.group_id
      FROM submissions s
      JOIN memberships m USING (year, person_id)
      JOIN memberships v USING (year, group_id)
      JOIN editions e USING (year)
      ${publication}
      UNION ALL
      SELECT g.year, g.viewer_id, g.person_id, NULL
      FROM grants g JOIN editions e USING (year)
      ${publication}
    )
    ${sql}
  `)
  const groupList = prepare(`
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
  const otherCount = prepare(`
    SELECT count(*) AS count FROM access_paths a
    WHERE a.year = ? AND a.viewer_id = ? AND ${otherPaths}
  `)
  function prepareRoster(condition) {
    return prepare(`
      SELECT DISTINCT p.id, p.name, s.blurb
      FROM access_paths a
      JOIN submissions s USING (year, person_id)
      JOIN people p ON p.year = a.year AND p.id = a.person_id
      WHERE a.year = ? AND a.viewer_id = ? AND ${condition}
      ORDER BY s.position
    `)
  }
  const visibleRoster = prepareRoster('1')
  const groupRoster = prepareRoster('a.group_id = ?')
  const otherRoster = prepareRoster(otherPaths)
  // Read-only audience previews can open snapshots that predate the video table.
  const video = !includeUnpublished && prepare(`
    SELECT v.id, v.revision, v.bytes FROM videos v
    WHERE v.revision = ? AND v.year = ? AND EXISTS (
      SELECT 1 FROM access_paths a
      WHERE a.year = v.year AND a.person_id = v.person_id AND a.viewer_id = ?
    )
  `)
  const photo = prepare(`
    SELECT p.id, p.mime, p.bytes, f.revision, f.variants
    FROM photos p LEFT JOIN photo_files f USING (id)
    WHERE p.id = ? AND p.year = ? AND EXISTS (
      SELECT 1 FROM access_paths a
      WHERE a.year = p.year AND a.person_id = p.person_id AND a.viewer_id = ?
    )
  `)

  return {
    groups(year, viewer) {
      const groups = groupList.all(year, viewer)
      const { count } = otherCount.get(year, viewer)
      if (count) groups.push({ ...otherStars, count })
      return groups
    },
    visible(year, viewer) { return visibleRoster.all(year, viewer) },
    roster(year, viewer, group) {
      return group === otherStars.id ? otherRoster.all(year, viewer) : groupRoster.all(year, viewer, group)
    },
    video(year, viewer, revision) { return video && video.get(revision, year, viewer) },
    photo(year, viewer, id) {
      return photo.get(id, year, viewer)
    },
  }
}

// Artwork is edition data, separate from submitted photos. Keep the index server-side
// so unauthenticated visitors cannot enumerate private picks.
const thumbnailKey = ({ title, kind, credit }) => JSON.stringify(
  [kind, title, credit === '-' ? '' : credit ?? ''].map(value => value.trim().toLowerCase())
)

function loadThumbnails(dataDir) {
  const directories = [join(dataDir, 'thumbnails'), fileURLToPath(new URL('./thumbnails/', import.meta.url))]
  const index = new Map()
  for (const directory of directories) {
    const path = join(directory, 'manifest.json')
    if (!existsSync(path)) continue
    for (const entry of JSON.parse(readFileSync(path, 'utf8'))) {
      if (!/^\d{3}\.webp$/.test(entry.file)) continue
      const file = join(directory, entry.file)
      if (!existsSync(file)) continue
      for (const alias of entry.aliases) {
        const key = thumbnailKey(alias)
        if (!index.has(key)) index.set(key, { name: entry.file, file })
      }
    }
  }
  return index
}

export function registerYearbook(app, db, { testViewers, production, dataDir }) {
  const thumbnails = loadThumbnails(dataDir)
  const audience = prepareAudience(db)
  // Group IDs can be generated. Require one exact name match across the edition.
  const deadlockMember = db.prepare(`
    SELECT 1 FROM memberships
    WHERE year = 2026 AND person_id = ? AND group_id = (
      SELECT min(id) FROM groups
      WHERE year = 2026 AND name = 'Deadlock' COLLATE NOCASE
      HAVING count(*) = 1
    )
  `)
  const allSubmissions = db.prepare(`
    SELECT p.id, p.name, s.blurb FROM submissions s
    JOIN people p ON p.year = s.year AND p.id = s.person_id
    WHERE s.year = ? ORDER BY s.position
  `)
  const submissionVideo = db.prepare('SELECT id, revision, bytes FROM videos WHERE year = ? AND revision = ?')
  const profileVideo = db.prepare('SELECT revision FROM videos WHERE year = ? AND person_id = ?')
  const submissionPhoto = db.prepare(`
    SELECT p.id, p.mime, p.bytes, f.revision, f.variants
    FROM photos p JOIN submissions USING (year, person_id)
    LEFT JOIN photo_files f USING (id) WHERE p.year = ? AND p.id = ?
  `)
  const people = db.prepare(`
    SELECT p.id, p.name FROM people p JOIN editions e USING (year)
    WHERE p.year = ? AND e.fixture = 1 ORDER BY p.name, p.id
  `)
  const testPerson = db.prepare(`
    SELECT p.id FROM people p JOIN editions e USING (year)
    WHERE p.year = ? AND p.id = ? AND e.fixture = 1
  `)
  const favourites = db.prepare(`
    SELECT title, kind, credit, note FROM favourites WHERE year = ? AND person_id = ? ORDER BY position
  `)
  const photos = db.prepare(`
    SELECT id, variants, frame FROM photos LEFT JOIN photo_files USING (id) LEFT JOIN portrait_frames USING (id)
    WHERE year = ? AND person_id = ? ORDER BY position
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
        return read(request, reply, session)
      } finally {
        db.exec('ROLLBACK')
      }
    }

    // Deduplicate by contributor ID before attaching photos and favourites.
    function profiles(rows, viewer) {
      const useAlias = year === 2026 && viewer && deadlockMember.get(viewer)
      return rows.map(({ id, name, blurb }) => {
        const video = profileVideo.get(year, id)
        const images = photos.all(year, id)
        const picks = favourites.all(year, id)
        const thumbnailUrls = picks.map(pick => {
          const thumbnail = thumbnails.get(thumbnailKey(pick))
          return thumbnail ? '/api/2026/thumbnails/' + thumbnail.name : null
        })
        return {
          name: useAlias && id === 'luciano-abbott' ? 'lalo' : name,
          blurb, ...(video && { video: '/api/videos/' + video.revision }),
          favourites: picks.map(({ title, kind, credit, note }) =>
            credit || note ? [title, kind, credit, note] : [title, kind]),
          ...(thumbnailUrls.some(Boolean) && { thumbnailUrls }),
          photos: images.map(({ id }) => '/api/photos/' + id),
          photoDetails: images.map(({ id, variants, frame }, position) => {
            const files = variants && JSON.parse(variants)
            const url = '/api/photos/' + id
            const original = files?.original
            return {
              id, position, role: position === 0 ? 'profile' : 'gallery',
              ...(position === 0 && frame && { frame: JSON.parse(frame) }),
              width: original?.width ?? null, height: original?.height ?? null,
              hasHiRes: Boolean(files && hasHiRes(files)),
              small: url + '/small', medium: url + '/medium',
              original: url + '/original', download: url + '/download',
            }
          }),
        }
      })
    }
    api.get('/2026/people', authorized((_request, _reply, { curator, viewer }) =>
      curator ? profiles(allSubmissions.all(year)) : profiles(audience.visible(year, viewer), viewer)))
    api.get('/2026/groups', authorized((_request, _reply, { curator, viewer }) =>
      curator ? [] : audience.groups(year, viewer)))
    api.get('/2026/groups/:id', authorized((request, reply, { curator, viewer }) => {
      if (curator) return reply.code(404).send()
      const rows = audience.roster(year, viewer, request.params.id)
      if (!rows.length) return reply.code(404).send()
      return profiles(rows, viewer)
    }))
    api.get('/2026/thumbnails/:name', authorized((request, reply, { curator, viewer }) => {
      const { name } = request.params
      if (!/^\d{3}\.webp$/.test(name)) return reply.code(404).send()
      const roster = curator ? allSubmissions.all(year) : audience.visible(year, viewer)
      for (const { id } of roster) {
        for (const pick of favourites.all(year, id)) {
          const thumbnail = thumbnails.get(thumbnailKey(pick))
          if (thumbnail?.name === name) return reply.type('image/webp').send(createReadStream(thumbnail.file))
        }
      }
      return reply.code(404).send()
    }))
    api.get('/videos/:revision', authorized((request, reply, { curator, viewer }) => {
      const { revision } = request.params
      const video = curator ? submissionVideo.get(year, revision) : audience.video(year, viewer, revision)
      if (!video) return reply.code(404).send()
      const { bytes, id } = video
      reply.header('Accept-Ranges', 'bytes')
      let start = 0, end = bytes - 1
      const range = request.headers.range
      if (range && !request.headers['if-range']) {
        const match = /^bytes=(\d*)-(\d*)$/i.exec(range.trim())
        if (!match || (!match[1] && !match[2])) {
          return reply.code(416).header('Content-Range', 'bytes */' + bytes).send()
        }
        if (!match[1]) start = Math.max(0, bytes - Number(match[2]))
        else {
          start = Number(match[1])
          if (match[2]) end = Math.min(end, Number(match[2]))
        }
        if (start > end) return reply.code(416).header('Content-Range', 'bytes */' + bytes).send()
        reply.code(206).header('Content-Range', 'bytes ' + start + '-' + end + '/' + bytes)
      }
      const path = join(revisionPath(dataDir, year, id, revision), 'video.mp4')
      reply.type('video/mp4').header('Content-Length', end - start + 1)
      return reply.send(createReadStream(path, { start, end }))
    }))
    const servePhoto = authorized((request, reply, { curator, viewer }) => {
      const size = request.params.size ?? 'medium'
      if (!['small', 'medium', 'original', 'download'].includes(size)) return reply.code(404).send()
      const image = curator ? submissionPhoto.get(year, request.params.id) : audience.photo(year, viewer, request.params.id)
      if (!image || (production && !image.variants)) return reply.code(404).send()
      const info = image.variants && resolvedVariant(JSON.parse(image.variants), size)
      const mime = info ? photoFormats[info.format][0] : image.mime
      if (size === 'download') {
        const extension = Object.values(photoFormats).find(([type]) => type === mime)[1]
        reply.header('Content-Disposition', 'attachment; filename="photo-' + image.id + '.' + extension + '"')
      }
      if (!info) return reply.type(mime).send(Buffer.from(image.bytes))
      const directory = revisionPath(dataDir, year, image.id, image.revision)
      return reply.type(mime).header('Content-Length', info.bytes).send(createReadStream(join(directory, info.file)))
    })
    api.get('/photos/:id', servePhoto)
    api.get('/photos/:id/:size', servePhoto)
  }, { prefix: '/api' })
}
