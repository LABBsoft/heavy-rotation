export const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const ease = 'cubic-bezier(.2,.75,.24,1)'
const running = new Set()

function animate(element, frames, duration, options = {}) {
  if (reduced.matches) return
  const animation = element.animate(frames, { duration, easing: ease, ...options })
  running.add(animation)
  animation.finished.then(clean, clean)
  function clean() { running.delete(animation) }
  return animation
}

export function finishTransition() {
  for (const animation of running) animation.cancel()
}

export function enterView(view) {
  animate(view, { opacity: [0, 1], transform: ['scale(.97)', 'scale(1)'] }, 220)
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
    if (reduced.matches || feed.closest('[hidden]')) return
    const depth = Math.min(18, innerHeight * .03) * Math.sin(scrollTop / 1300)
    sky.style.setProperty('--depth', -depth + 'px')
  }
  feed.addEventListener('scroll', event => {
    if (event.target !== feed || !feed.classList.contains('paged')) updateDepth(event.target.scrollTop)
  }, { capture: true, passive: true })
  return updateDepth
}
