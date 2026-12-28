import { createHash, randomBytes } from 'node:crypto'

export const year = 2026
const sessionSeconds = 90 * 24 * 60 * 60
const tokenPattern = /^[A-Za-z0-9_-]{43}$/
export const newToken = () => randomBytes(32).toString('base64url')
export const digest = token => createHash('sha256').update(token).digest('hex')
const now = () => Math.floor(Date.now() / 1000)

export function registerAuth(api, db, { production, testIdentity, testCookie }) {
  const cookieName = production ? '__Host-hr_session' : 'hr_session'
  const cookiePattern = new RegExp('(?:^|;\\s*)' + cookieName + '=([A-Za-z0-9_-]{43})(?=;|$)')
  const cookie = (token, maxAge) => cookieName + '=' + token +
    '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + maxAge + (production ? '; Secure' : '')
  const eligible = 'i.year = ? AND e.published = 1 AND (? = 0 OR e.fixture = 0)'
  const createSession = db.prepare(
    'INSERT INTO sessions (digest, invitation_digest, expires_at) ' +
    'SELECT ?, i.digest, ? FROM invitations i JOIN editions e USING (year) ' +
    'WHERE i.digest = ? AND ' + eligible
  )
  const readSession = db.prepare(
    'SELECT i.viewer_id FROM sessions s JOIN invitations i ON i.digest = s.invitation_digest ' +
    'JOIN editions e USING (year) WHERE s.digest = ? AND s.expires_at > ? AND ' + eligible
  )
  const deleteSession = db.prepare('DELETE FROM sessions WHERE digest = ?')
  const deleteExpired = db.prepare('DELETE FROM sessions WHERE expires_at <= ?')
  const previewSeconds = 4 * 60 * 60
  const eligiblePreview = `year = ? AND digest = ? AND expires_at > ?
    AND EXISTS (SELECT 1 FROM editions e WHERE e.year = curator_preview.year
      AND e.published = 0 AND e.fixture = 0)`
  const redeem = db.prepare(`UPDATE curator_preview SET digest = ?, redeemed = 1, expires_at = ?
    WHERE redeemed = 0 AND ${eligiblePreview}`)
  const preview = db.prepare(`SELECT 1 FROM curator_preview WHERE redeemed = 1 AND ${eligiblePreview}`)
  const endPreview = db.prepare('DELETE FROM curator_preview WHERE redeemed = 1 AND digest = ?')

  function sessionDigest(request) {
    const match = request.headers.cookie?.match(cookiePattern)
    return match ? digest(match[1]) : null
  }

  async function sameOrigin(request, reply) {
    const origin = request.headers.origin
    const expected = (production ? 'https://' : 'http://') + request.headers.host
    if (origin !== undefined && origin !== expected) return reply.code(403).send()
  }

  function identity(request) {
    const session = sessionDigest(request)
    if (session) {
      const viewer = readSession.get(session, now(), year, Number(production))?.viewer_id
      if (viewer) return { viewer, preview: false }
      if (preview.get(year, session, now())) return { curator: true, preview: true }
    }
    const viewer = testIdentity(request)
    return viewer ? { viewer, preview: true } : null
  }

  api.get('/me', (request, reply) => identity(request) ?? reply.code(401).send())
  api.post('/auth/preview', { onRequest: sameOrigin, bodyLimit: 1024 }, (request, reply) => {
    if (!request.headers.origin) return reply.code(403).send()
    const token = request.body?.token
    if (typeof token !== 'string' || !tokenPattern.test(token)) return reply.code(401).send()
    const session = newToken()
    const time = now()
    if (!redeem.run(digest(session), time + previewSeconds, year, digest(token), time).changes) {
      return reply.code(401).send()
    }
    return reply.header('Set-Cookie', cookie(session, previewSeconds)).code(204).send()
  })
  api.post('/auth/invite', { onRequest: sameOrigin, bodyLimit: 1024 }, (request, reply) => {
    const token = request.body?.token
    if (typeof token !== 'string' || !tokenPattern.test(token)) return reply.code(401).send()
    const session = newToken()
    const time = now()
    const { changes } = createSession.run(
      digest(session), time + sessionSeconds, digest(token), year, Number(production)
    )
    if (!changes) return reply.code(401).send()
    deleteExpired.run(time)
    const issued = cookie(session, sessionSeconds)
    return reply.header('Set-Cookie', testCookie ? [issued, testCookie] : issued).code(204).send()
  })
  api.post('/auth/logout', { onRequest: sameOrigin }, (request, reply) => {
    const session = sessionDigest(request)
    if (session) {
      deleteSession.run(session)
      endPreview.run(session)
    }
    const clear = cookie('', 0)
    return reply.header('Set-Cookie', testCookie ? [clear, testCookie] : clear).code(204).send()
  })
  return identity
}
