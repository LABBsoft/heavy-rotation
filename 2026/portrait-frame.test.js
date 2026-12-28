import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import { avatarImage, centered, frameSize, positionPortrait } from './portrait-frame.js'

test('cached and delayed viewer avatars are framed before their source is assigned', t => {
  const previous = globalThis.document
  t.after(() => {
    if (previous) globalThis.document = previous
    else delete globalThis.document
  })
  for (const cached of [true, false]) {
    const style = {}
    const image = {
      style,
      set src(value) {
        assert.equal(value, 'synthetic.webp')
        assert.deepEqual(style, {
          width: '200%', height: '200%', objectFit: 'cover', objectPosition: '25% 75%', left: '-25%', top: '-75%',
        })
        if (cached) this.onload?.()
      },
    }
    globalThis.document = { createElement: () => image }
    const frame = Object.freeze({ x: .25, y: .75, zoom: 2 })
    assert.equal(avatarImage({ small: 'synthetic.webp', frame }), image)
    const initial = { ...style }
    if (!cached) image.onload?.()
    assert.deepEqual(style, initial)
  }
})

test('cover and zoom preserve the original crop geometry for wide, tall and square photos', async () => {
  const image = { style: {}, naturalWidth: 0, naturalHeight: 0 }
  for (const [width, height] of [[240, 80], [80, 240], [100, 100]]) {
    const bytes = await sharp({ create: { width, height, channels: 3, background: 'teal' } }).webp().toBuffer()
    const meta = await sharp(bytes).metadata()
    for (const frame of [centered, { x: .25, y: .75, zoom: 1.5 }, { x: 1, y: 0, zoom: 4 }]) {
      positionPortrait(image, frame)
      const style = { ...image.style }
      assert.equal(style.objectFit, 'cover')
      assert.equal(style.width, style.height)
      const box = parseFloat(style.width) / 100
      const [x, y] = style.objectPosition.split(' ').map(value => parseFloat(value) / 100)
      // CSS cover uses one scale for both dimensions. Add the box offset
      // and the object-position offset to compare against the drag math.
      const scale = Math.max(box / meta.width, box / meta.height)
      const { w, h } = frameSize(width, height, frame.zoom)
      const left = parseFloat(style.left) / 100 + (box - meta.width * scale) * x
      const top = parseFloat(style.top) / 100 + (box - meta.height * scale) * y
      assert.ok(Math.abs(left - (1 - w) * frame.x) < 1e-10)
      assert.ok(Math.abs(top - (1 - h) * frame.y) < 1e-10)
      Object.assign(image, { naturalWidth: width, naturalHeight: height })
      positionPortrait(image, frame)
      assert.deepEqual(image.style, style)
    }
  }
})
