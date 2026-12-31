import { portraitLayout } from './constellation.js'
import { avatarImage } from './portrait-frame.js'

import { galleryPhotos, photoViewer } from './photo-viewer.js'

const $ = s => document.querySelector(s)
const cover = $('#cover'), reader = $('#reader')
const feed = $('#feed'), map = $('#map')
const gallery = $('#gallery'), tiles = $('#tiles')
const galleryToggle = $('#gallery-toggle')
const destinations = $('#destinations')
const openPhoto = photoViewer($('#photo-viewer'), document.scrollingElement)
const skyMap = $('#constellation')
const number = n => String(n).padStart(2, '0')
let members = [], photos = [], active = 0
let gallerySource
const login = $('#login'), viewer = $('#viewer')
const entryStatus = $('#entry-status'), skyStatus = $('#sky-status')
const logout = $('#logout')
const curatorLink = location.hash.startsWith('#preview=')
const invitation = curatorLink ? location.hash.slice('#preview='.length)
  : location.hash.startsWith('#invite=') ? location.hash.slice('#invite='.length) : null
if (invitation !== null) history.replaceState(null, '', '/2026/')
const linkPrompt = 'Open your personal invitation to enter. Ask the curator if you need a link.'

function show(view, focus) {
  $('.swipe-hint')?.remove()
  if (view !== reader) feed.querySelector('video')?.pause()
  for (const el of [cover, skyMap, reader, gallery]) el.hidden = el !== view
  $('#app').classList.toggle('sky', view === skyMap)
  logout.hidden = destinations.hidden
  const picks = members.reduce((sum, person) => sum + person.favourites.length, 0)
  $('#totals').textContent = view === cover && !destinations.hidden
    ? number(members.length) + (members.length === 1 ? ' friend / ' : ' friends / ') + number(picks) + (picks === 1 ? ' pick' : ' picks') : '2026'
  scrollTo(0, 0)
  focus.focus({preventScroll:true})
}

function diagram(points, width, height) {
  const lines = points.flatMap(({x,y,links}) => links.map(i =>
    `<line x1="${points[i].x}" y1="${points[i].y}" x2="${x}" y2="${y}"/>`))
  return `<svg class="lines" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true">${lines.join('')}</svg>`
}

function layoutMap() {
  if (skyMap.hidden || !members.length || !map.clientWidth) return
  const width = map.clientWidth
  const diameter = map.querySelector('.member').offsetWidth
  const height = Math.max(360, innerHeight - 200)
  const size = [width, height, diameter].join('/')
  if (map.firstElementChild?.dataset.size === size) return
  const layout = portraitLayout(members.length, width, height, diameter)
  map.style.setProperty('--caption', layout.labelWidth+'px')
  map.style.height = layout.height+'px'
  map.querySelector('svg')?.remove()
  map.insertAdjacentHTML('afterbegin', diagram(layout.points, width, layout.height))
  map.firstElementChild.dataset.size = size
  map.querySelectorAll('button').forEach((button, i) => {
    button.style.left = (layout.points[i].x / width * 100)+'%'
    button.style.top = (layout.points[i].y / layout.height * 100)+'%'
  })
}
new ResizeObserver(layoutMap).observe(map)
window.addEventListener('resize', layoutMap)

function avatar(person) {
  if (person.photos.length) {
    const profile = person.photoDetails[0]
    const circle = document.createElement('div')
    circle.className = 'avatar'
    circle.append(avatarImage(profile))
    return circle
  }
  const initials = document.createElement('div')
  initials.className = 'avatar'
  initials.setAttribute('aria-hidden', 'true')
  initials.textContent = person.name.trim().split(/\s+/).slice(0, 2).map(word => word.charAt(0)).join('')
  return initials
}

function portrait(src, alt = '') {
  const img = document.createElement('img')
  img.src = src
  img.alt = alt
  return img
}

async function loadViewers() {
  try {
    const response = await fetch('/api/local/viewers')
    if (response.status === 404) return
    if (!response.ok) throw new Error()
    if (!response.headers.get('content-type')?.startsWith('application/json')) return
    const viewers = await response.json()
    if (!viewers.length) {
      entryStatus.textContent = 'No local test viewers have been imported.'
      return
    }
    viewer.replaceChildren(...viewers.map(person => new Option(person.name, person.id)))
    login.hidden = false
  } catch {
    entryStatus.textContent = 'Could not load local test viewers.'
  }
}

