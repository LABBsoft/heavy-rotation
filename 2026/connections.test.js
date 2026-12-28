import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import { openDatabase } from './database.js'
import { prepareAudience } from './yearbook-api.js'
import { transact } from './connection-store.js'
import { visible, review } from './connection-model.js'
import { startConnections, flyStore } from './connections.js'
import { issuePreview } from './preview.js'

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'hr-connections-'))
  const db = openDatabase(dir)
  t.after(() => { db.close(); rmSync(dir, { recursive: true }) })
  db.exec(`
    INSERT INTO editions VALUES(2026,0,0),(2025,1,0);
    INSERT INTO people VALUES(2026,'a','Alex'),(2026,'b','Alex'),(2026,'c','Chris'),(2025,'a','Earlier');
    INSERT INTO submissions VALUES(2026,'a',2,'Private'),(2026,'b',1,'Private');
    INSERT INTO groups VALUES(2026,'one','One',1,'#123456'),(2025,'one','Earlier',2,'#aaaaaa');
    INSERT INTO memberships VALUES(2026,'one','a'),(2026,'one','c'),(2025,'one','a');
    INSERT INTO grants VALUES(2026,'c','a'),(2026,'a','b');
    INSERT INTO invitations VALUES(2026,'a','invite');
    INSERT INTO sessions VALUES('cookie','invite',9999999999);
    INSERT INTO photos VALUES('photo',2026,'a',0,'image/png',X'42');
  `)
  return db
}

test('unpublished preview matches unified audience after overlapping groups and independent grants', t => {
  const db = setup(t)
  const original = transact(db)
  const draft = structuredClone(original)
  issuePreview(db)
  const protectedRows = () => ['curator_preview','sessions','invitations','photos','submissions','people','editions']
    .map(table => db.prepare('SELECT * FROM ' + table).all())
  const preserved = protectedRows()
  draft.groups[0].name = "O'Brien"
  draft.groups[0].members.push('b')
  draft.groups.push({ id: 'g-00000000-0000-4000-8000-000000000000', name: 'Two', members: ['a','c'] })
  draft.grants.push(['b','a'])
  const report = review(original, draft)
  assert.equal(report.changes.length, 6)
  const state = transact(db, { version: original.version, changes: report.changes })
  const audience = prepareAudience(db, { includeUnpublished: true })
  for (const p of draft.people) {
    assert.deepEqual(visible(draft, p.id).map(q => q.id), audience.visible(2026, p.id).map(q => q.id))
  }
  assert.deepEqual(visible(state, 'c').map(p => [p.id, p.paths.length]), [['b',1],['a',3]])
  draft.groups[0].members = ['a']
  draft.grants = [['c','a'],['b','a']]
  const next = review(state, draft)
  assert.ok(next.impact.some(line => line.includes('Chris (c) loses Alex (b)')))
  const result = transact(db, { version: state.version, changes: next.changes })
  assert.deepEqual(visible(result, 'b').map(p => p.id), ['a'])
  assert.deepEqual(visible(result, 'c').map(p => p.paths.length), [2])
  assert.deepEqual(visible(result, 'a').map(p => p.id), ['a'])
  assert.deepEqual(protectedRows(), preserved)
  assert.equal(db.prepare('SELECT name FROM groups WHERE year=2025').get().name, 'Earlier')
  assert.equal(db.prepare('SELECT tint FROM groups WHERE year=2026 AND id=?').get('one').tint, '#123456')
})

test('invalid drafts, stale reads, fixtures and failed transactions leave access intact', t => {
  const db = setup(t)
  const state = transact(db)
  for (const edit of [{ grants: [['a','c']] }, { groups: [] }, { groups: [{ ...state.groups[0], members: ['x'] }] }]) {
    assert.throws(() => review(state, { ...state, ...edit }))
  }
  const plan = { version: state.version, changes: [['rename','one','Changed'],['grant','b','c']] }
  assert.throws(() => transact(db, plan))
  assert.deepEqual(transact(db), state)
  db.exec('UPDATE editions SET published=1')
  assert.deepEqual(transact(db, plan), { stale: true })
  db.exec('UPDATE editions SET fixture=1')
  assert.throws(() => transact(db))
})

