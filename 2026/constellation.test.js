import test from 'node:test'
import assert from 'node:assert/strict'
import { portraitLayout } from './constellation.js'

test('each roster has one connected, deterministic figure with reachable portraits and captions', () => {
  for (const [width, height, diameter] of [[240,200,48], [320,490,48], [620,180,48], [940,590,62], [1500,960,92]]) {
    for (const n of [0,1,2,3,4,5,6,7,8,9,10,12,29,100,500]) {
      const layout = portraitLayout(n, width, height, diameter)
      const {points, labelWidth} = layout
      assert.deepEqual(layout, portraitLayout(n, width, height, diameter))
      assert.equal(points.length, n)
      assert.ok(layout.height >= height)
      for (const [i, p] of points.entries()) {
        assert.ok(p.x >= labelWidth / 2 && p.x + labelWidth / 2 <= width)
        assert.ok(p.y >= diameter / 2 && p.y + diameter / 2 + 25 <= layout.height)
        assert.equal(p.links.length > 0, i > 0)
        assert.ok(p.links.every(j => j >= 0 && j < i))
        for (let j = 0; j < i; j++) {
          const other = points[j]
          assert.ok(Math.abs(p.x - other.x) >= labelWidth || Math.abs(p.y - other.y) >= diameter + 30)
        }
      }
    }
  }
})

test('seven portraits trace Orion with three diagonal belt stars', () => {
  const {points} = portraitLayout(7, 920, 600, 64)
  const [a,b,c] = points.slice(2,5)
  assert.ok(a.x < b.x && b.x < c.x && a.y > b.y && b.y > c.y)
  assert.deepEqual(b.links, [2])
  assert.deepEqual(c.links, [3,1])
})

test('large constellations branch beyond the first nine portraits', () => {
  for (const [width, height, diameter] of [[340, 640, 74], [1150, 600, 145]]) {
    const {points} = portraitLayout(36, width, height, diameter)
    const tail = points.slice(9)
    assert.ok(tail.some(p => p.links.length > 1))
    const degree = points.map(p => p.links.length)
    for (const p of points) for (const j of p.links) degree[j]++
    assert.ok(degree.slice(9).filter(n => n >= 3).length >= 5)
    assert.ok(new Set(tail.map(p => Math.round(p.y / diameter))).size >= 3)
  }
})
