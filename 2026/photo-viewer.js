export function galleryPhotos(members) {
  return members.flatMap((person, contributor) => person.photoDetails
    .filter(photo => photo.role === 'gallery')
    .map(photo => ({ ...photo, name: person.name, contributor })))
}

export function photoViewer(dialog, feed) {
  const find = selector => dialog.querySelector(selector)
  const frame = find('#photo-frame')
  const stage = find('#photo-stage')
  const status = find('[role=status]')
  const position = find('#photo-position')
  const previous = find('#photo-prev')
  const next = find('#photo-next')
  const quality = find('#hi-res')
  const download = find('a')
  let photos, index, name, opener, scroller, scrollTop, drag, pending

  // Account for the empty space beside a contained portrait or square image.
  function placeArrows() {
    const image = frame.firstElementChild
    if (!image) return
    const width = stage.clientHeight * image.naturalWidth / image.naturalHeight
    const inset = Math.max(0, (stage.clientWidth - width) / 2)
    dialog.style.setProperty('--arrow-inset', Math.min(inset + 16, stage.clientWidth / 2 - 60) + 'px')
  }
  new ResizeObserver(placeArrows).observe(stage)

  // Decode off-screen. Only the latest request may replace the visible image.
  async function load(full) {
    const photo = photos[index]
    const image = new Image()
    pending = image
    image.alt = position.textContent
    image.src = full ? photo.original : photo.medium
    quality.setAttribute('aria-disabled', 'true')
    status.textContent = full ? 'Loading HI-RES…' : 'Loading…'
    try {
      await image.decode()
      if (pending !== image) return
      frame.replaceChildren(image)
      placeArrows()
      status.textContent = ''
      quality.setAttribute('aria-pressed', String(full))
    } catch {
      if (pending !== image) return
      status.textContent = full ? 'HI-RES unavailable. Try again.' : 'Photo unavailable.'
    }
    pending = null
    quality.setAttribute('aria-disabled', quality.getAttribute('aria-pressed'))
  }

  function show(i) {
    resetDrag()
    if (quality.matches(':focus') && !photos[i].hasHiRes) next.focus()
    index = i
    const photo = photos[i]
    const label = photo.role === 'profile' ? 'Portrait' : (i + 1) + ' / ' + photos.length
    position.textContent = (photo.name ?? name) + ' · ' + label
    download.href = photo.download
    previous.hidden = next.hidden = photos.length === 1
    quality.hidden = !photo.hasHiRes
    quality.setAttribute('aria-pressed', 'false')
    frame.replaceChildren()
    void load(false)
  }

  function move(step) {
    if (photos.length > 1) show((index + step + photos.length) % photos.length)
  }

  previous.onclick = () => move(-1)
  next.onclick = () => move(1)
  quality.onclick = () => {
    if (!pending && quality.getAttribute('aria-pressed') !== 'true') void load(true)
  }
  dialog.onkeydown = event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    move(event.key === 'ArrowLeft' ? -1 : 1)
  }
  function resetDrag() {
    drag = null
    frame.style.transform = ''
  }
  stage.onpointerdown = event => {
    if (!event.isPrimary) return resetDrag()
    if (photos.length < 2 || event.button !== 0) return
    stage.setPointerCapture(event.pointerId)
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY }
  }
  stage.onpointermove = event => {
    if (drag?.id !== event.pointerId) return
    const dx = event.clientX - drag.x
    if (Math.abs(dx) < Math.abs(event.clientY - drag.y)) return
    frame.style.transform = 'translateX(' + dx + 'px)'
  }
  stage.onpointercancel = stage.onlostpointercapture = resetDrag
  stage.onpointerup = event => {
    if (drag?.id !== event.pointerId) return
    const dx = event.clientX - drag.x
    const dy = event.clientY - drag.y
    resetDrag()
    if (Math.abs(dx) >= Math.min(48, stage.clientWidth * .1) && Math.abs(dx) > Math.abs(dy)) {
      move(dx < 0 ? 1 : -1)
    }
  }

  find('#photo-close').onclick = () => dialog.close()
  // Native Escape and the close button share cleanup and focus restoration.
  dialog.onclose = () => {
    if (dialog.open) return
    resetDrag()
    pending = photos = null
    frame.replaceChildren()
    download.removeAttribute('href')
    position.textContent = status.textContent = ''
    opener.focus({ preventScroll: true })
    scroller.scrollTop = scrollTop
    opener = scroller = null
  }

  return (person, collection, start, button, container = feed) => {
    name = person
    photos = collection
    opener = button
    scroller = container
    scrollTop = scroller.scrollTop
    show(start)
    dialog.showModal()
  }
}
