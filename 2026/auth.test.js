import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { openDatabase } from './database.js'
import { importEdition } from './import.js'
import { createServer } from './server.js'

const cli = fileURLToPath(new URL('./invite.js', import.meta.url))
const fixtures = fileURLToPath(new URL('./fixtures/', import.meta.url))

test('personal invitations, browser sessions, and edition replacement over HTTP', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'hr-invitations-'))
  let app, db
  t.after(async () => {
    db?.close()
    await app?.close()
    await rm(dataDir, { recursive: true, force: true })
  })
  const source = join(dataDir, 'source')
  await cp(fixtures, source, { recursive: true })
  const file = join(source, 'edition.json')
  const edition = JSON.parse(await readFile(file))
  async function replace(data) {
    await writeFile(file, JSON.stringify(data))
    await importEdition(file, dataDir)
  }
  await replace(edition)

  const env = { ...process.env, DATA_DIR: dataDir }
  const issue = id => new URL(execFileSync(process.execPath,
    [cli, 'issue', id, 'https://yearbook.example'], { env, encoding: 'utf8' }).trim())
  const revoke = id => execFileSync(process.execPath, [cli, 'revoke', id], { env, encoding: 'utf8' })
  const dadLink = issue('dad')
  assert.equal(dadLink.pathname + dadLink.search, '/2026/')
  assert.match(dadLink.hash, /^#invite=[A-Za-z0-9_-]{43}$/)
  const dadToken = dadLink.hash.slice('#invite='.length)
  const unaToken = issue('empty').hash.slice('#invite='.length)
  const duplicate = spawnSync(process.execPath,
    [cli, 'issue', 'dad', 'https://yearbook.example'], { env, encoding: 'utf8' })
  assert.equal(duplicate.status, 1)
  assert.equal(duplicate.stdout, '')

  let logs = ''
  const logger = { stream: new Writable({
    write(chunk, _encoding, done) {
      logs += chunk.toString()
      done()
    },
  }) }
  const prevEnv = process.env.NODE_ENV
  async function start(production) {
    try {
      process.env.NODE_ENV = production ? 'production' : 'development'
      app = await createServer({ dataDir, logger })
    } finally {
      if (prevEnv === undefined) delete process.env.NODE_ENV
      else process.env.NODE_ENV = prevEnv
    }
    return app.listen({ host: '127.0.0.1', port: 0 })
  }
  let server = await start(false)

  async function request(path, { cookie, token, logout, origin, status = 200 } = {}) {
    const headers = {}
    if (cookie) headers.Cookie = cookie
    if (origin) headers.Origin = origin
    if (token !== undefined) headers['Content-Type'] = 'application/json'
    const response = await fetch(server + path, {
      headers,
      method: token !== undefined || logout ? 'POST' : 'GET',
      body: token === undefined ? undefined : JSON.stringify({ token }),
    })
    assert.equal(response.status, status, path)
    if (path !== '/api/local/viewers') assert.equal(response.headers.get('cache-control'),
      path.startsWith('/api/') ? 'private, no-store' : 'public, max-age=0')
    return response
  }
  const me = (cookie, status) => request('/api/me', { cookie, status })
  const exchange = (token, status = 204, origin) => request('/api/auth/invite', { token, status, origin })
  const cookieOf = response => response.headers.get('set-cookie').split(';')[0]

  const page = await request(dadLink.pathname + dadLink.hash)
  assert.equal(page.headers.get('referrer-policy'), 'no-referrer')
  await page.body.cancel()
  const local = await exchange(dadToken, 204, server)
  assert.match(local.headers.get('set-cookie'), /^hr_session=.*; Path=\/; HttpOnly; SameSite=Lax; Max-Age=7776000$/)
  assert.deepEqual(await (await me(cookieOf(local))).json(), { viewer: 'dad', preview: false })
  await app.close()

  server = await start(true)
  const origin = server.replace('http:', 'https:')
  await me(cookieOf(local), 401)
  await me('hr_test_viewer=dad', 401)
  await request('/api/local/viewers', { status: 404 })
  await exchange('invalid', 401, origin)
  await exchange(dadToken, 403, 'https://unrelated.example')
  const issued = await exchange(dadToken, 204, origin)
  assert.equal(issued.headers.get('referrer-policy'), 'no-referrer')
  assert.match(issued.headers.get('set-cookie'),
    /^__Host-hr_session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=7776000; Secure$/)
  const first = cookieOf(issued)
  const second = cookieOf(await exchange(dadToken, 204, origin))
  const una = cookieOf(await exchange(unaToken, 204, origin))
  assert.notEqual(first, second)
  assert.deepEqual(await (await request('/api/2026/groups', { cookie: una })).json(), [])

  const roster = await (await request('/api/2026/groups/other-stars', { cookie: second })).json()
  assert.deepEqual(await (await request('/api/2026/people', { cookie: second })).json(), roster)
  assert.deepEqual(roster.map(person => person.name), ['Alex Vale', 'Sam Brook'])
  const photo = roster[0].photos[0]
  for (const suffix of ['', '/small', '/medium', '/original', '/download']) {
    await request(photo + suffix, { cookie: second, status: 404 })
  }
  await request('/api/2026/groups/radio', { cookie: second, status: 404 })
  await request(photo, { cookie: una, status: 404 })

  db = openDatabase(dataDir)
  assert.ok(db.prepare('SELECT digest FROM invitations').all().every(row => /^[0-9a-f]{64}$/.test(row.digest)))
  assert.ok(db.prepare('SELECT digest FROM sessions').all().every(row => /^[0-9a-f]{64}$/.test(row.digest)))

  await request('/api/auth/logout', { cookie: first, logout: true, origin: 'https://unrelated.example', status: 403 })
  await me(first)
  const logout = await request('/api/auth/logout', { cookie: first, logout: true, origin, status: 204 })
  assert.match(logout.headers.get('set-cookie'), /^__Host-hr_session=; .*Max-Age=0; Secure$/)
  await me(first, 401)
  await me(second)
  const third = cookieOf(await exchange(dadToken))

  await replace({ ...edition, published: false })
  await me(second, 401)
  await exchange(dadToken, 401)
  await replace({ ...edition, grants: [] })
  await me(second)
  assert.deepEqual(await (await request('/api/2026/groups', { cookie: second })).json(), [])
  assert.deepEqual(await (await request('/api/2026/people', { cookie: second })).json(), [])
  await request(photo, { cookie: second, status: 404 })
  await me(cookieOf(await exchange(dadToken)))

  await replace({ ...edition, people: edition.people.filter(person => person.id !== 'empty') })
  await me(una, 401)
  await me(second)
  await replace(edition)
  await exchange(unaToken, 401)
  await me(una, 401)

  const replacementPhoto = (await (await request('/api/2026/groups/other-stars', { cookie: second })).json())[0].photos[0]
  const other = cookieOf(await exchange(issue('empty').hash.slice('#invite='.length)))
  await app.close()
  server = await start(true)
  await me(second)
  assert.match(revoke('dad'), /revoked/)
  for (const cookie of [second, third]) {
    await me(cookie, 401)
    await request('/api/2026/groups', { cookie, status: 401 })
    await request('/api/2026/people', { cookie, status: 401 })
    await request(replacementPhoto, { cookie, status: 401 })
  }
  await exchange(dadToken, 401)
  await me(other)
  assert.equal(db.prepare('SELECT count(*) AS count FROM sessions').get().count, 1)
  const replacementToken = issue('dad').hash.slice('#invite='.length)
  const fresh = cookieOf(await exchange(replacementToken))
  db.exec('UPDATE sessions SET expires_at = 0')
  await me(fresh, 401)

  const sessionTokens = [first, second, third, fresh].map(cookie => cookie.split('=')[1])
  for (const secret of [dadToken, unaToken, replacementToken, ...sessionTokens]) {
    assert.equal(logs.includes(secret), false)
  }
})
