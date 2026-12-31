import { prepareVideo } from './prepare-video.js'
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { parseArgs } from 'node:util'
import sharp from 'sharp'
import { validateFrame } from './portrait-frame.js'
import { defaultDataDir, openDatabase } from './database.js'
import { digest, photoFormats, revisionPath } from './photo-storage.js'
import { readTarget, targetDigest } from './publish-photos.js'

async function decodeHeic(bytes, dryRun) {
  const { default: decode } = await import('heic-decode')
  const images = await decode.all({ buffer: bytes })
  try {
    if (images.length !== 1 || images[0].width * images[0].height > 80_000_000) {
      throw new Error('Expected one HEIC still up to 80 MP')
    }
    const { data, width, height } = await images[0].decode()
    // The decoder already read every pixel. Validation needs no PNG round trip.
    if (dryRun) return
    return sharp(data, { raw: { width, height, channels: 4 } }).removeAlpha().png().toBuffer()
  } finally {
    images.dispose()
  }
}

export async function orientedImage(bytes, heic, dryRun = false) {
  if (!bytes.length) throw new Error('Empty photo file. Check the local copy and sync status.')
  // Some exports keep the HEIC suffix after converting to JPEG, PNG or WebP.
  // HEIF containers have a file type box. Let Sharp sniff other image bytes.
  const useHeic = heic && bytes.toString('latin1', 4, 8) === 'ftyp'
  if (useHeic) {
    bytes = await decodeHeic(bytes, dryRun)
    if (dryRun) return
  }
  const image = sharp(bytes, { failOn: 'warning', limitInputPixels: 80_000_000 })
  const source = await image.metadata()
  if (!Object.hasOwn(photoFormats, source.format) || (source.pages ?? 1) > 1) {
    throw new Error('Expected a still PNG, JPEG or WebP photo')
  }
  if (dryRun) {
    await image.stats()
    return
  }
  return { oriented: image.autoOrient(), format: useHeic ? 'jpeg' : source.format }
}

async function prepareImage(bytes, { stage, year, id, revision, single, heic, dryRun }) {
  const result = await orientedImage(bytes, heic, dryRun)
  if (dryRun) return
  const { oriented, format } = result
  const directory = revisionPath(stage, year, id, revision)
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const variants = {}
  async function write(size, pipeline, format) {
    const options = size === 'original' && format === 'webp' ? { lossless: true } : undefined
    const { data, info } = await pipeline.toFormat(format, options).toBuffer({ resolveWithObject: true })
    const file = size + '.' + photoFormats[format][1]
    await writeFile(join(directory, file), data, { flag: 'wx', mode: 0o600 })
    variants[size] = { file, format, width: info.width, height: info.height, bytes: info.size, checksum: digest(data) }
    return Math.max(info.width, info.height)
  }
  const edge = await write('original', oriented.clone(), format)
  if (single) variants.original.single = true
  else {
    for (const [size, limit] of [['small', 480], ['medium', 1600]]) {
      if (edge > limit) await write(size, oriented.clone().resize(limit, limit, {
        fit: 'inside', withoutEnlargement: true,
      }), 'webp')
    }
  }
  return variants
}

const validKey = value => typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(value)
const isText = value => typeof value === 'string'
const distinct = values => new Set(values).size === values.length

function validateContributor(entry) {
  if (!validKey(entry.person) || !Array.isArray(entry.photos) ||
      !entry.photos.every(photo => validKey(photo.key) && isText(photo.source) &&
        (photo.legacyId === undefined || validKey(photo.legacyId))) ||
      !distinct(entry.photos.map(photo => photo.key))) throw new Error('Invalid contributor photo list')
  for (const keys of [entry.remove, entry.order, entry.grantTo]) {
    if (keys !== undefined && (!Array.isArray(keys) || !keys.every(validKey) || !distinct(keys))) {
      throw new Error('Invalid or duplicate curator keys')
    }
  }
  if (entry.submission && (!isText(entry.submission.name) || !isText(entry.submission.blurb) ||
      !Array.isArray(entry.submission.favourites) ||
      !entry.submission.favourites.every(item => isText(item.title) && isText(item.type) &&
        [item.credit, item.note].every(value => value === undefined || isText(value))))) {
    throw new Error('Invalid new submission')
  }
}

