import assert from 'node:assert/strict'
import { execFile, execFileSync, spawnSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, realpath, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import sharp from 'sharp'
import { openDatabase } from './database.js'
import { convert, parseNote } from './obsidian.js'
import { upload } from './upload.js'
import { remote, runFly } from './fly-photos.js'
import { rollbackPhotos } from './publish-photos.js'
import { createServer } from './server.js'
import { issuePreview, revokePreview } from './preview.js'
import { newToken, digest } from './auth.js'

const note = `---
year: 2026
person_id: test
display_name: Test
---
## Top 10
| Rank | Work title | Type | Artist / director / author | Note |
| --- | --- | --- | --- | --- |
| 1 | Pick | Film | | |
## Profile photo
portrait.png
## Blurb
`
const clip = '\n## Video\n![[photos/test/show.mp4]]'

test('video is optional, unique and scoped to a single MP4 in the contributor folder', () => {
  assert.equal(parseNote(note + clip, 'test').submission.blurb, '')
  assert.equal(parseNote(note + 'Stored text' + clip, 'test').submission.blurb, 'Stored text')
  assert.equal(parseNote(note, 'test').video, null)
  for (const bad of [clip + clip, clip + '\nextra', ...['../show.mp4', 'show.mov', 'a/b.mp4',
    'show.mp4|100', 'show.mp4#time', '..\\show.mp4'].map(name => clip.replace('show.mp4', name)),
    clip.replace('/test/', '/other/'), clip.replace('photos/', 'https://example.org/')]) {
    assert.throws(() => parseNote(note + bad, 'test'))
  }
})

const available = ['ffmpeg', 'ffprobe'].every(tool => spawnSync(tool, ['-version']).status === 0)
test('private video sync, playback, replacement, removal and restored rollback', {
  skip: available ? false : 'Install FFmpeg for synthetic playback tests',
}, async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'hr-video-')))
  const folder = join(root, 'photos', 'test')
  await mkdir(folder, { recursive: true })
  const db = openDatabase(root)
  db.exec('DROP TABLE videos')
  const app = await createServer({ dataDir: root })
  t.after(async () => {
    await app.close()
    db.close()
    await rm(root, { recursive: true, force: true })
  })
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  await sharp({ create: { width: 32, height: 32, channels: 3, background: 'red' } }).png()
    .toFile(join(folder, 'portrait.png'))
  const source = join(folder, 'show.mp4')
  const file = join(root, 'test.md')
  await writeFile(file, note + 'Stored text' + clip)
  await assert.rejects(convert(root), /Missing or ambiguous/)
  const transfers = []
  async function run(args) {
    if (args[1] === 'console') return 'HR:' + JSON.stringify(await remote(root, args.at(-1).split(' ').slice(3)))
    if (args.at(-1).includes('/photos/')) transfers.push(args.at(-1))
    await copyFile(args.at(-2), join(root, args.at(-1).slice('/data/'.length)))
  }
  const fly = async (action, stage) => runFly([action, '--stage', join(root, stage), '--app', 'example',
    '--machine', 'abc123'], run, { root, data: await convert(root) })
  const generate = (color, codec = 'libx264') => execFileSync('ffmpeg', [
    '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=' + color + ':s=160x90:d=1',
    '-c:v', codec, '-pix_fmt', 'yuv420p', '-movflags', '+faststart', source,
  ])
  await writeFile(source, 'invalid')
  await assert.rejects(fly('prepare', 'invalid'), /incompatible MP4/)
  generate('blue', 'mpeg4')
  await assert.rejects(fly('prepare', 'codec'), /incompatible MP4/)
  generate('blue')
  const log = []
  await upload(['--dry-run', '--folder', root], {
    log: line => log.push(line), run: () => assert.fail('Dry run contacted Fly'),
  })
  assert.ok(log.includes('Video validated: test'))
  const bytes = await readFile(source)
  assert.equal((await fly('prepare', 'first')).videos[0].status, 'new')
  assert.equal((await fly('apply', 'first')).status, 'applied')
  assert.equal(transfers.length, 2)
  assert.deepEqual((await fly('prepare', 'same')).affected, [])
  const login = async (path, token) => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/' + path, headers: { origin, host: new URL(origin).host }, payload: { token } })
    assert.equal(res.statusCode, 204)
    return res.headers['set-cookie'].split(';')[0]
  }
  const get = (url, cookie = '', range, method = 'GET') =>
    app.inject({ method, url, headers: { cookie, ...(range && { range }) } })
  const profile = async cookie => (await get('/api/2026/people', cookie)).json()[0]
  const curator = await login('preview', issuePreview(db))
  const url = (await profile(curator)).video
  assert.equal((await get(url)).statusCode, 401)
  assert.deepEqual((await get(url, curator)).rawPayload, bytes)
  revokePreview(db)
  assert.equal((await get(url, curator, 'bytes=1-')).statusCode, 401)
  db.exec("UPDATE editions SET published=1; INSERT INTO people VALUES (2026,'guest','Guest')")
  const token = newToken()
  db.prepare("INSERT INTO invitations VALUES (2026,'guest',?)").run(digest(token))
  const viewer = await login('invite', token)
  assert.equal((await get(url, viewer, 'bytes=2-')).statusCode, 404)
  db.exec("INSERT INTO grants VALUES (2026,'guest','test')")
  assert.equal((await profile(viewer)).video, url)
  assert.equal((await profile(viewer)).blurb, 'Stored text')
  for (const [range, start, end] of [['0-1', 0, 2], ['2-', 2, bytes.length], ['-5', bytes.length - 5, bytes.length]]) {
    const res = await get(url, viewer, 'bytes=' + range)
    assert.equal(res.statusCode, 206)
    assert.equal(res.headers['content-range'], 'bytes ' + start + '-' + (end - 1) + '/' + bytes.length)
    assert.equal(res.headers['cache-control'], 'private, no-store')
    assert.equal(res.headers['content-type'], 'video/mp4')
    assert.deepEqual(res.rawPayload, bytes.subarray(start, end))
  }
  assert.equal((await get(url, viewer, undefined, 'HEAD')).headers['content-length'], String(bytes.length))
  for (const range of ['-0', '10-1', '999999-', '1-2,4-5']) {
    assert.equal((await get(url, viewer, 'bytes=' + range)).statusCode, 416)
  }
  await promisify(execFile)('ffmpeg', ['-v', 'error', '-xerror', '-headers', 'Cookie: ' + viewer + '\r\n',
    '-ss', '0.4', '-i', origin + url, '-frames:v', '1', '-f', 'null', '-'])
  db.exec('UPDATE editions SET published=0')
  assert.equal((await get(url, viewer)).statusCode, 401)
  db.exec('UPDATE editions SET published=1')
  generate('green')
  assert.equal((await fly('prepare', 'second')).videos[0].status, 'changed')
  await fly('apply', 'second')
  assert.equal((await get(url, viewer)).statusCode, 404)
  const replacement = (await profile(viewer)).video
  assert.deepEqual((await get(replacement, viewer)).rawPayload, await readFile(source))
  await writeFile(file, note + 'Stored text')
  const removal = await fly('prepare', 'remove')
  assert.equal(removal.videos[0].status, 'removed')
  await fly('apply', 'remove')
  assert.equal(transfers.length, 3)
  assert.equal((await profile(viewer)).blurb, 'Stored text')
  assert.equal((await profile(viewer)).video, undefined)
  assert.equal((await get(replacement, viewer)).statusCode, 404)
  const backup = join(root, 'backup'), dataDir = join(root, 'restored')
  for (const args of [['backup', backup], ['restore', backup, dataDir]]) {
    execFileSync(process.execPath, ['curator.js', ...args], { env: { ...process.env, DATA_DIR: root } })
  }
  assert.equal(await rollbackPhotos({ dataDir, id: removal.job }), 'rolled back')
  const restored = await createServer({ dataDir })
  try {
    const request = { url: replacement, headers: { cookie: viewer } }
    assert.deepEqual((await restored.inject(request)).rawPayload, await readFile(source))
    const copy = openDatabase(dataDir)
    copy.exec('DELETE FROM grants')
    copy.close()
    assert.equal((await restored.inject(request)).statusCode, 404)
  } finally {
    await restored.close()
  }
})
