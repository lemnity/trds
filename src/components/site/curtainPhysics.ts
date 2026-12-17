/**
 * Физика кулисы для заставки (PageLoader). Кулиса — ткань на штанге: FOLDS складок между
 * FOLDS + 1 узлами. Координаты — в единицах viewBox кулисы (ширина WIDTH): 0 — внешний край
 * сцены, WIDTH — середина, где сходятся кулисы (правая — зеркальная копия левой).
 *
 * Верхний ряд узлов висит на штанге: передний край тянет «рука» (пружина к цели, которая плавно
 * уезжает за край экрана), остальные узлы катятся по штанге с трением. Ткань не растягивается
 * (расстояние между узлами ≤ REST), сжимается упруго и не плотнее MIN_GAP — складки собираются
 * от середины к краю и уезжают пачкой. Нижний ряд (подол) привязан к верхнему пружиной с малым
 * затуханием: низ отстаёт при разгоне и раскачивается, когда кулиса тормозит.
 */

export const FOLDS = 10
export const WIDTH = 1000
const REST = WIDTH / FOLDS
/** Плотно собранная складка. */
const MIN_GAP = REST * 0.1
/** Куда передний край уезжает в конце: пачка складок целиком за краем экрана. */
const END = -70

/** Как тянут край: медленный старт, разгон, торможение. */
export const PULL_S = 1.6
/** Пружина «руки» на переднем крае. */
const HAND_K = 260
const HAND_C = 2 * Math.sqrt(HAND_K) * 0.72
/** Упругость ткани на сжатие и трение узлов о штангу. */
const CLOTH_K = 40
const RAIL_C = 9
/** Подол: пружина к верхнему узлу со слабым затуханием — раскачивание. */
const HEM_K = 34
const HEM_C = 2 * Math.sqrt(HEM_K) * 0.45

const STEP = 1 / 240

export type Curtain = {
  /** Секунды с начала открытия. */
  t: number
  top: number[]
  topV: number[]
  hem: number[]
  hemV: number[]
}

export function createCurtain(): Curtain {
  const rest = Array.from({ length: FOLDS + 1 }, (_, i) => i * REST)
  return {
    t: 0,
    top: [...rest],
    topV: rest.map(() => 0),
    hem: [...rest],
    hemV: rest.map(() => 0),
  }
}

const easeInOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2)

/** Где сейчас «рука», тянущая передний край. */
export const handAt = (t: number) => WIDTH + (END - WIDTH) * easeInOut(Math.min(1, t / PULL_S))

/** Ткань не растягивается и не сжимается плотнее MIN_GAP (проход от переднего края). */
function constrain(x: number[], v: number[]) {
  for (let i = x.length - 2; i >= 0; i--) {
    const gap = x[i + 1]! - x[i]!
    if (gap < MIN_GAP) {
      x[i] = x[i + 1]! - MIN_GAP
      v[i] = Math.min(v[i]!, v[i + 1]!)
    } else if (gap > REST) {
      x[i] = x[i + 1]! - REST
      v[i] = Math.max(v[i]!, v[i + 1]!)
    }
  }
}

function substep(c: Curtain, dt: number) {
  const n = c.top.length
  const last = n - 1
  const force = new Array<number>(n).fill(0)
  // Сжатая складка расталкивает соседние узлы.
  for (let i = 0; i < last; i++) {
    const squeeze = REST - (c.top[i + 1]! - c.top[i]!)
    if (squeeze > 0) {
      force[i]! -= CLOTH_K * squeeze
      force[i + 1]! += CLOTH_K * squeeze
    }
  }
  for (let i = 0; i < n; i++) {
    const drive =
      i === last ? HAND_K * (handAt(c.t) - c.top[i]!) - HAND_C * c.topV[i]! : -RAIL_C * c.topV[i]!
    c.topV[i]! += (force[i]! + drive) * dt
    c.top[i]! += c.topV[i]! * dt
  }
  constrain(c.top, c.topV)
  for (let i = 0; i < n; i++) {
    c.hemV[i]! += (HEM_K * (c.top[i]! - c.hem[i]!) - HEM_C * (c.hemV[i]! - c.topV[i]!)) * dt
    c.hem[i]! += c.hemV[i]! * dt
  }
  constrain(c.hem, c.hemV)
  c.t += dt
}

/** Продвинуть кулису на dt секунд (мелкими шагами — для устойчивости). */
export function advance(c: Curtain, dt: number) {
  let left = Math.min(dt, 0.05)
  while (left > 1e-9) {
    const h = Math.min(STEP, left)
    substep(c, h)
    left -= h
  }
}

/** Кулиса целиком ушла за край экрана. */
export const isOpen = (c: Curtain) => Math.max(...c.top, ...c.hem) < 0

/**
 * Складки для отрисовки: четырёхугольник между соседними узлами (верх — штанга, низ — подол)
 * и насколько складка сжата (0 — расправлена, 1 — собрана).
 */
export function folds(c: Curtain, height: number) {
  return Array.from({ length: FOLDS }, (_, i) => {
    const [a, b, ha, hb] = [c.top[i]!, c.top[i + 1]!, c.hem[i]!, c.hem[i + 1]!]
    return {
      points: `${a.toFixed(1)},0 ${b.toFixed(1)},0 ${hb.toFixed(1)},${height} ${ha.toFixed(1)},${height}`,
      squeeze: Math.max(0, 1 - (b - a) / REST),
    }
  })
}
