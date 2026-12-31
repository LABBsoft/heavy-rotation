import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { openDatabase } from './database.js'
import { digest, newToken } from './auth.js'
import { issuePreview } from './preview.js'
import { galleryPhotos } from './photo-viewer.js'
import { importEdition } from './import.js'
import { createServer } from './server.js'
import { prepareAudience } from './yearbook-api.js'

const manifest = fileURLToPath(new URL('./fixtures/edition.json', import.meta.url))

test('Deadlock changes only the authorized viewer display name across access paths', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'hr-names-'))
  const db = openDatabase(dataDir)
  const app = await createServer({ dataDir })
  t.after(async () => {
    await app.close()
    db.close()
    await rm(dataDir, { recursive: true, force: true })
  })
  db.exec(`
    INSERT INTO editions VALUES (2026, 1, 0);
    INSERT INTO people VALUES (2026, 'luciano-abbott', 'Canonical'), (2026, 'other', 'Canonical'),
      (2026, 'member', 'Member'), (2026, 'guest', 'Guest');
    INSERT INTO submissions VALUES (2026, 'luciano-abbott', 0, ''), (2026, 'other', 1, '');
    INSERT INTO photos VALUES ('portrait', 2026, 'luciano-abbott', 0, 'image/png', X'00'),
      ('photo', 2026, 'luciano-abbott', 1, 'image/png', X'00');
    INSERT INTO groups VALUES (2026, 'g-123', 'DeAdLoCk', 1, ''), (2026, 'deadlock', 'Deadlock Fans', 2, '');
    INSERT INTO memberships VALUES (2026, 'g-123', 'member'), (2026, 'g-123', 'luciano-abbott'),
      (2026, 'deadlock', 'member'), (2026, 'deadlock', 'guest'),
      (2026, 'deadlock', 'luciano-abbott'), (2026, 'deadlock', 'other');
  `)
  async function login(viewer) {
    const token = viewer ? newToken() : issuePreview(db)
    if (viewer) db.prepare('INSERT INTO invitations VALUES (2026, ?, ?)').run(viewer, digest(token))
    const response = await app.inject({
      method: 'POST', url: '/api/auth/' + (viewer ? 'invite' : 'preview'),
      headers: { host: 'localhost', origin: 'http://localhost' }, payload: { token },
    })
    assert.equal(response.statusCode, 204)
    return response.headers['set-cookie'].split(';')[0]
  }
  const get = (cookie, path) => app.inject({ url: '/api/2026/' + path, headers: { cookie } })
  const names = async (cookie, path = 'people') => (await get(cookie, path)).json().map(p => p.name)
  const member = await login('member')
  const guest = await login('guest')
  assert.deepEqual(await names(member), ['lalo', 'Canonical'])
  assert.equal(galleryPhotos((await get(member, 'people')).json())[0].name, 'lalo')
  assert.deepEqual(await names(member, 'groups/g-123'), ['lalo'])
  assert.deepEqual(await names(member, 'groups/deadlock'), ['lalo', 'Canonical'])
  assert.deepEqual(await names(guest), ['Canonical', 'Canonical'])
  assert.equal((await get(guest, 'groups/g-123')).statusCode, 404)

  db.exec("DELETE FROM memberships WHERE person_id = 'luciano-abbott'")
  assert.deepEqual(await names(member), ['Canonical'])
  db.exec("INSERT INTO grants VALUES (2026, 'member', 'luciano-abbott')")
  assert.deepEqual(await names(member, 'groups/other-stars'), ['lalo'])
  db.exec("INSERT INTO groups VALUES (2026, 'duplicate', 'deadlock', 3, '')")
  assert.deepEqual(await names(member), ['Canonical', 'Canonical'])
  db.exec("DELETE FROM groups WHERE id = 'duplicate'; UPDATE groups SET name = 'Former' WHERE id = 'g-123'")
  assert.deepEqual(await names(member), ['Canonical', 'Canonical'])
  db.exec("UPDATE groups SET name = 'Deadlock' WHERE id = 'g-123'; UPDATE editions SET published = 0")
  assert.equal((await get(member, 'people')).statusCode, 401)
  assert.deepEqual(await names(await login()), ['Canonical', 'Canonical'])
})

