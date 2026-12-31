import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import sharp from 'sharp'
import { importEdition } from './import.js'
import { createServer } from './server.js'

test('thumbnail URLs exist only for matched picks, and image access follows the contributor audience', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'hr-thumbnails-'))
  t.after(() => rm(dataDir, { recursive: true, force: true }))
  await importEdition(fileURLToPath(new URL('./fixtures/edition.json', import.meta.url)), dataDir, { fixture: true })
  const directory = join(dataDir, 'thumbnails')
  await mkdir(directory)
  const picture = await sharp({ create: { width: 12, height: 12, channels: 3, background: '#f00' } }).webp().toBuffer()
  await writeFile(join(directory, '001.webp'), picture)
  await writeFile(join(directory, 'manifest.json'), JSON.stringify([
    { file: '001.webp', aliases: [{ title: 'paper moons', kind: 'album', credit: 'the lanterns' }] },
    { file: 'missing.webp', aliases: [{ title: 'The Long Hike', kind: 'Film' }] },
  ]))
  const app = await createServer({ dataDir, testViewers: true })
  t.after(() => app.close())
  const cookie = viewer => 'hr_test_viewer=' + viewer
  const get = (url, viewer) => app.inject({ url, remoteAddress: '127.0.0.1',
    headers: { host: '127.0.0.1', ...(viewer && { cookie: cookie(viewer) }) } })
  const roster = await (await get('/api/2026/people', 'dad')).json()
  const alex = roster.find(person => person.name === 'Alex Vale')
  assert.equal(alex.thumbnailUrls.length, alex.favourites.length)
  assert.equal(alex.thumbnailUrls[0], '/api/2026/thumbnails/001.webp')
  assert.equal(alex.thumbnailUrls[1], null)
  assert.equal((await get(alex.thumbnailUrls[0])).statusCode, 401)
  assert.equal((await get(alex.thumbnailUrls[0], 'empty')).statusCode, 404)
  assert.equal((await get('/api/2026/thumbnails/002.webp', 'dad')).statusCode, 404)
  const response = await get(alex.thumbnailUrls[0], 'dad')
  assert.equal(response.statusCode, 200)
  assert.equal(response.headers['content-type'], 'image/webp')
  assert.equal(response.headers['cache-control'], 'private, no-store')
  assert.deepEqual(response.rawPayload, picture)
})

test('the checked-in artwork index only references small, valid WebP thumbnails', async () => {
  const { readFile, stat } = await import('node:fs/promises')
  const manifest = JSON.parse(await readFile(new URL('./thumbnails/manifest.json', import.meta.url), 'utf8'))
  const aliases = new Set()
  for (const { file, aliases: picks } of manifest) {
    assert.match(file, /^\d{3}\.webp$/)
    const path = fileURLToPath(new URL('./thumbnails/' + file, import.meta.url))
    const { format, width, height } = await sharp(path).metadata()
    assert.equal(format, 'webp')
    assert.ok(width <= 192 && height <= 192)
    assert.ok((await stat(path)).size <= 16 * 1024)
    for (const pick of picks) {
      const key = JSON.stringify([pick.kind, pick.title, pick.credit].map(s => s.toLowerCase()))
      // Capitalization variants of the same pick may share the same asset.
      aliases.add(key)
    }
  }
  assert.ok(aliases.size >= manifest.length)
})
