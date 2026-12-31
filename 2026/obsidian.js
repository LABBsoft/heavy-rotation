import { lstat, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { validateFrame } from './portrait-frame.js'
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
    if (!title && !type && !credit && !note) continue
    if (!/^(?:[1-9]|10)$/.test(rank) || picks[rank - 1] || !title || !type) {
      throw new Error('Expected unique ranks 1 through 10 with work title and type')
    }
    picks[rank - 1] = { title, type, credit, note }
  }
  if (!picks.length) throw new Error('Enter at least one pick in Top 10')
  if (picks.includes(undefined)) throw new Error('Number submitted picks from 1 without gaps')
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
      if (!['Top 10', 'Blurb', 'Profile photo', 'Video'].includes(current) || sections.has(current)) {
        throw new Error('Unknown or repeated heading ' + current)
      }
      sections.set(current, [])
    } else if (current === 'Gallery') continue
    else if (current) sections.get(current).push(line)
    else if (line.trim()) throw new Error('Unexpected writing outside sections')
  }
  if (!['Top 10', 'Blurb', 'Profile photo'].every(key => sections.has(key))) throw new Error('Expected Top 10, Blurb and Profile photo sections')
  const section = key => sections.get(key).join('\n').trim()
  const clip = sections.has('Video') && section('Video')
  const video = clip ? clip.match(/^!\[\[(photos\/[a-z0-9-]+\/[^/\\:|#\[\]\x00-\x1f]+\.mp4)\]\]$/i)?.[1] : null
  if (clip && !video?.startsWith('photos/' + person + '/')) {
    throw new Error('Video needs one embed like ![[photos/' + person + '/highlights.mp4]]')
  }
  const profile = section('Profile photo')
  const embed = profile.match(/^!\[\[([^\[\]|#\\\n]+)\]\]$/)
  if (!embed && !/^[^/\\:\[\]|#\n]+\.(?:jpe?g|png|webp|hei[cf])$/i.test(profile)) {
    throw new Error('Profile photo needs one filename or embed, e.g. portrait.jpg or ![[portrait.jpg]]')
  }
  return {
    video,
    portrait: embed?.[1] ?? profile,
    submission: { name: meta.display_name.trim(), blurb: section('Blurb'), favourites: ranking(section('Top 10')) },
  }
}

async function checkPath(path, directory = false) {
  const stat = await lstat(path)
  if (directory ? !stat.isDirectory() : !stat.isFile()) throw new Error('Unexpected path or symbolic link: ' + path)
}

const sidecar = 'portrait-positions.json'

async function positions(root) {
  const path = join(root, sidecar)
  try {
    await checkPath(path)
  } catch (error) {
    if (error.code === 'ENOENT') return {}
    throw error
  }
  const entries = JSON.parse(await readFile(path, 'utf8'))
  if (!entries || typeof entries !== 'object' || Array.isArray(entries)) throw new Error('Invalid ' + sidecar)
  for (const [key, entry] of Object.entries(entries)) {
    if (!/^[a-z0-9][a-z0-9-]{0,63}\/p-[a-f0-9]{32}$/.test(key)) throw new Error('Invalid key in ' + sidecar)
    if (entry === null) continue
    if (entry?.hash !== undefined) {
      if (typeof entry.hash !== 'string' || !/^[a-f0-9]{64}$/.test(entry.hash)) throw new Error('Invalid hash in ' + sidecar)
      validateFrame(entry.frame)
    } else validateFrame(entry) // Legacy filename-only position
  }
  return entries
}

export async function savePosition(root, person, key, frame, hash) {
  if (frame !== null) validateFrame(frame)
  const entries = await positions(root)
  entries[person + '/' + key] = frame && { hash, frame }
  const temp = join(root, '.' + randomUUID() + '.tmp')
  try {
    await writeFile(temp, JSON.stringify(entries, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
    await rename(temp, join(root, sidecar))
  } finally {
    await rm(temp, { force: true })
  }
}

export async function convert(root, report = () => {}) {
  const frames = await positions(root)
  await checkPath(join(root, 'photos'), true)
  const template = /^~~\s*Obsidian[ _]Submission[ _]Template\.md$/i
  const notes = (await readdir(root)).filter(file => /\.md$/i.test(file) && !template.test(file)).sort()
  if (!notes.length) throw new Error('No contributor notes')
  const contributors = []
  for (const file of notes) {
    try {
      const person = file.slice(0, -3)
      await checkPath(join(root, file))
      const { portrait, submission, video } = parseNote(await readFile(join(root, file), 'utf8'), person)
      const directory = join(root, 'photos', person)
      await checkPath(directory, true)
      const files = []
      const videos = []
      const unique = new Set()
      for (const name of (await readdir(directory)).sort()) {
        if (name === '.DS_Store' || name === 'Thumbs.db') continue
        await checkPath(join(directory, name))
        if (/\.(?:mp4|mov)$/i.test(name)) {
          videos.push('photos/' + person + '/' + name)
          continue
        }
        const key = name.normalize().toLowerCase()
        if (!/\.(jpe?g|png|webp|hei[cf])$/i.test(name) || /[\\:|#\[\]\x00-\x1f]/.test(name) ||
            name.trim() !== name || unique.has(key)) throw new Error('Unsupported or ambiguous photo: ' + name)
        unique.add(key)
        files.push(name)
      }
      if (video && (!videos.includes(video) ||
          videos.filter(path => path.normalize().toLowerCase() === video.normalize().toLowerCase()).length !== 1)) {
        throw new Error('Missing or ambiguous Video file: ' + video)
      }
      const skipped = videos.length - Number(Boolean(video))
      if (skipped) report(person + ': skipped ' + skipped + ' video file(s) (MP4/MOV, local only)')
      const prefix = 'photos/' + person + '/'
      const profile = files.find(name => [name, prefix + name, '2026/' + prefix + name].includes(portrait))
      if (!profile) throw new Error('Profile must match a still image in ' + prefix)
      const photos = [profile, ...files.filter(name => name !== profile)].map(name => ({
        key: 'p-' + digest(name).slice(0, 32), source: prefix + name,
      }))
      const key = person + '/' + photos[0].key
      if (Object.hasOwn(frames, key)) {
        const saved = frames[key]
        photos[0].frame = saved?.frame ?? saved
        if (saved?.hash) photos[0].frameHash = saved.hash
      }
      contributors.push({ person, video, submission, updateSubmission: true, photos, order: photos.map(photo => photo.key) })
    } catch (error) {
      throw new Error(file + ': ' + error.message)
    }
  }
  if (new Set(contributors.map(entry => entry.person)).size !== contributors.length) throw new Error('Duplicate person ID')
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
    console.log('Scanning submission notes and photo folders…')
    const data = await convert(root, console.log)
    if (dryRun) {
      const paths = new Map(data.contributors.flatMap(({ person, photos }) =>
        photos.map(photo => [person + '/' + photo.key, photo.source])))
      const started = performance.now()
      const report = await preparePhotos({
        data, root, dryRun, inventory: { edition: false, targets: [] },
        onProgress: (current, total, source) => console.log(`[${current}/${total}] Checking ${source}`),
      })
      if (report.missing.length) throw new Error('Missing photos: ' + report.missing.map(key => paths.get(key)).join(', '))
      const seconds = ((performance.now() - started) / 1000).toFixed(1)
      console.log(`Validated ${report.new.length} photo${report.new.length === 1 ? '' : 's'} for ${data.contributors.length} contributor${data.contributors.length === 1 ? '' : 's'} in ${seconds}s.`)
    } else {
      await writeFile(join(root, output), JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
      console.log('Wrote ' + join(root, output) + ' for ' + data.contributors.length + ' contributors')
    }
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
