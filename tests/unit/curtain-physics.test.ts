import { describe, expect, it } from 'vitest'

import {
  advance,
  createCurtain,
  folds,
  FOLDS,
  isOpen,
  WIDTH,
} from '@/components/site/curtainPhysics'

const run = (seconds: number, onFrame?: (c: ReturnType<typeof createCurtain>) => void) => {
  const c = createCurtain()
  for (let t = 0; t < seconds && !isOpen(c); t += 1 / 60) {
    advance(c, 1 / 60)
    onFrame?.(c)
  }
  return c
}

describe('curtain physics (page loader)', () => {
  it('starts closed: folds cover the whole half of the stage', () => {
    const c = createCurtain()
    expect(c.top[0]).toBe(0)
    expect(c.top.at(-1)).toBe(WIDTH)
    expect(folds(c, 1000)).toHaveLength(FOLDS)
    expect(isOpen(c)).toBe(false)
  })

  it('opens fully off-screen within two seconds', () => {
    const c = run(2)
    expect(isOpen(c)).toBe(true)
    expect(c.t).toBeGreaterThan(1)
    expect(c.t).toBeLessThan(2)
  })

  it('keeps the cloth in order: folds never cross or stretch', () => {
    run(2, (c) => {
      for (const row of [c.top, c.hem]) {
        for (let i = 0; i < row.length - 1; i++) {
          const gap = row[i + 1]! - row[i]!
          expect(gap).toBeGreaterThan(0)
          expect(gap).toBeLessThanOrEqual(WIDTH / FOLDS + 1e-6)
        }
      }
    })
  })

  it('gathers folds at the edge before sliding off, and the hem lags the rail', () => {
    let gathered = false
    let lagged = false
    run(2, (c) => {
      const lead = c.top.at(-1)!
      if (lead > 100 && lead < 400 && c.top[0]! > -1) gathered = true
      if (c.hem.at(-1)! - lead > 30) lagged = true
    })
    expect(gathered).toBe(true)
    expect(lagged).toBe(true)
  })
})
