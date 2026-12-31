import { closeSync, openSync, readSync } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'
import { findMachine } from './fly-machine.js'
import { fly } from './fly-photos.js'
import { runStore } from './fly-store.js'
import { checkPath, displayName, submissionFolder, validId } from './note.js'

async function readName(root, person) {
  const file = person + '.md'
  // Check actual spelling even on case-insensitive Mac volumes.
  if (!(await readdir(root)).includes(file)) throw new Error('Expected exact filename ' + file)
  const path = join(root, file)
  await checkPath(path)
  // Stop at the delimiter without buffering any submission body.
  const bytes = Buffer.alloc(64 * 1024)
  const fd = openSync(path, 'r')
  try {
    let start = 0
    for (let i = 0; i < bytes.length; i++) {
      const eof = !readSync(fd, bytes, i, 1)
      if (!eof && bytes[i] !== 10) continue
      const line = bytes.toString('utf8', start, i).replace(/\r$/, '')
      if (!start && !/^\uFEFF?---$/.test(line)) break
      if (start && /^---[ \t]*$/.test(line)) {
        const header = new TextDecoder('utf8', { fatal: true }).decode(bytes.subarray(0, start))
        const name = displayName(header.slice(header.indexOf('\n') + 1), person)
        if (/[\p{Cc}\p{Cs}]/u.test(name)) throw new Error('Invalid display_name')
        return name
      }
      if (eof) break
      start = i + 1
    }
    throw new Error('Expected YAML front matter ending within 64 KiB')
  } finally {
    closeSync(fd)
  }
}

async function confirm() {
  if (!process.stdin.isTTY) throw new Error('Run rename in an interactive terminal')
  const prompt = createInterface({ input: process.stdin, output: process.stdout })
  try {
    return await prompt.question('Type yes to change this name on Fly: ')
  } finally {
    prompt.close()
  }
}

export async function rename(args, { home = join(homedir(), '.heavy-rotation', '2026'),
  locate = () => findMachine(fly), run, ask = confirm, log = console.log } = {}) {
  const { positionals, values } = parseArgs({ args, allowPositionals: true,
    options: { folder: { type: 'string' } } })
  const [person] = positionals
  if (positionals.length !== 1 || !validId.test(person)) {
    throw new Error('Usage: npm run rename -- PERSON_ID [--folder DIRECTORY]')
  }
  let folder = values.folder
  if (folder === undefined) {
    try {
      folder = JSON.parse(await readFile(join(home, 'folder.json'), 'utf8')).folder
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
  if (!folder) throw new Error('Specify the private submissions folder with --folder DIRECTORY')
  const root = await submissionFolder(folder, { requirePhotos: false })
  const name = await readName(root, person)
  const machine = await locate()
  async function request(plan) {
    const result = await runStore('rename-store.js', machine, plan, run)
    if (result.error) throw new Error(result.error)
    if (typeof result.name !== 'string') throw new Error('Unexpected Fly response')
    return result.name
  }
  const expected = await request({ person })
  log('2026 ' + person + ': ' + JSON.stringify(expected) + ' -> ' + JSON.stringify(name))
  if (expected === name) return log('Already up to date.')
  if ((await ask()).trim() !== 'yes') return log('Cancelled.')
  if (await readName(root, person) !== name) throw new Error('Note changed. Run rename again to review.')
  if (await request({ person, expected, name }) !== name) throw new Error('Unexpected Fly response')
  log('Renamed ' + person + '. Reload the viewer.')
}

if (import.meta.main) {
  try {
    await rename(process.argv.slice(2))
  } catch (error) {
    console.error(error.path === 'fly' || error.cmd ? 'Check Fly access with fly auth whoami and retry to verify the current name.' : error.message)
    process.exitCode = 1
  }
}
