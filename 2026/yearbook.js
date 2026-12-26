import { atmosphere, enterView, finishTransition, reduced, revealReader, updateCount } from './motion.js'
import { constellation, portraitLayout } from './constellation.js'

const $ = s => document.querySelector(s)
const cover = $('#cover'), reader = $('#reader')
const feed = $('#feed'), map = $('#map')
const paging = matchMedia('(max-width: 760px), (pointer: coarse)')
feed.classList.toggle('paged', paging.matches)
const updateDepth = atmosphere($('#sky'), feed)
const gallery = $('#gallery'), lightbox = $('#lightbox')
const tiles = $('#tiles'), slides = $('#slides')
let photos = [], currentPhoto = 0
let visitTimer
const locator = $('#locator .pattern'), cards = $('#cards')
const skyMap = $('#constellation'), field = $('#field')
let stars = [], members = [], active = 0
const login = $('#login'), viewer = $('#viewer')
const entryStatus = $('#entry-status'), skyStatus = $('#sky-status')
const logout = $('#logout')
const invitation = location.hash.startsWith('#invite=') ? location.hash.slice('#invite='.length) : null
if (invitation !== null) history.replaceState(null, '', '/2026/')
const linkPrompt = 'Open your personal invitation to enter. Ask the curator if you need a link.'

function show(view) {
  clearTimeout(visitTimer)
  finishTransition()
  if (view !== reader) $('#sky').style.removeProperty('--depth')
  for (const el of [cover, skyMap, reader, gallery, lightbox]) el.hidden = el !== view
  $('main').classList.toggle('sky-open', view === skyMap)
  logout.hidden = view === cover
  $('span.hint').hidden = view !== cover
  $('header').hidden = $('footer').hidden = [reader, gallery, lightbox].includes(view)
  $('#reset').click()
}

function diagram(stars, width = 100, height = 100) {
  const lines = stars.map(({x,y,parent}) => {
    if (parent < 0) return ''
    const from = stars[parent]
    return `<line x1="${from.x}" y1="${from.y}" x2="${x}" y2="${y}"/>`
  })
  return `<svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true">${lines.join('')}</svg>`
}

function plot(container, stars, roster) {
  // Centre the visible portraits even when the group has uneven outer margins.
  const xs = stars.map(point => point.x)
  const shift = 50 - (Math.min(...xs) + Math.max(...xs)) / 2
  stars = stars.map(point => ({...point, x: point.x + shift}))
  container.innerHTML = diagram(stars)
  for (const [i, {x,y}] of stars.entries()) {
    const star = document.createElement('button')
    const person = roster[i]
    star.title = person.name
    star.setAttribute('aria-label', person.name)
    star.append(avatar(person))
    star.onclick = () => jump(i)
    star.style.left = x+'%'
    star.style.top = y+'%'
    container.append(star)
  }
}

function layoutMap() {
  if (skyMap.hidden || skyMap.inert || !members.length || !map.clientWidth) return
  const width = map.clientWidth
  const diameter = map.querySelector('.member').offsetWidth
  const size = [width, field.clientHeight, diameter].join('/')
  if (map.firstElementChild?.dataset.size === size) return
  const layout = portraitLayout(stars, width, field.clientHeight, diameter)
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
  if (person.photos.length) return portrait(person.photoDetails[0].small)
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
      const exchanged = await fetch('/api/auth/invite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: invitation }),
      })
      if (exchanged.status === 401) {
        entryStatus.textContent = 'This invitation is unavailable. Ask the curator for a current link.'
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
  stars = constellation(members.length, 73)
  photos = members.flatMap(person => person.photoDetails.map(photo => ({...photo, name:person.name})))
  $('#gallery-open').disabled = !photos.length
  $('#size').textContent = friendCount(members.length)
  skyStatus.textContent = members.length ? '' : 'There are no submissions shared with you yet.'
  if (members.length) plot(locator, stars, members)
  show(skyMap)
  map.replaceChildren(...members.map((person, i) => {
    const star = document.createElement('button')
    star.className = 'member'
    const name = document.createElement('span')
    name.textContent = person.name
    star.append(avatar(person), name)
    star.onclick = () => openList(i)
    return star
  }))
  layoutMap()
  field.scrollTop = 0
  enterView(skyMap)
}

function photoImage(photo, index, size) {
  const img = portrait(photo[size], 'Photo ' + (index + 1) + ' from ' + photo.name)
  img.loading = 'lazy'
  img.decoding = 'async'
  return img
}

$('#gallery-open').onclick = () => {
  if (!tiles.childElementCount) {
    $('#photo-count').textContent = photos.length + (photos.length === 1 ? ' photo' : ' photos')
    tiles.replaceChildren(...photos.map((photo, index) => {
      const button = document.createElement('button')
      const name = document.createElement('span')
      name.textContent = photo.name
      button.setAttribute('aria-label', 'Open photo ' + (index + 1) + ' from ' + photo.name)
      button.append(photoImage(photo, index, 'small'), name)
      button.onclick = () => openPhoto(index)
      return button
    }))
  }
  show(gallery)
  $('#gallery-back').focus({preventScroll:true})
  enterView(gallery)
}

