# Чек-лист: переезд сайта на домен teatrturdus.ru

Отмечайте пункт `[x]`, когда он выполнен и проверен. Порядок важен: этапы идут сверху вниз.
Сервер: `129.101.95.94` (REG.RU), код в `/opt/trds`, выкладка — раздел 9 в [runbook](runbook.md).

**Готово: 46 из 81 (57 %)** · этап 0 — 3/5, этап 1 — 12/12, этап 2 — 4/7, этап 4 — 15/17, этап 5 — 3/3, этап 6 — 9/15 · обновлено 19.12.2026

---

## Этап 0. Решения театра (до любых правок)

- [x] Куда ведёт запасная кнопка «Купить билеты», когда продажа не открыта — **решено 17.12:** показы с виджетом открывают его в окне, как сейчас; без виджета — Telegram театра
- [x] Что делать с пунктами «пока на старом сайте» — **решено 17.12:** перенести курсы на свои страницы
- [ ] Когда отключать тариф Tilda — **не раньше, чем перенесены картинки** (этап 1, п. 3)
- [x] Оставлять ли окно «Бета-версия» и ярлык «Техподдержка» после запуска — **решено 17.12:** пока оставить
- [ ] Почтовый адрес отправителя писем (например, `bilety@teatrturdus.ru`)

## Этап 1. Правки в коде (ветка → PR → main)

- [x] **www → основной домен.** В `Caddyfile` добавить блок:
      `www.{$SITE_DOMAIN} { redir https://{$SITE_DOMAIN}{uri} permanent }`
- [x] **Ссылки на старый сайт.** Заменить `https://teatrturdus.ru/${slug}` по решению этапа 0:
  - [x] `src/app/(frontend)/shows/[slug]/page.tsx:82` — ссылка убрана, остаётся Telegram
  - [x] `src/app/(frontend)/checkout/[performanceId]/page.tsx:69` — вместо ссылки Telegram
  - [x] Курсы школы — свои страницы `/school/kids`, `/school/kids-speech`, `/school/speech`, `/school/student-theatre` (тексты, расписание, цены, фото со старого сайта); старые адреса ведут туда 301 (`src/lib/legacy-redirects.ts`)
- [x] **Картинки с Tilda.** Перенести с `static.tildacdn.com` на свой сервер
  - [x] Код: 112 картинок в `public/legacy/` (webp), ссылки в `demo-data.ts` и `content/index.ts` заменены; seed загружает их в «Медиа»
  - [x] Скрипт для рабочей CMS: `pnpm -s cms:legacy-images` (отчёт) / `apply` (перенос) — проверен на копии базы, черновики сохраняет. Запуск на сервере — этап 4
