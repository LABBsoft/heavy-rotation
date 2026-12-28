import { randomUUID } from 'node:crypto'
import { readFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { parseArgs } from 'node:util'
import Fastify from 'fastify'
import { convert, savePosition, submissionFolder } from './obsidian.js'
import { orientedImage } from './prepare-photos.js'
import { validateFrame } from './portrait-frame.js'
import { digest } from './photo-storage.js'

function version(key, hash, frame) {
  return digest(JSON.stringify([key, hash, frame]))
}

export async function startEditor(folder) {
  const root = await submissionFolder(folder)
  await convert(root)
  const token = randomUUID()
  const legacyHashes = new Map()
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
    api.get('/people', async () => {
      const { contributors } = await convert(root)
      return contributors.map(({ person, submission }) => ({ person, name: submission.name }))
    })
    // Recheck note selection and symlink rules before using any scanned path.
    async function selected(request) {
      const data = await convert(root)
      const profile = data.contributors.find(item => item.person === request.params.id)?.photos[0]
      if (!profile) return
      const path = join(root, profile.source)
      if (await realpath(path) !== path) return
      const bytes = await readFile(path)
      const hash = digest(bytes)
      // Older positions have no content hash. Remember the first image seen
      // during this session so a later replacement never reuses that position.
      const legacy = Boolean(profile.frame && !profile.frameHash)
      if (legacy && !legacyHashes.has(path)) legacyHashes.set(path, hash)
      const expected = legacy ? legacyHashes.get(path) : profile.frameHash
      const frame = expected && hash !== expected ? null : profile.frame ?? null
      return { profile, bytes, hash, frame, legacy, revision: version(profile.key, hash, frame) }
    }
    api.get('/preview/:id', async (request, reply) => {
      const match = await selected(request)
      if (!match) return reply.code(404).send()
      const { oriented } = await orientedImage(match.bytes, /\.hei[cf]$/i.test(match.profile.source))
      reply.header('X-Portrait-Version', match.revision)
      reply.header('X-Portrait-Frame', JSON.stringify(match.frame))
      if (match.legacy) reply.header('X-Portrait-Legacy', '1')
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
        const { profile, hash, revision } = match
        if (request.body.version !== revision) return reply.code(409).send()
        await savePosition(root, request.params.id, profile.key, frame, hash)
        reply.header('X-Portrait-Version', version(profile.key, hash, frame))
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
