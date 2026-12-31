import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, lstat } from 'node:fs/promises'
import { join } from 'node:path'

export const digest = bytes => createHash('sha256').update(bytes).digest('hex')
export const uuidPattern = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/
export const photoFormats = { jpeg: ['image/jpeg', 'jpg'], png: ['image/png', 'png'], webp: ['image/webp', 'webp'] }

export function revisionPath(root, year, id, revision) {
  if (!Number.isSafeInteger(year) || !uuidPattern.test(id) || !uuidPattern.test(revision)) {
    throw new Error('Invalid photo revision path')
  }
  return join(root, 'photos', String(year), id, revision)
}

export function resolvedVariant(variants, size) {
  return variants[size] ?? variants.original
}

export function hasHiRes(variants) {
  return Boolean(variants.medium && (variants.medium.width < variants.original.width ||
    variants.medium.height < variants.original.height))
}

export function variantEntries(variants) {
  if (!variants || typeof variants !== 'object') throw new Error('Missing photo variants')
  const { original } = variants
  if (!original) throw new Error('Missing original photo')
  const edge = Math.max(original.width, original.height)
  const expected = original.single ? ['original'] : [
    'original', ...(edge > 480 ? ['small'] : []), ...(edge > 1600 ? ['medium'] : []),
  ]
  if (Object.keys(variants).length !== expected.length) throw new Error('Unexpected photo variants')
  return expected.map(size => {
    const info = variants[size]
    const format = info && Object.hasOwn(photoFormats, info.format) && photoFormats[info.format]
    if (!format || info.file !== size + '.' + format[1] ||
        !/^[\da-f]{64}$/.test(info.checksum) ||
        ![info.width, info.height, info.bytes].every(value => Number.isSafeInteger(value) && value > 0) ||
        (size !== 'original' && (info.format !== 'webp' ||
          Math.max(info.width, info.height) !== (size === 'small' ? 480 : 1600)))) {
      throw new Error('Invalid ' + size + ' photo variant')
    }
    return info
  })
}

export async function fileDigest(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

export function mediaFiles(media) {
  if (media.variants) return variantEntries(media.variants)
  const { bytes, checksum } = media
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || !/^[a-f0-9]{64}$/.test(checksum)) {
    throw new Error('Invalid video metadata')
  }
  return [{ file: 'video.mp4', bytes, checksum }]
}

export async function verifiedFile(directory, info) {
  const file = join(directory, info.file)
  const stat = await lstat(file)
  if (!stat.isFile() || stat.size !== info.bytes) throw new Error('Invalid photo file ' + file)
  if (info.file === 'video.mp4') {
    if (await fileDigest(file) !== info.checksum) throw new Error('Checksum mismatch for ' + file)
    return
  }
  const bytes = await readFile(file)
  if (digest(bytes) !== info.checksum) throw new Error('Checksum mismatch for ' + file)
  return bytes
}
