import { copyFile, mkdir, rename, rm, rmdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { year } from './auth.js'
import { databaseFilename, defaultDataDir, fixtureDataDir } from './database.js'
import { prepareAudience } from './yearbook-api.js'
import { revisionPath, mediaFiles, verifiedFile } from './photo-storage.js'

function openExisting(dataDir, readOnly = true) {
  const filename = pathToFileURL(resolve(dataDir, databaseFilename))
  if (!readOnly) filename.searchParams.set('mode', 'rw')
  return new DatabaseSync(filename, { readOnly, timeout: 5000 })
}

function readAudience(db, fixture, viewer) {
  db.exec('BEGIN')
  try {
    const edition = db.prepare('SELECT published FROM editions WHERE year = ? AND fixture = ?')
      .get(year, Number(fixture))
    if (!edition) throw new Error('No matching imported edition')
    const viewers = db.prepare('SELECT id, name FROM people WHERE year = ? ORDER BY name, id')
      .all(year).filter(person => viewer === undefined || person.id === viewer)
    if (viewer !== undefined && !viewers.length) throw new Error('Unknown viewer ID')
    const audience = prepareAudience(db, { includeUnpublished: true })
    return {
      year,
      published: Boolean(edition.published),
      viewers: viewers.map(person => ({
        ...person,
        groups: audience.groups(year, person.id).map(({ id, name }) => ({
          id, name,
          contributors: audience.roster(year, person.id, id).map(({ id, name }) => ({ id, name })),
        })),
      })),
    }
  } finally {
    db.exec('ROLLBACK')
  }
}

async function copySnapshot(sourceDir, destinationDir) {
  const source = openExisting(sourceDir)
  try {
    source.prepare('SELECT year FROM editions LIMIT 1').get()
    const destination = resolve(destinationDir)
    // Reserve a fresh directory and expose the canonical filename only after validation.
    await mkdir(destination, { mode: 0o700 })
    const partial = join(destination, 'snapshot.sqlite')
    try {
      await backup(source, partial)
      const snapshot = new DatabaseSync(partial)
      try {
        snapshot.exec('PRAGMA journal_mode = DELETE')
        const integrity = snapshot.prepare('PRAGMA integrity_check').all()
        if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok' ||
            snapshot.prepare('PRAGMA foreign_key_check').get()) {
          throw new Error('Snapshot failed SQLite integrity checks')
        }
        await copyPhotoRevisions(snapshot, sourceDir, destination)
      } finally {
        snapshot.close()
      }
      await rename(partial, join(destination, databaseFilename))
    } catch (error) {
      await rm(join(destination, 'photos'), { recursive: true, force: true })
      await rm(partial, { force: true })
      await rmdir(destination)
      throw error
    }
  } finally {
    source.close()
  }
}

async function copyPhotoRevisions(snapshot, source, destination) {
  if (!snapshot.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'photo_files' AND type = 'table'").get()) return
  const live = snapshot.prepare('SELECT year, id, revision, variants FROM photos JOIN photo_files USING (id)').all()
    .map(photo => ({ ...photo, variants: JSON.parse(photo.variants) }))
  const revisions = new Map()
  const remember = photo => revisions.set([photo.year, photo.id, photo.revision].join('/'), photo)
  for (const photo of live) remember(photo)
  if (snapshot.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'videos' AND type = 'table'").get()) {
    for (const video of snapshot.prepare('SELECT * FROM videos').iterate()) remember(video)
  }
  for (const job of snapshot.prepare('SELECT year, prior FROM photo_jobs WHERE rolled_back = 0').iterate()) {
    for (const { photos, video } of JSON.parse(job.prior)) {
      if (video) remember({ ...video, year: job.year })
      for (const photo of photos) {
        if (photo.revision) remember({ ...photo, year: job.year })
      }
    }
  }
  for (const media of revisions.values()) {
    const { year, id, revision } = media
    const from = revisionPath(source, year, id, revision)
    const to = revisionPath(destination, year, id, revision)
    await mkdir(to, { recursive: true, mode: 0o700 })
    for (const info of mediaFiles(media)) {
      if (media.variants) {
        await writeFile(join(to, info.file), await verifiedFile(from, info), { flag: 'wx', mode: 0o600 })
      } else {
        await copyFile(join(from, info.file), join(to, info.file))
        await verifiedFile(to, info)
      }
    }
  }
}

async function main(args) {
  const fixture = args[0] === '--fixtures'
  if (fixture) args.shift()
  const [action, first, second] = args
  const dataDir = process.env.DATA_DIR ?? (fixture ? fixtureDataDir : defaultDataDir)

  if (action === 'backup' && args.length === 2) {
    await copySnapshot(dataDir, first)
    console.log('Backup verified and written to ' + resolve(first))
    return
  }
  if (action === 'restore' && args.length === 3) {
    await copySnapshot(first, second)
    console.log('Restore verified and written to ' + resolve(second))
    return
  }
  const preview = action === 'preview' && args.length <= 2
  const change = (action === 'publish' || action === 'unpublish') && args.length === 1
  if (!preview && !change) {
    throw new Error('Usage: node curator.js [--fixtures] preview [viewer-id] | publish | unpublish | backup <new-dir> | restore <backup-dir> <new-dir>')
  }

  const db = openExisting(dataDir, preview)
  try {
    if (preview) {
      console.log(JSON.stringify(readAudience(db, fixture, first), null, 2))
    } else {
      const published = action === 'publish'
      const { changes } = db.prepare('UPDATE editions SET published = ? WHERE year = ? AND fixture = ?')
        .run(Number(published), year, Number(fixture))
      if (!changes) throw new Error('No matching imported edition')
      console.log(year + (published ? ' is published.' : ' is unpublished.'))
    }
  } finally {
    db.close()
  }
}

if (import.meta.main) {
  try {
    await main(process.argv.slice(2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
