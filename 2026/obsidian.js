import { lstat, readFile, readdir, realpath, writeFile } from 'node:fs/promises'
import { basename, join, relative, isAbsolute, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { parseDocument } from 'yaml'
import { digest } from './photo-storage.js'
import { preparePhotos } from './prepare-photos.js'

const headings = ['Rank', 'Work title', 'Type', 'Artist / director / author', 'Note']
const validId = /^[a-z0-9][a-z0-9-]{0,63}$/

function cells(line) {
  const fields = line.replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/)
  if (fields.length !== 5) throw new Error('Expected five table columns (escape literal pipes)')
  return fields.map(cell => cell.trim().replace(/\\\|/g, '|'))
}

function ranking(text) {
  const [header, separator, ...rows] = text.split('\n').map(line => line.trim()).filter(Boolean).map(cells)
  if (!header?.every((cell, i) => cell === headings[i]) || !separator?.every(cell => /^:?-+:?$/.test(cell))) {
    throw new Error('Check Top 10 table headings and separator')
  }
  const picks = []
  for (const [rank, title, type, credit, note] of rows) {
    if (!/^(?:[1-9]|10)$/.test(rank) || picks[rank - 1] || !title || !type) {
      throw new Error('Expected unique ranks 1 through 10 with work title and type')
    }
    picks[rank - 1] = { title, type, credit, note }
  }
  if (rows.length !== 10) throw new Error('Expected exactly ten picks')
  return picks
}

export function parseNote(source, person) {
  const match = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').match(/^---\n([\s\S]*?)\n---[ \t]*\n([\s\S]*)$/)
  if (!match || !validId.test(person)) throw new Error('Invalid filename or YAML front matter')
  const doc = parseDocument(match[1])
  if (doc.errors.length || doc.warnings.length) throw new Error('Invalid or duplicate YAML fields')
  const meta = doc.toJS({ maxAliasCount: 0 })
  if (meta?.year !== 2026 || meta.person_id !== person || typeof meta.display_name !== 'string' ||
      !meta.display_name.trim() || /[\r\n]/.test(meta.display_name)) {
    throw new Error('Check year, person_id against filename and display_name')
  }
  const sections = new Map()
  let current
  for (const line of match[2].replace(/%%[\s\S]*?%%/g, '').split('\n')) {
    const heading = line.match(/^##[ \t]+(.+?)\s*$/)
    if (heading) {
      current = heading[1]
      if (current === 'Gallery') continue
      if (!['Top 10', 'Blurb', 'Profile photo'].includes(current) || sections.has(current)) {
        throw new Error('Unknown or repeated heading ' + current)
      }
      sections.set(current, [])
    } else if (current === 'Gallery') continue
    else if (current) sections.get(current).push(line)
    else if (line.trim()) throw new Error('Unexpected writing outside sections')
  }
  if (sections.size !== 3) throw new Error('Expected Top 10, Blurb and Profile photo sections')
  const section = key => sections.get(key).join('\n').trim()
  const embed = section('Profile photo').match(/^!\[\[([^\[\]|#\\\n]+)\]\]$/)
  if (!embed) throw new Error('Expected one plain profile image embed')
  return {
    portrait: embed[1],
    submission: { name: meta.display_name.trim(), blurb: section('Blurb'), favourites: ranking(section('Top 10')) },
  }
}

async function checkPath(path, directory = false) {
  const stat = await lstat(path)
  if (directory ? !stat.isDirectory() : !stat.isFile()) throw new Error('Unexpected path or symbolic link: ' + path)
}

export async function convert(root) {
  await checkPath(join(root, 'photos'), true)
  const template = /^~~\s*Obsidian[ _]Submission[ _]Template\.md$/i
  const notes = (await readdir(root)).filter(file => /\.md$/i.test(file) && !template.test(file)).sort()
  if (!notes.length) throw new Error('No contributor notes')
  const contributors = []
  const bare = new Set()
  for (const file of notes) {
    try {
      const person = file.slice(0, -3)
      await checkPath(join(root, file))
      const { portrait, submission } = parseNote(await readFile(join(root, file), 'utf8'), person)
      const directory = join(root, 'photos', person)
      await checkPath(directory, true)
      const files = (await readdir(directory)).filter(name => !['.DS_Store', 'Thumbs.db'].includes(name)).sort()
      const unique = new Set()
      for (const name of files) {
        await checkPath(join(directory, name))
        const key = name.normalize().toLowerCase()
        if (!/\.(jpe?g|png|webp|hei[cf])$/i.test(name) || /[\\:|#\[\]\x00-\x1f]/.test(name) ||
            name.trim() !== name || unique.has(key)) throw new Error('Unsupported or ambiguous photo: ' + name)
        unique.add(key)
      }
      const prefix = 'photos/' + person + '/'
      const profile = files.find(name => [name, prefix + name, '2026/' + prefix + name].includes(portrait))
      if (!profile) throw new Error('Profile must match a file in ' + prefix)
      if (portrait === profile) bare.add(profile.normalize().toLowerCase())
      const photos = [profile, ...files.filter(name => name !== profile)].map(name => ({
        key: 'p-' + digest(name).slice(0, 32), source: prefix + name,
      }))
      contributors.push({ person, submission, updateSubmission: true, photos, order: photos.map(photo => photo.key) })
    } catch (error) {
      throw new Error(file + ': ' + error.message)
    }
  }
  if (new Set(contributors.map(entry => entry.person)).size !== contributors.length) throw new Error('Duplicate person ID')
  if (bare.size) {
    const seen = new Set()
    for (const entry of await readdir(join(root, 'photos'), { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      for (const file of await readdir(join(root, 'photos', entry.name))) {
        const key = file.normalize().toLowerCase()
        if (!bare.has(key)) continue
        if (seen.has(key)) throw new Error('Ambiguous portrait, use the full path: ' + file)
        seen.add(key)
      }
    }
  }
  return { year: 2026, contributors }
}

export async function submissionFolder(folder) {
  const parent = await realpath(folder)
  const entries = await readdir(parent)
  // Prefer the edition over unrelated notes and attachments in the vault root.
  let root = parent
  if (basename(parent) !== '2026' && entries.includes('2026')) {
    const year = join(parent, '2026')
    await checkPath(year, true)
    root = await realpath(year)
  } else if (!entries.includes('photos')) {
    throw new Error('Choose the folder containing 2026 or the folder containing contributor notes and photos/')
  }
  const inside = relative(await realpath(fileURLToPath(new URL('../', import.meta.url))), root)
  if (!isAbsolute(inside) && !inside.startsWith('..' + sep)) {
    throw new Error('Choose a private submissions folder outside the repository')
  }
  return root
}

if (import.meta.main) {
  try {
    const { values: { folder, output, 'dry-run': dryRun } } = parseArgs({ options: {
      folder: { type: 'string' }, output: { type: 'string' }, 'dry-run': { type: 'boolean' },
    } })
    if (!folder || Boolean(output) === Boolean(dryRun) || (output && !/^[\w-]+\.json$/.test(output))) {
      throw new Error('Usage: node obsidian.js --folder DIRECTORY (--dry-run | --output NAME.json)')
    }
    const root = await submissionFolder(folder)
    const data = await convert(root)
    if (dryRun) {
      console.log(await preparePhotos({ data, root, dryRun, inventory: { edition: false, targets: [] } }))
    } else {
      await writeFile(join(root, output), JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
      console.log('Wrote ' + join(root, output) + ' for ' + data.contributors.length + ' contributors')
    }
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
