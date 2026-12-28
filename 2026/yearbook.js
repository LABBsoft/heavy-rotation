import { atmosphere, enterView, finishTransition, reduced, updateCount } from './motion.js'
import { portraitLayout } from './constellation.js'
import { avatarImage } from './portrait-frame.js'

import { galleryPhotos, photoViewer } from './photo-viewer.js'

const $ = s => document.querySelector(s)
const cover = $('#cover'), reader = $('#reader')
const feed = $('#feed'), map = $('#map')
const paging = matchMedia('(max-width: 760px), (pointer: coarse)')
feed.classList.toggle('paged', paging.matches)
const updateDepth = atmosphere($('#sky'), feed)
const gallery = $('#gallery'), tiles = $('#tiles')
const destinations = $('#destinations')
const openPhoto = photoViewer($('#photo-viewer'), feed)
let photos = []
let visitTimer
const locator = $('#locator .pattern'), cards = $('#cards')
const skyMap = $('#constellation'), field = $('#field')
let members = [], active = 0
const login = $('#login'), viewer = $('#viewer')
const entryStatus = $('#entry-status'), skyStatus = $('#sky-status')
const logout = $('#logout')
const curatorLink = location.hash.startsWith('#preview=')
const invitation = curatorLink ? location.hash.slice('#preview='.length)
  : location.hash.startsWith('#invite=') ? location.hash.slice('#invite='.length) : null
if (invitation !== null) history.replaceState(null, '', '/2026/')
const linkPrompt = 'Open your personal invitation to enter. Ask the curator if you need a link.'

function show(view) {
  clearTimeout(visitTimer)
  finishTransition()
  if (view !== reader) $('#sky').style.removeProperty('--depth')
  for (const el of [cover, skyMap, reader, gallery]) el.hidden = el !== view
  $('main').classList.toggle('sky-open', view === skyMap)
  logout.hidden = destinations.hidden
  $('span.hint').hidden = view !== cover
  $('header').hidden = $('footer').hidden = [reader, gallery].includes(view)
  $('#reset').click()
}

function diagram(points, width, height) {
  const lines = points.flatMap(({x,y,links}) => links.map(i =>
    `<line x1="${points[i].x}" y1="${points[i].y}" x2="${x}" y2="${y}"/>`))
  return `<svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true">${lines.join('')}</svg>`
}

function plot(container, roster) {
  const compact = roster.length > 9
  container.classList.toggle('long', compact)
  const { points: stars, height } = portraitLayout(roster.length, 800, 640, 64)
  container.innerHTML = compact ? '' : diagram(stars, 800, height)
  for (const [i, {x,y}] of stars.entries()) {
    const star = document.createElement('button')
    const person = roster[i]
    star.title = person.name
    star.setAttribute('aria-label', person.name)
    star.append(avatar(person))
    star.onclick = () => jump(i)
    star.style.left = x / 800 * 100 + '%'
    star.style.top = y / height * 100 + '%'
    container.append(star)
  }
}

