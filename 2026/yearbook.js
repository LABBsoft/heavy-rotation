import { constellation, portraitLayout } from './constellation.js'

const $ = s => document.querySelector(s)
const cover = $('#cover'), atlas = $('#atlas'), reader = $('#reader')
const feed = $('#feed'), map = $('#map'), tour = $('#tour')
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const pad = n => String(n).padStart(2, '0')
const locator = $('#locator .pattern'), cards = $('#cards')
const skyMap = $('#constellation'), field = $('#field')
let stars = [], members = [], active = 0, timer, groupButton, pendingGroup
const login = $('#login'), viewer = $('#viewer'), list = $('#groups')
const entryStatus = $('#entry-status'), atlasStatus = $('#atlas-status')
const logout = $('#logout')
const invitation = location.hash.startsWith('#invite=') ? location.hash.slice('#invite='.length) : null
if (invitation !== null) history.replaceState(null, '', '/2026/')
const linkPrompt = 'Open your personal invitation to enter. Ask the curator if you need a link.'

function show(view) {
  stop()
  for (const el of [cover, atlas, skyMap, reader]) el.hidden = el !== view
  logout.hidden = view === cover
  $('#back').hidden = view !== skyMap
  $('span.hint').hidden = view !== cover
  $('header').hidden = $('footer').hidden = view === reader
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
  if (roster) {
    const xs = stars.map(point => point.x)
    const shift = 50 - (Math.min(...xs) + Math.max(...xs)) / 2
    stars = stars.map(point => ({...point, x: point.x + shift}))
  }
  container.innerHTML = diagram(stars)
  for (const [i, {x,y}] of stars.entries()) {
    const star = document.createElement(roster ? 'button' : 'span')
    if (roster) {
      const person = roster[i]
      star.title = person.name
      star.setAttribute('aria-label', person.name)
      star.append(portrait(person.photos[0]))
      star.onclick = () => jump(i)
    } else {
      star.className = 'star'
    }
    star.style.left = x+'%'
    star.style.top = y+'%'
    container.append(star)
  }
}

function layoutMap() {
  if (skyMap.hidden || !members.length || !map.clientWidth) return
  const width = map.clientWidth
  const diameter = map.querySelector('img').offsetWidth
  const layout = portraitLayout(stars, width, field.clientHeight, diameter)
  map.style.height = layout.height+'px'
  map.querySelector('svg')?.remove()
  map.insertAdjacentHTML('afterbegin', diagram(layout.points, width, layout.height))
  map.querySelectorAll('button').forEach((button, i) => {
    button.style.left = (layout.points[i].x / width * 100)+'%'
    button.style.top = (layout.points[i].y / layout.height * 100)+'%'
  })
}
new ResizeObserver(layoutMap).observe(field)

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
    await showAtlas()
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
    await showAtlas()
  } catch {
    entryStatus.textContent = 'Could not open this preview. Try again.'
  } finally {
    submit.disabled = false
  }
}

function friendCount(count) {
  return pad(count) + ' friend' + (count === 1 ? '' : 's')
}

async function showAtlas() {
  const response = await fetch('/api/2026/groups')
  if (response.status === 401) return leaveSky(linkPrompt)
  if (!response.ok) throw new Error()
  const groups = await response.json()
  atlasStatus.textContent = groups.length ? '' : 'There are no submissions shared with you yet.'
  list.replaceChildren()
  for (const group of groups) {
    const button = document.createElement('button')
    button.style.setProperty('--tint', group.tint)
    const pattern = document.createElement('span')
    pattern.className = 'pattern'
    const name = document.createElement('strong')
    name.textContent = group.name
    button.append(pattern, name, friendCount(group.count) + ' ↗')
    plot(pattern, constellation(group.count, group.seed))
    button.onclick = () => loadGroup(group, button)
    list.append(button)
  }
  show(atlas)
  list.querySelector('button')?.focus({preventScroll:true})
}

async function loadGroup(group, button) {
  pendingGroup?.abort()
  const request = new AbortController()
  pendingGroup = request
  atlasStatus.textContent = ''
  try {
    const response = await fetch('/api/2026/groups/' + encodeURIComponent(group.id), { signal: request.signal })
    if (request.signal.aborted) return
    if (response.status === 401) return leaveSky(linkPrompt)
    if (response.status === 404) {
      await showAtlas()
      return
    }
    if (!response.ok) throw new Error()
    const roster = await response.json()
    if (!request.signal.aborted) openGroup(group, roster, constellation(roster.length, group.seed), button)
  } catch {
    if (!request.signal.aborted) atlasStatus.textContent = 'Could not open this constellation. Try again.'
  } finally {
    if (pendingGroup === request) pendingGroup = null
  }
}

