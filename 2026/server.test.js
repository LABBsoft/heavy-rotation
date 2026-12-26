import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { createServer } from './server.js'

test('production HTTP routes and SQLite persistence', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'heavy-rotation-'))
  const databasePath = join(dataDir, 'heavy-rotation.sqlite')
  let app

  async function start() {
    app = await createServer({ dataDir })
    return app.listen({ host: '127.0.0.1', port: 0 })
  }

  try {
    let origin = await start()
    for (const path of ['/', '/2026']) {
      const redirect = await fetch(origin + path, { redirect: 'manual' })
      assert.equal(redirect.status, 302)
      assert.equal(redirect.headers.get('location'), '/2026/')
    }

    const page = await fetch(origin + '/2026/')
    assert.equal(page.status, 200)
    assert.match(page.headers.get('content-type'), /^text\/html/)
    const html = await page.text()
    assert.match(html, /<title>Heavy Rotation/)
    assert.match(html, /<form id="login" hidden>/)
    assert.doesNotMatch(html, /Fictional Orion Yearbook/)

    const dist = new URL('./dist/', import.meta.url)
    assert.deepEqual((await readdir(dist)).sort(), ['assets', 'index.html'])
    const assets = await readdir(new URL('assets/', dist))
    assert.ok(assets.some(name => name.startsWith('orion-') && name.endsWith('.webp')))
    assert.ok(assets.some(name => name.endsWith('.js')))
    assert.ok(assets.some(name => name.endsWith('.woff2')))
    for (const name of assets) {
      assert.match(name, /^(?:index-.*\.(?:css|js)|(?:anton|ibm-plex-mono)-latin-.*\.woff2?|orion-.*\.webp|icon-.*\.svg)$/)
      const asset = await fetch(origin + '/2026/assets/' + name)
      assert.equal(asset.status, 200, name)
      assert.match(asset.headers.get('cache-control'), /immutable/)
      const bytes = Buffer.from(await asset.arrayBuffer())
      assert.ok(bytes.length > 0)
      for (const fixtureText of ['Fictional Orion Yearbook', 'Alex Vale', 'The Tenth Track', 'alex-night.png']) {
        assert.equal(bytes.includes(fixtureText), false, name)
      }
    }
    for (const path of [
      '/2025/', '/photos/', '/2026/photos/example.jpg', '/2026/.env',
      '/2026/heavy-rotation.sqlite', '/2026/assets/heavy-rotation.sqlite', '/2026/assets/missing.js',
      '/2026/fixtures/edition.json', '/2026/fixtures/alex.png',
    ]) {
      const response = await fetch(origin + path)
      assert.equal(response.status, 404, path)
      await response.body.cancel()
    }

    let health = await fetch(origin + '/healthz')
    assert.equal(health.status, 200)
    assert.equal(health.headers.get('cache-control'), 'no-store')
    assert.deepEqual(await health.json(), { status: 'ok' })
    await app.close()

    const db = new DatabaseSync(databasePath)
    try {
      const fixture = db.prepare('SELECT title FROM foundation_fixture WHERE edition = 2026')
      assert.equal(fixture.get().title, 'Fictional Orion Yearbook')
      db.prepare('UPDATE foundation_fixture SET title = ? WHERE edition = 2026')
        .run('Fictional fixture updated before restart')
      origin = await start()
      health = await fetch(origin + '/healthz')
      assert.equal(health.status, 200)
      await health.json()
      assert.equal(fixture.get().title, 'Fictional fixture updated before restart')
      db.exec('DELETE FROM foundation_fixture WHERE edition = 2026')
      health = await fetch(origin + '/healthz')
      assert.equal(health.status, 503)
      assert.deepEqual(await health.json(), { status: 'unavailable' })
    } finally {
      db.close()
    }
  } finally {
    try {
      await app?.close()
    } finally {
      await rm(dataDir, { recursive: true, force: true })
    }
  }
})
