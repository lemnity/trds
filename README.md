# Театр «Турдус» — сайт и билетная система

Next.js (App Router) + Payload CMS + PostgreSQL, TypeScript, HeroUI v3 + Tailwind CSS v4.

Версии закреплены (`docs/architecture.md` §2): Node.js из `.node-version`, pnpm через corepack (`packageManager`).
Перед изменениями прочитайте правила разработки — `docs/rules.md`.

## Документация

| Документ                                    | О чём                                                         |
| ------------------------------------------- | ------------------------------------------------------------- |
| `docs/rules.md`                             | обязательные правила разработки                               |
| `docs/PRD.md`                               | требования к продукту                                         |
| `docs/architecture.md`                      | архитектура, стек, модель данных, ADR                         |
| `docs/design.md`                            | дизайн-система и UI                                           |
| `docs/tasks.md`                             | задачи и их статусы (источник статусов)                       |
| `docs/memory.md`                            | журнал решений и открытые вопросы                             |
| `docs/plan/`                                | сводный план (`plan-main.md`) и план двух серверов            |
| `docs/runbook.md`                           | эксплуатация: выкладка, бэкапы, мониторинг, инциденты         |
| `docs/admin-guide.md`                       | инструкция сотрудникам театра по админке                      |
| `docs/handover.md`                          | передача проекта театру: доступы, переменные окружения        |
| `docs/launch-checklist.md`                  | чек-лист запуска продаж                                       |
| `src/modules/README.md`                     | доменные модули и правила импорта                             |

## Структура репозитория

```text
src/
  app/
    (frontend)/        публичный сайт и кабинет зрителя (страницы App Router)
    (payload)/         админка и REST/GraphQL Payload (генерируется Payload, вручную не править)
    api/               свои route handlers: оформление заказа, вебхуки банка, вход, кабинет
  components/          React-компоненты сайта по разделам (site, show, checkout, account, …)
  modules/             доменная логика: заказы, остатки, платежи, билеты, возвраты, бонусы, …
  payload/             конфигурация CMS: коллекции, доступы, хуки, эндпоинты и экраны админки
  db/schema/           Drizzle-схемы транзакционных таблиц (commerce_*, accounts_*, wallet_*, …)
  db/migrations/       миграции Payload/Drizzle (применённые не переписываются)
  jobs/                фоновый worker: outbox, сверка платежей и возвратов, сроки хранения
  bin/                 CLI-скрипты (`payload run`) и точка входа контейнера
  lib/                 общие утилиты без доменной логики: env, логи, деньги, rate limit
  styles/              дизайн-токены и тема HeroUI
  assets/              изображения, импортируемые из кода
  payload.config.ts    корневой конфиг Payload
tests/
  unit/                vitest (`pnpm test`); *-pg.test.ts — проверки на PostgreSQL
  e2e/                 Playwright (`pnpm test:e2e`)
tools/boundaries.ts    проверка архитектурных границ импорта (запускается в `pnpm test`)
scripts/               бэкап/восстановление, выкладка, сборка превью для GitHub Pages
docs/                  продуктовая и инженерная документация
public/                статика сайта
.github/workflows/     CI (проверки, e2e, audit), сборка образа, превью на Pages
Dockerfile, docker-compose.yml, Caddyfile   production-окружение
```

## Локальная разработка

```sh
corepack enable
pnpm install
cp .env.example .env   # заполнить PAYLOAD_SECRET и пароль в DATABASE_URL

# PostgreSQL 16 только на 127.0.0.1:5436
docker run -d --name trds-pg -e POSTGRES_USER=trds -e POSTGRES_DB=trds \
  -e POSTGRES_PASSWORD=<пароль из DATABASE_URL> -p 127.0.0.1:5436:5432 \
  -v trds-pg-data:/var/lib/postgresql/data postgres:16.15-alpine

pnpm dev --port 3010   # сайт: http://localhost:3010, админка: /admin, health: /api/health
```

Полезные команды: `pnpm payload migrate` (миграции), `pnpm cms:seed` (демо-контент),
`pnpm generate:types` / `pnpm generate:importmap` (после изменения коллекций или компонентов админки).

## Проверки (как в CI)

```sh
pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm build
```

E2E (Playwright, только Chromium): `pnpm exec playwright install chromium`, затем `pnpm test:e2e`.
Нужен Docker: setup поднимает одноразовый PostgreSQL (`postgres:16.15-alpine`), применяет миграции
и сид, выпускает тестовые сертификаты и запускает `next dev` с учебным банком на свободном порту
в `.next-e2e` (не мешает своему `pnpm dev`). Своя база — `E2E_DATABASE_URL` (имя с `e2e`: схема
стирается); `E2E_KEEP_DB=1` — не удалять контейнер. Отчёт — `playwright-report/`, лог сервера —
`.e2e/next-dev.log`. Подробности — `tests/e2e/global-setup.ts`.

## Production-окружение одной командой

Заполнить в `.env`: `POSTGRES_PASSWORD`, `PAYLOAD_SECRET`, `SITE_DOMAIN` (для production — без `HSTS_MAX_AGE`). Затем:

```sh
docker compose up -d --build
docker compose ps        # app и postgres должны быть healthy
```

Сервисы: `caddy` (HTTPS, единственный с опубликованными портами), `app` (Next.js + Payload), `worker` (фоновые задачи, тот же образ), `postgres` (только во внутренней сети, снаружи недоступен).
Выкладка, бэкапы и восстановление — `docs/runbook.md`.
