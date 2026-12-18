import { useEffect, useRef } from 'react'

const GLYPHS = ['{ }', '</>', '01', 'λ', '∑', 'AI', '#', '=>', '[]', '::', '0x', '~', '*', '✓', '↑', '//', '%', '∞', '10', 'π']
const SPACING = 38
const RADIUS = 190
const FONT = '500 12px "JetBrains Mono", ui-monospace, monospace'
const DRIFT = 8
const OVERSCAN = 10

// Спрайты символов рисуются один раз (в повышенном разрешении), а в кадре
// используется только быстрый drawImage — без ctx.filter и сборки строк шрифта.
const SPRITE_W = 46
const SPRITE_H = 34
const SPRITE_SCALE = 2
const SPRITE_BLUR = 4.5

const BASE_COLORS = ['rgba(238, 246, 242, 0.20)', 'rgba(255, 107, 107, 0.36)', 'rgba(96, 220, 150, 0.32)'] as const
const ACTIVE_RGB = ['240, 250, 245', '255, 118, 118', '110, 231, 160'] as const
const ACTIVE_ALPHA_BASE = [0.4, 0.55, 0.5] as const
const ACTIVE_ALPHA_GAIN = [0.45, 0.35, 0.35] as const

interface GlyphCell {
  x: number
  y: number
  glyph: number
  tone: 0 | 1 | 2
  phase: number
}

interface SpritePair {
  crisp: HTMLCanvasElement
  blurred: HTMLCanvasElement
}

function makeSprite(glyph: string, rgb: string, blur: number): HTMLCanvasElement {
  const sprite = document.createElement('canvas')
  sprite.width = Math.round(SPRITE_W * SPRITE_SCALE)
  sprite.height = Math.round(SPRITE_H * SPRITE_SCALE)
  const g = sprite.getContext('2d')
  if (!g) return sprite
  g.setTransform(SPRITE_SCALE, 0, 0, SPRITE_SCALE, 0, 0)
  if (blur > 0) g.filter = `blur(${blur}px)`
  g.font = FONT
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillStyle = `rgb(${rgb})`
  g.fillText(glyph, SPRITE_W / 2, SPRITE_H / 2)
  return sprite
}

function makeSprites(): SpritePair[][] {
  return ACTIVE_RGB.map(rgb =>
    GLYPHS.map(glyph => ({
      crisp: makeSprite(glyph, rgb, 0),
      blurred: makeSprite(glyph, rgb, SPRITE_BLUR),
    })),
  )
}

