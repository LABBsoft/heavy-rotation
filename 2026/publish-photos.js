import { validateFrame } from './portrait-frame.js'
import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, readFile, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { defaultDataDir, openDatabase } from './database.js'
import { digest, mediaFiles, photoFormats, revisionPath, uuidPattern, variantEntries, verifiedFile } from './photo-storage.js'

export function readTarget(db, year, person) {
  const photos = db.prepare(`
    SELECT p.id, f.curator_key AS key, f.revision, f.fingerprint, f.variants, r.frame
    FROM photos p LEFT JOIN photo_files f USING (id) LEFT JOIN portrait_frames r USING (id)
    WHERE year = ? AND person_id = ? ORDER BY position
  `).all(year, person).map(({ frame, ...row }) => ({
    ...row, key: row.key ?? row.id, variants: row.variants && JSON.parse(row.variants),
    ...(frame && { frame: JSON.parse(frame) }),
  }))
  const name = db.prepare('SELECT name FROM people WHERE year = ? AND id = ?').get(year, person)?.name ?? null
  const submission = db.prepare('SELECT position, blurb FROM submissions WHERE year = ? AND person_id = ?')
    .get(year, person) ?? null
  const favourites = db.prepare('SELECT title, kind, credit, note FROM favourites WHERE year = ? AND person_id = ? ORDER BY position')
    .all(year, person)
  // Preserve pre-migration job digests when the new fields are empty.
  for (const item of favourites) {
    if (!item.credit) delete item.credit
    if (!item.note) delete item.note
  }
  const version = db.prepare('SELECT version FROM photo_target_versions WHERE year = ? AND person_id = ?')
    .get(year, person)?.version ?? null
  const video = db.prepare('SELECT id, revision, bytes, checksum FROM videos WHERE year = ? AND person_id = ?')
    .get(year, person)
  return { photos, name, submission, favourites, version, ...(video && { video }) }
}

function replaceVideo(db, year, person, video) {
  db.prepare('DELETE FROM videos WHERE year = ? AND person_id = ?').run(year, person)
  if (video) db.prepare('INSERT INTO videos VALUES (?, ?, ?, ?, ?, ?)')
    .run(year, person, video.id, video.revision, video.bytes, video.checksum)
}

export const targetDigest = target => digest(JSON.stringify(target))

function legacyCopies(db, photos) {
  const read = db.prepare('SELECT mime, bytes FROM photos WHERE id = ?')
  return photos.filter(photo => !photo.revision).map(({ id }) => {
    const { mime, bytes } = read.get(id)
    return { id, mime, bytes: Buffer.from(bytes).toString('base64') }
  })
}

function replacePhotos(db, year, person, photos, legacy) {
  db.prepare('DELETE FROM photos WHERE year = ? AND person_id = ?').run(year, person)
  const insert = db.prepare('INSERT INTO photos VALUES (?, ?, ?, ?, ?, ?)')
  const frames = db.prepare('INSERT INTO portrait_frames VALUES (?, ?)')
  const files = db.prepare('INSERT INTO photo_files VALUES (?, ?, ?, ?, ?)')
  for (const [position, photo] of photos.entries()) {
    const { id, key, revision, fingerprint, variants } = photo
    if (revision) {
      insert.run(id, year, person, position, photoFormats[variants.original.format][0], Buffer.alloc(0))
      files.run(id, key, revision, fingerprint, JSON.stringify(variants))
    } else {
      const image = legacy.find(image => image.id === id)
      if (!image) throw new Error('Unknown legacy photo ' + id)
      insert.run(id, year, person, position, image.mime, Buffer.from(image.bytes, 'base64'))
    }
    if (photo.frame) frames.run(id, JSON.stringify(photo.frame))
  }
}

function setVersion(db, year, person, version) {
  db.prepare(`
    INSERT INTO photo_target_versions VALUES (?, ?, ?)
    ON CONFLICT (year, person_id) DO UPDATE SET version = excluded.version
  `).run(year, person, version)
}

export async function readJob(stage) {
  const raw = await readFile(join(stage, 'job.json'))
  const job = JSON.parse(raw)
  if (!uuidPattern.test(job.id) || job.year !== 2026 || typeof job.edition !== 'boolean' ||
      !Array.isArray(job.changes) || new Set(job.changes.map(change => change.person)).size !== job.changes.length) {
    throw new Error('Invalid photo job')
  }
  const ids = new Set()
  for (const { after, video } of job.changes) {
    if (video != null) {
      if (video.variants || ids.has(video.id)) throw new Error('Invalid video in job')
      revisionPath(stage, job.year, video.id, video.revision)
      mediaFiles(video)
      ids.add(video.id)
    }
    if (!Array.isArray(after) || !after.length || new Set(after.map(photo => photo.key)).size !== after.length) {
      throw new Error('Invalid photo order in job')
    }
    for (const photo of after) {
      if (!uuidPattern.test(photo.id) || ids.has(photo.id)) throw new Error('Invalid or duplicate photo ID')
      ids.add(photo.id)
      if (photo.frame !== undefined) validateFrame(photo.frame)
      if (!photo.revision) continue
      revisionPath(stage, job.year, photo.id, photo.revision)
      variantEntries(photo.variants)
    }
  }
  return { ...job, digest: digest(raw) }
}

