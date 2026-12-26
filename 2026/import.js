import { randomUUID } from 'node:crypto'
import { mkdir, readFile, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defaultDataDir, fixtureDataDir, openDatabase } from './database.js'

const fixtureManifest = fileURLToPath(new URL('./fixtures/edition.json', import.meta.url))
const png = Buffer.from('89504e470d0a1a0a', 'hex')

function check(value, valid, field) {
  if (!valid(value)) throw new Error('Invalid ' + field)
  return value
}
const text = (value, field) => check(value, v => typeof v === 'string', field)
const list = (value, field) => check(value, Array.isArray, field)
const id = (value, field) => check(value,
  v => typeof v === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(v), field)

async function readPhoto(root, source) {
  text(source, 'photo path')
  if (isAbsolute(source)) throw new Error('Photo paths must be relative to the manifest')
  const path = await realpath(resolve(root, source))
  const inside = relative(root, path)
  if (inside === '..' || inside.startsWith('..' + sep) || isAbsolute(inside)) {
    throw new Error('Photo is outside the manifest directory')
  }
  const bytes = await readFile(path)
  let mime
  if (bytes.subarray(0, 8).equals(png)) mime = 'image/png'
  else if (bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) mime = 'image/jpeg'
  else if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') {
    mime = 'image/webp'
  } else throw new Error('Expected a PNG, JPEG or WebP photo')
  return { bytes, mime }
}

export async function importEdition(file, dataDir, { fixture = false } = {}) {
  const manifest = await realpath(file)
  const root = dirname(manifest)
  const data = JSON.parse(await readFile(manifest, 'utf8'))
  const year = check(data.year, v => Number.isSafeInteger(v) && v >= 2026, 'edition year')
  const published = check(data.published, v => typeof v === 'boolean', 'published flag')
  const people = list(data.people, 'people').map(person => [
    id(person.id, 'person ID'), text(person.name, 'person name'),
  ])
  const personIds = new Set(people.map(([person]) => person))
  if (personIds.size !== people.length) throw new Error('Duplicate person ID')
  const groups = list(data.groups, 'groups').map(group => [
    check(id(group.id, 'group ID'), v => v !== 'other-stars', 'reserved group ID'),
    text(group.name, 'group name'),
    check(group.seed, v => Number.isInteger(v) && v > 0 && v < 2147483647, 'group seed'),
    check(group.tint, v => typeof v === 'string' && /^#[\da-f]{6}$/i.test(v), 'group tint'),
    list(group.members, 'members').map(member => id(member, 'member ID')),
  ])
  const grants = list(data.grants, 'grants').map(grant => [
    id(grant.viewer, 'grant viewer'), id(grant.contributor, 'grant contributor'),
  ])
  const submissions = []
  for (const entry of list(data.submissions, 'submissions')) {
    const person = id(entry.person, 'submission person')
    const blurb = text(entry.blurb, 'submission blurb')
    const favourites = list(entry.favourites, 'favourites').map(item => [
      text(item.title, 'favourite title'), text(item.category ?? item.type, 'favourite type'),
      text(item.credit === undefined ? (item.artist ?? '') : item.credit, 'credit'),
      text(item.note === undefined ? '' : item.note, 'note'),
    ])
    const photos = []
    for (const source of list(entry.photos, 'photos')) photos.push(await readPhoto(root, source))
    if (!photos.length) throw new Error('Each submission needs at least one photo')
    submissions.push({ person, blurb, favourites, photos })
  }

  await mkdir(dataDir, { recursive: true })
  const db = openDatabase(dataDir)
  try {
    db.exec('BEGIN IMMEDIATE')
    const existing = db.prepare('SELECT fixture FROM editions WHERE year = ?').get(year)
    if (existing && existing.fixture !== Number(fixture)) {
      throw new Error('Cannot replace an edition of a different import mode')
    }
    if (db.prepare('SELECT 1 FROM photo_jobs WHERE year = ? LIMIT 1').get(year)) {
      throw new Error('This edition uses incremental photo publication')
    }
    db.prepare(`
      INSERT INTO editions VALUES (?, ?, ?)
      ON CONFLICT (year) DO UPDATE SET published = excluded.published
    `).run(year, Number(published), Number(fixture))
    db.prepare('DELETE FROM groups WHERE year = ?').run(year)
    db.prepare('DELETE FROM submissions WHERE year = ?').run(year)
    const deletePerson = db.prepare('DELETE FROM people WHERE year = ? AND id = ?')
    for (const { id } of db.prepare('SELECT id FROM people WHERE year = ?').all(year)) {
      if (!personIds.has(id)) deletePerson.run(year, id)
    }
    const insertPerson = db.prepare(`
      INSERT INTO people VALUES (?, ?, ?)
      ON CONFLICT (year, id) DO UPDATE SET name = excluded.name
    `)
    const insertGroup = db.prepare('INSERT INTO groups VALUES (?, ?, ?, ?, ?)')
    const insertMember = db.prepare('INSERT INTO memberships VALUES (?, ?, ?)')
    const insertSubmission = db.prepare('INSERT INTO submissions VALUES (?, ?, ?, ?)')
    const insertFavourite = db.prepare('INSERT INTO favourites (year, person_id, position, title, kind, credit, note) VALUES (?, ?, ?, ?, ?, ?, ?)')
    const insertPhoto = db.prepare('INSERT INTO photos VALUES (?, ?, ?, ?, ?, ?)')
    const insertGrant = db.prepare('INSERT INTO grants VALUES (?, ?, ?)')
    for (const person of people) insertPerson.run(year, ...person)
    for (const [group, name, seed, tint, members] of groups) {
      insertGroup.run(year, group, name, seed, tint)
      for (const member of members) insertMember.run(year, group, member)
    }
    for (const [position, { person, blurb, favourites, photos }] of submissions.entries()) {
      insertSubmission.run(year, person, position, blurb)
      favourites.forEach((pick, index) => insertFavourite.run(year, person, index, ...pick))
      photos.forEach(({ mime, bytes }, index) => insertPhoto.run(randomUUID(), year, person, index, mime, bytes))
    }
    for (const grant of grants) insertGrant.run(year, ...grant)
    db.exec('COMMIT')
  } finally {
    db.close()
  }
}

if (import.meta.main) {
  const [file, ...extra] = process.argv.slice(2)
  if (!file || extra.length) throw new Error('Usage: node import.js <manifest.json | --fixtures>')
  const fixture = file === '--fixtures'
  const dataDir = resolve(process.env.DATA_DIR ?? (fixture ? fixtureDataDir : defaultDataDir))
  await importEdition(fixture ? fixtureManifest : file, dataDir, { fixture })
  console.log('Edition imported into ' + dataDir)
}
