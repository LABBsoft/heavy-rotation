export const centered = { x: 0.5, y: 0.5, zoom: 1 }

export function validateFrame(frame) {
  if (!frame || Object.keys(frame).length !== 3 ||
      ![frame.x, frame.y, frame.zoom].every(Number.isFinite) ||
      frame.x < 0 || frame.x > 1 || frame.y < 0 || frame.y > 1 ||
      frame.zoom < 1 || frame.zoom > 4) throw new Error('Invalid portrait position')
}

// The offsets describe fractions of the overflow on each axis, after cover and zoom.
export function frameSize(width, height, zoom) {
  const scale = zoom / Math.min(width, height)
  return { w: width * scale, h: height * scale }
}

export function positionPortrait(image, frame = centered) {
  const { w, h } = frameSize(image.naturalWidth, image.naturalHeight, frame.zoom)
  Object.assign(image.style, {
    width: w * 100 + '%', height: h * 100 + '%',
    left: (1 - w) * frame.x * 100 + '%', top: (1 - h) * frame.y * 100 + '%',
  })
}
