import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, rename, rm } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { parseArgs, promisify } from 'node:util'
import { databaseFilename } from './database.js'
import { applyPhotos, readJob, readTarget } from './publish-photos.js'
import { uuidPattern, mediaFiles, verifiedFile } from './photo-storage.js'

// Only inventory and prepared revisions cross SSH. No SQLite files or credentials.
function inventory(dataDir) {
  const db = new DatabaseSync(join(dataDir, databaseFilename), { readOnly: true, timeout: 5000 })
  try {
    db.exec('BEGIN')
    const edition = db.prepare('SELECT fixture, published FROM editions WHERE year = 2026').get()
    if (edition?.fixture) throw new Error('Refusing a fixture edition')
    const targets = db.prepare(`
      SELECT id FROM people WHERE year = 2026
      UNION SELECT person_id FROM photo_target_versions WHERE year = 2026
    `).all()
      .map(({ id: person }) => ({ person, target: readTarget(db, 2026, person) }))
    return { edition: Boolean(edition), published: Boolean(edition?.published), portraitFrames: true, videos: true, targets }
  } finally {
    db.close()
  }
}

export async function remote(dataDir, [action, id, checksum, token]) {
  if (action === 'inventory') return inventory(dataDir)
  if (!uuidPattern.test(id) || !/^[a-f0-9]{64}$/.test(checksum)) throw new Error('Invalid job reference')
  const stage = join(dataDir, 'photo-inbox', id, checksum)
  if (action === 'init') {
    await mkdir(stage, { recursive: true, mode: 0o700 })
    return { ready: true }
  }
  if (action === 'needed') {
    if (!uuidPattern.test(token)) throw new Error('Invalid transfer token')
    await rename(join(stage, token), join(stage, 'job.json'))
  } else if (action !== 'apply') throw new Error('Unknown remote action')
  const job = await readJob(stage)
  if (job.id !== id || job.digest !== checksum) throw new Error('Incorrect job or checksum')
  if (!job.flyTarget) throw new Error('Expected a Fly preparation')
  if (job.changes.some(change => change.grantTo.length ||
      change.after.some(photo => !photo.revision || photo.variants.original.single))) {
    throw new Error('Fly requires prepared photos and no grant changes')
  }
  const result = await applyPhotos({ stage, dataDir, expectedDigest: checksum, neededOnly: action === 'needed' })
  if (action === 'needed') {
    for (const file of result.files) {
      await mkdir(dirname(file), { recursive: true, mode: 0o700 })
      // SFTP put refuses to overwrite a partial or damaged inbox copy.
      await rm(file, { force: true })
    }
    result.files = result.files.map(file => relative(stage, file).split(sep).join('/'))
  }
  return result
}

export async function fly(args) {
  const { stdout } = await promisify(execFile)('fly', args, { maxBuffer: 32 * 1024 * 1024 })
  return stdout
}

export async function runFly(args, run = fly, { data, root, onProgress } = {}) {
  const [action, ...options] = args
  const { values: { app, machine, manifest, stage } } = parseArgs({ args: options, options: {
    app: { type: 'string' }, machine: { type: 'string' }, manifest: { type: 'string' }, stage: { type: 'string' },
  } })
  if (!/^[a-z0-9][a-z0-9-]+$/.test(app ?? '') || !/^[a-f0-9]+$/.test(machine ?? '') || !stage ||
      !(action === 'prepare' && (manifest || (data && root)) || action === 'apply' && manifest === undefined)) {
    throw new Error('Usage: node fly-photos.js prepare --manifest FILE | apply (both require --stage DIR --app APP --machine ID)')
  }
  const flags = ['--app', app, '--machine', machine, '--quiet']
  async function command(...parts) {
    const output = await run(['ssh', 'console', ...flags, '--command',
      ['node', '/app/2026/fly-photos.js', 'remote', ...parts].join(' ')])
    const line = output.split(/\r?\n/).find(line => line.startsWith('HR:'))
    if (!line) throw new Error('Missing Fly helper response')
    return JSON.parse(line.slice(3))
  }
  if (action === 'prepare') {
    const { preparePhotos } = await import('./prepare-photos.js')
    const inventory = await command('inventory')
    const report = await preparePhotos({ manifest, inventory, stage, data, root, onProgress,
      flyTarget: { app, machine, published: inventory.published } })
    if (!report.job) throw new Error('Missing sources: ' + report.missing.join(', '))
    return { published: inventory.published, ...report }
  }

  const job = await readJob(stage)
  if (job.flyTarget?.app !== app || job.flyTarget.machine !== machine) {
    throw new Error('Prepare a fresh stage for this Fly app and Machine')
  }
  const ref = [job.id, job.digest]
  const inbox = '/data/photo-inbox/' + ref.join('/') + '/'
  const put = (source, name) => run(['ssh', 'sftp', 'put', ...flags, '--mode', '0600', resolve(stage, source), inbox + name])
  const allowed = new Map()
  for (const change of job.changes) {
    for (const photo of change.video ? [...change.after, change.video] : change.after) {
      for (const info of mediaFiles(photo)) {
        allowed.set(['photos', job.year, photo.id, photo.revision, info.file].join('/'), info)
      }
    }
  }
  const token = randomUUID()
  await command('init', ...ref)
  await put('job.json', token)
  const plan = await command('needed', ...ref, token)
  if (plan.status) return plan
  for (const [index, file] of plan.files.entries()) {
    onProgress?.(index + 1, plan.files.length, file)
    const info = allowed.get(file)
    if (!info) throw new Error('Unexpected upload path')
    await verifiedFile(dirname(resolve(stage, file)), info)
    await put(file, file)
  }
  return command('apply', ...ref)
}

if (import.meta.main) {
  try {
    const args = process.argv.slice(2)
    if (args[0] === 'remote') {
      if (process.env.DATA_DIR !== '/data') throw new Error('Expected the Fly volume at /data')
      console.log('HR:' + JSON.stringify(await remote('/data', args.slice(1))))
    } else {
      console.log(JSON.stringify(await runFly(args), null, 2))
    }
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
