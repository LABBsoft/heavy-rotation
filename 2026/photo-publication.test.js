import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import sharp from 'sharp'
import { importEdition } from './import.js'
import { createServer } from './server.js'
import { openDatabase } from './database.js'
import { preparePhotos } from './prepare-photos.js'
import { applyPhotos, rollbackPhotos } from './publish-photos.js'
import { revisionPath } from './photo-storage.js'

const fixtures = fileURLToPath(new URL('./fixtures/edition.json', import.meta.url))
const curator = fileURLToPath(new URL('./curator.js', import.meta.url))
const invite = fileURLToPath(new URL('./invite.js', import.meta.url))
const prepare = fileURLToPath(new URL('./prepare-photos.js', import.meta.url))
const publish = fileURLToPath(new URL('./publish-photos.js', import.meta.url))

test('standalone CLI starts a private edition and rejects a stale plan', async t => {
  const root = await mkdtemp(join(tmpdir(), 'hr-photo-cli-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dataDir = join(root, 'data')
  await mkdir(dataDir)
  await sharp({ create: { width: 12, height: 12, channels: 3, background: 'blue' } })
    .png().toFile(join(root, 'photo.png'))
  const manifest = join(root, 'manifest.json')
  await writeFile(manifest, JSON.stringify({ year: 2026, contributors: [{
    person: 'new-friend', submission: { name: 'New Friend', blurb: '', favourites: [] },
    photos: [{ key: 'profile', source: 'photo.png' }],
  }] }))
  const env = { ...process.env, DATA_DIR: dataDir }
  const cli = (script, ...args) => JSON.parse(execFileSync(process.execPath, [script, ...args], { env, encoding: 'utf8' }))
  const initial = join(root, 'initial')
  const stale = join(root, 'stale')
  assert.ok(cli(prepare, '--manifest', manifest, '--stage', initial).job)
  assert.ok(cli(prepare, '--manifest', manifest, '--stage', stale).job)
  assert.equal(cli(publish, 'apply', '--stage', initial).status, 'applied')
  await assert.rejects(applyPhotos({ stage: stale, dataDir }), /Edition changed/)
  const db = openDatabase(dataDir)
  try {
    assert.equal(db.prepare('SELECT published FROM editions WHERE year = 2026').get().published, 0)
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM photo_files').get().count, 1)
  } finally {
    db.close()
  }
})

test('prepare, transfer, serve and restore private photo revisions', async t => {
  const root = await mkdtemp(join(tmpdir(), 'hr-photo-publication-'))
  const dataDir = join(root, 'data')
  const apps = []
  t.after(async () => {
    await Promise.all(apps.map(app => app.close()))
    await rm(root, { recursive: true, force: true })
  })
  const manifest = join(root, 'curator.json')
  const env = { ...process.env, DATA_DIR: dataDir }
  const cli = (script, ...args) => execFileSync(process.execPath, [script, ...args], { env, encoding: 'utf8' }).trim()
  await importEdition(fixtures, dataDir)
  async function service(dataDir) {
    const app = await createServer({ dataDir })
    apps.push(app)
    return app
  }
  const app = await service(dataDir)
  async function signIn(link) {
    const response = await app.inject({ method: 'POST', url: '/api/auth/invite', payload: {
      token: new URL(link).hash.slice('#invite='.length),
    } })
    assert.equal(response.statusCode, 204)
    return response.headers['set-cookie'].split(';')[0]
  }
  const link = id => cli(invite, 'issue', id, 'http://127.0.0.1')
  const dadLink = link('dad')
  const dad = await signIn(dadLink)
  const denied = await signIn(link('empty'))
  async function request(url, cookie, statusCode = 200, service = app) {
    const response = await service.inject({ url, headers: cookie ? { cookie } : {} })
    assert.equal(response.statusCode, statusCode, url)
    assert.equal(response.headers['cache-control'], 'private, no-store')
    return response
  }
  const roster = async () => (await request('/api/2026/groups/other-stars', dad)).json()
  const [alex, sam] = await roster()
  const oldPhoto = alex.photoDetails[0]
  assert.equal(oldPhoto.hasHiRes, false)
  const oldBytes = (await request(alex.photos[0], dad)).rawPayload
  assert.deepEqual((await request(oldPhoto.small, dad)).rawPayload, oldBytes)

  async function image(edge, name = edge, color = 'orange') {
    await sharp({ create: { width: edge, height: 91, channels: 3, background: color } })
      .withMetadata({ orientation: 6 })
      .withExifMerge({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '12/1 34/1 56/1' } })
      .jpeg().toFile(join(root, name + '.jpg'))
  }
  for (const edge of [480, 481, 1600, 1601]) await image(edge)
  const raw = await sharp(join(root, '1601.jpg')).metadata()
  assert.equal(raw.orientation, 6)
  assert.ok(raw.exif.includes(Buffer.from('Exif')))

  async function plan(name, contributors, options = {}) {
    await writeFile(manifest, JSON.stringify({ year: 2026, contributors }))
    const stage = join(root, name)
    return { stage, report: await preparePhotos({ manifest, stage, dataDir, ...options }) }
  }
  const input = { person: 'alex', photos: [
    { key: 'profile', legacyId: oldPhoto.id, source: '480.jpg' },
    ...[481, 1600, 1601].map(edge => ({ key: 'edge-' + edge, source: edge + '.jpg' })),
  ] }
  const preview = await plan('preview', [input], { dryRun: true })
  assert.deepEqual(preview.report.changed, ['alex/profile'])
  assert.equal(preview.report.new.length, 3)
  const initial = await plan('initial', [input], { person: 'alex', photosOnly: true })
  assert.equal((await applyPhotos({ stage: initial.stage, dataDir })).transferred, 8)
  const updated = (await roster())[0]
  assert.equal(updated.photos[0], alex.photos[0])
  assert.equal(updated.photos[1], alex.photos[1])
  assert.deepEqual((await roster())[1].photos, sam.photos)
  const paths = photo => [photo.small, photo.medium, photo.original, photo.download]
  const prepared = updated.photoDetails.filter(photo => photo.width !== null)
  for (const [index, edge] of [480, 481, 1600, 1601].entries()) {
    const photo = prepared[index]
    assert.equal(photo.role, index ? 'gallery' : 'profile')
    assert.equal(photo.width, 91)
    assert.equal(photo.height, edge)
    assert.equal(photo.hasHiRes, edge > 1600)
    const expected = [Math.min(edge, 480), Math.min(edge, 1600), edge, edge]
    for (const [variant, url] of paths(photo).entries()) {
      const response = await request(url, dad)
      const metadata = await sharp(response.rawPayload).metadata()
      assert.equal(metadata.height, expected[variant])
      assert.equal(metadata.exif, undefined)
      assert.equal(metadata.orientation, undefined)
      assert.equal(metadata.format, expected[variant] < edge ? 'webp' : 'jpeg')
      assert.equal(Number(response.headers['content-length']), response.rawPayload.length)
      if (variant === 3) assert.match(response.headers['content-disposition'], /^attachment; .*\.jpg"$/)
      await request(url, denied, 404)
      await request(url, undefined, 401)
    }
  }

  const lateInput = {
    person: 'late', submission: { name: 'Late Friend', blurb: 'Synthetic', favourites: [] },
    grantTo: ['dad'], photos: [{ key: 'portrait', source: '1601.jpg' }],
  }
  const late = await plan('late', [lateInput])
  const job = JSON.parse(await readFile(join(late.stage, 'job.json')))
  const photo = job.changes[0].after[0]
  const source = revisionPath(late.stage, job.year, photo.id, photo.revision)
  const medium = join(source, 'medium.webp')
  await rename(medium, medium + '.held')
  await assert.rejects(applyPhotos({ stage: late.stage, dataDir }), /ENOENT/)
  assert.equal((await roster()).length, 2)
  assert.deepEqual((await applyPhotos({ stage: late.stage, dataDir, neededOnly: true })).files, [medium])
  await rename(medium + '.held', medium)
  assert.equal((await applyPhotos({ stage: late.stage, dataDir })).transferred, 1)
  assert.equal((await applyPhotos({ stage: late.stage, dataDir })).transferred, 0)
  const unchanged = await plan('unchanged', [lateInput])
  assert.equal((await applyPhotos({ stage: unchanged.stage, dataDir })).status, 'unchanged')
  const latePhoto = (await roster())[2].photoDetails[0]
  assert.equal(latePhoto.id, photo.id)
  await request(latePhoto.download, dad)
  await request(latePhoto.download, denied, 404)
  const db = openDatabase(dataDir)
  try {
    db.prepare('DELETE FROM grants WHERE year = 2026 AND viewer_id = ? AND person_id = ?').run('dad', 'late')
  } finally {
    db.close()
  }
  const revoked = await plan('revoked', [lateInput])
  assert.equal((await applyPhotos({ stage: revoked.stage, dataDir })).status, 'unchanged')
  await request(latePhoto.download, dad, 404)

  const priorMedium = (await request(prepared[3].medium, dad)).rawPayload
  const local = await plan('single', [{ person: 'alex', photos: [
    { key: 'edge-1601', source: '1601.jpg' },
  ] }], { single: true })
  assert.equal((await applyPhotos({ stage: local.stage, dataDir })).transferred, 1)
  const localPhoto = (await roster())[0].photoDetails.find(photo => photo.id === prepared[3].id)
  assert.equal(localPhoto.hasHiRes, false)
  const localFull = (await request(localPhoto.download, dad)).rawPayload
  assert.deepEqual((await request(localPhoto.small, dad)).rawPayload, localFull)

  const backup = join(root, 'backup')
  const restore = join(root, 'restored')
  cli(curator, 'backup', backup)
  cli(curator, 'restore', backup, restore)
  const restored = await service(restore)
  assert.deepEqual((await request(localPhoto.download, dad, 200, restored)).rawPayload, localFull)
  await request(localPhoto.download, denied, 404, restored)
  assert.equal(await rollbackPhotos({ dataDir: restore, id: local.report.job }), 'rolled back')
  assert.deepEqual((await request(localPhoto.medium, dad, 200, restored)).rawPayload, priorMedium)
  assert.equal(await rollbackPhotos({ dataDir, id: late.report.job }), 'rolled back')
  await request(latePhoto.download, dad, 404)
  assert.deepEqual((await roster())[0].photos, updated.photos)
  cli(curator, 'unpublish')
  for (const url of paths(localPhoto)) await request(url, dad, 401)
  cli(curator, 'publish')
  const secondDevice = await signIn(dadLink)
  const logout = await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie: dad } })
  assert.equal(logout.statusCode, 204)
  for (const url of paths(localPhoto)) await request(url, dad, 401)
  cli(invite, 'revoke', 'dad')
  for (const url of paths(localPhoto)) await request(url, secondDevice, 401)
})
