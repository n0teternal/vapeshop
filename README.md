# Telegram Mini App (frontend + Supabase MVP)

Каркас Telegram Mini App: React + Vite + TypeScript + Tailwind + `react-router-dom`.

## Структура

- `apps/` — frontend и API.
- `supabase/` — схема базы и SQL-обновления.
- `data/imports/` — файлы для разовых импортов, разложенные по дате и источнику.
- `docs/database/` — справочные схемы backend-части.

Сейчас:
- 18+ гейт + выбор доступного города (persist в `localStorage`)
- корзина (persist в `localStorage`)
- `/admin` показывает Telegram WebApp debug (`initData`, `initDataUnsafe`, `platform`, `version`, `colorScheme`)
- каталог: **моки** в dev без Supabase либо **backend API** после входа и подтверждения 18+
- оформление заказа: `apps/api` (Fastify) + запись в Supabase + уведомление в Telegram

## Требования

- Node.js 20+ (проверено на Node 22)
- `pnpm` (если не установлен: `corepack enable` или используйте `npx pnpm ...`)

## Запуск локально

```bash
pnpm i
pnpm dev
```

Откройте `http://localhost:5173`.

Проверка API: `http://localhost:8787/health`.

Если нужно раздельно:

```bash
pnpm dev:web
pnpm dev:api
```

Вне Telegram приложение работает в **DEV MODE**:
- сверху будет плашка `DEV MODE`
- `window.Telegram.WebApp` замокан (без подписи) — только чтобы UI работал

## Deploy API on Railway

- Root Directory: `apps/api`
- Build: `cd ../.. && corepack enable && pnpm install --frozen-lockfile && pnpm -C apps/api build`
- Start: `cd ../.. && pnpm -C apps/api start`
- Healthcheck path: `/health`

Порт берётся из `PORT` (Railway подставляет автоматически). В UI можно указать `8080`.

## Env (web + api)

### Временное отключение города

Владивосток выключен по умолчанию. Его данные, каталог и остатки не удаляются.
Чтобы вернуть город, выставьте `VITE_VVO_ENABLED=true` для web и `VVO_ENABLED=true`
для API, затем задеплойте web и перезапустите API. Для повторного отключения
поставьте оба значения в `false`.

1) Скопируйте `.env.example` → `.env.local` (в корне репозитория):

```bash
copy .env.example .env.local
```

2) Заполните:
- `VITE_SUPABASE_URL` — Project URL для входа в аккаунт сайта
- `VITE_SUPABASE_ANON_KEY` — anon public key для входа в аккаунт сайта
- `VITE_API_BASE_URL` — адрес API; production значение обязательно задаётся в окружении сборки web (Vercel больше не содержит адрес API в `vercel.json`)
- `VITE_TELEGRAM_BOT_URL` — необязательная ссылка на бота для страницы входа в браузере

Для API (backend):
- `SUPABASE_URL` — Project URL (для сервера)
- `SUPABASE_SERVICE_ROLE_KEY` — service role key (только на сервере!)
- `BOT_TOKEN` — токен бота (`TELEGRAM_BOT_TOKEN` пока принимается как переходный alias)
- `WEBAPP_URL` — публичный URL Mini App из настроек Telegram
- `ALLOWED_ORIGINS` — единственный разрешённый production origin; он должен совпадать с origin из `WEBAPP_URL`
- `TELEGRAM_BOT_USERNAME` — username бота без `@` (для генерации реферальной ссылки)
- `TELEGRAM_MINI_APP_SHORT_NAME` — short name Mini App из BotFather `/myapps` (чтобы ссылка открывала mini app сразу: `https://t.me/<bot>/<app>?startapp=...`)
- `TELEGRAM_WEBHOOK_SECRET` — secret token для Telegram webhook (заголовок `x-telegram-bot-api-secret-token`)
- `PUBLIC_WEBHOOK_URL` — публичный URL вебхука (например `https://your-domain.com/api/telegram/webhook`)
- `TELEGRAM_CHAT_ID_OWNER` — чат по умолчанию (fallback); можно указать несколько chat_id через `;` или `,`
- `TELEGRAM_CHAT_ID_VVO` — чат для VVO; можно указать несколько chat_id через `;` или `,`
- `TELEGRAM_CHAT_ID_BLG` — чат для BLG; можно указать несколько chat_id через `;` или `,`
- Рефералка фиксирована правилами программы: другу — персональные 10% на первый заказ, пригласившему — 200 баллов после первого успешно завершённого заказа друга.
- `REFERRAL_POINTS_MAX_SPEND_PERCENT` — максимум корзины, который можно оплатить баллами (default `50`)
- `LOYALTY_TIMEZONE` — часовой пояс ежедневной проверки сгорания (default `Asia/Vladivostok`)
- `LOYALTY_CRON_SECRET` — секрет для защищённого запуска ежедневной проверки сгорания
- `PRODUCT_IMAGES_BASE_URL` — базовый публичный URL для картинок товаров (рекомендуется Supabase Storage URL)
- `TRUST_PROXY` — `true` за Railway/Cloudflare reverse proxy, `false` при прямом доступе к API