async function restore() {
  entryStatus.textContent = invitation === null ? 'Checking your session…' : 'Opening your invitation…'
  try {
    if (invitation !== null) {
      const exchanged = await fetch(curatorLink ? '/api/auth/preview' : '/api/auth/invite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: invitation }),
      })
      if (exchanged.status === 401) {
        entryStatus.textContent = curatorLink ? 'Preview unavailable. Start a new preview from your Mac.'
          : 'This invitation is unavailable. Ask the curator for a current link.'
        return
      }
      if (exchanged.status !== 204) throw new Error()
    }
    const response = await fetch('/api/me')
    if (response.status === 401 || response.headers.get('content-type')?.startsWith('text/html')) {
      entryStatus.textContent = linkPrompt
      await loadViewers()
      return
    }
    if (!response.ok) throw new Error()
    const { preview } = await response.json()
    logout.textContent = preview ? 'Exit preview' : 'Sign out'
    await loadSky()
  } catch {
    entryStatus.textContent = 'Could not open your yearbook. Reload to try again.'
  }
}

function chooseViewer(id) {
  return fetch('/api/local/viewer', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ viewer: id })
  })
}

login.onsubmit = async event => {
  event.preventDefault()
  const submit = login.querySelector('button')
  submit.disabled = true
  entryStatus.textContent = ''
  try {
    if (!(await chooseViewer(viewer.value)).ok) throw new Error()
    logout.textContent = 'Exit preview'
    await loadSky()
  } catch {
    entryStatus.textContent = 'Could not open this preview. Try again.'
  } finally {
    submit.disabled = false
  }
}

async function loadSky() {
  const response = await fetch('/api/2026/people')
  if (response.status === 401) return leaveSky(linkPrompt)
  if (!response.ok) throw new Error()
  members = await response.json()
  photos = galleryPhotos(members)
  destinations.hidden = false
  login.hidden = true
  entryStatus.textContent = ''
  show(cover, cover)
  skyStatus.textContent = members.length ? '' : 'No submissions shared with you yet.'
  map.replaceChildren(...members.map((person, index) => {
    const button = element('button', 'member person')
    button.title = person.name
    button.append(avatar(person), element('b', '', person.name))
    button.onclick = () => openList(index)
    return button
  }))
}

function element(tag, className, text) {
  const el = document.createElement(tag)
  el.className = className
  if (text != null) el.textContent = text
  return el
}

// Keep intentionally lowercase names intact inside uppercase headings and captions.
function displayName(name) {
  return name === name.toLowerCase() ? element('span', 'lowercase-name', name) : name
}

function openSky(index) {
  $('#visited').textContent = number(map.querySelectorAll('.seen').length) + ' / ' + number(members.length) + ' visited'
  const star = map.querySelectorAll('.member')[index]
  show(skyMap, star ?? $('#sky-back'))
  layoutMap()
  star?.scrollIntoView({block:'center'})
}
$('#friends').onclick = () => openSky()
$('#home').onclick = () => openSky(active)
$('#sky-back').onclick = () => show(cover, $('#friends'))

function shot(collection, index, name) {
  const photo = collection[index]
  const button = element('button', 'shot')
  const image = portrait(photo.small)
  image.loading = 'lazy'
  button.append(image)
  const prefix = number(index + 1) + ' / '
  button.setAttribute('aria-label', 'Open photo ' + prefix + (name ?? photo.name))
  button.onclick = () => openPhoto(name ?? photo.name, collection, index, button)
  return button
}

