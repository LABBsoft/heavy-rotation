// Stylized sky figures. Each point links to earlier indices, including
// closing edges. Orion's belt is widened to fit three readable portraits.
const orion = [[.07,0],[.9,.09,0],[.16,.55,0],[.5,.48,2],[.84,.41,3,1],[0,1,2],[1,.94,4,5]]
const figures = [
  [],
  [[.5,.5]],
  [[.1,.65],[.9,.35,0]],
  [[.32,.05],[1,.33,0],[0,.95,0,1]], // Summer Triangle
  [[.55,0],[0,.42,0],[1,.36,0],[.4,1,1,2]], // Crux
  [[0,.12],[.24,.88,0],[.5,.42,1],[.75,.8,2],[1,0,3]], // Cassiopeia
  [[.4,0],[.9,.23,0],[1,.68,1],[.55,1,2],[0,.78,3],[.1,.28,4,0]], // Winter Hexagon
  orion,
  [...orion,[.47,-.22,0,1]],
  [...orion,[.47,-.22,0,1],[.47,.76,3]],
]

export function portraitLayout(count, width, height, diameter) {
  const gap = Math.max(100, diameter + 38)
  const labelWidth = Math.min(width - 8, Math.max(92, diameter + 16))
  const margin = labelWidth / 2 + 4
  const available = width - margin * 2
  let figure = figures[count]
  if (!figure) {
    // Extend Orion with a continuous winding trail, adapting the number
    // of stars per row to the space available.
    figure = figures[9].slice()
    const columns = Math.floor(available / gap) + 1
    for (let i = 9; i < count; i++) {
      const row = Math.floor((i - 9) / columns)
      const col = (i - 9) % columns
      const t = columns === 1 ? .5 : col / (columns - 1)
      figure.push([row % 2 ? t : 1 - t, 1 + (row + 1 + .17 * Math.sin(i * 2)) * gap / 400, i === 9 ? 6 : i - 1])
    }
  }
  const span = count > 9 ? available : Math.min(available, count * 135)
  const rise = count > 9 ? 400 : Math.min(540, Math.max(200, height - gap), count * 100)
  const points = figure.map(([x,y,...links]) => ({
    x: width / 2 + (x - .5) * span,
    y: (y + (count >= 8 ? .22 : 0)) * rise,
    links,
  }))
  // Reserve space for the caption as well as the disc. Only push down
  // those neighbours whose horizontal footprints would overlap.
  const ordered = [...points].sort((a,b) => a.y - b.y)
  let bottom = 0
  // The trail reuses the same columns, so only keep the lowest star at each x.
  const lowest = new Map()
  for (const point of ordered) {
    for (const [x, y] of lowest) {
      if (Math.abs(point.x - x) < labelWidth + 6) point.y = Math.max(point.y, y + gap)
    }
    lowest.set(point.x, point.y)
    bottom = Math.max(bottom, point.y)
  }
  const top = ordered[0]?.y ?? 0
  const extent = bottom - top + gap
  for (const p of points) p.y += Math.max(0, height - extent) / 2 + diameter / 2 + 6 - top
  return {points, labelWidth, height: Math.max(height, extent)}
}
