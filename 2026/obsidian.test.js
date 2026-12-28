import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { constants } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import sharp from 'sharp'
import { openDatabase } from './database.js'
import { remote, runFly } from './fly-photos.js'
import { importEdition } from './import.js'
import { convert, parseNote, submissionFolder } from './obsidian.js'
import { upload } from './upload.js'
import { rollbackPhotos } from './publish-photos.js'
import { createServer } from './server.js'

const here = fileURLToPath(new URL('.', import.meta.url))
const note = `---
year: 2026
person_id: empty
display_name: "Una Reed"
---
## Top 10
%% instructions %%
| Rank | Work title | Type | Artist / director / author | Note |
| ---: | --- | --- | --- | --- |
${Array.from({ length: 10 }, (_, i) => '| ' + (10 - i) + ' | Star \\| ' + i + ' | Film | A. Moon | <b>Great</b> |').join('\n')}

## Blurb
First.

Second.
## Profile photo
![[2026/photos/empty/z.heic]]
## Gallery
![[ignore me.jpg]]`

test('accepts one to ten picks with omitted or blank template rows', () => {
  const picks = rows => parseNote(note.replace(/^\| 10 \|[\s\S]*?(?=\n\n## Blurb)/m, rows), 'empty').submission.favourites
  const first = '| 1 | Dawn | Film | | |'
  const second = '| 2 | Dusk | Album | | |'
  assert.equal(picks(first).length, 1)
  const blank = Array.from({ length: 8 }, (_, i) => '| ' + (i + 3) + ' | | | | |')
  assert.deepEqual(picks([second, first, ...blank].join('\n')).map(p => p.title), ['Dawn', 'Dusk'])
  assert.throws(() => picks(blank.join('\n')), /at least one/)
  assert.throws(() => picks(second), /without gaps/)
  assert.throws(() => picks(first + '\n| 2 | | | | unfinished |'), /title and type/)
  assert.throws(() => picks(first + '\n| 11 | Extra | Film | | |'), /unique ranks/)
})

test('rejects malformed metadata, duplicate sections, bad ranks and ambiguous portraits', () => {
  for (const [from, to] of [
    ['2026', '2027'], ['empty', 'other'], ['year:', 'year: 2026\nyear:'],
    ['Una Reed', ' '], ['## Blurb', '## Blurb\n## Blurb'], ['| Note', '| Unknown'],
    ['| 10 |', '| 1 |'], ['| 10 |', '| 0 |'], ['Film', ''], ['z.heic]]', 'z.heic]]\n![[x]]'],
  ]) assert.throws(() => parseNote(note.replace(from, to), 'empty'))
  assert.throws(() => parseNote(note, '../empty'))
})

test('accepts a separately named submission directory and rejects missing or in-repo data', async t => {
  const root = await mkdtemp(join(tmpdir(), 'Submission Data '))
  t.after(() => rm(root, { recursive: true, force: true }))
  await assert.rejects(submissionFolder(root), /folder containing 2026/)
  await mkdir(join(root, 'photos'))
  assert.equal(await submissionFolder(root), await realpath(root))
  await writeFile(join(root, '~~obsidian submission template.md'), 'Template')
  await assert.rejects(convert(root), /No contributor notes/)
  await writeFile(join(root, 'broken.md'), 'Incomplete submission')
  await assert.rejects(convert(root), /broken\.md/)
  await assert.rejects(submissionFolder(join(here, '..')), /outside the repository/)
})

test('HEIC errors identify the actual file and mislabeled still images decode by content', async t => {
  const root = await mkdtemp(join(tmpdir(), 'curator images '))
  t.after(() => rm(root, { recursive: true, force: true }))
  const folder = join(root, 'photos', 'empty')
  await mkdir(folder, { recursive: true })
  await writeFile(join(root, 'empty.md'), note)
  const portrait = join(folder, 'z.heic')
  const dryRun = () => execFileSync(process.execPath,
    [join(here, 'obsidian.js'), '--folder', root, '--dry-run'], { stdio: 'pipe' })
  await writeFile(portrait, 'invalid')
  assert.throws(dryRun, error => /photos[\\/]empty[\\/]z\.heic \(7 bytes\)/.test(error.stderr.toString()))
  for (const format of ['jpeg', 'png', 'webp']) {
    const bytes = await sharp({ create: { width: 20, height: 20, channels: 3, background: 'blue' } })
      .toFormat(format).toBuffer()
    await writeFile(portrait, bytes)
    dryRun()
    assert.deepEqual(await readFile(portrait), bytes)
  }
})

test('private folder through simulated Fly SFTP, interrupted retry, authorized roster, edits and rollback', async t => {
  const root = await mkdtemp(join(tmpdir(), 'curator test '))
  const dataDir = join(root, 'data')
  const year = join(root, '2026')
  const folder = join(year, 'photos', 'empty')
  const file = join(year, 'empty.md')
  const manifest = join(year, 'inventory.json')
  let db, app
  t.after(async () => {
    db?.close()
    await app?.close()
    await rm(root, { recursive: true, force: true })
  })
  await mkdir(folder, { recursive: true })
  await copyFile(join(here, 'fixtures/synthetic.heic'), join(folder, 'z.heic'))
  for (const name of ['b.jpg', 'a.JPG']) {
    await sharp({ create: { width: 60, height: 48, channels: 3, background: 'red' } }).jpeg().toFile(join(folder, name))
  }
  const videos = ['clip.mp4', 'second.MP4', 'clip.mov', 'z.MOV']
  for (const video of videos) await writeFile(join(folder, video), 'local video')
  for (const path of ['clip.mp4', 'z.MOV', '../empty/z.heic', 'photos/other/z.heic', 'missing.jpg']) {
    await writeFile(file, note.replace('2026/photos/empty/z.heic', path))
    await assert.rejects(convert(year), /Profile/)
  }
  await mkdir(join(year, 'photos', 'someone'))
  await writeFile(join(year, 'photos', 'someone', 'z.heic'), 'other')
  await writeFile(file, note.replace('2026/photos/empty/', ''))
  assert.equal((await convert(year)).contributors[0].photos[0].source, 'photos/empty/z.heic')
  const plain = note.replace(/^\| (?:[4-9]|10) \|.*\n/gm, '').replace('![[2026/photos/empty/z.heic]]', 'z.heic')
  for (const invalid of ['../someone/z.heic', 'z.heic\nb.jpg', '']) {
    await writeFile(file, plain.replace('z.heic', invalid))
    await assert.rejects(convert(year), /Profile/)
  }
  await writeFile(file, plain.replaceAll('\n', '\r\n'))
  function cli(script, ...args) {
    return execFileSync(process.execPath, [join(here, script), ...args], {
      encoding: 'utf8', env: { ...process.env, DATA_DIR: dataDir },
    })
  }
  const template = '~~Obsidian_Submission_Template.md'
  await writeFile(join(year, template), 'Unfilled template')
  await writeFile(join(root, 'unrelated.md'), 'Ignore this vault note')
  const progress = cli('obsidian.js', '--folder', root, '--dry-run')
  assert.match(progress, /empty: skipped 4 video/)
  assert.ok(progress.includes('[1/3] Checking photos/empty/z.heic'))
  assert.ok(progress.includes('[3/3] Checking photos/empty/b.jpg'))
  assert.match(progress, /Validated 3 photos for 1 contributor/)
  assert.deepEqual((await readdir(year)).sort(), ['empty.md', 'photos', template])
  assert.match(cli('obsidian.js', '--folder', root, '--output', 'inventory.json'), /empty: skipped 4 video/)
  assert.doesNotMatch(await readFile(manifest, 'utf8'), /\.(?:mp4|mov)/i)
  for (const video of videos) assert.equal(await readFile(join(folder, video), 'utf8'), 'local video')
  cli('obsidian.js', '--folder', year, '--output', 'direct.json')
  assert.deepEqual(await readFile(manifest), await readFile(join(year, 'direct.json')))
  const record = JSON.parse(await readFile(manifest)).contributors[0]
  assert.deepEqual(record.photos.map(photo => photo.source), ['z.heic', 'a.JPG', 'b.jpg'].map(name => 'photos/empty/' + name))
  await importEdition(join(here, 'fixtures/edition.json'), dataDir)
  db = openDatabase(dataDir)
  db.exec('ALTER TABLE favourites DROP COLUMN credit; ALTER TABLE favourites DROP COLUMN note')
  db.close()
  db = openDatabase(dataDir)
  assert.deepEqual({ ...db.prepare('SELECT title, credit, note FROM favourites WHERE position = 9').get() },
    { title: 'The Tenth Track', credit: '', note: '' })
  app = await createServer({ dataDir })
  const link = cli('invite.js', 'issue', 'dad', 'http://127.0.0.1')
  const login = await app.inject({ method: 'POST', url: '/api/auth/invite',
    payload: { token: new URL(link).hash.slice('#invite='.length) } })
  const headers = { cookie: login.headers['set-cookie'].split(';')[0] }
  const roster = async () => (await app.inject({ url: '/api/2026/groups/other-stars', headers })).json()
  const original = await roster()
  let transfers = 0
  async function simulated(args) {
    assert.deepEqual(args.slice(args.indexOf('--app'), args.indexOf('--app') + 4), ['--app', 'example', '--machine', 'abc123'])
    if (args[1] === 'console') {
      return 'HR:' + JSON.stringify(await remote(dataDir, args.at(-1).split(' ').slice(3)))
    }
    assert.deepEqual(args.slice(0, 3), ['ssh', 'sftp', 'put'])
    const dest = join(dataDir, args.at(-1).slice('/data/'.length))
    if (args.at(-1).includes('/photos/') && ++transfers === 2) {
      await writeFile(dest, 'partial')
      throw new Error('interrupted')
    }
    await copyFile(args.at(-2), dest, constants.COPYFILE_EXCL)
  }
  const fly = (action, stage) => runFly([action, '--stage', join(root, stage), '--app', 'example', '--machine', 'abc123',
    ...(action === 'prepare' ? ['--manifest', manifest] : [])], simulated)
  assert.equal((await fly('prepare', 'one')).new.length, 3)
  db.exec('UPDATE editions SET published = 0')
  await assert.rejects(fly('apply', 'one'), /publication state changed/)
  db.exec('UPDATE editions SET published = 1')
  await assert.rejects(fly('apply', 'one'), /interrupted/)
  assert.equal(db.prepare('SELECT count(*) AS n FROM submissions').get().n, 4)
  assert.equal((await fly('apply', 'one')).status, 'applied')
  assert.equal((await fly('apply', 'one')).status, 'already applied')
  assert.equal(transfers, 4)
  assert.deepEqual(await roster(), original)
  db.exec("INSERT INTO grants VALUES (2026, 'dad', 'empty')")
  const added = (await roster())[2]
  assert.equal(added.blurb, 'First.\n\nSecond.')
  assert.equal(added.favourites.length, 3)
  assert.deepEqual(added.favourites[0], ['Star | 9', 'Film', 'A. Moon', '<b>Great</b>'])
  assert.equal(added.photoDetails[0].width, 64)
  assert.equal((await app.inject({ url: added.photos[0], headers })).headers['content-type'], 'image/jpeg')
  assert.deepEqual((await fly('prepare', 'same')).affected, [])
  record.submission.favourites[0].note = 'Edited'
  await writeFile(manifest, JSON.stringify({ year: 2026, contributors: [record] }))
  const edit = await fly('prepare', 'edit')
  assert.equal((await fly('apply', 'edit')).transferred, 0)
  assert.equal((await roster())[2].favourites[0][3], 'Edited')
  assert.equal(await rollbackPhotos({ dataDir, id: edit.job }), 'rolled back')
  assert.deepEqual((await roster())[2], added)
  record.order.pop()
  record.photos.pop()
  await writeFile(manifest, JSON.stringify({ year: 2026, contributors: [record] }))
  await assert.rejects(fly('prepare', 'partial'), /every retained photo/)
})

test('repeatable upload remembers the folder, checks capacity, confirms, resumes and skips unchanged data', async t => {
  const root = await mkdtemp(join(tmpdir(), 'upload test '))
  t.after(() => rm(root, { recursive: true, force: true }))
  const home = join(root, 'settings')
  const dataDir = join(root, 'data')
  const year = join(root, '2026')
  const folder = join(year, 'photos', 'empty')
  await mkdir(folder, { recursive: true })
  await mkdir(dataDir)
  openDatabase(dataDir).close()
  await writeFile(join(year, 'empty.md'), note)
  await copyFile(join(here, 'fixtures/synthetic.heic'), join(folder, 'z.heic'))
  let attached = 1, available = 100, calls = 0, puts = 0, interrupt = true
  const logs = []
  async function run(args) {
    calls++
    assert.equal(args[args.indexOf('--app') + 1], 'heavy-rotation')
    if (args[0] === 'volumes') return JSON.stringify(Array(attached).fill({
      name: 'heavy_rotation_data', attached_machine_id: 'abc123',
    }))
    assert.equal(args[args.indexOf('--machine') + 1], 'abc123')
    if (args.at(-1) === 'df -Pk /data') return '/dev/vdb 1000000 100 ' + available + ' 5% /data\n'
    if (args[1] === 'console') return 'HR:' + JSON.stringify(await remote(dataDir, args.at(-1).split(' ').slice(3)))
    puts++
    if (interrupt && args.at(-1).includes('/photos/')) throw new Error('interrupted')
    await copyFile(args.at(-2), join(dataDir, args.at(-1).slice('/data/'.length)), constants.COPYFILE_EXCL)
  }
  const cli = (args, ...answers) => upload(args, { run, home, log: line => logs.push(line),
    ask: async () => {
      assert.ok(answers.length, 'unexpected prompt')
      return answers.shift()
    },
  })
  await cli(['--dry-run', '--folder', root])
  assert.equal(calls, 0)
  await assert.rejects(cli([], root), /Insufficient free space/)
  available = 900000
  attached = 2
  await assert.rejects(cli([]), /one attached/)
  attached = 1
  await cli([], '')
  assert.equal(puts, 0)
  await assert.rejects(cli([], 'yes'), /interrupted/)
  const id = logs.find(line => line.includes('--resume')).split(' ').at(-1)
  interrupt = false
  await cli(['--resume', id], 'y')
  assert.match(logs.at(-1), /applied/)
  const before = puts
  await cli([])
  assert.match(logs.at(-1), /Already up to date/)
  assert.equal(puts, before)
  await writeFile(join(year, 'empty.md'), note.replace('First.', 'Revised.'))
  await cli([], 'y')
  assert.equal(puts, before + 1)
  const db = openDatabase(dataDir)
  try {
    assert.match(db.prepare('SELECT blurb FROM submissions').get().blurb, /Revised/)
    assert.equal(db.prepare('SELECT published FROM editions').get().published, 0)
    assert.equal(db.prepare('SELECT count(*) AS n FROM grants').get().n, 0)
  } finally {
    db.close()
  }
})