function layoutMap() {
  if (skyMap.hidden || !members.length || !map.clientWidth) return
  const width = map.clientWidth
  const diameter = map.querySelector('.member').offsetWidth
  const size = [width, field.clientHeight, diameter].join('/')
  if (map.firstElementChild?.dataset.size === size) return
  const layout = portraitLayout(members.length, width, field.clientHeight, diameter)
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
new ResizeObserver(layoutMap).observe(field)

function avatar(person) {
  if (person.photos.length) {
    const profile = person.photoDetails[0]
    const circle = document.createElement('div')
    circle.className = 'avatar'
    circle.append(avatarImage(profile))
    return circle
  }
  const initials = document.createElement('div')
  initials.className = 'initials'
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

function friendCount(count) {
  return count + ' friend' + (count === 1 ? '' : 's')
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
  show(cover)
  $('#friends').focus({preventScroll:true})
  $('#size').textContent = friendCount(members.length)
  skyStatus.textContent = members.length ? '' : 'There are no submissions shared with you yet.'
  if (members.length) plot(locator, members)
  map.replaceChildren(...members.map((person, i) => {
    const star = document.createElement('button')
    star.className = 'member'
    star.title = person.name
    const name = document.createElement('span')
    name.textContent = person.name
    star.append(avatar(person), name)
    star.onclick = () => openList(i)
    return star
  }))
}

$('#friends').onclick = () => {
  show(skyMap)
  layoutMap()
  $('#sky-back').focus({preventScroll:true})
  field.scrollTop = 0
}

function photoImage(photo, index, size) {
  const img = portrait(photo[size], 'Photo ' + (index + 1) + ' from ' + photo.name)
  img.loading = 'lazy'
  img.decoding = 'async'
  return img
}

$('#gallery-open').onclick = () => {
  if (!tiles.childElementCount) {
    $('#gallery-status').textContent = photos.length ? '' : 'No gallery photos have been shared with you yet.'
    $('#photo-count').textContent = photos.length + (photos.length === 1 ? ' photo' : ' photos')
    tiles.replaceChildren(...photos.map((photo, index) => {
      const button = document.createElement('button')
      const name = document.createElement('span')
      name.textContent = photo.name
      button.setAttribute('aria-label', 'Open photo ' + (index + 1) + ' from ' + photo.name)
      button.append(photoImage(photo, index, 'small'), name)
      button.onclick = () => openPhoto(photo.name, photos, index, button, tiles)
      return button
    }))
  }
  show(gallery)
  $('#gallery-back').focus({preventScroll:true})
  enterView(gallery)
}

function returnHome(action) {
  show(cover)
  $(action).focus({preventScroll:true})
}
$('#gallery-back').onclick = () => returnHome('#gallery-open')
$('#sky-back').onclick = () => returnHome('#friends')

const clipping = new ResizeObserver(entries => {
  for (const { target } of entries) {
    if (!target.clientHeight || target.classList.contains('resizing')) continue
    const button = target.nextElementSibling
    button.hidden = target.scrollHeight <= target.clientHeight && !target.classList.contains('expanded')
  }
})

function disclosure(text, label) {
  const button = document.createElement('button')
  button.className = 'disclosure'
  button.hidden = true
  function setExpanded(open) {
    text.classList.toggle('expanded', open)
    button.textContent = open ? 'Show less' : 'Show more'
    button.setAttribute('aria-label', button.textContent + ' of ' + label)
    button.setAttribute('aria-expanded', String(open))
  }
  setExpanded(false)
  let resize
  button.onclick = () => {
    const from = text.offsetHeight
    resize?.cancel()
    text.classList.remove('resizing')
    const closing = text.classList.contains('expanded')
    setExpanded(!closing)
    const to = text.offsetHeight
    if (closing && button.getBoundingClientRect().top < feed.getBoundingClientRect().top) {
      text.scrollIntoView({ block: 'start' })
    }
    if (reduced.matches || from === to) return
    text.classList.add('resizing')
    resize = text.animate({ height: [from+'px', to+'px'] },
      { duration: 220, easing: 'cubic-bezier(.2,.75,.24,1)' })
    resize.onfinish = () => text.classList.remove('resizing')
  }
  text.after(button)
  clipping.observe(text)
}

const mediaIcons = {
  film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>',
  tv: '<rect x="2" y="4" width="20" height="14" rx="2"/><path d="M8 21h8M12 18v3"/>',
  book: '<path d="M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14"/>',
  game: '<path d="M8 6h8q4 0 5 5l1 6q-1 4-6-1H8q-5 5-6 1l1-6q1-5 5-5ZM6 11h4M8 9v4M15 12h.2M18 10h.2"/>',
  record: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/><path d="M6 12a6 6 0 0 1 6-6"/>',
  other: '<path d="M12 2 14 10 22 12 14 14 12 22 10 14 2 12 10 10Z"/>',
}

function artworkPlaceholder(title, category) {
  const art = document.createElement('span')
  art.className = 'pick-art'
  art.setAttribute('aria-hidden', 'true')
  const kind = /film|movie/i.test(category) ? 'film'
    : /tv|series/i.test(category) ? 'tv'
    : /book/i.test(category) ? 'book'
    : /game/i.test(category) ? 'game'
    : /album|song|track|concert|artist|music/i.test(category) ? 'record' : 'other'
  art.innerHTML = '<svg viewBox="0 0 24 24">' + mediaIcons[kind] + '</svg>'
  // Give each pick a consistent crop of the sky already loaded behind the reader.
  const seed = Array.from(title).reduce((n, c) => (31 * n + c.codePointAt(0)) >>> 0, 0)
  art.style.backgroundPosition = (seed % 101) + '% ' + ((seed >>> 8) % 101) + '%'
  return art
}

function card(person) {
  const article = document.createElement('article')
  article.innerHTML = `<div class="profile">
    <div class="portrait-column"><button class="portrait"></button></div>
    <h3></h3>
    <div class="label">Favourites</div>
    <ol></ol>
    <div class="blurb"><p></p></div>
  </div>`
  article.querySelector('h3').textContent = person.name
  const top = person.favourites.slice(0, 10)
  const extras = person.favourites.slice(10).map(([title, category, artist, note]) => {
    const heading = [title, artist].filter(Boolean).join(' — ') + ' (' + category + ')'
    return [heading, note].filter(Boolean).join('\n')
  })
  const blurb = article.querySelector('.blurb p')
  blurb.textContent = [person.blurb, ...extras].filter(Boolean).join('\n\n')
  if (blurb.textContent.trim()) disclosure(blurb, person.name + '’s blurb')
  else blurb.parentElement.hidden = true
  const ranking = article.querySelector('ol')
  if (top.length === 10) article.querySelector('.label').textContent = 'Top 10'
  for (const [title, category, artist, note] of top) {
    const item = document.createElement('li')
    const details = document.createElement('div')
    details.className = 'pick-details'
    item.append(details, artworkPlaceholder(title, category))
    for (const [field, value] of Object.entries({ title, artist, category, note })) {
      if (!value) continue
      const line = document.createElement('span')
      line.className = 'pick-' + field
      line.textContent = value
      if (field === 'note') {
        item.append(line)
        disclosure(line, 'the note for ' + title)
      } else {
        details.append(line)
      }
    }
    ranking.append(item)
  }
  article.querySelector('.label').hidden = ranking.hidden = !person.favourites.length
  if (!person.photos.length) {
    article.querySelector('.portrait-column').remove()
    return article
  }
  const [profile, ...gallery] = person.photoDetails
  const button = article.querySelector('.portrait')
  const image = portrait(profile.medium)
  image.loading = 'lazy'
  button.append(image)
  button.setAttribute('aria-label', 'Open portrait of ' + person.name)
  button.onclick = () => openPhoto(person.name, [profile], 0, button, paging.matches ? article : feed)
  if (gallery.length) {
    const grid = document.createElement('div')
    grid.className = 'gallery'
    for (const [i, photo] of gallery.entries()) {
      const tile = document.createElement('div')
      const thumbnail = document.createElement('button')
      const label = person.name + ' · Photo ' + (i + 1) + ' of ' + gallery.length
      thumbnail.append(photoImage({...photo, name:person.name}, i, 'small'))
      thumbnail.setAttribute('aria-label', 'Open ' + label)
      thumbnail.onclick = () => openPhoto(person.name, gallery, i, thumbnail, paging.matches ? article : feed)
      const download = document.createElement('a')
      download.href = photo.download
      download.download = ''
      download.textContent = '↓'
      download.setAttribute('aria-label', 'Download ' + label)
      tile.append(thumbnail, download)
      grid.append(tile)
    }
    article.firstElementChild.append(grid)
  }
  return article
}

function openList(index) {
  show(reader)
  clipping.disconnect()
  cards.replaceChildren(...members.map(card))
  select(index, true)
  jump(index, 'instant')
  feed.focus({preventScroll:true})
}

$('#return').onclick = () => {
  show(skyMap)
  layoutMap()
  const star = map.querySelectorAll('button')[active]
  star.focus({preventScroll:true})
  star.scrollIntoView({block:'nearest'})
}

function visit(index) {
  map.querySelectorAll('.member')[index].classList.add('visited')
}

function select(index, direct = false) {
  locator.querySelector('[aria-current]')?.removeAttribute('aria-current')
  locator.querySelectorAll('button')[index].setAttribute('aria-current', 'true')
  active = index
  if (paging.matches) updateDepth(cards.children[index].scrollTop)
  updateCount($('#count'), (index + 1) + ' / ' + members.length)
  clearTimeout(visitTimer)
  if (direct) visit(index)
  else visitTimer = setTimeout(() => visit(index), 450)
}

function trackProfile() {
  if (reader.hidden) return
  if (paging.matches) {
    const index = Math.round(feed.scrollLeft / feed.clientWidth)
    if (index !== active && cards.children[index]) select(index)
    return
  }
  const middle = feed.scrollTop + Math.min(feed.clientHeight * .4, cards.children[0].offsetHeight/2)
  const index = Array.from(cards.children).findIndex(el => el.offsetTop+el.offsetHeight > middle)
  if (index >= 0 && index !== active) select(index)
}
feed.onscroll = trackProfile
new ResizeObserver(trackProfile).observe(feed)
const behavior = () => reduced.matches ? 'instant' : 'smooth'
function jump(index, motion = behavior()) {
  const page = cards.children[index]
  if (!page) return
  const position = paging.matches ? {left: page.offsetLeft} : {top: page.offsetTop}
  feed.scrollTo({...position, behavior:motion})
}
paging.addEventListener('change', () => {
  feed.classList.toggle('paged', paging.matches)
  if (!reader.hidden) jump(active, 'instant')
})
function leaveSky(message) {
  destinations.hidden = true
  show(cover)
  entryStatus.textContent = message
  clipping.disconnect()
  members = []
  photos = []
  for (const el of [cards, map, locator, $('#size'), tiles, $('#photo-count'), $('#count')]) el.replaceChildren()
  if (!login.hidden) viewer.focus()
  else void loadViewers()
}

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
  if ($('dialog[open]')) return
  if (e.key === 'Escape') {
    if (!reader.hidden) return $('#return').click()
    if (!skyMap.hidden) return $('#sky-back').click()
    if (!gallery.hidden) return $('#gallery-back').click()
    return $('#reset').click()
  }
  if (reader.hidden) return
  if (['ArrowLeft','ArrowRight'].includes(e.key)) {
    e.preventDefault()
    jump(active + (e.key === 'ArrowLeft' ? -1 : 1))
  }
}