export function CursorGlyphField() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    let width = 0
    let height = 0
    let dpr = 1
    let cols = 0
    let rows = 0
    let cells: GlyphCell[] = []
    let base: HTMLCanvasElement | null = null
    let sprites = makeSprites()
    let raf = 0
    let visible = true
    let destroyed = false
    let ready = false
    let rect = canvas.getBoundingClientRect()

    const pointer = { x: -9999, y: -9999, tx: -9999, ty: -9999, active: 0, target: 0 }

    const refreshRect = () => { rect = canvas.getBoundingClientRect() }

    const build = () => {
      const box = canvas.getBoundingClientRect()
      if (!box.width || !box.height) return
      rect = box
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      width = box.width
      height = box.height
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

      cols = Math.ceil(width / SPACING) + 2
      rows = Math.ceil(height / SPACING) + 2
      cells = new Array(rows * cols)
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          const jx = Math.sin(col * 12.9898 + row * 78.233) * 0.5 + 0.5
          const jy = Math.sin(col * 39.346 + row * 11.135) * 0.5 + 0.5
          const tone = (col * 5 + row * 3) % 9 === 0 ? 1 : (col + row * 2) % 11 === 0 ? 2 : 0
          cells[row * cols + col] = {
            x: col * SPACING + (jx - 0.5) * 12 + 6,
            y: row * SPACING + (jy - 0.5) * 12 + 8,
            glyph: (col * 73 + row * 131 + col * row * 17) % GLYPHS.length,
            tone: tone as 0 | 1 | 2,
            phase: (col * 1.7 + row * 2.3) % (Math.PI * 2),
          }
        }
      }

      // Базовый слой шире на OVERSCAN с каждой стороны, чтобы дрейф не оголял край.
      base = document.createElement('canvas')
      base.width = Math.round((width + OVERSCAN * 2) * dpr)
      base.height = Math.round(height * dpr)
      const baseCtx = base.getContext('2d')
      if (!baseCtx) return
      baseCtx.setTransform(dpr, 0, 0, dpr, OVERSCAN * dpr, 0)
      baseCtx.font = FONT
      baseCtx.textAlign = 'center'
      baseCtx.textBaseline = 'middle'
      for (const cell of cells) {
        baseCtx.fillStyle = BASE_COLORS[cell.tone]
        baseCtx.fillText(GLYPHS[cell.glyph], cell.x, cell.y)
      }
      ready = true
      if (reduced) draw(0)
    }

    const draw = (time: number) => {
      if (!base || !ready) return
      if (!reduced) {
        pointer.x += (pointer.tx - pointer.x) * 0.14
        pointer.y += (pointer.ty - pointer.y) * 0.14
        pointer.active += (pointer.target - pointer.active) * 0.08
      }
      const drift = reduced ? 0 : Math.sin(time * 0.00035) * DRIFT
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.globalCompositeOperation = 'source-over'
      ctx.globalAlpha = 1
      ctx.clearRect(0, 0, width, height)
      ctx.drawImage(base, drift - OVERSCAN, 0, width + OVERSCAN * 2, height)

      if (pointer.active <= 0.015) return
      const px = pointer.x
      const py = pointer.y
      const scale = pointer.active
      const reach = RADIUS * scale

      // Мягкое световое пятно под курсором (рисуется на canvas, не перекрашивая фон героя).
      const glow = ctx.createRadialGradient(px, py, 0, px, py, 420)
      glow.addColorStop(0, `rgba(255, 255, 255, ${(0.1 * scale).toFixed(3)})`)
      glow.addColorStop(0.72, 'rgba(255, 255, 255, 0)')
      ctx.fillStyle = glow
      ctx.fillRect(px - 420, py - 420, 840, 840)

      // Растворяем базовые символы рядом с курсором
      ctx.save()
      ctx.globalCompositeOperation = 'destination-out'
      const hole = ctx.createRadialGradient(px, py, 0, px, py, reach)
      hole.addColorStop(0, 'rgba(0, 0, 0, 1)')
      hole.addColorStop(0.55, 'rgba(0, 0, 0, 0.92)')
      hole.addColorStop(1, 'rgba(0, 0, 0, 0)')
      ctx.fillStyle = hole
      ctx.beginPath()
      ctx.arc(px, py, reach, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()

      // Раздвинутые и размытые символы вокруг курсора — только из ближайших ячеек
      const minCol = Math.max(0, Math.floor((px - reach - drift) / SPACING) - 2)
      const maxCol = Math.min(cols - 1, Math.ceil((px + reach - drift) / SPACING) + 2)
      const minRow = Math.max(0, Math.floor((py - reach) / SPACING) - 2)
      const maxRow = Math.min(rows - 1, Math.ceil((py + reach) / SPACING) + 2)

      for (let row = minRow; row <= maxRow; row++) {
        for (let col = minCol; col <= maxCol; col++) {
          const cell = cells[row * cols + col]
          const dx = cell.x - px
          const dy = cell.y - py
          const dist = Math.sqrt(dx * dx + dy * dy)
          if (dist >= reach) continue
          const normalized = 1 - dist / reach
          const influence = normalized * Math.sqrt(normalized)
          const nx = dist ? dx / dist : 1
          const ny = dist ? dy / dist : 0
          const wobble = reduced ? 0 : Math.sin(time * 0.0009 + cell.phase) * 2
          const push = influence * 58 * scale
          const gx = cell.x + drift + nx * push
          const gy = cell.y + wobble + ny * push
          const grow = 1 + influence * 0.45
          const drawW = SPRITE_W * grow
          const drawH = SPRITE_H * grow
          const sprite = sprites[cell.tone][cell.glyph]
          const alpha = ACTIVE_ALPHA_BASE[cell.tone] + influence * ACTIVE_ALPHA_GAIN[cell.tone]

          ctx.globalAlpha = alpha * (1 - influence * 0.9)
          ctx.drawImage(sprite.crisp, gx - drawW / 2, gy - drawH / 2, drawW, drawH)
          ctx.globalAlpha = alpha * influence * 0.95
          ctx.drawImage(sprite.blurred, gx - drawW / 2, gy - drawH / 2, drawW, drawH)
        }
      }
      ctx.globalAlpha = 1
    }

    const onMove = (event: PointerEvent) => {
      const inside = event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom
      pointer.tx = event.clientX - rect.left
      pointer.ty = event.clientY - rect.top
      pointer.target = inside ? 1 : 0
    }
    const onLeave = () => { pointer.target = 0 }

    const loop = (time: number) => {
      if (destroyed) return
      if (visible) draw(time)
      raf = requestAnimationFrame(loop)
    }

    build()
    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('pointerdown', onMove, { passive: true })
    window.addEventListener('scroll', refreshRect, { passive: true })
    window.addEventListener('blur', onLeave)
    document.addEventListener('pointerleave', onLeave)

    let fontsLoaded = false
    if (document.fonts) {
      document.fonts.ready.then(() => {
        if (destroyed || fontsLoaded) return
        fontsLoaded = true
        sprites = makeSprites()
        build()
      })
    }

    let resizeRaf = 0
    const onResize = () => {
      cancelAnimationFrame(resizeRaf)
      resizeRaf = requestAnimationFrame(build)
    }
    const resizeObserver = 'ResizeObserver' in window ? new ResizeObserver(onResize) : null
    resizeObserver?.observe(canvas)
    window.addEventListener('resize', onResize)

    let intersectionObserver: IntersectionObserver | null = null
    if ('IntersectionObserver' in window) {
      intersectionObserver = new IntersectionObserver(entries => {
        visible = entries.some(entry => entry.isIntersecting)
      })
      intersectionObserver.observe(canvas)
    }

    if (!reduced) raf = requestAnimationFrame(loop)

    return () => {
      destroyed = true
      cancelAnimationFrame(raf)
      cancelAnimationFrame(resizeRaf)
      resizeObserver?.disconnect()
      intersectionObserver?.disconnect()
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerdown', onMove)
      window.removeEventListener('scroll', refreshRect)
      window.removeEventListener('blur', onLeave)
      document.removeEventListener('pointerleave', onLeave)
      window.removeEventListener('resize', onResize)
    }
  }, [])

  return <canvas ref={canvasRef} className="hero-glyph-field" aria-hidden="true" />
}