test('production startup rejects local fixture mode', () => {
  const entry = fileURLToPath(new URL('./server.js', import.meta.url))
  const result = spawnSync(process.execPath, [entry, '--local-fixtures'], {
    env: { ...process.env, NODE_ENV: 'production' }, encoding: 'utf8', timeout: 5000,
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /Local test viewers are disabled in production/)
})

test('local fixture viewers see only current, edition-scoped grants and memberships', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'hr-fixtures-'))
  let normal, app, db
  t.after(async () => {
    db?.close()
    await normal?.close()
    await app?.close()
    await rm(dataDir, { recursive: true, force: true })
  })
  await importEdition(manifest, dataDir, { fixture: true })
  app = await createServer({ dataDir, testViewers: true })
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  db = openDatabase(dataDir)

  async function choose(viewer) {
    const response = await fetch(origin + '/api/local/viewer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify({ viewer }),
    })
    assert.equal(response.status, 204)
    const cookie = response.headers.get('set-cookie')
    assert.match(cookie, /HttpOnly; SameSite=Strict/)
    return cookie.split(';')[0]
  }

  const get = async (path, cookie, status = 200) => {
    const response = await fetch(origin + '/api' + path, { headers: cookie ? { Cookie: cookie } : {} })
    assert.equal(response.status, status, path)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    return response
  }
  const groups = async cookie => (await (await get('/2026/groups', cookie)).json())
    .map(({ id, count }) => [id, count])
  const roster = async (id, cookie) => (await get('/2026/groups/' + id, cookie)).json()

  await get('/2026/groups', null, 401)
  const dad = await choose('dad')
  const alex = await choose('alex')
  const sam = await choose('sam')
  const empty = await choose('empty')
  assert.deepEqual(await groups(empty), [])
  assert.deepEqual(await groups(dad), [['other-stars', 2]])
  assert.deepEqual(await groups(alex), [['trail', 2]])
  assert.deepEqual(await groups(sam), [['radio', 2], ['trail', 2]])

  const people = async cookie => (await get('/2026/people', cookie)).json()
  await get('/2026/people', null, 401)
  assert.deepEqual(await people(empty), [])
  assert.deepEqual((await people(dad)).map(row => row.name), ['Alex Vale', 'Sam Brook'])
  assert.deepEqual((await people(alex)).map(row => row.name), ['Alex Vale', 'Sam Brook'])
  const combined = await people(sam)
  assert.deepEqual(combined.map(row => row.name), ['Alex Vale', 'Sam Brook', 'Priya Moss'])
  assert.equal(new Set(combined.flatMap(row => row.photos)).size, 8)
  assert.equal(combined.flatMap(row => row.photoDetails).length, 8)
  assert.deepEqual(galleryPhotos(combined).map(photo => photo.contributor), [0, 0, 1, 1, 2])

  const dadRoster = await roster('other-stars', dad)
  assert.deepEqual(dadRoster.map(person => person.name), ['Alex Vale', 'Sam Brook'])
  assert.deepEqual(Object.keys(dadRoster[0]).sort(), ['blurb', 'favourites', 'name', 'photoDetails', 'photos'])
  assert.match(dadRoster[0].blurb, /<h2>Moon log<\/h2>/)
  assert.equal(dadRoster[0].favourites.length, 10)
  assert.deepEqual(dadRoster[0].favourites[0],
    ['Paper Moons', 'Album', 'The Lanterns', 'I kept coming back to the quiet last track.'])
  assert.deepEqual(dadRoster[0].favourites[9], ['The Tenth Track', 'Film'])
  await get('/2026/groups/radio', dad, 404)
  await get('/2026/groups/other-stars', alex, 404)
  const samRoster = await roster('radio', sam)
  assert.deepEqual(samRoster.map(person => person.name), ['Sam Brook', 'Priya Moss'])
  for (const [index, file] of ['alex.png', 'alex-night.png'].entries()) {
    const path = dadRoster[0].photos[index].slice(4)
    const response = await get(path, dad)
    assert.equal(response.headers.get('content-type'), 'image/png')
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), await readFile(new URL('./fixtures/' + file, import.meta.url)))
  }

  const priyaPhoto = samRoster[1].photos[0].slice(4)
  await get(priyaPhoto, null, 401)
  await get(priyaPhoto, dad, 404)
  await get(priyaPhoto, alex, 404)
  const dadPhoto = db.prepare("SELECT id FROM photos WHERE person_id = 'dad'").get().id
  await get('/photos/' + dadPhoto, alex, 404)

  db.exec("DELETE FROM grants WHERE viewer_id = 'alex' AND person_id = 'sam'")
  assert.deepEqual(await groups(alex), [['trail', 2]])
  db.exec("INSERT INTO memberships VALUES (2026, 'trail', 'dad')")
  assert.deepEqual(await groups(dad), [['trail', 3]])
  db.exec("DELETE FROM grants WHERE viewer_id = 'dad' AND person_id = 'alex'")
  assert.deepEqual(await groups(dad), [['trail', 3]])
  db.exec("DELETE FROM memberships WHERE person_id = 'dad'")
  assert.deepEqual(await groups(dad), [['other-stars', 1]])
  await get(dadRoster[0].photos[0].slice(4), dad, 404)
  assert.deepEqual((await people(dad)).map(row => row.name), ['Sam Brook'])

  db.exec(`
    INSERT INTO editions VALUES (2027, 1, 1);
    INSERT INTO people VALUES (2027, 'sam', 'Sam'), (2027, 'dad', 'Dad');
    INSERT INTO submissions VALUES (2027, 'sam', 0, 'Next year');
    INSERT INTO grants VALUES (2027, 'dad', 'sam');
  `)
  assert.deepEqual(prepareAudience(db).roster(2027, 'dad', 'other-stars').map(person => person.blurb), ['Next year'])
  assert.deepEqual(await groups(dad), [['other-stars', 1]])
  db.exec('UPDATE editions SET published = 0 WHERE year = 2026')
  assert.deepEqual(await people(sam), [])
  assert.deepEqual(await groups(dad), [])
  await get('/2026/groups/other-stars', dad, 404)
  await get(dadRoster[1].photos[0].slice(4), dad, 404)
  await choose(null)
  await get('/2026/groups', null, 401)

  const otherHost = await app.inject({ url: '/api/local/viewers', headers: { host: 'example.com' }, remoteAddress: '127.0.0.1' })
  assert.equal(otherHost.statusCode, 404)
  const otherPeer = await app.inject({ url: '/api/local/viewers', headers: { host: '127.0.0.1' }, remoteAddress: '192.0.2.1' })
  assert.equal(otherPeer.statusCode, 404)

  normal = await createServer({ dataDir })
  assert.equal((await normal.inject('/api/local/viewers')).statusCode, 404)
  assert.equal((await normal.inject({ url: '/api/2026/groups', headers: { cookie: dad } })).statusCode, 401)
  assert.equal((await normal.inject({ url: dadRoster[1].photos[0], headers: { cookie: dad } })).statusCode, 401)
})

