import { constellation, portraitLayout } from './constellation.js'

const $ = s => document.querySelector(s)
const cover = $('#cover'), atlas = $('#atlas'), reader = $('#reader')
const feed = $('#feed'), map = $('#map'), tour = $('#tour')
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const pad = n => String(n).padStart(2, '0')
const locator = $('#locator .pattern'), cards = $('#cards')
const skyMap = $('#constellation'), field = $('#field')
let stars = [], members = [], active = 0, timer, groupButton

function show(view) {
  stop()
  for (const el of [cover, atlas, skyMap, reader]) el.hidden = el !== view
  $('#logout').hidden = view === cover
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
      star.innerHTML = `<img src="${person.photos[0]}" alt="">`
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

$('#login').onsubmit = async event => {
  event.preventDefault()
  const code = $('#code').value.trim().toLowerCase()
  const {groups, invites, people} = await import('./sample.js')
  if (!Object.hasOwn(invites, code)) {
    $('output').textContent = 'Unknown invitation code. Try again.'
    return
  }
  event.target.reset()
  $('output').textContent = ''
  const list = $('#groups')
  list.replaceChildren()
  for (const group of groups) {
    if (!invites[code].includes(group.name)) continue
    const roster = people.filter(p => p.groups.includes(group.name))
    if (!roster.length) continue
    const stars = constellation(roster.length, group.seed)
    const button = document.createElement('button')
    button.style.setProperty('--tint', group.tint)
    button.innerHTML = `<span class="pattern"></span><strong>${group.name}</strong>
      ${pad(roster.length)} friend${roster.length === 1 ? '' : 's'} ↗`
    plot(button.firstChild, stars)
    button.onclick = () => openGroup(group, roster, stars, button)
    list.append(button)
  }
  if (!list.children.length) list.textContent = 'No submissions yet'
  show(atlas)
  list.querySelector('button')?.focus({preventScroll:true})
}

function card(person) {
  const article = document.createElement('article')
  const ranks = person.favourites.slice(0,5).map(([title,type]) =>
    `<li>${title}<span>${type}</span></li>`)
  article.innerHTML = `<div class="profile">
    <div class="portrait">
      <img loading="lazy" src="${person.photos[0]}" alt="${person.name}">
      <button aria-label="Next photo of ${person.name}" ${person.photos.length < 2 ? 'hidden' : ''}>01 / ${pad(person.photos.length)} →</button>
    </div>
    <h3>${person.name}</h3>
    <p>${person.blurb}</p>
    <div class="label">Top five</div>
    <ol>${ranks.join('')}</ol>
  </div>`
  let photo = 0
  const button = article.querySelector('button')
  button.onclick = () => {
    stop()
    photo = (photo+1)%person.photos.length
    article.querySelector('img').src = person.photos[photo]
    button.textContent = pad(photo+1)+' / '+pad(person.photos.length)+' →'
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
  $('#size').textContent = pad(roster.length)+' friend'+(roster.length === 1 ? '' : 's')
  map.replaceChildren(...members.map((person, i) => {
    const star = document.createElement('button')
    star.className = 'member'
    star.innerHTML = `<img src="${person.photos[0]}" alt=""><span>${person.name}</span>`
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
$('#logout').onclick = () => {
  show(cover)
  stars = []
  members = []
  groupButton = null
  for (const el of [cards,map,locator,$('#size'),$('#groups'),$('#group'),$('#count')]) el.replaceChildren()
  $('#code').focus()
}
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
