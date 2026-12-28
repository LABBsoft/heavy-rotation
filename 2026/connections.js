import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import Fastify from 'fastify'
import { fly } from './fly-photos.js'
import { app as target, findMachine } from './fly-machine.js'
import { review } from './connection-model.js'

const source = file => readFile(new URL(file, import.meta.url), 'utf8')

function ssh(args, input) {
  return new Promise((resolve, reject) => {
    const child = execFile('fly', args, { timeout: 60000, maxBuffer: 32 * 1024 * 1024 },
      (error, stdout) => error ? reject(error) : resolve(stdout))
    child.stdin.on('error', reject)
    child.stdin.end(input)
  })
}

export async function flyStore(machine, plan, run = ssh) {
  // Keep names and IDs out of command arguments and avoid staging files.
  const payload = Buffer.from(JSON.stringify(plan ?? null)).toString('base64')
  const input = await source('connection-store.js') +
    "\nonFly(JSON.parse(Buffer.from('" + payload + "', 'base64').toString()))\n"
  const output = await run(['ssh', 'console', '--app', target, '--machine', machine,
    '--quiet', '--pty=false', '--command', 'node --input-type=module -'], input)
  const line = output.split(/\r?\n/).find(s => s.startsWith('HR:'))
  if (!line) throw new Error('Missing Fly response')
  return JSON.parse(line.slice(3))
}

export async function startConnections(locate = () => findMachine(fly), store = flyStore) {
  const machine = await locate()
  const token = randomUUID()
  const app = Fastify()
  let origin, pending
  let busy = false
  app.addHook('onRequest', async (request, reply) => {
    reply.headers({
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    })
    const h = request.headers
    if (!origin || 'http://' + h.host !== origin ||
        ((request.method !== 'GET' || h.origin) && h.origin !== origin)) return reply.code(403).send()
  })
  app.setErrorHandler((error, request, reply) => {
    reply.code(error.statusCode ?? 502).send({ error: 'Check Fly authentication, SSH and the 2026 edition. Reload to verify state before retrying.' })
  })
  for (const file of ['connections.html', 'connection-editor.js', 'connection-model.js']) {
    const html = file.endsWith('.html')
    app.get(html ? '/' : '/' + file, async (_, reply) =>
      reply.type(html ? 'text/html' : 'text/javascript').send(await source(file)))
  }
  app.register(async api => {
    api.addHook('onRequest', async (request, reply) => {
      if (request.headers.authorization !== 'Bearer ' + token) return reply.code(403).send()
      if (busy) return reply.code(409).send({ error: 'Apply in progress.' })
    })
    const stale = reply => reply.code(409).send({ error: 'Roster or review changed. Reload and review again.' })
    api.get('/state', async () => ({ machine, ...await store(machine) }))
    api.post('/review', async (request, reply) => {
      const base = await store(machine)
      if (request.body?.version !== base.version) return stale(reply)
      let report
      try {
        report = review(base, request.body)
      } catch {
        return reply.code(400).send({ error: 'Invalid group or connection.' })
      }
      if (!report.changes.length) return reply.code(400).send({ error: 'No changes to apply.' })
      const ticket = randomUUID()
      pending = { ticket, plan: { changes: report.changes, version: base.version } }
      return { ticket, summary: report.summary, impact: report.impact }
    })
    api.post('/apply', async (request, reply) => {
      if (busy || !pending || pending.ticket !== request.body?.ticket) return stale(reply)
      const { plan } = pending
      pending = undefined
      busy = true
      try {
        if (machine !== await locate()) return stale(reply)
        const result = await store(machine, plan)
        if (result.stale) return stale(reply)
        return { machine, ...result }
      } finally {
        busy = false
      }
    })
  })
  origin = await app.listen({ host: '127.0.0.1', port: 0 })
  return { app, origin, token }
}

if (import.meta.main) {
  try {
    const { origin, token } = await startConnections()
    console.log('Open this private link on this Mac. Press Ctrl+C to stop.\n' + origin + '/#' + token)
  } catch {
    console.error('Check fly auth whoami and fly volumes list --app heavy-rotation. Expected one attached heavy_rotation_data volume.')
    process.exitCode = 1
  }
}