test('loopback API requires token and origin, binds apply to a single reviewed draft', async t => {
  const db = setup(t)
  let machine = 'abc'
  const { app, origin, token } = await startConnections(async () => machine, async (_, plan) => transact(db, plan))
  t.after(() => app.close())
  const headers = { host: new URL(origin).host, authorization: 'Bearer ' + token, origin }
  const call = (url, payload, extra) => app.inject({ url, method: payload ? 'POST' : 'GET', headers: { ...headers, ...extra }, payload })
  for (const bad of [{ authorization: '' }, { host: 'example.org' }, { origin: 'https://example.org' }]) {
    assert.equal((await call('/state', null, bad)).statusCode, 403)
  }
  const response = await call('/state')
  assert.equal(response.headers['cache-control'], 'no-store')
  assert.doesNotMatch(response.body, /Private|invite|cookie|photo/)
  const draft = response.json()
  draft.grants.push(['b','a'])
  assert.equal((await call('/review', draft, { origin: '' })).statusCode, 403)
  assert.equal((await call('/apply', draft)).statusCode, 409)
  const ticket = async () => (await call('/review', draft)).json().ticket
  const first = await ticket()
  assert.equal(transact(db).version, draft.version)
  machine = 'def'
  assert.equal((await call('/apply', { ticket: first })).statusCode, 409)
  machine = 'abc'
  const second = await ticket()
  db.exec("DELETE FROM grants WHERE viewer_id='c'")
  assert.equal((await call('/apply', { ticket: second })).statusCode, 409)
  assert.equal((await call('/review', draft)).statusCode, 409)
  const fresh = (await call('/state')).json()
  fresh.grants.push(['b','a'])
  const final = (await call('/review', fresh)).json()
  assert.equal((await call('/apply', { ticket: final.ticket, changes: [] })).statusCode, 200)
  assert.equal((await call('/apply', final)).statusCode, 409)
  assert.deepEqual(transact(db).grants, fresh.grants)
})

test('Fly command uses standalone Node stdin without private arguments', async t => {
  const db = setup(t)
  const url = pathToFileURL(db.location()).href
  const run = async (args, input) => {
    assert.ok(!args.join(' ').includes('private'))
    assert.equal(args.at(-1), 'node --input-type=module -')
    const child = spawnSync(process.execPath, ['--input-type=module','-'], {
      input: input.replace('file:///data/heavy-rotation.sqlite', url),
      encoding: 'utf8', env: { ...process.env, DATA_DIR: '/data' },
    })
    assert.equal(child.status, 0, child.stderr)
    return 'banner\n' + child.stdout
  }
  const state = await flyStore('abc', null, run)
  assert.equal(state.published, false)
  const plan = { version: state.version, changes: [['rename', 'one', "private ' name"]] }
  const updated = await flyStore('abc', plan, run)
  assert.equal(updated.groups[0].name, "private ' name")
  assert.deepEqual(await flyStore('abc', plan, run), { stale: true })
})

test('Fly helper refuses an unexpected volume', async () => {
  const result = await flyStore('abc', { name: "private ' name" }, async (args, input) => {
    assert.ok(!args.join(' ').includes('private'))
    assert.equal(args.at(-1), 'node --input-type=module -')
    const child = spawnSync(process.execPath, ['--input-type=module','-'], {
      input, encoding: 'utf8', env: { ...process.env, DATA_DIR: 'invalid' },
    })
    assert.match(child.stderr, /Error: Expected Fly volume/)
    return 'banner\nHR:{"published":false}\n'
  })
  assert.equal(result.published, false)
})