Если Supabase не настроен в dev, каталог продолжит работать на моках и покажет предупреждение.

## Supabase: как создать проект и применить SQL

1) Создайте проект в Supabase.
2) Dashboard → **Settings** → **API**:
   - возьмите **Project URL**
   - возьмите **Project API keys → anon public**
3) Dashboard → **SQL Editor**:
   - выполните `supabase/schema.sql`
   - затем выполните `supabase/seed.sql`

Для уже созданной базы также выполните `supabase/alter_catalog_access_hardening.sql`.
Он закрывает прямое чтение каталога через Supabase REST API для ролей `anon` и `authenticated`; приложение получает каталог через backend после проверки сессии.

Если после применения SQL в приложении видите ошибку вида **PGRST205 / schema cache** (“Could not find the table 'public.cities' in the schema cache”):
1) Убедитесь, что вы заполнили `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` именно от **того же** Supabase проекта, куда применяли SQL.
2) В Supabase Dashboard → **SQL Editor** выполните:

```sql
notify pgrst, 'reload schema';
```

Также проверьте Dashboard → **Settings → API → Exposed schemas**: должен быть включён `public`.

Важно: RLS включён на всех таблицах. Каталог, остатки, заказы и пользовательские данные недоступны через Supabase REST API для ролей `anon` и `authenticated`; backend читает каталог с service-role ключом только после проверки входа.

## Supabase: ALTER для Telegram уведомлений

Чтобы бот мог редактировать сообщение и менять статус заказа по кнопкам, сервер сохраняет `chat_id` и `message_id` в `orders`.

Dashboard → **SQL Editor** → выполните:
- `supabase/alter_orders_notify.sql`

## Supabase: ALTER для рефералки и баллов

Dashboard → **SQL Editor** → выполните:
- SQL рефералок (profiles/referrals/coupons + поля в orders)
- `supabase/alter_referrals_loyalty.sql` (ledger баллов + индексы + `tg_username`)
- `supabase/alter_loyalty_program.sql` (кэшбек 3/5/7%, баланс и атомарные операции)
- `supabase/alter_loyalty_monthly_tiers.sql` (скользящие 30 дней для уровней и удержание статуса заказом раз в 60 дней)
- `supabase/alter_loyalty_expiry_function_fix.sql` (исправление функции автоматического сгорания баллов и статуса)
- `supabase/alter_loyalty_point_lots.sql` (30-дневный срок каждой партии баллов и списание сначала ближайших к сгоранию)
- `supabase/alter_referral_reactivation.sql` (персональные 10% для друга, +200 пригласившему и ежедневная реактивация через 30 дней)
- `supabase/alter_promo_products.sql` (admin-only промо-товары по городам: старая/новая цена)
- `supabase/alter_promotion_rules.sql` (правила автоматических скидок и типы акций)
- `supabase/alter_staff_inventory.sql` (остатки сотрудников и движения продаж)
- `supabase/alter_order_inventory_reservations.sql` (безопасное резервирование и возврат конечных остатков)
- `supabase/alter_order_request_idempotency.sql` (безопасный повтор отправки заказа без создания дубля)
- `supabase/alter_order_completion_inventory.sql` (завершение заказа с учётом уже зарезервированного остатка)
- `supabase/alter_inventory_integrity.sql` (обязательный остаток у выбранного продавца, атомарная отмена и выдача товара; безопасно досчитывает подтверждённые старые продажи без резерва)
- `supabase/alter_delivery_distance_pricing.sql` (исправляет границы тарифов доставки BLG: >3 км — 200 ₽, >5 км — 250 ₽)
- `supabase/alter_customer_sms_auth.sql` (базовая подготовка профилей аккаунтов сайта)
- `supabase/alter_customer_password_auth.sql` (базовая подготовка аккаунтов сайта; старые email-аккаунты сохраняются)
- `supabase/alter_customer_profile_rpc_ambiguity_fix.sql` (обязательное исправление ошибки `tg_user_id is ambiguous` в авторизации сайта)
- `supabase/alter_product_recommendations.sql` (популярные и персональные рекомендации по успешным заказам)
- `supabase/alter_product_analytics.sql` (DAU/воронка Mini App и редкая оценка оформления после заказа)
- `supabase/alter_referral_analytics.sql` (события воронки рефералки)
- `supabase/alter_referral_cta_analytics.sql` (клик по большой карточке «Пригласить друга» на главной)
- `supabase/alter_promo_codes_hardening.sql` (минимальная сумма заказа и атомарная проверка лимита/срока промокодов)

