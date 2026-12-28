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
  // Cover a zoomed square using the actual decoded photo. Align both the
  // square and its contents at the same normalized point so the crop never
  // depends on load timing or dimensions left over from the previous photo.
  const size = frame.zoom * 100 + '%'
  const overflow = (1 - frame.zoom) * 100
  Object.assign(image.style, {
    width: size, height: size,
    left: overflow * frame.x + '%', top: overflow * frame.y + '%',
    objectFit: 'cover', objectPosition: frame.x * 100 + '% ' + frame.y * 100 + '%',
  })
}

export function avatarImage(profile) {
  const image = document.createElement('img')
  image.alt = ''
  positionPortrait(image, profile.frame)
  image.src = profile.small
  return image
}