function card(person) {
  const article = document.createElement('article')
  article.innerHTML = `<div class="profile">
    <div class="portrait"><button></button></div>
    <h3></h3>
    <p></p>
    <div class="label">Favourites</div>
    <ol></ol>
  </div>`
  const photoElement = portrait(person.photos[0], person.name)
  photoElement.loading = 'lazy'
  article.querySelector('.portrait').prepend(photoElement)
  article.querySelector('h3').textContent = person.name
  article.querySelector('p').textContent = person.blurb
  const ranking = article.querySelector('ol')
  for (const [title, type, credit, note] of person.favourites) {
    const item = document.createElement('li')
    const kind = document.createElement('span')
    kind.textContent = type
    const details = document.createElement('div')
    details.textContent = title
    for (const [name, text] of [['credit', credit], ['note', note]]) {
      if (!text) continue
      const line = document.createElement('div')
      line.className = name
      line.textContent = text
      details.append(line)
    }
    item.append(details, kind)
    ranking.append(item)
  }
  article.querySelector('.label').hidden = ranking.hidden = !person.favourites.length
  let photo = 0
  const button = article.querySelector('button')
  button.hidden = person.photos.length < 2
  button.setAttribute('aria-label', 'Next photo of ' + person.name)
  const updateCounter = () => {
    button.textContent = pad(photo + 1) + ' / ' + pad(person.photos.length) + ' →'
  }
  updateCounter()
  button.onclick = () => {
    stop()
    photo = (photo + 1) % person.photos.length
    photoElement.src = person.photos[photo]
    updateCounter()
  }
  return article
}

function openGroup(group, roster, points, button) {
  members = roster
  stars = points
  plot(locator, stars, roster)
  groupButton = button
  show(skyMap)
  for (const view of [skyMap, reader]) view.style.setProperty('--tint', group.tint)
  $('#group').textContent = group.name
  $('#size').textContent = friendCount(roster.length)
  map.replaceChildren(...members.map((person, i) => {
    const star = document.createElement('button')
    star.className = 'member'
    const name = document.createElement('span')
    name.textContent = person.name
    star.append(portrait(person.photos[0]), name)
    star.onclick = () => openList(i)
    return star
  }))
  layoutMap()
  field.scrollTop = 0
  $('#back').focus({preventScroll:true})
}

function openList(index) {
  show(reader)
  cards.replaceChildren(...members.map(card))
  select(index)
  feed.scrollTop = cards.children[index].offsetTop
  feed.focus({preventScroll:true})
}

$('#return').onclick = () => {
  show(skyMap)
  layoutMap()
  const star = map.querySelectorAll('button')[active]
  star.focus({preventScroll:true})
  star.scrollIntoView({block:'nearest'})
}

function select(index) {
  locator.querySelector('[aria-current]')?.removeAttribute('aria-current')
  locator.querySelectorAll('button')[index].setAttribute('aria-current', 'true')
  active = index
  $('#count').textContent = pad(index+1)+' / '+pad(members.length)+' · '+members[index].name
  $('#prev').disabled = !index
  $('#next').disabled = index === members.length-1
  tour.disabled = members.length < 2
}

function trackProfile() {
  if (reader.hidden) return
  const middle = feed.scrollTop + Math.min(feed.clientHeight * .4, cards.children[0].offsetHeight/2)
  const index = Array.from(cards.children).findIndex(el => el.offsetTop+el.offsetHeight > middle)
  if (index >= 0 && index !== active) select(index)
}
feed.onscroll = trackProfile
new ResizeObserver(trackProfile).observe(feed)
const behavior = () => reduced.matches ? 'instant' : 'smooth'
function jump(index, automatic = false) {
  if (!automatic) stop()
  if (cards.children[index]) feed.scrollTo({top:cards.children[index].offsetTop, behavior:behavior()})
}
function stop() {
  if (!timer && tour.textContent) return
  clearInterval(timer)
  timer = null
  tour.textContent = '▶ Play tour'
}
function play() {
  if (active === members.length-1) jump(0)
  tour.textContent = 'Ⅱ Pause tour'
  timer = setInterval(() => {
    if (active === members.length-1) stop()
    else jump(active+1, true)
  }, 12000)
}
tour.onclick = () => timer ? stop() : play()
$('#prev').onclick = () => jump(active-1)
$('#next').onclick = () => jump(active+1)
feed.addEventListener('wheel', stop, {passive:true})
feed.onpointerdown = stop
document.onvisibilitychange = () => { if (document.hidden) stop() }
$('#back').onclick = () => {
  show(atlas)
  groupButton.focus()
}
function leaveSky(message) {
  pendingGroup?.abort()
  show(cover)
  entryStatus.textContent = message
  stars = []
  members = []
  groupButton = null
  for (const el of [cards, map, locator, $('#size'), list, $('#group'), $('#count')]) el.replaceChildren()
  if (!login.hidden) viewer.focus()
  else void loadViewers()
}

logout.onclick = async () => {
  logout.disabled = true
  try {
    if ((await fetch('/api/auth/logout', { method: 'POST' })).status !== 204) throw new Error()
    leaveSky('You signed out. Open your personal invitation to return.')
  } catch {
    pendingGroup?.abort()
    show(atlas)
    atlasStatus.textContent = 'Could not sign out. Try again.'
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
    if (!reader.hidden) return $('#return').click()
    if (!skyMap.hidden) return $('#back').click()
    return $('#reset').click()
  }
  if (reader.hidden) return
  if (['ArrowLeft','ArrowRight'].includes(e.key)) jump(active+(e.key === 'ArrowLeft' ? -1 : 1))
  if (['ArrowUp','ArrowDown','PageDown','PageUp','Home','End',' '].includes(e.key)) stop()
}
