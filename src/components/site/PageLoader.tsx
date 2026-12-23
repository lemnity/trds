'use client'

import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'

import { advance, createCurtain, folds, isOpen, WIDTH, type Curtain } from './curtainPhysics'
import { LOADER_SEEN_KEY } from './loaderSeen'
import { LOGO_VIEWBOX, TAGLINE_CONTOURS, WORDMARK_CONTOURS } from './logoOutline'
import styles from './PageLoader.module.css'

/** Высота кулисы в единицах viewBox (растягивается на экран, preserveAspectRatio="none"). */
const HEIGHT = 1000
/** Логотип успевает погаснуть, прежде чем тянут кулисы. */
const PULL_DELAY_S = 0.35
/** Правую кулису тянут чуть позже левой — живее, чем идеально синхронно. */
const RIGHT_LAG_S = 0.06
/** Страховка: заставка уходит, даже если кадры не идут (вкладка в фоне). */
const GIVE_UP_MS = 4000
/** Без движения: занавес просто гаснет (см. prefers-reduced-motion в CSS). */
const FADE_MS = 900

const REST_FOLDS = folds(createCurtain(), HEIGHT)

/**
 * Заставка до события window.load: видна при первой загрузке сайта в сессии браузера. Дальше —
 * ни при переходах (layout не перемонтируется), ни при обновлении страницы и возврате с внешних
 * сайтов: занавес на каждую полную загрузку закрывал готовую страницу на 1–3 с и сам по себе
 * читался как «мигание». Скрывает его до первой отрисовки BootScript (html[data-loader-seen]).
 * Закрытый чёрный бархатный занавес; после загрузки кулисы раздвигаются по физике ткани
 * (curtainPhysics): складки собираются к краям, подол отстаёт и раскачивается.
 * По контурам «TURDUS» бегут штрихи (приём stroke-dasharray из «Triangle SVG
 * loading», Willian Justen, MIT, https://codepen.io/willianjusten/pen/QELMgN); «модный театр» — неподвижно.
 */
export function PageLoader() {
  const [state, setState] = useState<'visible' | 'leaving' | 'gone'>('visible')
  const left = useRef<SVGSVGElement>(null)
  const right = useRef<SVGSVGElement>(null)

  useEffect(() => {
    let frame: number | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const done = () => setState('gone')

    // Уже показывали в этой сессии — CSS скрыл заставку до отрисовки, просто убираем её из DOM.
    if (document.documentElement.dataset.loaderSeen) {
      frame = requestAnimationFrame(done)
      return () => cancelAnimationFrame(frame!)
    }

    const open = () => {
      try {
        sessionStorage.setItem(LOADER_SEEN_KEY, '1')
      } catch {
        // Хранилище недоступно (приватный режим) — заставка покажется и при следующей загрузке.
      }
      setState('leaving')
      timer = setTimeout(done, GIVE_UP_MS)
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        clearTimeout(timer)
        timer = setTimeout(done, FADE_MS)
        return
      }
      const sides: [SVGSVGElement | null, Curtain, number][] = [
        [left.current, createCurtain(), PULL_DELAY_S],
        [right.current, createCurtain(), PULL_DELAY_S + RIGHT_LAG_S],
      ]
      let last = performance.now()
      let elapsed = 0
      const tick = (now: number) => {
        const dt = (now - last) / 1000
        last = now
        elapsed += dt
        for (const [svg, curtain, delay] of sides) {
          if (elapsed > delay) advance(curtain, Math.min(dt, elapsed - delay))
          draw(svg, curtain)
        }
        if (sides.every(([, c]) => isOpen(c))) return done()
        frame = requestAnimationFrame(tick)
      }
      frame = requestAnimationFrame(tick)
    }

    if (document.readyState === 'complete') frame = requestAnimationFrame(open)
    else window.addEventListener('load', open, { once: true })
    return () => {
      window.removeEventListener('load', open)
      if (frame !== undefined) cancelAnimationFrame(frame)
      clearTimeout(timer)
    }
  }, [])

  if (state === 'gone') return null

  return (
    <div
      className={styles.overlay}
      data-leaving={state === 'leaving' || undefined}
      role="status"
      aria-live="polite"
    >
      <span className="visually-hidden">Загружаем страницу…</span>
      <CurtainSvg ref={left} className={styles.left} />
      <CurtainSvg ref={right} className={styles.right} />
      <div className={styles.stage} aria-hidden="true">
        <svg className={styles.logo} viewBox={LOGO_VIEWBOX}>
          <path className={styles.fill} fillRule="evenodd" d={WORDMARK_CONTOURS.join(' ')} />
          <g className={styles.trace}>
            {WORDMARK_CONTOURS.map((d, i) => (
              // pathLength=100 — одинаковое число штрихов на любом контуре.
              <path key={i} d={d} pathLength={100} style={{ '--i': i } as CSSProperties} />
            ))}
          </g>
          <path className={styles.tagline} fillRule="evenodd" d={TAGLINE_CONTOURS.join(' ')} />
        </svg>
        <span className={styles.label}>Загрузка</span>
      </div>
    </div>
  )
}

/** Перерисовать складки кулисы по текущему состоянию физики. */
function draw(svg: SVGSVGElement | null, curtain: Curtain) {
  if (!svg) return
  const cloth = svg.querySelectorAll<SVGPolygonElement>('[data-fold]')
  const shade = svg.querySelectorAll<SVGPolygonElement>('[data-shade]')
  const drop = svg.querySelectorAll<SVGPolygonElement>('[data-drop]')
  folds(curtain, HEIGHT).forEach((fold, i) => {
    cloth[i]?.setAttribute('points', fold.points)
    shade[i]?.setAttribute('points', fold.points)
    drop[i]?.setAttribute('points', fold.points)
    // Собранная складка глубже и темнее.
    shade[i]?.setAttribute('fill-opacity', (0.12 + 0.5 * fold.squeeze).toFixed(3))
  })
}

/**
 * Кулиса: бархатные складки — многоугольники с поперечным градиентом (тень у краёв складки,
 * блик ближе к середине) и затемнением, которое растёт, когда складку сжимают.
 */
function CurtainSvg({ ref, className }: { ref: React.Ref<SVGSVGElement>; className?: string }) {
  const id = useId()
  return (
    <svg
      ref={ref}
      className={`${styles.curtain} ${className ?? ''}`}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${id}fold`} x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="#000" />
          <stop offset="0.32" stopColor="#1d1d1d" />
          <stop offset="0.58" stopColor="#0c0c0c" />
          <stop offset="1" stopColor="#020202" />
        </linearGradient>
        <linearGradient id={`${id}drop`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#000" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.55" />
        </linearGradient>
      </defs>
      {REST_FOLDS.map((fold, i) => (
        <polygon
          key={i}
          data-fold=""
          points={fold.points}
          fill={`url(#${id}fold)`}
          // Обводка в тон закрывает волосяные щели между складками при сглаживании.
          stroke="#060606"
          strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
        />
      ))}
      {REST_FOLDS.map((fold, i) => (
        <polygon key={i} data-shade="" points={fold.points} fill="#000" fillOpacity="0.12" />
      ))}
      {/* Низ ткани темнее — свет рампы сверху. */}
      {REST_FOLDS.map((fold, i) => (
        <polygon key={i} data-drop="" points={fold.points} fill={`url(#${id}drop)`} />
      ))}
    </svg>
  )
}
