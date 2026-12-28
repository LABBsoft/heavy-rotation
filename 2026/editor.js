import { centered, frameSize, positionPortrait } from './portrait-frame.js'

const $ = selector => document.querySelector(selector)
const people = $('#people'), circle = $('#circle'), image = $('img')
const zoom = $('input'), status = $('#status'), save = $('#save'), reset = $('#reset')
const token = location.hash.slice(1)
let roster, index, frame, drag, dirty = false

async function request(path, body) {
  const headers = { Authorization: 'Bearer ' + token }
  const options = { headers }
  if (body) {
    headers['Content-Type'] = 'application/json'
    Object.assign(options, { method: 'POST', body: JSON.stringify(body) })
  }
  const response = await fetch(path, options)
  if (!response.ok) throw new Error('Request failed')
  return response
}

function render(message = 'Unsaved changes') {
  positionPortrait(image, frame)
  zoom.value = frame.zoom
  $('output').value = frame.zoom.toFixed(2) + '×'
  dirty = true
  save.disabled = false
  status.textContent = message
}

function lock(locked) {
  people.disabled = locked
  $('#prev').disabled = locked || index === 0
  $('#next').disabled = locked || index === roster.length - 1
  zoom.disabled = reset.disabled = locked || image.hidden
  save.disabled = locked || !dirty
  drag = null
}

async function select(next) {
  if (dirty && !confirm('Discard unsaved changes?')) {
    people.selectedIndex = index
    return
  }
  index = people.selectedIndex = next
  dirty = false
  lock(true)
  image.hidden = true
  status.textContent = 'Loading portrait…'
  const row = roster[index]
  try {
    const response = await request('/preview/' + row.person)
    image.src = URL.createObjectURL(await response.blob())
    try {
      await image.decode()
    } finally {
      URL.revokeObjectURL(image.src)
    }
    frame = { ...(row.frame ?? centered) }
    render(row.frame ? 'Saved position' : 'Centered')
    image.hidden = false
    dirty = false
  } catch {
    status.textContent = 'Cannot load portrait. Check the file and reopen the editor.'
  } finally {
    lock(false)
  }
}

people.onchange = () => select(people.selectedIndex)
$('#prev').onclick = () => select(index - 1)
$('#next').onclick = () => select(index + 1)
window.onbeforeunload = event => {
  if (dirty) {
    event.preventDefault()
    event.returnValue = true
  }
}
zoom.oninput = () => {
  frame.zoom = zoom.valueAsNumber
  render()
}
function move(dx, dy) {
  const { w, h } = frameSize(image.naturalWidth, image.naturalHeight, frame.zoom)
  const shift = (value, delta, size) => size <= 1 ? value :
    Math.max(0, Math.min(1, value - delta / (circle.clientWidth * (size - 1))))
  frame.x = shift(frame.x, dx, w)
  frame.y = shift(frame.y, dy, h)
  render()
}
circle.onpointerdown = event => {
  if (zoom.disabled || !event.isPrimary) return
  circle.setPointerCapture(event.pointerId)
  drag = event
}
circle.onpointermove = event => {
  if (drag?.pointerId !== event.pointerId) return
  move(event.clientX - drag.clientX, event.clientY - drag.clientY)
  drag = event
}
circle.onlostpointercapture = () => { drag = null }
circle.onkeydown = event => {
  const delta = { ArrowLeft: [-3, 0], ArrowRight: [3, 0], ArrowUp: [0, -3], ArrowDown: [0, 3] }[event.key]
  if (delta && !zoom.disabled) {
    event.preventDefault()
    move(...delta)
  }
}
reset.onclick = () => {
  frame = { ...centered }
  render('Save to restore the centered portrait')
}
save.onclick = async () => {
  lock(true)
  const row = roster[index]
  const value = frame.zoom === 1 && frame.x === .5 && frame.y === .5 ? null : { ...frame }
  try {
    await request('/position/' + row.person, { frame: value })
    row.frame = value
    dirty = false
    status.textContent = 'Saved locally'
  } catch {
    status.textContent = 'Save failed. Check for changes on disk and reopen the editor.'
  } finally {
    lock(false)
  }
}

try {
  roster = await (await request('/people')).json()
  roster.forEach(({ name, person }) => people.add(new Option(name + ' · ' + person)))
  await select(0)
} catch {
  status.textContent = 'Open the complete private link from your terminal.'
}
