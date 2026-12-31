import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { databaseFilename, openDatabase } from './database.js'
import { rename } from './rename.js'
import { renamePerson } from './rename-store.js'

const note = "---\r\nyear: 2026\r\nperson_id: test-id\r\ndisplay_name: Zoë O'Neil 星\r\n---\r\ninvalid body"
const person = 'test-id'

test('single-note rename via SSH stdin against synthetic SQLite', async t => {
  const home = await mkdtemp(join(tmpdir(), 'rename test '))
  const year = join(home, '2026')
  const file = join(year, person + '.md')
  await mkdir(year)
  await writeFile(join(home, 'folder.json'), JSON.stringify({ folder: year }))
  await writeFile(join(year, 'other.md'), 'broken')
  const db = openDatabase(home)
  t.after(async () => {
    db.close()
    await rm(home, { recursive: true, force: true })
  })
  db.exec("INSERT INTO editions VALUES(2026,1,0),(2025,1,0);" +
    "INSERT INTO people VALUES(2026,'test-id','Old'),(2025,'test-id','Prior'),(2026,'other','Other')")
  const names = () => db.prepare('SELECT name FROM people ORDER BY year,id').all().map(row => row.name)
  const logs = []
  let calls = 0
  const cli = (ask, args = [person]) => rename(args, {
    home, ask, log: line => logs.push(line), locate: async () => 'abc123',
    run: async (args, input) => {
      calls++
      assert.equal(args.at(-1), 'node --input-type=module -')
      assert.ok(args.includes('--pty=false'))
      assert.doesNotMatch(args.join(' '), /test-id|Zoë/)
      return execFileSync(process.execPath, ['--input-type=module', '-'], {
        input: input.replace('file:///data/heavy-rotation.sqlite', pathToFileURL(join(home, databaseFilename)).href),
        env: { ...process.env, DATA_DIR: '/data' }, encoding: 'utf8',
      })
    },
  })
  for (const args of [[], ['../test-id'], [person, 'other'], ['Test-id']]) {
    await assert.rejects(cli(assert.fail, args), /Usage/)
  }
  await assert.rejects(cli(assert.fail), /exact filename/)
  for (const bad of [note.replace('2026', '2025'), note.replace(person, 'other'),
    note.replace('year:', 'year: 2026\nyear:'), note.replace("Zoë O'Neil 星", ' ')]) {
    await writeFile(file, bad)
    await assert.rejects(cli(assert.fail), /Check year|duplicate/)
  }
  assert.equal(calls, 0)
  await writeFile(file, note)
  await cli(async () => '', [person, '--folder', home])
  assert.equal(calls, 1)
  assert.match(logs[0], /test-id: "Old" -> "Zoë O'Neil 星"/)
  await assert.rejects(cli(async () => {
    await writeFile(file, note.replace('Zoë', 'New'))
    return 'yes'
  }), /Note changed/)
  assert.equal(calls, 2)
  await writeFile(file, note)
  await assert.rejects(cli(async () => {
    db.exec("UPDATE people SET name='Concurrent' WHERE year=2026 AND id='test-id'")
    return 'yes'
  }), /Roster name changed/)
  assert.deepEqual(names(), ['Prior', 'Other', 'Concurrent'])
  await cli(async () => 'yes')
  assert.deepEqual(names(), ['Prior', 'Other', "Zoë O'Neil 星"])
  await cli(assert.fail)
  assert.match(logs.at(-1), /Already up to date/)
  const plan = { person, expected: "Zoë O'Neil 星", name: 'No' }
  assert.match(renamePerson(db, { ...plan, person: 'missing' }).error, /No existing/)
  db.exec('UPDATE editions SET fixture=1 WHERE year=2026')
  assert.match(renamePerson(db, plan).error, /real 2026/)
  assert.deepEqual(names(), ['Prior', 'Other', "Zoë O'Neil 星"])
})
