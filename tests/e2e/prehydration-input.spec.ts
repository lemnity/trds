import type { Page } from '@playwright/test'

import { PERF_MAIN } from './support/env'
import { expect, readCode, test, uniqueEmail } from './support/fixtures'

/**
 * Введённое до гидратации не теряется. Поля форм отрисованы сервером, и на медленной сети в них
 * печатают (или их заполняет автозаполнение браузера) раньше, чем загрузится JS. React при
 * гидратации DOM не трогает, но первая же перерисовка приводила контролируемое поле к пустому
 * состоянию — почта стиралась, код уходил «никуда» (так плавал вход по коду в auth.spec).
 */

/** Придерживаем JS приложения: HTML уже на экране, React ещё не гидратировал. */
async function delayScripts(page: Page) {
  await page.route('**/_next/static/chunks/**', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 3000))
    await route.continue()
  })
}

const hydrated = (page: Page) =>
  page.evaluate(() => Object.keys(document.body).some((k) => k.startsWith('__reactFiber')))

test('вход: почта, введённая до гидратации, остаётся и получает код', async ({ page }) => {
  await delayScripts(page)
  await page.goto('/login', { waitUntil: 'commit' })
  const field = page.getByLabel('Электронная почта')
  await field.waitFor()
  expect(await hydrated(page)).toBe(false)
  const email = uniqueEmail('early-login')
  await field.fill(email)
  await expect.poll(() => hydrated(page), { timeout: 60_000 }).toBe(true)

  const since = new Date(Date.now() - 1000)
  await page.getByRole('button', { name: 'Получить код' }).click()
  await expect(page.getByText(/Код отправлен на/)).toBeVisible()
  // Письмо ушло именно на введённую до гидратации почту.
  expect(await readCode(page.request, email, since)).toMatch(/^\d{6}$/)
})

test('регистрация: имя, почта и согласие до гидратации остаются', async ({ page }) => {
  await delayScripts(page)
  await page.goto('/register', { waitUntil: 'commit' })
  const emailField = page.getByLabel('Электронная почта')
  await emailField.waitFor()
  expect(await hydrated(page)).toBe(false)
  const email = uniqueEmail('early-register')
  await page.getByLabel('Имя').fill('Ранний Зритель')
  await emailField.fill(email)
  await page.getByText('Согласен на обработку персональных данных').click()
  await expect.poll(() => hydrated(page), { timeout: 60_000 }).toBe(true)

  const since = new Date(Date.now() - 1000)
  await page.getByRole('button', { name: 'Получить код' }).click()
  await expect(page.getByLabel('Код из письма')).toBeVisible()
  expect(await readCode(page.request, email, since)).toMatch(/^\d{6}$/)
})

test('заказ: почта и согласия до гидратации переживают перерисовку формы', async ({ page }) => {
  await delayScripts(page)
  await page.goto(`/checkout/${PERF_MAIN}?tickets=standard:2`, { waitUntil: 'commit' })
  const form = page.getByRole('form', { name: 'Данные покупателя' })
  const emailField = form.getByLabel('Электронная почта')
  await emailField.waitFor()
  expect(await hydrated(page)).toBe(false)
  const email = uniqueEmail('early-checkout')
  await emailField.fill(email)
  await form.getByText('Согласен с правилами продажи и возврата билетов').click()
  await expect.poll(() => hydrated(page), { timeout: 60_000 }).toBe(true)

  // Перерисовка формы после гидратации раньше приводила поля к начальному состоянию.
  await form.getByText(/обработку персональных данных/).click()
  await expect(emailField).toHaveValue(email)
  await expect(form.getByRole('checkbox', { name: /правилами продажи/ })).toBeChecked()
  await expect(form.getByRole('checkbox', { name: /персональных данных/ })).toBeChecked()
})

test('корпоратив: заполненное до гидратации переживает перерисовку формы', async ({ page }) => {
  await delayScripts(page)
  await page.goto('/corporate', { waitUntil: 'commit' })
  const form = page.getByRole('form', { name: 'Заявка на корпоратив' })
  const nameField = form.getByLabel('Имя')
  await nameField.waitFor()
  expect(await hydrated(page)).toBe(false)
  await nameField.fill('Ранний Заказчик')
  await form.getByLabel('Комментарий').fill('Новогодний вечер')
  await expect.poll(() => hydrated(page), { timeout: 60_000 }).toBe(true)

  await form.getByLabel('Гостей').fill('40')
  await expect(nameField).toHaveValue('Ранний Заказчик')
  await expect(form.getByLabel('Комментарий')).toHaveValue('Новогодний вечер')
})