async function readSource(root, source) {
  if (!source || isAbsolute(source)) throw new Error('Use photo paths relative to the manifest')
  const path = await realpath(resolve(root, source))
  const inside = relative(root, path)
  if (inside === '..' || inside.startsWith('..' + sep) || isAbsolute(inside)) {
    throw new Error('Photo is outside the manifest directory')
  }
  return readFile(path)
}

export async function preparePhotos({ manifest, stage, dataDir, person, photosOnly, dryRun, single, inventory, data, root, flyTarget, onProgress }) {
  if (photosOnly && !person) throw new Error('--photos-only requires --person')
  if (!data) {
    const file = await realpath(manifest)
    root = dirname(file)
    data = JSON.parse(await readFile(file, 'utf8'))
  }
  if (data.year !== 2026 || !Array.isArray(data.contributors) ||
      !distinct(data.contributors.map(entry => entry.person))) throw new Error('Invalid edition manifest')
  const contributors = data.contributors.filter(entry => !person || entry.person === person)
  if (!contributors.length) throw new Error('No matching contributors')
  for (const entry of contributors) {
    if (Array.isArray(entry.submission?.favourites)) {
      for (const item of entry.submission.favourites) {
        if (item.category != null) item.type = item.category
        if (item.credit === undefined && item.artist != null) item.credit = item.artist
      }
    }
    validateContributor(entry)
    for (const photo of entry.photos) {
      if (flyTarget && !inventory?.portraitFrames && 'frame' in photo) {
        throw new Error('Update the server before syncing portrait positions')
      }
      if (photo.frame != null) validateFrame(photo.frame)
    }
  }

  let edition, targets
  if (inventory) {
    edition = inventory.edition
    targets = contributors.map(({ person }) => inventory.targets.find(row => row.person === person)?.target ??
      { photos: [], name: null, submission: null, favourites: [], version: null })
  } else {
    const db = openDatabase(dataDir)
    try {
      db.exec('BEGIN')
      edition = Boolean(db.prepare('SELECT 1 FROM editions WHERE year = ?').get(data.year))
      targets = contributors.map(({ person }) => readTarget(db, data.year, person))
    } finally {
      db.close()
    }
  }
  const settings = JSON.stringify({ pipeline: 1, single: Boolean(single), versions: sharp.versions })
  const report = { videos: [], new: [], changed: [], unchanged: [], missing: [], removed: [] }
  const job = { id: randomUUID(), year: data.year, edition, flyTarget, changes: [] }
  const total = contributors.reduce((count, entry) => count + entry.photos.length + Number(Boolean(!photosOnly && entry.video)), 0)
  let current = 0
  if (!dryRun) await mkdir(stage, { mode: 0o700 })
  for (const [index, entry] of contributors.entries()) {
    const { person } = entry
    const target = targets[index]
    const { photos: before } = target
    const addition = target.submission ? null : entry.submission
    if (!target.submission && (photosOnly || !addition)) throw new Error('New contributor needs submission details: ' + person)
    let edit
    if (entry.updateSubmission === true && !photosOnly) {
      const next = entry.submission
      if (!next || (target.name !== null && target.name !== next.name)) {
        throw new Error('Check display name against existing roster: ' + person +
          '. For an intentional 2026 name change, run npm run rename -- ' + person + ' then start a fresh upload.')
      }
      const changed = target.favourites.length !== next.favourites.length ||
        target.favourites.some(({ title, kind, credit = '', note = '' }, index) => {
          const item = next.favourites[index]
          return title !== item.title || kind !== item.type ||
            credit !== (item.credit ?? '') || note !== (item.note ?? '')
        })
      if (target.submission && (changed || target.submission.blurb !== next.blurb)) edit = next
    }
    // Explicit null removes a clip. Older manifests and photo-only edits leave it alone.
    let video
    if (!photosOnly && entry.video !== undefined && (entry.video !== null || target.video)) {
      if (flyTarget && !inventory.videos) throw new Error('Deploy the updated server before uploading video')
      if (entry.video !== null) {
        current++
        onProgress?.(current, total, entry.video)
      }
      const next = entry.video === null ? null : await prepareVideo({
        root, person, source: entry.video, stage, year: data.year, dryRun, previous: target.video,
      })
      const status = !next ? 'removed' : !target.video ? 'new' : next === target.video ? 'unchanged' : 'changed'
      report.videos.push({ person, status })
      if (status !== 'unchanged') video = next
    }
    const byKey = new Map(before.map(photo => [photo.key, photo]))
    const frames = new Map()
    for (const photo of entry.photos) {
      current++
      onProgress?.(current, total, photo.source)
      const label = person + '/' + photo.key
      const old = byKey.get(photo.key) ?? (photo.legacyId && byKey.get(photo.legacyId))
      if (photo.legacyId && (!old || old.id !== photo.legacyId || (old.revision && old.key !== photo.key))) {
        throw new Error('Invalid legacy mapping for ' + label)
      }
      if (entry.remove?.includes(photo.key) || (old && entry.remove?.includes(old.key))) {
        throw new Error('Cannot prepare and remove the same photo: ' + label)
      }
      let bytes
      try {
        bytes = await readSource(root, photo.source)
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
        report.missing.push(label)
        continue
      }
      const heic = /\.hei[cf]$/i.test(photo.source)
      const hash = digest(bytes)
      const fingerprint = digest(settings + (heic ? ':heic-v1' : '') + ':' + hash)
      const status = !old ? 'new' : old.fingerprint === fingerprint ? 'unchanged' : 'changed'
      // A replacement must not reuse a crop from different image bytes.
      if (photo.frameHash) frames.set(photo.key, photo.frameHash === hash ? photo.frame : null)
      else if (status === 'changed' && entry.updateSubmission) {
        if (photo.frame) throw new Error('Older position on changed photo. Review and save in npm run portraits: ' + person)
        frames.set(photo.key, null)
      }
      else frames.set(photo.key, photo.frame)
      report[status].push(label)
      if (status === 'unchanged') continue
      const id = old?.id ?? randomUUID()
      const revision = randomUUID()
      const variants = await prepareImage(bytes, {
        stage, year: data.year, id, revision, single, heic, dryRun,
      }).catch(error => {
        const hint = heic ? ' Check that the file opens locally and is a supported still image.' : ''
        throw new Error(resolve(root, photo.source) + ' (' + bytes.length + ' bytes): ' + error.message + hint)
      })
      // Replacing the legacy key keeps its insertion order.
      const replaced = [...byKey].map(([key, current]) => key === old?.key
        ? [photo.key, { id, key: photo.key, revision, fingerprint, variants }]
        : [key, current])
      byKey.clear()
      for (const [key, current] of replaced) byKey.set(key, current)
      if (!old) byKey.set(photo.key, { id, key: photo.key, revision, fingerprint, variants })
    }
    for (const key of entry.remove ?? []) {
      if (!byKey.delete(key)) throw new Error('Unknown photo for removal: ' + person + '/' + key)
      report.removed.push(person + '/' + key)
    }
    if (report.missing.length) continue
    const order = entry.order ?? [...byKey.keys()]
    if (!order.length || order.length !== byKey.size || !order.every(key => byKey.has(key))) {
      throw new Error('Order must list every retained photo key once: ' + person)
    }
    // Preserve omitted positions on unchanged files, including gallery photos.
    const previous = new Map(before.map(photo => [photo.id, photo.frame]))
    const after = order.map(key => {
      const { frame: oldFrame, ...photo } = byKey.get(key)
      const frame = frames.get(key) === undefined ? previous.get(photo.id) : frames.get(key)
      return frame ? { ...photo, frame } : photo
    })
    if (video !== undefined || addition || edit || JSON.stringify(after) !== JSON.stringify(before)) {
      job.changes.push({ person, video, expected: targetDigest(target), after, addition, edit, grantTo: addition ? entry.grantTo ?? [] : [] })
    }
  }
  if (!dryRun && !report.missing.length) {
    await writeFile(join(stage, 'job.json'), JSON.stringify(job, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
  }
  return { ...report, affected: job.changes.map(change => change.person), job: !dryRun && !report.missing.length ? job.id : null }
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({ options: {
      manifest: { type: 'string' }, stage: { type: 'string' }, person: { type: 'string' },
      'photos-only': { type: 'boolean' }, 'dry-run': { type: 'boolean' }, 'single-file': { type: 'boolean' },
    } })
    if (!values.manifest || (!values.stage && !values['dry-run'])) throw new Error(
      'Usage: node prepare-photos.js --manifest FILE [--stage NEW_DIR] [--person ID] [--photos-only] [--dry-run] [--single-file]')
    const report = await preparePhotos({
      manifest: values.manifest, stage: values.stage, dataDir: process.env.DATA_DIR ?? defaultDataDir,
      person: values.person, photosOnly: values['photos-only'], dryRun: values['dry-run'], single: values['single-file'],
    })
    console.log(JSON.stringify(report, null, 2))
    if (report.missing.length) process.exitCode = 1
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
