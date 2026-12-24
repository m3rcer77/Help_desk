# University Help Desk

Система заявок в службу поддержки университета: студенты создают обращения, сотрудники их обрабатывают, администратор управляет пользователями и категориями.

**Стек:** React + TypeScript + Vite · Node.js + Express + Prisma · PostgreSQL · Docker + nginx.

## Быстрый старт (Docker)

```bash
./setup.sh                 # создаёт .env со случайными секретами и печатает пароли
docker compose up --build
```

Откройте http://localhost:8000. Если нет `openssl` (Windows) — скопируйте `.env.example` в `.env` и заполните пустые поля вручную (пароли без спецсимволов).

| Что | Адрес |
|---|---|
| Приложение | http://localhost:8000 |
| Swagger (документация API) | http://localhost:8000/api-docs |
| API напрямую (только с этого компьютера) | http://localhost:5000/api |

Аккаунты после первого запуска: администратор берётся из `ADMIN_EMAIL` / `ADMIN_PASSWORD` в `.env`; при `SEED_DEMO=true` создаются `staff@university.ru` и `student@university.ru` (пароль — `DEMO_PASSWORD`). Студенты регистрируются сами, остальные роли выдаёт администратор на странице «Пользователи». В реальной эксплуатации поставьте `SEED_DEMO=false`.

## Роли и жизненный цикл заявки

`Новая → В работе → Решена → Закрыта`

- **Студент**: создаёт заявки, видит только свои, комментирует, прикрепляет файлы; когда заявка «Решена» — подтверждает закрытие или возвращает в работу.
- **Сотрудник**: видит все заявки, берёт в работу (становится исполнителем), назначает исполнителей, отмечает решёнными.
- **Администратор**: всё то же, плюс пользователи и роли, категории, статистика.

Права проверяются на сервере (`allowedTransitions` приходит вместе с заявкой), интерфейс только отображает доступные действия.

## Разработка без Docker

```bash
docker compose up postgres -d                       # только база (порт 127.0.0.1:5432)

cd university-help-desk-backend
cp .env.example .env                                # заполните DATABASE_URL, JWT_SECRET, ADMIN_*
npm install
npx prisma migrate deploy && npm run build && npm run seed
npm run dev                                         # API на :5000

cd ../university-help-desk-frontend
npm install
npm run dev                                         # :5173, запросы /api проксируются на :5000
```

## Проверка

```bash
set -a; source .env; set +a
STAFF_EMAIL=staff@university.ru STAFF_PASSWORD="$DEMO_PASSWORD" node tests/smoke.mjs
```

Скрипт проходит по API: права ролей, переходы статусов, изоляцию студентов, загрузку файлов и устойчивость к некорректным данным. Тот же сценарий запускает GitHub Actions (`.github/workflows/ci.yml`: сборка бэкенда и фронтенда + e2e в Docker).

## Структура

```
university-help-desk-backend/    API: src/routes, src/lib, src/middleware, prisma/ (схема и миграции), seed
university-help-desk-frontend/   SPA: src/pages, components, hooks, services/api.ts; nginx.conf для раздачи и /api-proxy
docker-compose.yml               postgres + backend + frontend(nginx)
tests/smoke.mjs                  сквозные проверки API
```

## Важно для эксплуатации

- Секреты только в `.env` (он в `.gitignore`), `JWT_SECRET` не короче 16 символов; сервер не стартует с секретом по умолчанию в production.
- Загруженные файлы лежат в томе `uploads`, отдаются только через авторизованный `/api/attachments/:id/download` (JPG, PNG, PDF до 5 МБ, проверка сигнатуры файла).
- Для HTTPS поставьте перед nginx reverse proxy (Caddy/Traefik/nginx с сертификатом).
- Список заявок отдаётся без постраничной навигации (до 500 записей); при росте данных добавьте пагинацию.