Перед деплоем API с повторной отправкой оформления обязательно выполните
`supabase/alter_order_request_idempotency.sql`.

## Вход на сайте по номеру телефона и паролю

Telegram-вход продолжает работать как раньше. В обычном браузере приложение
сначала показывает страницу входа. После входа по номеру телефона и паролю
каталог и личные данные доступны через проверенную сервером Supabase-сессию.
Без входа браузер не загружает каталог или пользовательские данные. Сессия
сохраняется только в этом браузере; кнопка «Выйти» удаляет её и очищает черновик заказа.

Новые аккаунты не требуют SMS или email-подтверждения. Email остаётся входом
только для людей, которые уже зарегистрировались через email раньше: его можно
ввести в то же поле вместо номера.

Перед публикацией сайта в Supabase Dashboard → **Authentication → Sign In /
Providers → Email** включите Email provider и отключите **Confirm email**. Тогда
письма и SMTP-сервис не нужны: для номерных аккаунтов API создаёт подтверждённый
технический адрес внутри Supabase, который клиенту не показывается. Фронт
использует `VITE_SUPABASE_URL` и `VITE_SUPABASE_ANON_KEY`, а API проверяет
access token своим service-role ключом.

В production задайте `WEBAPP_URL` и добавьте его origin в `ALLOWED_ORIGINS`.
Браузер передаёт `Authorization: Bearer …` в API. Не добавляйте service-role
ключ во фронтенд.

## Базовая защита API

API ограничивает частоту запросов в памяти процесса: отдельные лимиты действуют
для оформления заказа, дорогих запросов (геокодер и image proxy), админских
изменений и Telegram webhook. Также включены лимит JSON-body в 1 МБ, таймауты,
безопасные HTTP-заголовки, строгий CORS в production и скрытие внутренних ошибок
сервера из ответов.

Telegram webhook принимает update только с точным
`x-telegram-bot-api-secret-token`. После деплоя приложение само синхронизирует
webhook с `TELEGRAM_WEBHOOK_SECRET`; если бот не отвечает после смены секрета,
перезапустите API или выполните настройку webhook ещё раз.

Для Railway/Render/Cloudflare оставьте `TRUST_PROXY=true`: Fastify будет брать IP
посетителя из `X-Forwarded-For`, а исходный протокол из `X-Forwarded-Proto`.
Для сервера, доступного напрямую из интернета, задайте `TRUST_PROXY=false`, чтобы
клиент не мог подменить эти заголовки. Это защита приложения, а не замена защиты
от большого DDoS: перед production-доменом всё равно стоит включить Cloudflare.

## Рекомендации в каталоге

Рекомендованные товары поднимаются в начало обычной ленты каталога — без
отдельной витрины. Используются только заказы со статусом `done` и только
активные товары, которые есть в наличии в выбранном городе:

- до 5 успешных заказов клиента — вся лента ранжируется по количеству успешных
  продаж;
- начиная с 5-го успешного заказа — каждый товар получает общий балл: 60% от
  повторных покупок и любимых категорий клиента, 40% от популярности по магазину;
- новинки без продаж из категорий «Жидкости», «Одноразки», `Pod` и «Картриджи»
  получают аккуратные тестовые места: максимум три товара за первые 21 день,
  после 4-го, 11-го и 20-го ранжированного товара. Табак, прочее и аксессуары
  туда не попадают; для постоянного клиента новинка его любимой категории идёт
  раньше остальных;
- все остальные товары без сигналов не пропадают и сохраняют обычный порядок
  каталога после ранжированных.

Рейтинг считается на сервере: браузер не получает историю заказов или числа
продаж. Фильтр только сужает эту же умную ленту; поиск и выбранная сортировка
сохраняют свой порядок, чтобы не мешать осознанному выбору.

После установки исправления остатков можно запустить `supabase/audit_inventory_integrity.sql`.
Это только диагностические `SELECT`: они покажут уже накопленные расхождения,
но ничего не меняют сами.

## Ежедневная проверка лояльности

Настройте Railway Cron (или другой планировщик) на 12:00 `Asia/Vladivostok` одним из способов:

