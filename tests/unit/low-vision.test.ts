import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { BETA_SEEN_KEY, betaSeenScript } from '../../src/components/site/betaSeen'
import { LOW_VISION_KEY, lowVisionScript } from '../../src/components/site/lowVision'

const notClientModule = (file: string) =>
  expect(readFileSync(file, 'utf8')).not.toMatch(/^['"]use client['"]/m)

describe('boot scripts (до первой отрисовки)', () => {
  it('take keys from server-safe modules, not from client components', () => {
    // Экспорт из 'use client'-модуля на сервере — client reference: во встроенный скрипт
    // попадал текст функции вместо ключа (SyntaxError на каждой странице).
    notClientModule('src/components/site/lowVision.ts')
    notClientModule('src/components/site/betaSeen.ts')
    expect(lowVisionScript).toBe(
      `try{if(localStorage.getItem('${LOW_VISION_KEY}')==='1')document.documentElement.dataset.lowVision='1'}catch(e){}`,
    )
    expect(betaSeenScript).toBe(
      `try{if(sessionStorage.getItem('${BETA_SEEN_KEY}'))document.documentElement.dataset.betaSeen='1'}catch(e){}`,
    )
  })

  it('are inserted by BootScript outside the React tree, not as <head> children of the layout', () => {
    // <script> детьми <head> в корневом layout иногда сбивали гидратацию (tests/e2e/boot-scripts).
    const layout = readFileSync('src/app/(frontend)/layout.tsx', 'utf8')
    expect(layout).toMatch(/<BootScript \/>/)
    expect(layout).not.toMatch(/<script\b/)
    const boot = readFileSync('src/components/site/BootScript.tsx', 'utf8')
    expect(boot).toMatch(/useServerInsertedHTML/)
    expect(boot).toMatch(/lowVisionScript \+ betaSeenScript/)
  })
})
