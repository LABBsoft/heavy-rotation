// Each new member takes the most open of several candidate positions.
// Attach to the nearest existing star, keeping old positions stable.
export function constellation(count, seed) {
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647
  const stars = []
  for (let i = 0; i < count; i++) {
    let best
    for (let trial = 0; trial < 24; trial++) {
      const x = i ? 8 + random()*84 : 50
      const y = i ? 12 + random()*76 : 50
      let distance = Infinity, parent = -1
      stars.forEach((star, index) => {
        const d = Math.hypot((x-star.x)*1.4, y-star.y)
        if (d < distance) {
          distance = d
          parent = index
        }
      })
      if (!best || distance > best.distance) best = {x,y,parent,distance}
    }
    stars.push(best)
  }
  return stars
}

// Keep portrait centres on their lines. Move close neighbours down only
// when needed, allowing the field to grow vertically on narrow screens.
export function portraitLayout(stars, width, height, diameter) {
  const gap = diameter + 36
  const margin = gap / 2
  const points = stars.map(({ x, y, parent }) => ({
    x: margin + (width - gap) * (x - 8) / 84,
    y: margin + (height - gap - 24) * (y - 12) / 76,
    parent
  }))
  const ordered = [...points].sort((a, b) => a.y - b.y)
  for (const point of ordered) {
    for (const above of ordered) {
      if (above === point) break
      if (Math.abs(point.x - above.x) < gap) {
        point.y = Math.max(point.y, above.y + gap)
      }
    }
  }
  return { points, height: Math.max(height, ...points.map(p => p.y + margin + 24)) }
}
