import { expect, test } from './support/fixtures'

/**
 * Скрипты до первой отрисовки (версия для слабовидящих, закрытая полоса «бета-версия») ставят
 * атрибуты на <html>. Они должны быть вне дерева React: inline-<script> детьми <head> в корневом
 * layout иногда сбивали гидратацию (React 19.2: курсор после <head> возвращался не туда, ~8 %
 * загрузок кабинета) — страница перерисовывалась с нуля и стирала уже введённое в форму.
 */

const LOW_VISION = "localStorage.getItem('turdus:low-vision')"
const BETA_SEEN = "sessionStorage.getItem('turdus:beta-notice-seen')"

test('скрипты до отрисовки — в <head>, срабатывают и не входят в дерево React', async ({
  page,
}) => {
  // Полосу «бета» fixtures уже закрывают в каждом контексте; включаем версию для слабовидящих.
  await page.addInitScript(() => localStorage.setItem('turdus:low-vision', '1'))
  await page.goto('/login')
  // Дожидаемся гидратации: React вешает свои ключи на узлы, которые он ведёт.
  await expect
    .poll(() =>
      page.evaluate(() => Object.keys(document.body).some((k) => k.startsWith('__reactFiber'))),
    )
    .toBe(true)

  const state = await page.evaluate(
    ({ lowVision, betaSeen }) => {
      const inline = [...document.querySelectorAll('script:not([src])')]
      const describe = (needle: string) =>
        inline
          .filter((s) => s.textContent?.includes(needle))
          .map((s) => ({
            parent: s.parentElement?.nodeName,
            reactOwned: Object.keys(s).some((k) => k.startsWith('__reactFiber')),
          }))
      return {
        lowVision: describe(lowVision),
        betaSeen: describe(betaSeen),
        attrs: {
          lowVision: document.documentElement.dataset.lowVision,
          betaSeen: document.documentElement.dataset.betaSeen,
        },
      }
    },
    { lowVision: LOW_VISION, betaSeen: BETA_SEEN },
  )

  // Сработали до гидратации (атрибуты на месте); ровно по одному, в <head>, и не узлы React.
  expect(state.attrs).toEqual({ lowVision: '1', betaSeen: '1' })
  expect(state.lowVision).toEqual([{ parent: 'HEAD', reactOwned: false }])
  expect(state.betaSeen).toEqual([{ parent: 'HEAD', reactOwned: false }])
})
