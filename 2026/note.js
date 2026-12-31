import { lstat, readdir, realpath } from 'node:fs/promises'
import { basename, join, relative, isAbsolute, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseDocument } from 'yaml'

export const validId = /^[a-z0-9][a-z0-9-]{0,63}$/

export function displayName(yaml, person) {
  const doc = parseDocument(yaml)
  if (doc.errors.length || doc.warnings.length) throw new Error('Invalid or duplicate YAML fields')
  const meta = doc.toJS({ maxAliasCount: 0 })
  if (meta?.year !== 2026 || meta.person_id !== person || typeof meta.display_name !== 'string' ||
      !meta.display_name.trim() || /[\r\n]/.test(meta.display_name)) {
    throw new Error('Check year, person_id against filename and display_name')
  }
  return meta.display_name.trim()
}

export async function checkPath(path, directory = false) {
  const stat = await lstat(path)
  if (directory ? !stat.isDirectory() : !stat.isFile()) throw new Error('Unexpected path or symbolic link: ' + path)
}

export async function submissionFolder(folder, { requirePhotos = true } = {}) {
  const parent = await realpath(folder)
  const entries = await readdir(parent)
  // Prefer the edition over unrelated notes and attachments in the vault root.
  let root = parent
  if (basename(parent) !== '2026' && entries.includes('2026')) {
    const year = join(parent, '2026')
    await checkPath(year, true)
    root = await realpath(year)
  } else if (requirePhotos && !entries.includes('photos')) {
    throw new Error('Choose the folder containing 2026 or the folder containing contributor notes and photos/')
  }
  const inside = relative(await realpath(fileURLToPath(new URL('../', import.meta.url))), root)
  if (!isAbsolute(inside) && !inside.startsWith('..' + sep)) {
    throw new Error('Choose a private submissions folder outside the repository')
  }
  return root
}
