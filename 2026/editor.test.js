import assert from 'node:assert/strict'
import test from 'node:test'

// Run the editor module with a small DOM substitute and synthetic previews.
test('portrait shortcuts follow button boundaries and discard prompts, leaving editing keys alone', async t => {
  const elements = new Map()
  let keydown, pending, prompts = 0, discard = false
  function element(selector) {
    if (!elements.has(selector)) elements.set(selector, {
      closest: selectors => selectors.split(', ').includes(selector) ? selector : null,
      click() { pending = this.onclick() },
    })
    return elements.get(selector)
  }
  const people = element('#people')
  people.add = () => {}
  // The reused element still reports the previous landscape photo when the
  // second decode resolves. A later interaction must not change proportions.
  const image = Object.assign(element('img'), { style: {}, naturalWidth: 160, naturalHeight: 80, decode() {} })
  const firstVisible = []
  let hidden = true
  Object.defineProperty(image, 'hidden', {
    get: () => hidden,
    set(value) {
      hidden = value
      if (!value) firstVisible.push({ ...image.style })
    },
  })
  const saved = { x: .25, y: .75, zoom: 1.5 }
  const previews = []
  const globals = {
    document: { querySelector: element },
    window: { addEventListener(name, handler) { if (name === 'keydown') keydown = handler } },
    location: { hash: '#test' },
    Option: class {},
    confirm() { prompts++; return discard },
    async fetch(path, options) {
      assert.equal(options.cache, 'no-store')
      if (path === '/people') return Response.json([{ person: 'a', name: 'Alex' }, { person: 'b', name: 'Bea' }])
      previews.push(path)
      return new Response('preview', { headers: { 'X-Portrait-Frame': path === '/preview/a' ? 'null' : JSON.stringify(saved), 'X-Portrait-Version': 'test' } })
    },
  }
  for (const [name, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name)
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original)
      else delete globalThis[name]
    })
    globalThis[name] = value
  }
  await import('./editor.js')
  async function press(key, target = element('body'), extra = {}) {
    pending = null
    let prevented = false
    keydown({ key, target, preventDefault() { prevented = true }, ...extra })
    await pending
    return prevented
  }
  assert.equal(people.selectedIndex, 0)
  assert.equal(await press('ArrowLeft'), false)
  for (const selector of ['input', 'select', 'textarea', '#circle']) {
    assert.equal(await press('ArrowRight', element(selector)), false)
  }
  assert.equal(await press('ArrowRight', { isContentEditable: true }), false)
  assert.equal(await press('ArrowRight', undefined, { metaKey: true }), false)
  assert.equal(await press('ArrowRight'), true)
  assert.equal(people.selectedIndex, 1)
  assert.equal(firstVisible.length, 2)
  assert.equal(firstVisible[0].objectFit, 'cover')
  assert.equal(firstVisible[0].objectPosition, '50% 50%')
  const firstDraw = firstVisible[1]
  assert.equal(firstDraw.objectFit, 'cover')
  assert.equal(firstDraw.objectPosition, '25% 75%')
  assert.equal(element('#save').disabled, true)
  assert.equal(element('input').value, saved.zoom)
  Object.assign(image, { naturalWidth: 80, naturalHeight: 160 })
  element('input').valueAsNumber = saved.zoom
  element('input').oninput()
  assert.deepEqual(image.style, firstDraw)
  assert.equal(await press('ArrowRight'), false)
  element('input').valueAsNumber = 2
  element('input').oninput()
  assert.equal(await press('ArrowLeft'), true)
  assert.equal(people.selectedIndex, 1)
  assert.equal(element('input').value, 2)
  await element('#refresh').onclick()
  assert.equal(prompts, 2)
  assert.deepEqual(previews, ['/preview/a', '/preview/b'])
  discard = true
  await press('ArrowLeft')
  assert.equal(prompts, 3)
  assert.equal(people.selectedIndex, 0)
  await element('#refresh').onclick()
  assert.deepEqual(previews, ['/preview/a', '/preview/b', '/preview/a', '/preview/a'])
})