- запрос `POST /api/internal/loyalty/retention` с заголовком `Authorization: Bearer <LOYALTY_CRON_SECRET>`;
- отдельная cron-команда `pnpm -C apps/api loyalty:retention` в окружении с теми же переменными API.

Задача отправляет напоминания за 15 и за 1 день, а в день истечения технически обнуляет баланс и статус. Одновременно она раз в сутки находит клиентов ровно через 30 дней после последней успешной покупки и отправляет им персональные 10% на 3 дня. Повторный запуск безопасен: уведомления, скидки и сгорание не дублируются.

## Storage (product images)

1) Dashboard → **Storage** → **Create bucket**:
   - name: `product-images`
   - Public: `true`
2) Для backend задайте `PRODUCT_IMAGES_BASE_URL`, например:

`https://<project-ref>.supabase.co/storage/v1/object/public/product-images/items`

3) Загружайте файлы через админку — API будет писать их в Storage (переживают redeploy).
4) (опционально) Обновите `products.image_url` на публичные URL вида:

`https://<project-ref>.supabase.co/storage/v1/object/public/product-images/<path>`

Важно: локальная папка `apps/api/static/items` не является надёжным хранилищем в Railway (после redeploy может очиститься).

## Админка (backend only)

Все админ-операции выполняются **только через backend** (`apps/api`) с проверкой Telegram `initData` или подтверждённой сессии аккаунта сайта и allowlist в таблице `admins`.

В dev CORS открыт для локальной разработки. В production `ALLOWED_ORIGINS` должен
содержать ровно origin из `WEBAPP_URL`.

### Как добавить админа

Supabase Dashboard → Table editor → `admins` → Insert row:
- `tg_user_id`: ваш Telegram user id
- `role`: `owner` или `manager` (любая строка)

### DEV режим админки (опционально)

Чтобы тестировать админку в обычном браузере вне Telegram:
1) В `.env.local` задайте `DEV_ADMIN_TG_USER_ID=<ваш tg id>`
2) Добавьте себя в таблицу `admins` (как выше)
3) Запустите `pnpm dev` и откройте `/admin`

Фронт в dev будет автоматически слать заголовок `x-dev-admin: 1` если нет Telegram initData.
В production этот обход не работает.

## Роуты

- `/` — после входа каталог (18+ → город → список товаров); гостям — страница входа и запуска Telegram-бота
- `/cart` — корзина
- `/admin` — debug Telegram WebApp

## Как открыть в Telegram

Telegram Mini App требует публичный **HTTPS** URL.

Варианты:
- задеплоить (Vercel/Netlify/Cloudflare Pages/любая статика с SPA rewrite)
- или поднять туннель на локальный `5173` (ngrok/cloudflared и т.п.)

Дальше:
1) В BotFather создайте/настройте Mini App и укажите URL.
2) Откройте мини-апп в Telegram.
3) Перейдите на `/admin` — там должны появиться реальные значения `initData` / `initDataUnsafe`.

## Telegram webhook (кнопки статуса в чате)

Уведомление о заказе приходит с inline-кнопками:
- `✅ Готово` → `done`

Чтобы это работало, нужно настроить webhook бота.

1) Заполните в `.env.local`:
- `PUBLIC_WEBHOOK_URL` (должен быть HTTPS и указывать на `.../api/telegram/webhook`)
- `TELEGRAM_WEBHOOK_SECRET` (любой длинный секрет)

2) Установите webhook (пример через curl):

```bash
curl -X POST "https://api.telegram.org/bot$BOT_TOKEN/setWebhook" \
  -d "url=$PUBLIC_WEBHOOK_URL" \
  -d "secret_token=$TELEGRAM_WEBHOOK_SECRET"
```

Для локальной разработки используйте ngrok/cloudflared и ставьте `PUBLIC_WEBHOOK_URL` на публичный туннель.

## Что проверить руками (чеклист)

- `/`: 18+ гейт, сохранение `isAdultConfirmed` в `localStorage`
- `/`: выбор города VVO/BLG, сохранение `city` в `localStorage`
- `/`: если Supabase env задан — загрузка товаров из БД, “в наличии” = `inventory.in_stock`, цена = `price_override ?? base_price`
- `/`: если Supabase env НЕ задан — работает мок-каталог + видно предупреждение
- `/cart`: +/- qty, итог, “Оформить” → POST в API (`/api/order`)
- `/admin`: в Telegram — реальные данные, вне Telegram — DEV MODE + мок
- Telegram чат: после заказа сообщение с кнопками, нажатия меняют статус и редактируют сообщение


NO LOL NO LOL LOL

LOL