function renderGallery() {
  const groups = new Map()
  const items = photos.map((photo, index) => {
    const tile = element('div', 'tile')
    tile.append(shot(photos, index))
    const caption = element('span', 'cap micro', number(index + 1) + ' / ')
    caption.append(displayName(photo.name))
    tile.append(caption)
    // Names can repeat, so group by the contributor's position in this roster.
    if (!groups.has(photo.contributor)) groups.set(photo.contributor, [])
    groups.get(photo.contributor).push(tile)
    return tile
  })
  tiles.replaceChildren(...items)

  const toggles = []
  function updateAll() {
    galleryToggle.textContent = toggles.some(toggle => toggle.expanded) ? 'Collapse all' : 'Expand all'
  }
  for (const [contributor, group] of groups) {
    if (group.length === 1) continue
    const [coverTile, ...rest] = group
    const caption = coverTile.querySelector('.cap')
    const button = element('button', 'stack-toggle micro')
    const count = element('span', 'stack-count', group.length + ' photos')
    caption.replaceWith(button)
    button.append(count, caption)
    button.setAttribute('aria-label', members[contributor].name + ' · ' + group.length + ' photos')
    const toggle = {
      expanded: true,
      set(expanded) {
        this.expanded = expanded
        button.setAttribute('aria-expanded', String(expanded))
        coverTile.classList.toggle('stacked', !expanded)
        // Keep the mosaic's nth-child sizing tied to visible tiles.
        if (expanded) coverTile.after(...rest)
        else rest.forEach(tile => tile.remove())
      }
    }
    button.setAttribute('aria-expanded', 'true')
    button.onclick = () => {
      toggle.set(!toggle.expanded)
      updateAll()
    }
    toggles.push(toggle)
  }
  galleryToggle.hidden = !toggles.length
  galleryToggle.onclick = () => {
    const expand = !toggles.some(toggle => toggle.expanded)
    for (const toggle of toggles) if (toggle.expanded !== expand) toggle.set(expand)
    updateAll()
  }
  updateAll()
}

function openGallery(source) {
  gallerySource = source
  if (!tiles.childElementCount) {
    $('#photo-count').textContent = photos.length ? photos.length + (photos.length === 1 ? ' photo' : ' photos') : 'No shared photos yet'
    renderGallery()
  }
  show(gallery, $('#gallery-back'))
}
$('#gallery-open').onclick = () => openGallery()
$('#gallery-back').onclick = () => {
  if (!gallerySource) return show(cover, $('#gallery-open'))
  show(reader, gallerySource)
  gallerySource.scrollIntoView({block:'center'})
  gallerySource = null
}

function pick([title, category, artist, note], i, thumbnail) {
  const row = element('li', i ? 'pick' : 'pick lead')
  const credit = element('div', 'credit')
  credit.append(element('small', '', category), artist || '')
  const details = element('div', '')
  if (thumbnail) {
    const image = portrait(thumbnail)
    image.className = 'pick-thumbnail'
    image.loading = 'lazy'
    image.decoding = 'async'
    image.addEventListener('error', () => image.remove(), { once: true })
    details.append(image)
  }
  details.append(element('h3', '', title))
  row.append(element('span', 'rank', number(i + 1)), details)
  if (i) row.append(credit)
  else details.append(credit)
  if (note) details.append(element('p', '', note))
  return row
}

const mobile = matchMedia('(max-width:800px)')
let swipeHintShown = false
function showSwipeHint() {
  if (swipeHintShown || members.length < 2 || !matchMedia('(any-pointer: coarse)').matches) return
  swipeHintShown = true
  const hint = element('div', 'swipe-hint micro', 'Swipe to navigate')
  reader.append(hint)
  setTimeout(() => hint.remove(), 4000)
}

function releaseVideo() {
  const video = feed.querySelector('video')
  if (!video) return
  video.pause()
  video.removeAttribute('src')
  video.load()
}