$('#gallery-back').onclick = () => {
  show(skyMap)
  layoutMap()
  $('#gallery-open').focus({preventScroll:true})
  enterView(skyMap)
}

function displayPhoto(index) {
  currentPhoto = index
  $('#photo-position').textContent = (index + 1) + ' / ' + photos.length
  $('#photo-name').textContent = photos[index].name
  $('#previous-photo').disabled = !index
  $('#next-photo').disabled = index === photos.length - 1
}

function openPhoto(index) {
  if (!slides.childElementCount) {
    slides.replaceChildren(...photos.map((photo, i) => photoImage(photo, i, 'medium')))
  }
  show(lightbox)
  displayPhoto(index)
  slides.scrollTo({left:index * slides.clientWidth, behavior:'instant'})
  slides.focus({preventScroll:true})
  enterView(lightbox)
}

slides.onscroll = () => {
  if (!slides.clientWidth) return
  const index = Math.round(slides.scrollLeft / slides.clientWidth)
  if (index !== currentPhoto && photos[index]) displayPhoto(index)
}
function movePhoto(step) {
  const index = currentPhoto + step
  if (photos[index]) slides.scrollTo({left:index * slides.clientWidth, behavior:behavior()})
}
$('#previous-photo').onclick = () => movePhoto(-1)
$('#next-photo').onclick = () => movePhoto(1)
$('#photos-back').onclick = () => {
  show(gallery)
  const tile = tiles.children[currentPhoto]
  tile.focus({preventScroll:true})
  tile.scrollIntoView({block:'nearest'})
}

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
    <div class="portrait"><button></button></div>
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
    article.querySelector('.portrait').remove()
    return article
  }
  const photoElement = portrait(person.photos[0], person.name)
  photoElement.loading = 'lazy'
  article.querySelector('.portrait').prepend(photoElement)
  let photo = 0
  const button = article.querySelector('.portrait button')
  button.hidden = person.photos.length < 2
  button.setAttribute('aria-label', 'Next photo of ' + person.name)
  const updateCounter = () => {
    button.textContent = (photo + 1) + ' / ' + person.photos.length + ' →'
  }
  updateCounter()
  button.onclick = () => {
    photo = (photo + 1) % person.photos.length
    photoElement.src = person.photos[photo]
    updateCounter()
  }
  return article
}

function openList(index) {
  finishTransition()
  const rect = map.querySelectorAll('.member')[index].getBoundingClientRect()
  show(reader)
  clipping.disconnect()
  cards.replaceChildren(...members.map(card))
  select(index, true)
  jump(index, 'instant')
  feed.focus({preventScroll:true})
  revealReader(reader, skyMap, rect)
}

$('#return').onclick = () => {
  show(skyMap)
  layoutMap()
  const star = map.querySelectorAll('button')[active]
  star.focus({preventScroll:true})
  star.scrollIntoView({block:'nearest'})
  revealReader(reader, skyMap, star.getBoundingClientRect(), true)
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
  if (reader.hidden || reader.inert) return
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
  if (!reader.hidden && !reader.inert) jump(active, 'instant')
})
function leaveSky(message) {
  show(cover)
  entryStatus.textContent = message
  clipping.disconnect()
  stars = []
  members = []
  photos = []
  for (const el of [cards, map, locator, $('#size'), tiles, slides, $('#photo-name'), $('#count')]) el.replaceChildren()
  if (!login.hidden) viewer.focus()
  else void loadViewers()
}

logout.onclick = async () => {
  logout.disabled = true
  try {
    if ((await fetch('/api/auth/logout', { method: 'POST' })).status !== 204) throw new Error()
    leaveSky('You signed out. Open your personal invitation to return.')
  } catch {
    show(skyMap)
    skyStatus.textContent = 'Could not sign out. Try again.'
  } finally {
    logout.disabled = false
  }
}
window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload()
})
void restore()
document.onkeydown = e => {
  if ($('dialog').open) return
  if (e.key === 'Escape') {
    if (!reader.hidden && !reader.inert) return $('#return').click()
    if (!lightbox.hidden) return $('#photos-back').click()
    if (!gallery.hidden) return $('#gallery-back').click()
    return $('#reset').click()
  }
  if (['ArrowLeft','ArrowRight'].includes(e.key) && !lightbox.hidden) {
    e.preventDefault()
    return movePhoto(e.key === 'ArrowLeft' ? -1 : 1)
  }
  if (reader.hidden || reader.inert) return
  if (['ArrowLeft','ArrowRight'].includes(e.key)) {
    e.preventDefault()
    jump(active + (e.key === 'ArrowLeft' ? -1 : 1))
  }
}