function receipt(db, job) {
  const recorded = db.prepare('SELECT digest, rolled_back FROM photo_jobs WHERE id = ?').get(job.id)
  if (recorded?.digest === job.digest) return recorded
  if (recorded) throw new Error('Job ID already used with different contents')
}

async function fileIsVerified(directory, info) {
  try {
    await verifiedFile(directory, info)
    return true
  } catch {
    return false
  }
}

// Report only files absent or damaged on the target. The landing stage can be
// populated with a local copy or with the same relative paths over SFTP.
async function requiredFiles(job, stage, dataDir) {
  const needed = []
  const incoming = join(dataDir, 'photo-staging', job.id)
  for (const { after, video } of job.changes) {
    for (const photo of video ? [...after, video] : after) {
      if (!photo.revision) continue
      const live = revisionPath(dataDir, job.year, photo.id, photo.revision)
      const pending = revisionPath(incoming, job.year, photo.id, photo.revision)
      const source = revisionPath(stage, job.year, photo.id, photo.revision)
      for (const info of mediaFiles(photo)) {
        if (!await fileIsVerified(live, info) && !await fileIsVerified(pending, info)) {
          needed.push({ source, pending, info })
        }
      }
    }
  }
  return needed
}

async function install(job, dataDir) {
  const incoming = join(dataDir, 'photo-staging', job.id)
  for (const { after, video } of job.changes) {
    for (const photo of video ? [...after, video] : after) {
      if (!photo.revision) continue
      const live = revisionPath(dataDir, job.year, photo.id, photo.revision)
      const pending = revisionPath(incoming, job.year, photo.id, photo.revision)
      const files = mediaFiles(photo)
      const verify = directory => Promise.all(files.map(info => verifiedFile(directory, info)))
      try {
        await verify(live)
        continue
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
      try {
        await verify(pending)
        await mkdir(dirname(live), { recursive: true, mode: 0o700 })
        await rename(pending, live)
      } catch {
        // Another attempt may have installed this revision while we verified it.
        await verify(live)
      }
    }
  }
}

function assertCurrent(db, job) {
  const edition = db.prepare('SELECT published, fixture FROM editions WHERE year = ?').get(job.year)
  if (job.flyTarget && (edition?.fixture || job.flyTarget.published !== Boolean(edition?.published))) {
    throw new Error('Fly publication state changed. Prepare a fresh job.')
  }
  if (job.edition !== Boolean(edition)) {
    throw new Error('Edition changed since preparation. Prepare a fresh job.')
  }
  for (const change of job.changes) {
    if (change.expected !== targetDigest(readTarget(db, job.year, change.person))) {
      throw new Error('Submission or photo inventory changed for ' + change.person + '. Prepare a fresh job.')
    }
  }
}

function writeSubmission(db, year, person, { blurb, favourites }) {
  db.prepare('UPDATE submissions SET blurb = ? WHERE year = ? AND person_id = ?').run(blurb, year, person)
  db.prepare('DELETE FROM favourites WHERE year = ? AND person_id = ?').run(year, person)
  const insert = db.prepare(`
    INSERT INTO favourites (year, person_id, position, title, kind, credit, note)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `)
  favourites.forEach(({ title, type, credit = '', note = '' }, position) =>
    insert.run(year, person, position, title, type, credit, note))
}

function commitJob(db, job) {
  const { id, year } = job
  db.exec('BEGIN IMMEDIATE')
  try {
    const recorded = receipt(db, job)
    if (recorded) return recorded.rolled_back ? 'rolled back' : 'already applied'
    assertCurrent(db, job)
    if (!job.edition) db.prepare('INSERT INTO editions VALUES (?, 0, 0)').run(year)
    const prior = job.changes.map(({ person, grantTo }) => {
      const target = readTarget(db, year, person)
      return { person, ...target, legacy: legacyCopies(db, target.photos), grantTo }
    })
    for (const { person, addition, edit } of job.changes) {
      if (edit) writeSubmission(db, year, person, edit)
      if (!addition) continue
      db.prepare('INSERT INTO people VALUES (?, ?, ?) ON CONFLICT DO NOTHING').run(year, person, addition.name)
      db.prepare(`
        INSERT INTO submissions
        SELECT ?, ?, COALESCE(MAX(position) + 1, 0), ? FROM submissions WHERE year = ?
      `).run(year, person, addition.blurb, year)
      writeSubmission(db, year, person, addition)
    }
    for (const [index, { person, after, grantTo, video }] of job.changes.entries()) {
      const grant = db.prepare('INSERT INTO grants VALUES (?, ?, ?)')
      for (const viewer of grantTo) grant.run(year, viewer, person)
      replacePhotos(db, year, person, after, prior[index].legacy)
      if (video !== undefined) replaceVideo(db, year, person, video)
      setVersion(db, year, person, id)
    }
    const applied = job.changes.map(({ person }) => targetDigest(readTarget(db, year, person)))
    db.prepare('INSERT INTO photo_jobs (id, year, digest, prior, applied) VALUES (?, ?, ?, ?, ?)')
      .run(id, year, job.digest, JSON.stringify(prior), JSON.stringify(applied))
    db.exec('COMMIT')
    return 'applied'
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK')
  }
}

export async function applyPhotos({ stage, dataDir, neededOnly = false, expectedDigest }) {
  const job = await readJob(stage)
  if (expectedDigest && job.digest !== expectedDigest) throw new Error('Unexpected job checksum')
  const db = openDatabase(dataDir)
  try {
    const recorded = receipt(db, job)
    if (recorded || !job.changes.length) {
      const status = recorded ? (recorded.rolled_back ? 'rolled back' : 'already applied') : 'unchanged'
      return { job: job.id, status, transferred: 0, files: [] }
    }
    assertCurrent(db, job)
    const needed = await requiredFiles(job, stage, dataDir)
    if (neededOnly) {
      const files = []
      for (const { source, info } of needed) {
        if (!await fileIsVerified(source, info)) files.push(join(source, info.file))
      }
      return { job: job.id, files }
    }
    for (const { source, pending, info } of needed) {
      if (await fileIsVerified(pending, info)) continue
      await verifiedFile(source, info)
      await mkdir(pending, { recursive: true, mode: 0o700 })
      const temp = join(pending, randomUUID() + '.partial')
      try {
        await copyFile(join(source, info.file), temp)
        await rename(temp, join(pending, info.file))
        await verifiedFile(pending, info)
      } finally {
        await rm(temp, { force: true })
      }
    }
    await install(job, dataDir)
    return { job: job.id, status: commitJob(db, job), transferred: needed.length }
  } finally {
    db.close()
  }
}

export async function rollbackPhotos({ dataDir, id }) {
  const db = openDatabase(dataDir)
  try {
    const job = db.prepare('SELECT * FROM photo_jobs WHERE id = ?').get(id)
    if (!job) throw new Error('Unknown photo job')
    if (job.rolled_back) return 'already rolled back'
    const prior = JSON.parse(job.prior)
    const applied = JSON.parse(job.applied)
    const { year } = job
    for (const { photos, video } of prior) {
      for (const photo of (video ? [...photos, video] : photos).filter(photo => photo.revision)) {
        const directory = revisionPath(dataDir, year, photo.id, photo.revision)
        for (const info of mediaFiles(photo)) await verifiedFile(directory, info)
      }
    }
    db.exec('BEGIN IMMEDIATE')
    const rolledBack = db.prepare('SELECT rolled_back FROM photo_jobs WHERE id = ?').get(id)
    if (rolledBack.rolled_back) return 'already rolled back'
    for (const [index, before] of prior.entries()) {
      const { person } = before
      if (applied[index] !== targetDigest(readTarget(db, year, person))) {
        throw new Error('Cannot roll back later submission or photo changes for ' + person)
      }
      if (before.submission) {
        writeSubmission(db, year, person, {
          blurb: before.submission.blurb,
          favourites: before.favourites.map(item => ({ ...item, type: item.kind })),
        })
        replaceVideo(db, year, person, before.video)
        replacePhotos(db, year, person, before.photos, before.legacy)
      } else {
        const viewers = db.prepare('SELECT viewer_id FROM grants WHERE year = ? AND person_id = ?').all(year, person)
        if (viewers.some(({ viewer_id }) => !before.grantTo.includes(viewer_id))) {
          throw new Error('Cannot roll back newer grants for ' + person)
        }
        db.prepare('DELETE FROM submissions WHERE year = ? AND person_id = ?').run(year, person)
        if (before.name === null) {
          // Preserve a new identity if it has since gained audience or credentials.
          db.prepare(`
            DELETE FROM people WHERE year = ? AND id = ?
            AND NOT EXISTS (SELECT 1 FROM memberships WHERE year = people.year AND person_id = people.id)
            AND NOT EXISTS (SELECT 1 FROM grants WHERE year = people.year AND viewer_id = people.id)
            AND NOT EXISTS (SELECT 1 FROM invitations WHERE year = people.year AND viewer_id = people.id)
          `).run(year, person)
        }
      }
      setVersion(db, year, person, randomUUID())
    }
    db.prepare('UPDATE photo_jobs SET rolled_back = 1 WHERE id = ?').run(id)
    db.exec('COMMIT')
    return 'rolled back'
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK')
    db.close()
  }
}

if (import.meta.main) {
  try {
    const [action, ...args] = process.argv.slice(2)
    const { values } = parseArgs({ args, options: { stage: { type: 'string' }, job: { type: 'string' } } })
    const dataDir = process.env.DATA_DIR ?? defaultDataDir
    if (values.stage && !values.job && ['apply', 'needed'].includes(action)) {
      console.log(JSON.stringify(await applyPhotos({ stage: values.stage, dataDir, neededOnly: action === 'needed' }), null, 2))
    } else if (action === 'rollback' && values.job && !values.stage) {
      console.log(await rollbackPhotos({ dataDir, id: values.job }))
    } else throw new Error('Usage: node publish-photos.js apply|needed --stage DIR | rollback --job ID')
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
