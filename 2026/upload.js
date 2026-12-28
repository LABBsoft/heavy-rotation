import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'
import { fly, runFly } from './fly-photos.js'
import { convert, submissionFolder } from './obsidian.js'
import { uuidPattern } from './photo-storage.js'
import { preparePhotos } from './prepare-photos.js'
import { readJob } from './publish-photos.js'

const app = 'heavy-rotation'
const volume = 'heavy_rotation_data'
const mib = bytes => Math.ceil(bytes / 1048576) + ' MiB'

async function findMachine(run) {
  const volumes = JSON.parse(await run(['volumes', 'list', '--app', app, '--json']))
  const matches = volumes.filter(row => row.name === volume && row.attached_machine_id)
  if (matches.length !== 1 || !/^[a-f0-9]+$/.test(matches[0].attached_machine_id)) {
    throw new Error('Expected one attached ' + volume + ' volume. Check fly volumes list --app ' + app)
  }
  return matches[0].attached_machine_id
}

async function checkSpace(run, machine, stage, log) {
  let bytes = 0
  for (const entry of await readdir(stage, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) bytes += (await stat(join(entry.parentPath, entry.name))).size
  }
  const output = await run(['ssh', 'console', '--app', app, '--machine', machine, '--quiet',
    '--command', 'df -Pk /data'])
  const row = output.split(/\r?\n/).find(line => /\s\/data\s*$/.test(line))
  const available = Number(row?.trim().split(/\s+/).at(-3)) * 1024
  if (!Number.isSafeInteger(available)) throw new Error('Cannot verify free space on the /data mount')
  // The inbox and installed revisions coexist. Reserve additional space for SQLite and filesystem overhead.
  const required = 2 * bytes + 64 * 1048576
  log('Stage ' + mib(bytes) + ', estimated space needed ' + mib(required) + ', available ' + mib(available))
  if (available < required) throw new Error('Insufficient free space on /data. No files sent.')
}

export async function upload(args, { run = fly, ask, log = console.log,
  home = join(homedir(), '.heavy-rotation', '2026') }) {
  const { values: { folder, resume, 'dry-run': dryRun } } = parseArgs({ args, options: {
    folder: { type: 'string' }, resume: { type: 'string' }, 'dry-run': { type: 'boolean' },
  } })
  if (resume !== undefined && (folder !== undefined || dryRun || !uuidPattern.test(resume))) {
    throw new Error('Use npm run upload -- --resume STAGE_ID by itself')
  }
  const settings = join(home, 'folder.json')
  const id = resume ?? randomUUID()
  const stage = join(home, id)
  let root, data
  const onProgress = (current, total, source) => log('[' + current + '/' + total + '] ' + source)
  if (!resume) {
    let path = folder
    if (!path) {
      try {
        path = JSON.parse(await readFile(settings, 'utf8')).folder
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
        path = (await ask('Private submissions folder (parent or 2026 directory): ')).trim().replace(/^"(.*)"$/, '$1')
      }
    }
    if (!path) throw new Error('A submissions folder is required')
    root = await submissionFolder(path)
    log('Reading ' + root)
    data = await convert(root, log)
    if (dryRun) {
      const report = await preparePhotos({ data, root, dryRun, inventory: { edition: false, targets: [] }, onProgress })
      if (report.missing.length) throw new Error('Photos missing during validation')
      log('Local validation passed. Photos checked: ' + report.new.length)
      return
    }
    await mkdir(home, { recursive: true, mode: 0o700 })
    await writeFile(settings, JSON.stringify({ folder: root }), { mode: 0o600 })
  }

  log('Checking Fly volume for ' + app)
  const machine = await findMachine(run)
  const flags = ['--app', app, '--machine', machine, '--stage', stage]
  if (!resume) {
    const report = await runFly(['prepare', ...flags], run, { root, data, onProgress })
    if (!report.affected.length) {
      await rm(join(stage, 'job.json'))
      await rmdir(stage)
      log('Already up to date. Nothing uploaded.')
      return
    }
    log('Photos: ' + report.new.length + ' new, ' + report.changed.length + ' changed, ' +
      report.unchanged.length + ' unchanged.')
  }
  const job = await readJob(stage)
  if (job.flyTarget?.app !== app || job.flyTarget.machine !== machine) {
    throw new Error('Fly target changed. Run npm run upload to prepare again.')
  }
  log('Review ' + stage)
  log('Affected contributors: ' + job.changes.map(change => change.person).join(', '))
  log(job.flyTarget.published ? 'Published edition. Authorized viewers will see changes immediately.'
    : 'Edition will remain unpublished.')
  await checkSpace(run, machine, stage, log)
  if (!/^y(es)?$/i.test((await ask('Upload this stage to ' + app + ' (' + machine + ')? [y/N] ')).trim())) {
    log('Cancelled. No files sent.')
    return
  }
  log('To retry this exact stage: npm run upload -- --resume ' + id)
  const result = await runFly(['apply', ...flags], run, {
    onProgress: (current, total) => log('Uploading file ' + current + '/' + total),
  })
  log('Job ' + result.job + ': ' + result.status)
}

if (import.meta.main) {
  try {
    await upload(process.argv.slice(2), {
      async ask(question) {
        if (!process.stdin.isTTY) throw new Error('Run npm run upload in an interactive terminal')
        const prompt = createInterface({ input: process.stdin, output: process.stdout })
        try {
          return await prompt.question(question)
        } finally {
          prompt.close()
        }
      },
    })
  } catch (error) {
    if (error.code === 'ENOENT' && error.path === 'fly') {
      console.error('Install the Fly CLI and sign in with fly auth login.')
    } else if (error.stderr?.includes("Cannot find module '/app/2026/fly-photos.js'")) {
      console.error('The deployed image lacks the Fly upload helper. Deploy the current server first.')
    } else {
      console.error(error.message)
    }
    process.exitCode = 1
  }
}
