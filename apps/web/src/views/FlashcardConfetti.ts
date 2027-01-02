const colors = [
  '--tok-teal',
  '--tok-yellow',
  '--tok-orange',
  '--tok-purple',
  '--tok-blue',
  '--study-remember'
]
const gravity = 900
const drag = 1.6
const fadeSeconds = 0.5

function random(min: number, max: number) {
  return min + Math.random() * (max - min)
}

// Throws small paper cards up from the element. Returns a function that
// removes them early, so it can be used directly as an effect.
export function launchConfetti(origin: Element, count: number, power = 1) {
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
  if (reducedMotion.matches || document.hidden) return undefined
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  if (!context) return undefined

  const { clientWidth: width, clientHeight: height } = document.documentElement
  const ratio = Math.min(2, devicePixelRatio)
  canvas.width = width * ratio
  canvas.height = height * ratio
  canvas.className = 'study-confetti'
  canvas.setAttribute('aria-hidden', 'true')

  const bounds = origin.getBoundingClientRect()
  const styles = getComputedStyle(origin)
  const palette = colors.map((name) => styles.getPropertyValue(name))
  const pieces = Array.from({ length: count }, (_, index) => {
    const angle = random(-0.95, 0.95)
    const speed = random(350, 1150) * power
    return {
      x: bounds.left + bounds.width / 2,
      y: bounds.top + bounds.height / 2,
      vx: Math.sin(angle) * speed,
      vy: -Math.cos(angle) * speed,
      size: random(6, 11),
      angle: random(0, Math.PI),
      turn: random(-5, 5),
      flip: random(0, Math.PI),
      flipSpeed: random(5, 12),
      life: random(1.5, 2.6) * Math.sqrt(power),
      color: palette[index % palette.length] ?? ''
    }
  })

  let frame = 0
  let previous = performance.now()
  let elapsed = 0
  function stop() {
    cancelAnimationFrame(frame)
    canvas.remove()
    reducedMotion.removeEventListener('change', onMotionChange)
    document.removeEventListener('visibilitychange', onVisibilityChange)
  }
  function onVisibilityChange() {
    if (document.hidden) stop()
  }
  function onMotionChange() {
    if (reducedMotion.matches) stop()
  }
  function draw(now: number) {
    if (!context) return
    const step = Math.min(0.04, Math.max(0, now - previous) / 1000)
    previous = now
    elapsed += step
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    context.clearRect(0, 0, width, height)
    const slowdown = Math.exp(-drag * step)
    let visible = false
    for (const piece of pieces) {
      if (elapsed >= piece.life) continue
      visible = true
      piece.vx *= slowdown
      piece.vy = piece.vy * slowdown + gravity * step
      piece.x += piece.vx * step
      piece.y += piece.vy * step
      piece.angle += piece.turn * step
      piece.flip += piece.flipSpeed * step
      context.save()
      context.globalAlpha = Math.min(1, (piece.life - elapsed) / fadeSeconds)
      context.fillStyle = piece.color
      context.translate(piece.x, piece.y)
      context.rotate(piece.angle)
      context.scale(1, Math.cos(piece.flip))
      context.beginPath()
      context.roundRect(
        -piece.size / 2,
        -piece.size * 0.7,
        piece.size,
        piece.size * 1.4,
        1.5
      )
      context.fill()
      context.restore()
    }
    if (visible) frame = requestAnimationFrame(draw)
    else stop()
  }
  reducedMotion.addEventListener('change', onMotionChange)
  document.addEventListener('visibilitychange', onVisibilityChange)
  document.body.append(canvas)
  frame = requestAnimationFrame(draw)
  return stop
}
