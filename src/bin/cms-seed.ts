import config from '@payload-config'
import { getPayload } from 'payload'

import { seedCms } from '@/payload/seed'

/**
 * Наполнение пустой CMS демо-набором (реальные данные с teatrturdus.ru) — T-021…T-026:
 *
 *   pnpm -s cms:seed
 *
 * Идемпотентно: повторный запуск обновляет те же записи. Перед запуском на staging/production
 * схема должна быть применена миграциями (`pnpm payload migrate`).
 *
 *   pnpm -s cms:seed only-new
 *
 * Только добавляет недостающее (новые спектакли, показы, площадки, люди), существующие записи
 * не меняет — для рабочей CMS, где редакторы уже правили контент.
 *
 * Именно `only-new`, без дефисов: `payload run` разбирает аргументы minimist'ом и передаёт
 * скрипту только позиционные — флаг `--only-new` до process.argv не доходит (01.12.2026 так
 * на сервере прошёл полный seed поверх правок редакторов; откатили из бэкапа).
 */
const onlyNew = process.argv.slice(2).includes('only-new')
process.stdout.write(`cms.seed.mode ${onlyNew ? 'only-new' : 'overwrite'}\n`)
const payload = await getPayload({ config })
const report = await seedCms(payload, {
  root: process.cwd(),
  onlyNew,
  log: (line) => process.stdout.write(`cms.seed ${line}\n`),
})
process.stdout.write(`cms.seed.done ${JSON.stringify(report)}\n`)
process.exit(0)
