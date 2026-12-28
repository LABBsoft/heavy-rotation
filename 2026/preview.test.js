import assert from 'node:assert/strict'
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { digest, newToken } from './auth.js'
import { openDatabase } from './database.js'
import { issuePreview, revokePreview } from './preview.js'
import { createServer } from './server.js'
import { revisionPath } from './photo-storage.js'

test('production preview is single-use, private, temporary and independent of audience', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'hr-preview-'))
  const db = openDatabase(dataDir)
  const env = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  const app = await createServer({ dataDir })
  t.after(async () => {
    if (env === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = env
    await app.close()
    db.close()
    await rm(dataDir, { recursive: true, force: true })
  })
  db.exec(`
    INSERT INTO editions VALUES (2026, 0, 0);
    INSERT INTO people VALUES (2026, 'a', 'A'), (2026, 'b', 'B');
    INSERT INTO submissions VALUES (2026, 'b', 0, ''), (2026, 'a', 1, '');
  `)
  const invitation = newToken()
  db.prepare('INSERT INTO invitations VALUES (2026, ?, ?)').run('a', digest(invitation))
  const id = randomUUID(), revision = randomUUID()
  const dir = revisionPath(dataDir, 2026, id, revision)
  await mkdir(dir, { recursive: true })
  const variants = {}
  for (const [size, width] of [['original', 2000], ['medium', 1600], ['small', 480]]) {
    const file = size + '.webp'
    await writeFile(join(dir, file), size)
    variants[size] = { file, width, height: 100, bytes: size.length, format: 'webp' }
  }
  db.prepare('INSERT INTO photos VALUES (?,2026,?,?,?,?)').run(id, 'b', 0, 'image/webp', Buffer.alloc(0))
  db.prepare('INSERT INTO photo_files VALUES (?,?,?,?,?)').run(id, 'key', revision, 'print', JSON.stringify(variants))
  const post = (token, path = 'preview', origin = 'https://localhost') => app.inject({
    url: '/api/auth/' + path, method: 'POST', payload: { token }, headers: { host: 'localhost', origin },
  })
  const get = (url, cookie = '') => app.inject({ url, headers: { cookie } })
  const people = '/api/2026/people'
  const photo = '/api/photos/' + id
  const login = async (token = issuePreview(db)) => {
    const result = await post(token)
    assert.equal(result.statusCode, 204)
    assert.match(result.headers['set-cookie'], /^__Host-hr_session=.*; Path=\/; HttpOnly; SameSite=Lax; Max-Age=14400; Secure$/)
    return result.headers['set-cookie'].split(';')[0]
  }
  const token = issuePreview(db)
  assert.equal((await post(token, 'preview', 'https://elsewhere.example')).statusCode, 403)
  assert.equal((await post(token, 'invite')).statusCode, 401)
  assert.equal((await post(invitation, 'invite')).statusCode, 401)
  assert.equal((await post(invitation)).statusCode, 401)
  assert.equal((await get(people, '__Host-hr_session=' + token)).statusCode, 401)
  const cookie = await login(token)
  assert.equal((await post(token)).statusCode, 401)
  const rows = (await get(people, cookie)).json()
  assert.deepEqual(rows.map(p => p.name), ['B', 'A'])
  assert.equal(rows[0].photoDetails[0].hasHiRes, true)
  for (const size of ['small', 'medium', 'original', 'download']) {
    const url = photo + '/' + size
    assert.equal((await get(url)).statusCode, 401)
    const response = await get(url, cookie)
    assert.equal(response.body, size === 'download' ? 'original' : size)
    assert.equal(response.headers['cache-control'], 'private, no-store')
    if (size === 'download') assert.match(response.headers['content-disposition'], /^attachment/)
  }
  const pending = issuePreview(db)
  assert.equal((await get(photo, cookie)).statusCode, 401)
  db.exec('UPDATE curator_preview SET expires_at=0')
  assert.equal((await post(pending)).statusCode, 401)
  const expired = await login()
  db.exec('UPDATE curator_preview SET expires_at=0')
  assert.equal((await get(people, expired)).statusCode, 401)
  const revoked = await login()
  revokePreview(db)
  assert.equal((await get(photo + '/download', revoked)).statusCode, 401)
  const signedOut = await login()
  await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie: signedOut } })
  assert.equal((await get(people, signedOut)).statusCode, 401)
  const last = await login()
  assert.equal(db.prepare('SELECT published FROM editions').get().published, 0)
  db.exec('UPDATE editions SET published=1')
  assert.throws(() => issuePreview(db))
  assert.equal((await get(people, last)).statusCode, 401)
  db.exec('UPDATE editions SET published=0, fixture=1')
  assert.throws(() => issuePreview(db))
  db.exec('UPDATE editions SET fixture=0')
  assert.equal((await get(people, last)).statusCode, 401)
})
