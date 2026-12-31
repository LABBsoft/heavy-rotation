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
  if (count > 9) return largeLayout(count, width, height, gap, labelWidth, diameter)
  const figure = figures[count]
  const span = Math.min(available, count * 135)
  const rise = Math.min(540, Math.max(200, height - gap), count * 100)
  const points = figure.map(([x,y,...links]) => ({
    x: width / 2 + (x - .5) * span,
    y: (y + (count >= 8 ? .22 : 0)) * rise,
    links,
  }))
  // Reserve space for the caption as well as the disc. Only push down
  // those neighbours whose horizontal footprints would overlap.
  const ordered = [...points].sort((a,b) => a.y - b.y)
  let bottom = 0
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

// Balance the rows so a partial last row doesn't turn into a long tail.
// Offset neighbouring rows and vary the heights within each row.
function largeLayout(count, width, height, gap, labelWidth, diameter) {
  const span = width - labelWidth - 8
  const capacity = Math.floor(span / (labelWidth + 6)) + 1
  const columns = Math.min(capacity, Math.max(2, Math.ceil(Math.sqrt(count * width / height))))
  const rows = Math.max(3, Math.ceil(count / columns))
  const jitter = gap / 4
  const pitch = Math.max(gap + 2 * jitter, (height - gap - 2 * jitter) / (rows - 1))
  const extent = (rows - 1) * pitch + 2 * jitter + gap
  const top = Math.max(0, height - extent) / 2 + diameter / 2 + 6
  const points = []
  let previous = []
  for (let row = 0; row < rows; row++) {
    const size = Math.round((row + 1) * count / rows) - points.length
    const step = Math.max(labelWidth + 6, span / (size - .5))
    const slack = span - step * (size - 1)
    const start = (width - span) / 2 + slack * (row % 2 ? .9 : .1)
    const current = []
    for (let col = 0; col < size; col++) {
      const i = points.length
      const x = start + col * step
      const y = top + row * pitch + jitter * (1 + Math.sin(i * 2.4))
      const links = []
      if (row) {
        const neighbours = [...previous].sort((a,b) =>
          Math.abs(points[a].x - x) - Math.abs(points[b].x - x))
        links.push(neighbours[0])
        if (neighbours.length > 1 && (col + row) % 3 === 1) links.push(neighbours[1])
      }
      if (col && (!row || (col + row) % 3 === 0)) links.push(i - 1)
      current.push(i)
      points.push({x, y, links})
    }
    previous = current
  }
  return {points, labelWidth, height: Math.max(height, extent)}
}
