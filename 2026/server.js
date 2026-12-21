import { access, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import fastifyStatic from '@fastify/static'
import Fastify from 'fastify'

const dist = fileURLToPath(new URL('./dist/', import.meta.url))
const defaultDataDir = fileURLToPath(new URL('../.heavy-rotation-data/', import.meta.url))

export async function createServer({ dataDir = process.env.DATA_DIR, logger = false } = {}) {
  await access(join(dist, 'index.html'))
  if (dataDir === undefined) {
    dataDir = defaultDataDir
    await mkdir(dataDir, { recursive: true })
  }

  // An explicit data directory must already exist. Fly supplies it via the mount.
  const db = new DatabaseSync(join(dataDir, 'heavy-rotation.sqlite'))
  const app = Fastify({ logger })

  app.addHook('onClose', () => db.close())
  try {
    db.exec(`
      BEGIN;
      CREATE TABLE IF NOT EXISTS foundation_fixture (
        edition INTEGER PRIMARY KEY,
        title TEXT NOT NULL
      ) STRICT;
      INSERT INTO foundation_fixture (edition, title)
      VALUES (2026, 'Fictional Orion Yearbook')
      ON CONFLICT (edition) DO NOTHING;
      COMMIT;
    `)
    const readFixture = db.prepare('SELECT 1 FROM foundation_fixture WHERE edition = 2026')

    app.register(fastifyStatic, {
      root: join(dist, 'assets'),
      prefix: '/2026/assets/',
      index: false,
      immutable: true,
      maxAge: '1y',
    })
    app.register(fastifyStatic, {
      root: dist,
      serve: false,
      decorateReply: false,
    })

    app.get('/', (_request, reply) => reply.redirect('/2026/'))
    app.get('/2026', (_request, reply) => reply.redirect('/2026/'))
    app.get('/2026/', (_request, reply) =>
      reply.sendFile('index.html', dist, { maxAge: 0, immutable: false }))
    app.get('/healthz', (request, reply) => {
      reply.header('Cache-Control', 'no-store')
      try {
        if (readFixture.get()) return { status: 'ok' }
      } catch (error) {
        request.log.error({ err: error }, 'SQLite health check failed')
      }
      return reply.code(503).send({ status: 'unavailable' })
    })
    await app.ready()
    return app
  } catch (error) {
    await app.close()
    throw error
  }
}

if (import.meta.main) {
  const app = await createServer({ logger: true })
  try {
    await app.listen({
      host: process.env.HOST ?? '127.0.0.1',
      port: Number(process.env.PORT ?? 8080),
    })
  } catch (error) {
    await app.close()
    throw error
  }

  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, async () => {
      await app.close()
    })
  }
}
