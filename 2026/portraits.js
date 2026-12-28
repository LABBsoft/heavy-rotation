import { randomUUID } from 'node:crypto'
import { readFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { parseArgs } from 'node:util'
import Fastify from 'fastify'
import { convert, savePosition, submissionFolder } from './obsidian.js'
import { orientedImage } from './prepare-photos.js'
import { validateFrame } from './portrait-frame.js'

export async function startEditor(folder) {
  const root = await submissionFolder(folder)
  const { contributors } = await convert(root)
  const roster = contributors.map(({ person, submission, photos: [profile] }) => ({
    person, name: submission.name, key: profile.key, frame: profile.frame ?? null,
  }))
  const token = randomUUID()
  const app = Fastify({ bodyLimit: 1024 })
  let origin
  app.addHook('onRequest', async (request, reply) => {
    reply.headers({
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
    })
    const headers = request.headers
    if (!origin || 'http://' + headers.host !== origin ||
        (headers.origin && headers.origin !== origin) ||
        (request.method !== 'GET' && headers.origin !== origin)) return reply.code(403).send()
  })
  app.setErrorHandler((error, request, reply) => {
    reply.code(error.statusCode ?? 500).send({ error: 'Check the local files and restart the editor.' })
  })
  for (const [path, file] of [['/', 'portraits.html'], ['/editor.js', 'editor.js'], ['/portrait-frame.js', 'portrait-frame.js']]) {
    app.get(path, async (_, reply) => reply.type(path === '/' ? 'text/html' : 'text/javascript')
      .send(await readFile(new URL(file, import.meta.url))))
  }
  app.register(async api => {
    api.addHook('onRequest', async (request, reply) => {
      if (request.headers.authorization !== 'Bearer ' + token) return reply.code(403).send()
    })
    api.get('/people', () => roster)
    // Recheck note selection and symlink rules before using any scanned path.
    async function selected(request) {
      const row = roster.find(item => item.person === request.params.id)
      if (!row) return
      const data = await convert(root)
      const profile = data.contributors.find(item => item.person === row.person)?.photos[0]
      if (profile?.key === row.key) return { row, profile }
    }
    api.get('/preview/:id', async (request, reply) => {
      const match = await selected(request)
      if (!match) return reply.code(404).send()
      const path = join(root, match.profile.source)
      if (await realpath(path) !== path) return reply.code(403).send()
      const { oriented } = await orientedImage(await readFile(path), /\.hei[cf]$/i.test(path))
      return reply.type('image/webp').send(await oriented.resize(1200, 1200, {
        fit: 'inside', withoutEnlargement: true,
      }).webp().toBuffer())
    })
    let saving = false
    api.post('/position/:id', async (request, reply) => {
      const frame = request.body?.frame
      try {
        if (frame !== null) validateFrame(frame)
      } catch {
        return reply.code(400).send()
      }
      if (saving) return reply.code(409).send()
      saving = true
      try {
        const match = await selected(request)
        if (!match) return reply.code(404).send()
        const { row, profile } = match
        if (JSON.stringify(profile.frame ?? null) !== JSON.stringify(row.frame)) return reply.code(409).send()
        await savePosition(root, row.person, row.key, frame)
        row.frame = frame
        return reply.code(204).send()
      } finally {
        saving = false
      }
    })
  })
  origin = await app.listen({ host: '127.0.0.1', port: 0 })
  return { app, origin, token }
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({ options: { folder: { type: 'string' } } })
    const folder = values.folder ?? JSON.parse(await readFile(join(homedir(), '.heavy-rotation', '2026', 'folder.json'), 'utf8')).folder
    const { origin, token } = await startEditor(folder)
    console.log('Open this private link on this Mac. Press Ctrl+C to stop.\n' + origin + '/#' + token)
  } catch (error) {
    console.error(error.message, '\nUse npm run portraits -- --folder "/path/to/submissions"')
    process.exitCode = 1
  }
}
