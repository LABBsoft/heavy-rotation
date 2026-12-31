import test from 'node:test'
import assert from 'node:assert/strict'
import { galleryPhotos, photoViewer } from './photo-viewer.js'

function fixture(t) {
  const requests = []
  class Image {
    naturalWidth = 400
    naturalHeight = 800
    decode() {
      const { promise, resolve, reject } = Promise.withResolvers()
      requests.push({ src: this.src, resolve, reject })
      return promise
    }
  }
  globalThis.Image = Image
  globalThis.ResizeObserver = class { observe() {} }
  t.after(() => { delete globalThis.Image; delete globalThis.ResizeObserver })

  const elements = new Map()
  function find(selector) {
    if (!elements.has(selector)) elements.set(selector, {
      setAttribute(key, value) { this[key] = value },
      getAttribute(key) { return this[key] },
      removeAttribute(key) { delete this[key] },
      replaceChildren(image) { this.src = image?.src; this.firstElementChild = image },
      style: {},
      clientWidth: 390, clientHeight: 600,
      setPointerCapture(id) { this.captured = id },
      matches() { return false },
    })
    return elements.get(selector)
  }
  const dialog = {
    style: { setProperty(key, value) { this[key] = value } },
    querySelector: find,
    showModal() { this.open = true },
    close() { this.open = false; this.onclose() },
  }
  const feed = { scrollTop: 530 }
  const opener = { focus(options) { this.focused = options } }
  const open = photoViewer(dialog, feed)
  return {
    open: (photos, container) => open('Sam', photos, 0, opener, container),
    find, dialog, feed, opener, requests,
    quality: find('#hi-res'), frame: find('#photo-frame'),
  }
}

const large = { medium: 'medium', original: 'full', download: 'attachment', hasHiRes: true }
const small = { medium: 'local', download: 'local-attachment', hasHiRes: false }

test('HI-RES is opt-in, navigation resets it and late loads cannot replace another photo', async t => {
  const { open, find, dialog, requests, quality, frame } = fixture(t)
  open([large, small])
  assert.deepEqual(requests.map(r => r.src), ['medium'])
  assert.equal(find('a').href, 'attachment')
  await requests[0].resolve()
  quality.onclick()
  assert.equal(requests[1].src, 'full')
  assert.equal(frame.src, 'medium')
  dialog.onkeydown({ key: 'ArrowRight', preventDefault() {} })
  assert.equal(find('#photo-position').textContent, 'Sam · 2 / 2')
  assert.equal(find('a').href, 'local-attachment')
  assert.equal(quality.hidden, true)
  await requests[2].resolve()
  await requests[1].resolve()
  assert.equal(frame.src, 'local')
  assert.equal(quality['aria-pressed'], 'false')

  find('#photo-prev').onclick()
  await requests[3].resolve()
  quality.onclick()
  await requests[4].resolve()
  assert.equal(frame.src, 'full')
  assert.equal(quality['aria-pressed'], 'true')
  const stage = find('#photo-stage')
  const start = { pointerId: 1, isPrimary: true, button: 0, clientX: 120, clientY: 10 }
  stage.onpointerdown(start)
  stage.onpointermove({ ...start, clientX: 85 })
  assert.equal(frame.style.transform, 'translateX(-35px)')
  stage.onpointerup({ ...start, clientX: 80, clientY: 15 })
  assert.equal(frame.style.transform, '')
  assert.equal(quality['aria-pressed'], 'false')
  assert.equal(requests[5].src, 'local')
  find('#photo-next').onclick()
  assert.equal(requests[6].src, 'medium')
  await requests[5].reject()
  assert.equal(find('[role=status]').textContent, 'Loading…')
})

test('arrows follow the image edges and cancelled or vertical drags stay on the photo', async t => {
  const { open, find, dialog, requests, frame } = fixture(t)
  const stage = find('#photo-stage')
  stage.clientWidth = 1200
  open([large, small])
  await requests[0].resolve()
  assert.equal(dialog.style['--arrow-inset'], '466px')
  const start = { pointerId: 2, isPrimary: true, button: 0, clientX: 60, clientY: 50 }
  stage.onpointerdown(start)
  stage.onpointermove({ ...start, clientX: 160 })
  stage.onpointercancel()
  assert.equal(frame.style.transform, '')
  stage.onpointerdown(start)
  stage.onpointerup({ ...start, clientX: 130, clientY: 200 })
  assert.equal(requests.length, 1)
  stage.onpointerdown(start)
  stage.onpointerup({ ...start, clientX: 160 })
  assert.equal(requests[1].src, 'local')
})

test('portrait stands alone, failed upgrade preserves medium and closing restores the reader', async t => {
  const { open, find, feed, opener, requests, quality, frame } = fixture(t)
  open([{ ...large, role: 'profile' }])
  assert.equal(find('#photo-next').hidden, true)
  assert.equal(find('#photo-prev').hidden, true)
  assert.equal(quality.hidden, false)
  await requests[0].resolve()
  quality.onclick()
  await requests[1].reject()
  assert.equal(frame.src, 'medium')
  quality.onclick()
  feed.scrollTop = 0
  find('#photo-close').onclick()
  await requests[2].resolve()
  assert.equal(frame.src, undefined)
  assert.equal(find('a').href, undefined)
  assert.equal(feed.scrollTop, 530)
  assert.deepEqual(opener.focused, { preventScroll: true })
})

test('shared gallery skips portraits, follows attribution and restores the originating grid', t => {
  const { open, find, feed, opener } = fixture(t)
  const portrait = { ...large, role: 'profile' }
  const photos = galleryPhotos([
    { name: 'Sam', photoDetails: [portrait, { ...small, role: 'gallery' }] },
    { name: 'Alex', photoDetails: [portrait] },
    { name: 'Priya', photoDetails: [portrait, { ...large, role: 'gallery' }] },
  ])
  const grid = { scrollTop: 320 }
  open(photos, grid)
  assert.equal(find('#photo-position').textContent, 'Sam · 1 / 2')
  find('#photo-next').onclick()
  assert.equal(find('#photo-position').textContent, 'Priya · 2 / 2')
  assert.equal(find('a').href, large.download)
  grid.scrollTop = 0
  find('#photo-close').onclick()
  assert.equal(grid.scrollTop, 320)
  assert.equal(feed.scrollTop, 530)
  assert.deepEqual(opener.focused, { preventScroll: true })
})

test('gallery stacks keep contributors with identical display names separate', () => {
  const photo = { ...small, role: 'gallery' }
  const photos = galleryPhotos([
    { name: 'Sam', photoDetails: [photo, photo] },
    { name: 'Alex', photoDetails: [] },
    { name: 'Sam', photoDetails: [photo] },
  ])
  assert.deepEqual(photos.map(photo => photo.contributor), [0, 0, 2])
})