test('a failed snapshot import preserves the existing edition', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'hr-import-'))
  let db, app
  t.after(async () => {
    db?.close()
    await app?.close()
    await rm(dataDir, { recursive: true, force: true })
  })
  const source = join(dataDir, 'edition.json')
  const edition = JSON.parse(await readFile(manifest, 'utf8'))
  edition.submissions = []
  edition.grants = []
  await writeFile(source, JSON.stringify(edition))
  await importEdition(source, dataDir)
  edition.published = false
  edition.grants = [{ viewer: 'dad', contributor: 'unknown' }]
  await writeFile(source, JSON.stringify(edition))
  await assert.rejects(importEdition(source, dataDir), /FOREIGN KEY/)
  db = openDatabase(dataDir)
  assert.equal(db.prepare('SELECT published FROM editions WHERE year = 2026').get().published, 1)
  assert.equal(db.prepare('SELECT count(*) AS count FROM people').get().count, 5)

  app = await createServer({ dataDir, testViewers: true })
  const local = { host: '127.0.0.1' }
  assert.deepEqual((await app.inject({ url: '/api/local/viewers', headers: local })).json(), [])
  assert.equal((await app.inject({
    method: 'POST', url: '/api/local/viewer', headers: local, payload: { viewer: 'dad' },
  })).statusCode, 404)
})

test('mobile sample includes ten complete picks per contributor', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'hr-mobile-'))
  let db
  t.after(async () => {
    db?.close()
    await rm(dataDir, { recursive: true, force: true })
  })
  await importEdition(fileURLToPath(new URL('./fixtures/mobile/edition.json', import.meta.url)), dataDir)
  db = openDatabase(dataDir)
  const counts = db.prepare(`
    SELECT COUNT(*) AS n FROM favourites JOIN submissions USING(year, person_id)
    JOIN photos USING(year, person_id)
    WHERE photos.position = 0 AND length(photos.bytes) AND blurb <> ''
      AND title <> '' AND credit <> '' AND kind <> '' AND note <> ''
    GROUP BY person_id
  `).all()
  assert.deepEqual(counts.map(row => row.n), [10, 10, 10, 10])
})
