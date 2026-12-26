export const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const ease = 'cubic-bezier(.2,.75,.24,1)'
const running = new Set()
let outgoing

function animate(element, frames, duration, options = {}) {
  if (reduced.matches) return
  const animation = element.animate(frames, { duration, easing: ease, ...options })
  running.add(animation)
  animation.finished.then(clean, clean)
  function clean() { running.delete(animation) }
  return animation
}

export function finishTransition() {
  if (outgoing) {
    outgoing.hidden = true
    outgoing.inert = false
    outgoing = null
  }
  for (const animation of running) animation.cancel()
}

function exit(element, frames, duration, options) {
  if (reduced.matches) return
  outgoing = element
  element.inert = true
  element.hidden = false
  const animation = animate(element, frames, duration, options)
  animation.onfinish = () => {
    if (outgoing !== element || animation.playState !== 'finished') return
    element.hidden = true
    element.inert = false
    outgoing = null
  }
}

export function enterView(view) {
  animate(view, { opacity: [0, 1], transform: ['scale(.97)', 'scale(1)'] }, 220)
}

export function revealReader(reader, view, rect, closing = false) {
  if (reduced.matches) return
  const x = rect.left + rect.width / 2
  const y = rect.top + rect.height / 2
  const radius = Math.ceil(Math.hypot(Math.max(x, innerWidth-x), Math.max(y, innerHeight-y)))
  const circle = r => 'circle(' + r + 'px at ' + x + 'px ' + y + 'px)'
  const frames = [
    { clipPath: circle(rect.width / 2), opacity: .32 },
    { clipPath: circle(radius), opacity: 1 },
  ]
  if (closing) {
    exit(reader, frames.reverse(), 250, { easing: 'cubic-bezier(.45,0,.7,.4)' })
    animate(view, { opacity: [.18, 1] }, 250)
  } else {
    exit(view, { opacity: [1, 0] }, 230)
    animate(reader, frames, 300)
  }
}

export function updateCount(counter, value) {
  if (counter.textContent === value) return
  if (!reduced.matches && counter.textContent) {
    counter.parentElement.querySelector('.old-count')?.remove()
    const previous = counter.cloneNode(true)
    previous.removeAttribute('id')
    previous.className = 'old-count'
    previous.setAttribute('aria-hidden', 'true')
    counter.after(previous)
    const fade = animate(previous, { opacity: [1, 0] }, 150)
    fade.onfinish = fade.oncancel = () => previous.remove()
    animate(counter, { opacity: [0, 1] }, 150)
  }
  counter.textContent = value
}

export function atmosphere(sky, feed) {
  const meteor = document.createElement('div')
  meteor.className = 'meteor'
  sky.append(meteor)
  let timer
  function schedule() {
    clearTimeout(timer)
    if (document.hidden || reduced.matches) return
    timer = setTimeout(() => {
      meteor.style.left = 45 + Math.random()*53 + '%'
      meteor.style.top = 4 + Math.random()*40 + '%'
      animate(meteor, [
        { transform: 'rotate(-32deg) translateX(0)', opacity: 0 },
        { opacity: .88, offset: .18 },
        { transform: 'rotate(-32deg) translateX(-48vmin)', opacity: 0 },
      ], 1800, { easing: 'linear' })
      schedule()
    }, 18000 + Math.random()*27000)
  }
  schedule()
  document.addEventListener('visibilitychange', schedule)
  reduced.addEventListener('change', () => {
    finishTransition()
    schedule()
  })
  function updateDepth(scrollTop) {
    if (reduced.matches || feed.closest('[inert], [hidden]')) return
    const depth = Math.min(18, innerHeight * .03) * Math.sin(scrollTop / 1300)
    sky.style.setProperty('--depth', -depth + 'px')
  }
  feed.addEventListener('scroll', event => {
    if (event.target !== feed || !feed.classList.contains('paged')) updateDepth(event.target.scrollTop)
  }, { capture: true, passive: true })
  return updateDepth
}
