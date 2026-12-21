import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { databaseFilename, openDatabase } from './database.js'
import { createServer } from './server.js'

test('rehearse private import, audience review, release and recovery with synthetic data', async t => {
  const root = await mkdtemp(join(tmpdir(), 'hr-publication-'))
  const data = join(root, 'data')
  const saved = join(root, 'backup')
  const restored = join(root, 'restored')
  const fixtures = join(root, 'fixtures')
  let source, target, writer
  t.after(async () => {
    writer?.close()
    await source?.close()
    await target?.close()
    await rm(root, { recursive: true, force: true })
  })

  await cp(new URL('./fixtures/', import.meta.url), fixtures, { recursive: true })
  const manifestPath = join(fixtures, 'edition.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  manifest.published = false
  await writeFile(manifestPath, JSON.stringify(manifest))

  function run(script, args, dataDir = data, status = 0) {
    const scriptPath = fileURLToPath(new URL(script, import.meta.url))
    const result = spawnSync(process.execPath, [scriptPath, ...args], {
      env: { ...process.env, DATA_DIR: dataDir }, encoding: 'utf8', timeout: 10000,
    })
    assert.ifError(result.error)
    assert.equal(result.status, status, result.stderr)
    return status === 0 ? result.stdout.trim() : result.stderr.trim()
  }
  const curate = (...args) => run('./curator.js', args)
  assert.match(run('./curator.js', ['publish'], root, 1), /unable to open database/i)
  assert.deepEqual(await readdir(root), ['fixtures'])
  run('./import.js', [manifestPath])
  assert.match(run('./curator.js', ['--fixtures', 'publish'], data, 1), /No matching imported edition/)
  assert.match(run('./curator.js', ['preview', 'missing'], data, 1), /Unknown viewer/)
  const preview = JSON.parse(curate('preview'))
  assert.equal(preview.published, false)
  const expected = {
    alex: [['trail', ['Alex Vale', 'Sam Brook']]],
    dad: [['other-stars', ['Alex Vale', 'Sam Brook']]],
    empty: [],
    priya: [['radio', ['Sam Brook', 'Priya Moss']]],
    sam: [['radio', ['Sam Brook', 'Priya Moss']], ['trail', ['Alex Vale', 'Sam Brook']]],
  }
  assert.deepEqual(Object.fromEntries(preview.viewers.map(viewer => [
    viewer.id, viewer.groups.map(group => [group.id, group.contributors.map(person => person.name)]),
  ])), expected)
  assert.deepEqual(JSON.parse(curate('preview', 'dad')).viewers, preview.viewers.filter(p => p.id === 'dad'))

  writer = openDatabase(data)
  writer.exec('PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0')
  source = await createServer({ dataDir: data })
  const origin = await source.listen({ host: '127.0.0.1', port: 0 })
  const tokens = Object.fromEntries(preview.viewers.map(({ id }) => [
    id, new URL(run('./invite.js', ['issue', id, origin])).hash.slice('#invite='.length),
  ]))

  async function request(base, path, status, options) {
    const response = await fetch(base + path, options)
    assert.equal(response.status, status, path)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    return response
  }
  async function exchange(base, token, status = 204) {
    const response = await request(base, '/api/auth/invite', status, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ token }),
    })
    return response.headers.get('set-cookie')?.split(';')[0]
  }
  const using = cookie => ({ headers: { Cookie: cookie } })
  const list = async (base, cookie) => (await request(base, '/api/2026/groups', 200, using(cookie))).json()
  const roster = async (base, group, cookie) =>
    (await request(base, '/api/2026/groups/' + group, 200, using(cookie))).json()

  await exchange(origin, tokens.dad, 401)
  curate('publish')
  const cookies = {}
  for (const [viewer, token] of Object.entries(tokens)) {
    cookies[viewer] = await exchange(origin, token)
    const groups = await list(origin, cookies[viewer])
    assert.deepEqual(groups.map(({ id, count }) => [id, count]),
      expected[viewer].map(([id, names]) => [id, names.length]))
    for (const [id, names] of expected[viewer]) {
      const group = await roster(origin, id, cookies[viewer])
      assert.deepEqual(group.map(person => person.name), names)
    }
  }
  const originalRoster = await roster(origin, 'other-stars', cookies.dad)
  const hiddenPhoto = (await roster(origin, 'radio', cookies.sam))[1].photos[0]

  curate('unpublish')
  await exchange(origin, tokens.dad, 401)
  await request(origin, '/api/me', 401, using(cookies.dad))
  await request(origin, '/api/2026/groups/other-stars', 401, using(cookies.dad))
  await request(origin, originalRoster[0].photos[0], 401, using(cookies.dad))
  assert.deepEqual(JSON.parse(curate('preview')).viewers, preview.viewers)

  curate('backup', saved)
  assert.deepEqual(await readdir(saved), [databaseFilename])
  assert.match(run('./curator.js', ['backup', saved], data, 1), /EEXIST/)
  assert.match(run('./curator.js', ['restore', saved, data], data, 1), /EEXIST/)
  assert.match(run('./curator.js', ['restore', saved, saved], data, 1), /EEXIST/)
  curate('restore', saved, restored)
  assert.deepEqual(await readdir(restored), [databaseFilename])
  assert.deepEqual(JSON.parse(run('./curator.js', ['preview'], restored)), preview)

  target = await createServer({ dataDir: restored })
  const restoredOrigin = await target.listen({ host: '127.0.0.1', port: 0 })
  await exchange(restoredOrigin, tokens.dad, 401)
  await request(restoredOrigin, '/api/me', 401, using(cookies.dad))
  assert.equal((await fetch(restoredOrigin + '/api/local/viewers')).status, 404)
  run('./curator.js', ['publish'], restored)
  assert.deepEqual(await (await request(restoredOrigin, '/api/me', 200, using(cookies.dad))).json(),
    { viewer: 'dad', preview: false })
  const fresh = await exchange(restoredOrigin, tokens.dad)
  const recoveredRoster = await roster(restoredOrigin, 'other-stars', fresh)
  assert.deepEqual(recoveredRoster, originalRoster)
  assert.equal(recoveredRoster[0].favourites.length, 10)
  for (const [index, file] of ['alex.png', 'alex-night.png'].entries()) {
    const result = await request(restoredOrigin, recoveredRoster[0].photos[index], 200, using(fresh))
    assert.equal(result.headers.get('content-type'), 'image/png')
    assert.deepEqual(Buffer.from(await result.arrayBuffer()), await readFile(join(fixtures, file)))
  }
  await request(restoredOrigin, '/api/2026/groups/radio', 404, using(fresh))
  await request(restoredOrigin, hiddenPhoto, 404, using(fresh))
  await request(restoredOrigin, hiddenPhoto, 200, using(cookies.sam))
  await request(restoredOrigin, originalRoster[0].photos[0], 401)
  await request(origin, '/api/me', 401, using(cookies.dad))

  run('./invite.js', ['revoke', 'dad'], restored)
  await exchange(restoredOrigin, tokens.dad, 401)
  await request(restoredOrigin, '/api/me', 401, using(cookies.dad))
  await request(restoredOrigin, '/api/me', 401, using(fresh))

  const damaged = openDatabase(saved)
  try {
    damaged.exec("PRAGMA foreign_keys = OFF; INSERT INTO grants VALUES (2026, 'missing', 'alex')")
  } finally {
    damaged.close()
  }
  const rejected = join(root, 'rejected')
  assert.match(run('./curator.js', ['restore', saved, rejected], data, 1), /failed SQLite integrity/)
  assert.ok(!(await readdir(root)).includes('rejected'))
})