function openList(index) {
  releaseVideo()
  active = index
  map.querySelectorAll('.member')[index].classList.add('seen')
  const person = members[index]
  const next = members[(index + 1) % members.length]
  const [profile, ...roll] = person.photoDetails
  feed.innerHTML = `
    <div class="spread">
      <figure><button class="portrait"></button>
        <figcaption class="micro row"><span>Portrait / ${number(index+1)}</span><span>HR–026</span></figcaption>
      </figure>
      <div>
        <div class="opening"><div><small>Liner notes &nbsp; ${number(index+1)}</small><h1><svg class="star" viewBox="-50 -50 100 100" aria-hidden="true"><path stroke="currentColor" stroke-width="15" d="M-50 0H50M0-50V50M-35-35L35 35M-35 35L35-35"/></svg></h1></div></div>
        <p class="intro"></p>
        <div class="rule row micro"><span></span><span>2026</span></div>
        <ol></ol>
      </div>
    </div>
    <ol start="4"></ol>
    <div class="bottom row micro"><button></button></div>`
  const button = $('.portrait')
  if (profile) {
    button.append(portrait(profile.medium, 'Enlarge portrait of ' + person.name))
    button.onclick = () => openPhoto(person.name, [profile], 0, button)
    if (mobile.matches) $('.opening').prepend(button)
  } else {
    $('.spread figure').remove()
    $('.spread').style.display = 'block'
  }
  $('.opening h1').prepend(displayName(person.name))
  const intro = $('.intro')
  intro.textContent = person.blurb
  intro.hidden = !person.blurb
  if (person.video) {
    const video = document.createElement('video')
    video.controls = true
    video.playsInline = true
    video.preload = 'metadata'
    video.setAttribute('aria-label', 'Video from ' + person.name)
    video.src = person.video
    intro.after(video)
  }
  $('.rule').hidden = !person.favourites.length
  $('.rule span').textContent = person.favourites.length === 10 ? 'My top ten' : 'My picks'
  const lists = feed.querySelectorAll('ol')
  person.favourites.forEach((f, i) => lists[i < 3 ? 0 : 1].append(pick(f, i, person.thumbnailUrls?.[i])))
  if (roll.length) {
    const section = element('div', 'photos')
    const text = element('div', '')
    const link = element('button', 'back micro', 'View all photographs ↗')
    link.onclick = () => openGallery(link)
    const credit = element('small', '', 'From the roll / ')
    credit.append(displayName(person.name))
    text.append(credit,
      element('h2', '', roll.length + (roll.length === 1 ? ' photograph' : ' photographs')), link)
    section.append(shot(roll, 0, person.name), text)
    $('.bottom').before(section)
    if (roll.length > 1) {
      const rest = element('div', 'roll')
      roll.slice(1).forEach((_, i) => rest.append(shot(roll, i+1, person.name)))
      section.after(rest)
    }
  }
  const forward = $('.bottom button')
  forward.replaceChildren('Next / ', displayName(next.name), ' →')
  $('#next').replaceChildren('Next / ', displayName(next.name), ' →')
  $('.bottom').hidden = $('#next').hidden = members.length === 1
  forward.onclick = $('#next').onclick = () => step(1)
  show(reader, feed)
  showSwipeHint()
}

mobile.onchange = () => {
  const button = $('.portrait')
  if (button) $(mobile.matches ? '.opening' : '.spread figure').prepend(button)
}
function step(direction) {
  if (members.length > 1) openList((active + direction + members.length) % members.length)
}
let start
feed.addEventListener('touchstart', e => {
  start = e.target.tagName !== 'VIDEO' && e.touches.length === 1 ? e.touches[0] : null
}, { passive:true })
feed.addEventListener('touchend', e => {
  if (!start || e.touches.length) return
  const dx = e.changedTouches[0].clientX - start.clientX
  const dy = e.changedTouches[0].clientY - start.clientY
  start = null
  if (Math.abs(dx) > Math.max(60, 2 * Math.abs(dy))) step(dx < 0 ? 1 : -1)
})

function leaveSky(message) {
  releaseVideo()
  destinations.hidden = true
  galleryToggle.onclick = null
  members = []
  photos = []
  gallerySource = null
  for (const el of [feed, map, tiles, $('#photo-count'), $('#visited')]) el.replaceChildren()
  entryStatus.textContent = message
  entryStatus.tabIndex = -1
  show(cover, entryStatus)
  void loadViewers()
}

$('#info').onclick = () => $('dialog').showModal()
$('#close').onclick = () => $('dialog').close()
logout.onclick = async () => {
  logout.disabled = true
  try {
    if ((await fetch('/api/auth/logout', { method: 'POST' })).status !== 204) throw new Error()
    leaveSky('You signed out. Open your personal invitation to return.')
  } catch {
    const status = cover.hidden ? skyStatus : entryStatus
    status.textContent = 'Could not sign out. Try again.'
  } finally {
    logout.disabled = false
  }
}
window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload()
})
void restore()
document.onkeydown = e => {
  if ($('dialog[open]') || e.target.tagName === 'VIDEO') return
  if (e.key === 'Escape') {
    if (!reader.hidden) return $('#home').click()
    if (!skyMap.hidden) return $('#sky-back').click()
    if (!gallery.hidden) return $('#gallery-back').click()
  }
  if (reader.hidden || !['ArrowLeft','ArrowRight'].includes(e.key)) return
  e.preventDefault()
  step(e.key === 'ArrowLeft' ? -1 : 1)
}
