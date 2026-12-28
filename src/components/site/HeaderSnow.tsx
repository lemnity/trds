'use client'

import { useEffect, useRef } from 'react'

import styles from './SiteHeader.module.css'

/** Снежинок на 1000px ширины шапки: на телефоне их меньше, на широком экране — больше. */
const FLAKES_PER_1000PX = 32
/** Цвет снега: светлый холодный серо-голубой — на светлой шапке белый не виден. */
const FLAKE_RGB = '148 166 190'

type Flake = {
  x: number
  y: number
  r: number
  /** Скорость падения, px/с. */
  vy: number
  /** Своё покачивание: фаза, частота и размах. */
  phase: number
  freq: number
  sway: number
  rot: number
  spin: number
  alpha: number
  crystal: boolean
}

/** Шестилучевая снежинка с веточками — заранее на отдельном холсте, чтобы кадр только копировал. */
function makeCrystal(size: number, dpr: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  const px = Math.ceil(size * 2 * dpr)
  c.width = c.height = px
  const g = c.getContext('2d')!
  g.scale(dpr, dpr)
  g.translate(size, size)
  g.strokeStyle = `rgb(${FLAKE_RGB})`
  g.lineCap = 'round'
  g.lineWidth = Math.max(0.8, size / 7)
  const arm = size * 0.9
  for (let i = 0; i < 6; i++) {
    g.save()
    g.rotate((i * Math.PI) / 3)
    g.beginPath()
    g.moveTo(0, 0)
    g.lineTo(0, -arm)
    g.moveTo(0, -arm * 0.55)
    g.lineTo(arm * 0.25, -arm * 0.75)
    g.moveTo(0, -arm * 0.55)
    g.lineTo(-arm * 0.25, -arm * 0.75)
    g.stroke()
    g.restore()
  }
  return c
}

/**
 * Падающий снег в шапке со слабым ветром. Холст под содержимым шапки, клики не перехватывает.
 * Не идёт при «уменьшить движение» и в версии для слабовидящих, замирает на скрытой вкладке.
 */
export function HeaderSnow() {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    if (motion.matches) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const crystal = makeCrystal(12, dpr)
    let w = 0
    let h = 0
    const flakes: Flake[] = []

    const spawn = (anywhere: boolean): Flake => {
      const isCrystal = Math.random() < 0.35
      const r = isCrystal ? 5 + Math.random() * 4.5 : 1.3 + Math.random() * 2.2
      // Крупные ближе — падают быстрее и заметнее: даёт глубину.
      const depth = Math.min(1, r / 9)
      return {
        x: Math.random() * w,
        y: anywhere ? Math.random() * h : -r * 2,
        r,
        vy: 9 + depth * 16 + Math.random() * 5,
        phase: Math.random() * Math.PI * 2,
        freq: 0.4 + Math.random() * 0.6,
        sway: 4 + Math.random() * 8,
        rot: Math.random() * Math.PI,
        spin: (Math.random() - 0.5) * 0.6,
        alpha: 0.35 + depth * 0.5,
        crystal: isCrystal,
      }
    }

    const resize = () => {
      const rect = canvas.getBoundingClientRect()
      w = rect.width
      h = rect.height
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const want = Math.round((w / 1000) * FLAKES_PER_1000PX)
      if (flakes.length > want) flakes.length = want
      while (flakes.length < want) flakes.push(spawn(true))
    }

    let raf = 0
    let last = performance.now()
    let t = 0

    const frame = (now: number) => {
      // После паузы (вкладка в фоне) шаг не прыгает.
      const dt = Math.min((now - last) / 1000, 0.05)
      last = now
      t += dt
      // Слабый ветер: ровный снос вправо плюс медленные порывы.
      const wind = 6 + Math.sin(t * 0.23) * 5 + Math.sin(t * 0.61 + 1.3) * 2.5

      ctx.clearRect(0, 0, w, h)
      flakes.forEach((f, i) => {
        f.y += f.vy * dt
        f.x += (wind * (0.5 + f.r / 9) + Math.cos(t * f.freq + f.phase) * f.sway) * dt
        f.rot += f.spin * dt
        if (f.y - f.r > h) {
          flakes[i] = spawn(false)
          return
        }
        if (f.x > w + 10) f.x = -10
        else if (f.x < -10) f.x = w + 10

        // У нижнего края снежинка тает, а не обрезается.
        const fade = Math.min(1, (h - f.y) / 14)
        ctx.globalAlpha = f.alpha * Math.max(0, fade)
        if (f.crystal) {
          ctx.save()
          ctx.translate(f.x, f.y)
          ctx.rotate(f.rot)
          ctx.drawImage(crystal, -f.r, -f.r, f.r * 2, f.r * 2)
          ctx.restore()
        } else {
          ctx.fillStyle = `rgb(${FLAKE_RGB})`
          ctx.beginPath()
          ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2)
          ctx.fill()
        }
      })
      ctx.globalAlpha = 1
      raf = requestAnimationFrame(frame)
    }

    const start = () => {
      if (raf || document.hidden) return
      last = performance.now()
      raf = requestAnimationFrame(frame)
    }
    const stop = () => {
      cancelAnimationFrame(raf)
      raf = 0
    }
    const onVisibility = () => (document.hidden ? stop() : start())
    const onMotion = () => {
      if (motion.matches) {
        stop()
        ctx.clearRect(0, 0, w, h)
      } else start()
    }

    const ro = new ResizeObserver(resize)
    ro.observe(canvas)
    resize()
    start()
    document.addEventListener('visibilitychange', onVisibility)
    motion.addEventListener('change', onMotion)
    return () => {
      stop()
      ro.disconnect()
      document.removeEventListener('visibilitychange', onVisibility)
      motion.removeEventListener('change', onMotion)
    }
  }, [])

  return <canvas ref={ref} className={styles.snow} aria-hidden="true" />
}