- [x] **Worker.** В `docker-compose.yml:126` значение по умолчанию `WORKER_TICK_MS` → `20000` (сейчас 5 мин — письма с билетами опаздывают)
- [x] (по решению этапа 0) убрать окно «Бета-версия» — не нужно, решено оставить
- [x] `pnpm typecheck && pnpm lint && pnpm test && pnpm build` — всё зелёное (17.12: 861 тест, сборка ок)
- [x] PR смержен в `main` (#1, 17.12.2026; CI зелёный: verify, audit, e2e, docker)

## Этап 2. Подготовка DNS (можно заранее, сайт ещё старый)

- [ ] Снизить TTL записей `@` и `www` до 300 за сутки до переезда (17.12: оба 86400, A → 185.215.4.10 — Tilda; DNS в REG.RU, ns1/ns2.reg.ru)
- [ ] Почтовые записи (раздел 10 runbook) — проверено 17.12 у ns1.reg.ru:
  - [x] `mail` A → `129.101.95.94`
  - [x] SPF (`v=spf1 ip4:129.101.95.94 ~all`)
  - [x] DKIM (`mail._domainkey`) — сверить ключ с rspamd на сервере
  - [x] DMARC (`p=none`)
  - [ ] PTR (обратная запись — через поддержку REG.RU): **нет**, `129.101.95.94` → NXDOMAIN; нужно `mail.teatrturdus.ru`

## Этап 3. Сборка образа под домен

- [ ] GitHub → Settings → Variables: `SITE_DOMAIN=teatrturdus.ru` (без `https://`)
- [ ] Там же: `NEXT_PUBLIC_YANDEX_VERIFICATION`, `NEXT_PUBLIC_GOOGLE_VERIFICATION`, `NEXT_PUBLIC_YM_ID`
- [ ] Запустить сборку образа (workflow `image.yml`), дождаться успеха

## Этап 4. Сервер (окно переезда)

- [x] **Бэкап перед началом:** внеплановая копия (раздел 6 runbook) + `pg_dump` в `/root/manual-backups/` — 17.12: `before-deploy-sha-c2e9bce-20261217T155909Z.sql.gz` и архив кода `opt-trds-before-c2e9bce-20261217T155010Z.tgz`; 19.12 перед переключением: `before-domain-switch-20261219T081015Z.sql.gz`, `.env.bak-20261219T081015Z`
- [x] Удалить временные файлы: `/opt/trds/docker-compose.override.yml` и `/opt/trds/Caddyfile.server` — 19.12: переименованы в `*.disabled-20261219T081015Z`
- [x] `/opt/trds/.env`:
  - [x] `SITE_DOMAIN=teatrturdus.ru` (и переменная репозитория в GitHub — 19.12)
  - [x] `HSTS_MAX_AGE=300` (через неделю без проблем — убрать, станет год)
  - [ ] `YANDEX_REDIRECT_URI=https://teatrturdus.ru/api/auth/yandex/callback` — 19.12: вход через Яндекс на сервере не настроен (нет `YANDEX_CLIENT_ID/SECRET`), нужен только если его включать
  - [x] `SUPERADMIN_CODE=` — пустой; `SUPERADMIN_PASSWORD` — **решено 17.12:** оставить заданным (вход по паролю нужен), почта и `EMAIL_FROM` — как есть
  - [x] `WORKER_TICK_MS=20000` (если этап 1 ещё не выкачен) — 17.12: в .env нет, работает значение по умолчанию 20000
  - [x] `EMAIL_PROVIDER=smtp`, `SMTP_*`, `EMAIL_FROM` на `@teatrturdus.ru` (после записей этапа 2) — уже так
  - [x] `PAYMENT_PROVIDER` — не трогать, пока сбор не утверждён (см. этап 7)
- [ ] oauth.yandex.ru: добавить Callback URL `https://teatrturdus.ru/api/auth/yandex/callback`
- [x] Выложить новый образ (`deploy.sh`, раздел 9 runbook) — 17.12: файлы `/opt/trds` из `main`, работает `sha-c2e9bce` (адрес sslip.io); 19.12 после смены `SITE_DOMAIN` — пересобран и выложен `sha-33bc98f`
- [x] Права на том медиа: `chown` на пользователя `nextjs` (иначе загрузки падают с EACCES) — 17.12: владелец уже 1001 (nextjs)
- [x] **Картинки Tilda → «Медиа» в рабочей CMS** (после бэкапа и выкладки нового образа):
  - [x] отчёт: `docker compose run --rm -T -v trds_media:/app/media migrate pnpm -s cms:legacy-images` — сколько записей и адресов (17.12: `"docs":0,"urls":0` — в базе ссылок на Tilda уже нет)
  - [x] перенос: то же с `apply`; в конце строка `done` с `"failed":0` — не понадобился
  - [x] повторный отчёт пустой (`"docs":0`); снова `chown` тома медиа на `nextjs`

## Этап 5. Переключение DNS

- [x] A-запись `@` → `129.101.95.94`
- [x] A-запись `www` → `129.101.95.94`
- [x] Порты 80/443 открыты (ufw) — нужны для выпуска сертификата

## Этап 6. Проверка после переключения

- [x] `https://teatrturdus.ru` открывается, сертификат валидный (Let's Encrypt, до 19.03.2027)
- [x] `http://teatrturdus.ru` → редирект на https
- [x] `https://www.teatrturdus.ru` → редирект на `https://teatrturdus.ru`
- [x] `https://teatrturdus.ru/api/health` → `"status":"ok"` (database, worker, backup)
- [x] Нет `noindex`: `curl -sI https://teatrturdus.ru | grep -i robots` — пусто
- [x] `https://teatrturdus.ru/robots.txt` — не `Disallow: /`, ссылка на sitemap с правильным доменом
- [x] `https://teatrturdus.ru/sitemap.xml` — адреса на `teatrturdus.ru`, не sslip
- [x] В коде страницы `canonical` и `og:url` — `https://teatrturdus.ru/...` — canonical и og:image верные; тега `og:url` на сайте нет (не блокирует, см. этап 8)
- [x] Старые адреса Tilda отдают 301 на новые страницы (выборочно 3–4 адреса)
- [ ] Почта: регистрация с кодом — письмо пришло, не в спаме (mail.ru, Яндекс, Gmail)
- [ ] Вход через Яндекс работает
- [ ] Вход в админку `/admin` с кодом из приложения
- [ ] Загрузка картинки в «Медиа» работает
- [ ] Виджет Ticketscloud открывается на странице спектакля, покупка проходит
- [ ] Картинки на главной, в афише и в превью ссылки (Telegram/VK) показываются

## Этап 7. Уборка и запуск продаж на сайте

- [ ] CMS: снять с публикации «Спектакль тест 1»
- [ ] CMS: удалить категорию билетов «Тест оплаты» (показ `crime-punishment-1123`)
- [ ] Яндекс Вебмастер: добавить сайт, подтвердить, оформить переезд, отправить sitemap
- [ ] Google Search Console: добавить сайт, отправить sitemap
- [ ] Яндекс Бизнес и 2ГИС: ссылка на сайт в карточке театра
- [ ] Через неделю без проблем: убрать `HSTS_MAX_AGE` из `.env` (станет год), перезапустить caddy
- [ ] Отключить тариф Tilda (только после переноса картинок и проверки, что на сайте нет `tildacdn.com`)

**Продажа билетов на самом сайте** (отдельно, когда театр будет готов):

- [ ] Театр утвердил сервисный сбор (сейчас заглушка 200 ₽) и параметры чека (T-001/T-002)
- [ ] `src/modules/checkout/fees.ts:6` — реальная сумма и `placeholder: false`; цены типов билетов в CMS без признака заглушки
- [ ] Боевой терминал Т-Банка в `.env` (`TBANK_TERMINAL_KEY` не `…DEMO`, `TBANK_PASSWORD`)
- [ ] Тестовая покупка реальной картой на минимальную сумму → письмо с билетом → возврат

## Этап 8. Первые дни после запуска (не блокирует)

- [ ] CSP: добавить `script-src` (с nonce для сайта, мягче для `/admin`)
- [ ] Лимит размера загрузки видео в `/api/media` (например, 500 МБ) и контроль места на диске
- [ ] Внешняя копия бэкапов (`BACKUP_OFFSITE_TARGET` — сейчас заглушка)
- [ ] Алерт `ALERT_OUTBOX_STUCK` подключён к реальному каналу (Telegram/почта)
- [ ] Согласие на ПД записывать до отправки кода регистрации (`src/app/api/auth/email-code/request/route.ts`)
- [ ] Логировать ошибки сверки оплаты вместо тихого `pending` (`src/modules/orders/purchase.ts:~669`, `service.ts:639`)
- [ ] `favicon.ico` и `manifest.ts`; заголовок для страницы 404
- [ ] Тег `og:url` на страницах (сейчас только canonical)
